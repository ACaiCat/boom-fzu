import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { GenerateMeshBVHWorker } from 'three-mesh-bvh/worker';
import type { LandmarkMeta, LandmarkState, ZoneId, ZoneSelection } from './types';

interface LandmarkMaterialRecord {
  mat: THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
  baseEmissive: THREE.Color;
  baseEmissiveIntensity: number;
}

interface LandmarkRuntime {
  meta: LandmarkMeta;
  hp: number;
  destroyed: boolean;
  smokeTriggered: boolean;
  // Attached 3D visuals (present when its zone GLB is loaded)
  node: THREE.Object3D | null;
  box: THREE.Box3;
  basePos: THREE.Vector3;
  baseRot: THREE.Euler;
  baseScale: THREE.Vector3;
  materials: LandmarkMaterialRecord[];
  rayTargets: THREE.Object3D[];
  shakeTimer: number;
  flashTimer: number;
  collapseProgress: number;
  collapseTiltX: number;
  collapseTiltZ: number;
}

export interface DamageHit {
  landmark: LandmarkRuntime;
  damage: number;
  destroyedNow: boolean;
  worldPos: THREE.Vector3;
}

export class BuildingManager {
  private readonly items = new Map<string, LandmarkRuntime>();
  private readonly zoneRoots = new Map<ZoneId, THREE.Object3D>();
  private readonly tmpBoxPoint = new THREE.Vector3();
  private readonly tmpMeshBox = new THREE.Box3();
  private readonly localImpact = new THREE.Vector3();

  /** Initialize persistent state for ALL landmarks across all zones before GLBs load. */
  public initializeManifest(metas: LandmarkMeta[]): void {
    this.items.clear();
    for (const meta of metas) {
      const hash = meta.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
      const tiltX = ((hash % 5) - 2) * 0.045;
      const tiltZ = (((hash * 7) % 5) - 2) * 0.045;
      const halfX = meta.size[0] * 0.5;
      const halfY = meta.size[1] * 0.5;
      const halfZ = meta.size[2] * 0.5;
      const fallbackBox = new THREE.Box3(
        new THREE.Vector3(meta.center[0] - halfX, meta.center[1] - halfY, meta.center[2] - halfZ),
        new THREE.Vector3(meta.center[0] + halfX, meta.center[1] + halfY, meta.center[2] + halfZ),
      );

      this.items.set(meta.id, {
        meta,
        hp: meta.hp,
        destroyed: false,
        smokeTriggered: false,
        node: null,
        box: fallbackBox,
        basePos: new THREE.Vector3(),
        baseRot: new THREE.Euler(),
        baseScale: new THREE.Vector3(1, 1, 1),
        materials: [],
        rayTargets: [],
        shakeTimer: 0,
        flashTimer: 0,
        collapseProgress: 0,
        collapseTiltX: tiltX === 0 ? 0.07 : tiltX,
        collapseTiltZ: tiltZ === 0 ? -0.06 : tiltZ,
      });
    }
  }

