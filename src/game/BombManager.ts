import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GRAVITY, WEAPONS } from './constants';
import type { WeaponId } from './types';

interface ActiveBomb {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  weapon: WeaponId;
  isSubmunition: boolean;
  hasSplit: boolean;
  blastRadius: number;
  damage: number;
  age: number;
}

export interface BombImpact {
  pos: THREE.Vector3;
  blastRadius: number;
  damage: number;
  weapon: WeaponId;
  intensity: number;
}

export class BombManager {
  private readonly scene: THREE.Scene;
  private readonly bombs: ActiveBomb[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly downVec = new THREE.Vector3(0, -1, 0);
  private readonly fabric = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
  private readonly glow = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.72, depthWrite: false,
    toneMapped: false,
  });
  private readonly main = makePlush('main');
  private readonly mine = makePlush('mine');
  private readonly halo = makePlush('halo');

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.raycaster.firstHitOnly = true;
  }

  private createBombMesh(weapon: WeaponId, isSubmunition: boolean): THREE.Group {
    const group = new THREE.Group();
    group.add(new THREE.Mesh(isSubmunition ? this.mine : this.main, this.fabric));
    if (weapon === 'bunker' && !isSubmunition) {
      group.add(new THREE.Mesh(this.halo, this.glow));
      group.scale.setScalar(1.55);
    }
    return group;
  }

  public spawnBomb(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    weapon: WeaponId,
    isSubmunition = false,
  ): void {
    const cfg = WEAPONS[weapon];
    const mesh = this.createBombMesh(weapon, isSubmunition);
    mesh.position.copy(pos);
    this.scene.add(mesh);

    this.bombs.push({
      mesh,
      pos: pos.clone(),
      vel: vel.clone(),
      weapon,
      isSubmunition,
      hasSplit: isSubmunition,
      blastRadius: cfg.blastRadius,
      damage: cfg.damage,
      age: 0,
    });
  }

  public spawnTacticalStrike(target: THREE.Vector3, weapon: WeaponId, groundY: number): void {
    const cfg = WEAPONS[weapon];
    if (weapon === 'carpet' && cfg.salvoCount) {
      const count = cfg.salvoCount;
      for (let i = 0; i < count; i += 1) {
        const offset = (i - (count - 1) * 0.5) * 20;
        const startPos = new THREE.Vector3(target.x, groundY + 185 + i * 24, target.z + offset);
        this.spawnBomb(startPos, new THREE.Vector3(0, -140, 0), 'carpet', false);
      }
      return;
    }

    const spawn = new THREE.Vector3(target.x + (Math.random() - 0.5) * 16, groundY + 210, target.z + (Math.random() - 0.5) * 16);
    const dx = target.x - spawn.x;
    const dz = target.z - spawn.z;
    const fallTime = (Math.sqrt(120 ** 2 + 2 * GRAVITY * 210) - 120) / GRAVITY;
    const vel = new THREE.Vector3(dx / fallTime, -120, dz / fallTime);
    this.spawnBomb(spawn, vel, weapon, false);
  }

  public update(
    dt: number,
    groundTargets: THREE.Object3D[],
    onClusterSplit: (pos: THREE.Vector3) => void,
    onImpact: (impact: BombImpact) => void,
  ): void {
    for (let i = this.bombs.length - 1; i >= 0; i -= 1) {
      const b = this.bombs[i];
      b.age += dt;

      const prevY = b.pos.y;
      b.pos.addScaledVector(b.vel, dt);
      b.pos.y -= 0.5 * GRAVITY * dt * dt;
      b.vel.y -= GRAVITY * dt;

      // Cluster split in mid-air
      const cfg = WEAPONS[b.weapon];
      if (
        b.weapon === 'cluster' &&
        !b.hasSplit &&
        !b.isSubmunition &&
        b.pos.y <= (cfg.splitAltitude ?? 62) &&
        b.age > 0.16
      ) {
        b.hasSplit = true;
        onClusterSplit(b.pos.clone());
        const count = cfg.submunitions;
        for (let k = 0; k < count; k += 1) {
          const ang = (k / count) * Math.PI * 2 + Math.random() * 0.3;
          const spread = 8 + Math.random() * 6;
          const subVel = new THREE.Vector3(
            b.vel.x + Math.cos(ang) * spread,
            b.vel.y - 6,
            b.vel.z + Math.sin(ang) * spread,
          );
          this.spawnBomb(b.pos, subVel, 'cluster', true);
        }
        this.removeBombAt(i);
        continue;
      }

      b.mesh.position.copy(b.pos);
      const turn = b.age * (b.isSubmunition ? 4.8 : 3.2);
      b.mesh.rotation.set(-0.32 + 0.22 * Math.sin(turn), turn * 0.6, turn * 0.74);

      // Hit check: raycast straight down from previous height against real terrain/roofs
      let hitY = 0.0;
      if (groundTargets.length > 0 && b.pos.y < 95) {
        this.raycaster.set(new THREE.Vector3(b.pos.x, prevY + 4, b.pos.z), this.downVec);
        this.raycaster.far = Math.max(8, prevY - b.pos.y + 8);
        const hits = this.raycaster.intersectObjects(groundTargets, false);
        if (hits.length > 0) {
          hitY = hits[0].point.y;
        }
      }

      if (b.pos.y <= hitY || b.age > 9.0) {
        // Interpolate the last step so a low frame rate doesn't overshoot the dot.
        const overshoot = b.pos.y < hitY && prevY > b.pos.y
          ? dt * Math.min(1, (hitY - b.pos.y) / (prevY - b.pos.y)) : 0;
        const impactPos = new THREE.Vector3(
          b.pos.x - b.vel.x * overshoot, Math.max(0.2, hitY), b.pos.z - b.vel.z * overshoot,
        );
        const intensity = b.weapon === 'bunker' ? 1.85 : b.isSubmunition ? 0.65 : b.weapon === 'carpet' ? 1.15 : 1.0;
        onImpact({
          pos: impactPos,
          blastRadius: b.blastRadius,
          damage: b.damage,
          weapon: b.weapon,
          intensity,
        });
        this.removeBombAt(i);
      }
    }
  }

  private removeBombAt(index: number): void {
    const b = this.bombs[index];
    this.scene.remove(b.mesh);
    this.bombs.splice(index, 1);
  }

  public clearAll(): void {
    while (this.bombs.length > 0) {
      this.removeBombAt(this.bombs.length - 1);
    }
  }

  public dispose(): void {
    this.clearAll();
    this.main.dispose();
    this.mine.dispose();
    this.halo.dispose();
    this.fabric.dispose();
    this.glow.dispose();
  }
}