  /** Incrementally attach a newly loaded zone GLB without wiping existing landmark states. */
  public async attachZoneAsync(zoneId: ZoneId, root: THREE.Object3D): Promise<void> {
    root.visible = false;
    // One worker per incoming GLB, reused across its large primitives.
    let worker: GenerateMeshBVHWorker | undefined;
    let useWorker = typeof Worker !== 'undefined';
    let frameStart = performance.now();
    const yieldIfNeeded = async () => {
      if (performance.now() - frameStart >= 4) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        frameStart = performance.now();
      }
    };
    try {
      await this.prepareLandmarks(zoneId, root, async (geometry) => {
        await yieldIfNeeded();
        if (geometry.boundsTree) return;
        const count = geometry.index?.count ?? geometry.attributes.position.count;
        if (useWorker && count >= 6000) {
          try {
            worker ??= new GenerateMeshBVHWorker();
            // Keep the original buffers available for fallback if the worker fails.
            geometry.boundsTree = await worker.generate(geometry);
            return;
          } catch {
            useWorker = false;
          }
        }
        geometry.computeBoundsTree();
      }, yieldIfNeeded);
    } finally {
      worker?.dispose();
    }
  }

  /** Register a zone root after its BVH and GPU warm-up have completed. */
  public registerZoneRoot(zoneId: ZoneId, root: THREE.Object3D): void {
    root.visible = false;
    this.zoneRoots.set(zoneId, root);
  }

  private async prepareLandmarks(
    zoneId: ZoneId, root: THREE.Object3D,
    buildTree: (geometry: THREE.BufferGeometry) => Promise<void>,
    yieldIfNeeded: () => Promise<void>,
  ): Promise<void> {
    root.updateMatrixWorld(true);

    const nodeMap = new Map<string, THREE.Object3D>();
    root.traverse((obj) => {
      if (obj.name.startsWith('LM_')) {
        nodeMap.set(obj.name.slice(3), obj);
      }
    });

    for (const it of this.items.values()) {
      if (it.meta.zoneId !== zoneId) continue;
      const node = nodeMap.get(it.meta.id);
      if (!node) continue;
      await yieldIfNeeded();

      const matCache = new Map<string, THREE.MeshStandardMaterial>();
      const materials: LandmarkMaterialRecord[] = [];
      const rayTargets: THREE.Mesh[] = [];
      node.traverse((child) => {
        if (child instanceof THREE.Mesh) rayTargets.push(child);
      });

      for (const child of rayTargets) {
        await buildTree(child.geometry);
        child.castShadow = true;
        child.receiveShadow = true;
        const srcMats = Array.isArray(child.material) ? child.material : [child.material];
        const cloned = srcMats.map((m) => {
          if (!(m instanceof THREE.MeshStandardMaterial)) return m;
          const cached = matCache.get(m.uuid);
          if (cached) return cached;
          const copy = m.clone();
          copy.side = THREE.FrontSide;
          copy.transparent = false;
          copy.opacity = 1.0;
          // Transmission renders the whole campus again, even with transparent=false.
          // Keep facade glazing opaque and use a softer reflected highlight.
          const glazing = copy instanceof THREE.MeshPhysicalMaterial && copy.transmission > 0;
          if (glazing || /玻璃|Low-E|深窗|高侧窗|glass/i.test(copy.name)) {
            copy.color.lerp(new THREE.Color(0x213648), 0.92);
            copy.roughness = 0.28;
            copy.metalness = 0.12;
            if (copy instanceof THREE.MeshPhysicalMaterial) {
              copy.transmission = 0;
              copy.ior = 1.65;
              copy.specularIntensity = 1;
            }
          } else if (copy.color.r > 0.45 && copy.color.b > 0.3 && copy.metalness < 0.25) {
            // Warm the pale stone without tinting the metal trim or glazing.
            copy.color.multiply(new THREE.Color(0.95, 0.8, 0.64));
          }
          matCache.set(m.uuid, copy);
          materials.push({
            mat: copy,
            baseColor: copy.color.clone(),
            baseEmissive: copy.emissive.clone(),
            baseEmissiveIntensity: copy.emissiveIntensity,
          });
          return copy;
        });
        child.material = Array.isArray(child.material) ? cloned : cloned[0];
      }

      it.node = node;
      it.materials = materials;
      it.rayTargets = rayTargets;
      it.basePos.copy(node.position);
      it.baseRot.copy(node.rotation);
      it.baseScale.copy(node.scale);
      it.box.makeEmpty();
      for (const child of rayTargets) {
        const geom = child.geometry;
        if (geom.boundsTree instanceof MeshBVH) {
          geom.boundsTree.getBoundingBox(this.tmpMeshBox);
        } else {
          if (!geom.boundingBox) geom.computeBoundingBox();
          if (geom.boundingBox) this.tmpMeshBox.copy(geom.boundingBox);
          else continue;
        }
        this.tmpMeshBox.applyMatrix4(child.matrixWorld);
        it.box.union(this.tmpMeshBox);
      }

      // Re-apply persistent damage visuals if already hit/destroyed before re-attaching
      this.applyVisualDamageState(it);
    }
  }

  public hasZone(zoneId: ZoneId): boolean {
    return this.zoneRoots.has(zoneId);
  }

  public setActiveZone(activeZone: ZoneSelection): void {
    for (const [zid, root] of this.zoneRoots.entries()) {
      root.visible = activeZone === 'all' || zid === activeZone;
    }
  }

  public getRaycastTargets(activeZone: ZoneSelection): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const it of this.items.values()) {
      if (it.node && (activeZone === 'all' || it.meta.zoneId === activeZone)) {
        for (const t of it.rayTargets) out.push(t);
      }
    }
    return out;
  }

  public getStates(activeZone: ZoneSelection): LandmarkState[] {
    const out: LandmarkState[] = [];
    for (const it of this.items.values()) {
      if (activeZone !== 'all' && it.meta.zoneId !== activeZone) continue;
      out.push({
        id: it.meta.id,
        zoneId: it.meta.zoneId,
        name: it.meta.name,
        category: it.meta.category,
        hp: Math.max(0, Math.round(it.hp)),
        maxHp: it.meta.hp,
        score: it.meta.score,
        destroyed: it.destroyed,
        center: it.meta.center,
        size: it.meta.size,
        radius: it.meta.radius,
      });
    }
    return out;
  }

  public getById(id: string): LandmarkMeta | undefined {
    return this.items.get(id)?.meta;
  }

  public getDestroyedCount(activeZone: ZoneSelection): number {
    let n = 0;
    for (const it of this.items.values()) {
      if ((activeZone === 'all' || it.meta.zoneId === activeZone) && it.destroyed) n += 1;
    }
    return n;
  }

  public getTotalCount(activeZone: ZoneSelection): number {
    let n = 0;
    for (const it of this.items.values()) {
      if (activeZone === 'all' || it.meta.zoneId === activeZone) n += 1;
    }
    return n;
  }

  public applyExplosion(
    activeZone: ZoneSelection,
    pos: THREE.Vector3,
    radius: number,
    damage: number,
    onPersistentSmoke: (worldPos: THREE.Vector3, scale: number) => void,
    onDestroyBurst: (worldPos: THREE.Vector3, radius: number) => void,
  ): DamageHit[] {
    const hits: DamageHit[] = [];

    for (const it of this.items.values()) {
      if (it.destroyed) continue;
      if (activeZone !== 'all' && it.meta.zoneId !== activeZone) continue;

      it.box.clampPoint(pos, this.tmpBoxPoint);
      let dist = this.tmpBoxPoint.distanceTo(pos);
      if (dist > radius + 2) continue;

      // Some merged landmarks span hundreds of metres of empty space.
      // Refine the broad phase against their actual surfaces in GLB metre units.
      if (it.rayTargets.length > 0) {
        let nearest = Infinity;
        for (const mesh of it.rayTargets) {
          if (!(mesh instanceof THREE.Mesh) || !(mesh.geometry.boundsTree instanceof MeshBVH)) {
            nearest = dist;
            break;
          }
          mesh.worldToLocal(this.localImpact.copy(pos));
          const hit = mesh.geometry.boundsTree.closestPointToPoint(
            this.localImpact, undefined, 0.01, Math.min(nearest, radius + 2.001),
          );
          if (hit) nearest = Math.min(nearest, hit.distance);
          if (nearest < 0.01) break;
        }
        dist = nearest;
        if (dist > radius + 2) continue;
      }

      const falloff = 1 - dist / (radius + 5);
      const dealt = Math.round(damage * falloff);
      if (dealt <= 0) continue;

      it.hp = Math.max(0, it.hp - dealt);
      it.shakeTimer = 0.42;
      it.flashTimer = 0.22;

      this.applyVisualDamageState(it);

      const ratio = it.hp / it.meta.hp;
      const burstCenter = new THREE.Vector3(
        it.meta.center[0],
        Math.max(4, it.meta.center[1] * 0.55),
        it.meta.center[2],
      );

      if (ratio <= 0.55 && !it.smokeTriggered) {
        it.smokeTriggered = true;
        onPersistentSmoke(burstCenter, 0.9);
      }

      let destroyedNow = false;
      if (it.hp <= 0) {
        it.destroyed = true;
        destroyedNow = true;
        onPersistentSmoke(burstCenter, 1.5);
        onDestroyBurst(burstCenter, Math.min(radius, Math.max(12, it.meta.radius * 0.45)));
      }

      hits.push({
        landmark: it,
        damage: dealt,
        destroyedNow,
        worldPos: burstCenter,
      });
    }

    return hits;
  }

  private applyVisualDamageState(it: LandmarkRuntime): void {
    const ratio = Math.max(0, Math.min(1, it.hp / it.meta.hp));
    const charFactor = 0.3 + ratio * 0.7;
    for (const rec of it.materials) {
      rec.mat.color.copy(rec.baseColor).multiplyScalar(charFactor);
    }
    if (it.destroyed && it.collapseProgress === 0) {
      it.collapseProgress = 0.01;
    }
  }

  public update(dt: number, activeZone: ZoneSelection): void {
    for (const it of this.items.values()) {
      if (!it.node) continue;
      if (activeZone !== 'all' && it.meta.zoneId !== activeZone) continue;

      if (it.flashTimer > 0) {
        it.flashTimer = Math.max(0, it.flashTimer - dt);
        const f = it.flashTimer / 0.22;
        for (const rec of it.materials) {
          rec.mat.emissive.setHex(0xff5a1f);
          rec.mat.emissiveIntensity = rec.baseEmissiveIntensity + f * 1.15;
        }
        if (it.flashTimer === 0) {
          for (const rec of it.materials) {
            rec.mat.emissive.copy(rec.baseEmissive);
            rec.mat.emissiveIntensity = rec.baseEmissiveIntensity;
          }
        }
      }

      let shakeX = 0;
      let shakeZ = 0;
      if (it.shakeTimer > 0) {
        it.shakeTimer = Math.max(0, it.shakeTimer - dt);
        const amp = (it.shakeTimer / 0.42) * 1.8;
        shakeX = (Math.random() - 0.5) * amp;
        shakeZ = (Math.random() - 0.5) * amp;
      }

      if (it.destroyed && it.collapseProgress < 1) {
        it.collapseProgress = Math.min(1, it.collapseProgress + dt / 1.35);
      }

      const ease = 1 - Math.pow(1 - it.collapseProgress, 3);
      const sinkY = ease * Math.min(28, it.meta.size[1] * 0.54);
      const squashY = 1 - ease * 0.34;

      it.node.position.set(it.basePos.x + shakeX, it.basePos.y - sinkY, it.basePos.z + shakeZ);
      it.node.rotation.set(
        it.baseRot.x + ease * it.collapseTiltX,
        it.baseRot.y,
        it.baseRot.z + ease * it.collapseTiltZ,
      );
      it.node.scale.set(it.baseScale.x, it.baseScale.y * squashY, it.baseScale.z);
    }
  }

  public dispose(): void {
    for (const root of this.zoneRoots.values()) {
      root.removeFromParent();
      root.traverse(child => {
        if (!(child instanceof THREE.Mesh)) return;
        child.geometry.disposeBoundsTree?.();
        child.geometry.dispose();
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const mat of mats) mat.dispose();
      });
    }
    this.zoneRoots.clear();
    this.items.clear();
  }

  public resetAll(): void {
    for (const it of this.items.values()) {
      it.hp = it.meta.hp;
      it.destroyed = false;
      it.shakeTimer = 0;
      it.flashTimer = 0;
      it.collapseProgress = 0;
      it.smokeTriggered = false;
      if (it.node) {
        it.node.position.copy(it.basePos);
        it.node.rotation.copy(it.baseRot);
        it.node.scale.copy(it.baseScale);
      }
      for (const rec of it.materials) {
        rec.mat.color.copy(rec.baseColor);
        rec.mat.emissive.copy(rec.baseEmissive);
        rec.mat.emissiveIntensity = rec.baseEmissiveIntensity;
      }
    }
  }
}