// Bake each design once. Vertex colours keep even the ruffled collar and
// clover petals in the same draw call as the body.
function makePlush(kind: 'main' | 'mine' | 'halo'): THREE.BufferGeometry {
  const red = 0xc83226, cream = 0xfaf2e6, cocoa = 0x3a251c, brass = 0xeab308;
  const parts: THREE.BufferGeometry[] = [];
  function add(geo: THREE.BufferGeometry, tint: number, x = 0, y = 0, z = 0) {
    const count = geo.attributes.position.count;
    const colors = new Float32Array(count * 3);
    const color = new THREE.Color(tint);
    for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(geo.translate(x, y, z));
  }
  function oval(tint: number, x: number, y: number, z: number,
    rx: number, ry: number, rz: number, tilt = 0) {
    const segments = rx > 0.9 ? 28 : 10;
    add(new THREE.SphereGeometry(1, segments, segments * 0.6)
      .scale(rx, ry, rz).rotateZ(tilt), tint, x, y, z);
  }
  function clover(x: number, y: number, z: number, r: number, flat = false) {
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2;
      // Taper the base and pinch a notch into each of four heart-shaped leaves.
      const leaf = new THREE.SphereGeometry(1, 16, 12);
      const pos = leaf.attributes.position;
      for (let j = 0; j < pos.count; j++) {
        const u = pos.getX(j), v = pos.getY(j);
        const notch = 0.18 * Math.max(v, 0) * Math.exp(-12 * u * u);
        pos.setXYZ(j, 0.37 * u * (1 + 0.36 * v), 0.53 + 0.52 * v - notch, 0.16 * pos.getZ(j));
      }
      leaf.computeVertexNormals();
      leaf.scale(r, r, r).rotateZ(a);
      if (flat) leaf.rotateX(-Math.PI / 2);
      add(leaf, flat ? 0xffd577 : 0xd72220, x, y, z);
    }
    oval(flat ? cream : brass, x, y, z, 0.2 * r, 0.2 * r, 0.2 * r);
  }

  if (kind === 'halo') {
    add(new THREE.TorusGeometry(2.55, 0.052, 6, 64).rotateX(Math.PI / 2), 0xffce65);
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      clover(2.55 * Math.sin(a), 0, 2.55 * Math.cos(a), 0.44, true);
    }
  } else {
    const small = kind === 'mine';
    const faceY = small ? 0 : 0.94;
    const depth = small ? 1 : 1.29;
    oval(cream, 0, faceY, 0, small ? 1.06 : 1.38, small ? 0.97 : 1.22, depth);
    for (const sign of [-1, 1]) {
      oval(cocoa, sign * 0.37 * depth, faceY + 0.12, depth * 0.92, 0.105, 0.12, 0.08);
      oval(cocoa, sign * 0.073, faceY - 0.08, depth, 0.035, 0.117, 0.038, sign * 0.79);
      if (small) {
        oval(cream, sign * 0.89, 0.47, 0, 0.22, 0.39, 0.23, sign * 0.76);
      } else {
        oval(cream, sign * 0.96, 2.08, 0, 0.26, 0.87, 0.23, -sign * 0.6);
        oval(0xf4b4ac, sign * 1.02, 2.18, 0.155, 0.135, 0.57, 0.09, -sign * 0.6);
      }
    }
    if (small) {
      oval(cream, 0.09, 1.19, 0, 0.09, 0.55, 0.09, -0.24);
      clover(0.19, 1.79, 0, 0.65);
    } else {
      oval(red, 0, -0.64, 0, 1.83, 1.68, 1.83);
      // A scalloped piping seam following the lower curve of the pouch.
      const seam = Array.from({ length: 64 }, (_, i) => {
        const a = i * Math.PI / 32;
        const h = -0.7 - 0.13 * Math.cos(4 * a);
        const r = 1.83 * Math.sqrt(1 - (h / 1.68) ** 2);
        return new THREE.Vector3(r * Math.sin(a), h - 0.64, r * Math.cos(a));
      });
      add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(seam, true), 64, 0.074, 6, true), cream);
      add(new THREE.CylinderGeometry(1.48, 1.67, 0.36, 36), cocoa, 0, 0.34);
      add(new THREE.BoxGeometry(0.52, 0.47, 0.12), brass, 0, 0.34, 1.64);
      add(new THREE.BoxGeometry(0.29, 0.25, 0.1), cocoa, 0, 0.34, 1.67);
      for (let i = 0; i < 16; i++) {
        const a = i * Math.PI / 8;
        const fold = new THREE.SphereGeometry(1, 10, 6).scale(0.4, 0.15, 0.32)
          .rotateX(-0.52).translate(0, 0.61, 1.43).rotateY(a);
        add(fold, i % 2 ? 0xad1c19 : red);
      }
      oval(cream, 1.49, 0.16, 0.91, 0.52, 0.52, 0.17);
      clover(1.49, 0.16, 1.08, 0.47);
    }
  }
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}
