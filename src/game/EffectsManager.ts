import * as THREE from 'three';

interface Shockwave {
  dome: THREE.Mesh;
  ring: THREE.Mesh;
  age: number;
  maxAge: number;
  targetRadius: number;
}

interface PuffParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  isFire: boolean;
}

interface FlashLight {
  light: THREE.PointLight;
  age: number;
  maxAge: number;
  peakIntensity: number;
}

interface DebrisSlot {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Vector3;
  rotVel: THREE.Vector3;
  scale: number;
  age: number;
  maxAge: number;
  groundY: number;
}

interface SmokeEmitter {
  pos: THREE.Vector3;
  scale: number;
  timer: number;
}

const MAX_DEBRIS = 340;
const MAX_CRATERS = 110;

export class EffectsManager {
  private readonly scene: THREE.Scene;
  private readonly group = new THREE.Group();
  private readonly shockwaves: Shockwave[] = [];
  private readonly puffs: PuffParticle[] = [];
  private readonly flashes: FlashLight[] = [];
  private readonly smokeEmitters: SmokeEmitter[] = [];
  private readonly craters: THREE.Mesh[] = [];
  private craterCursor = 0;

  private readonly domeGeo = new THREE.SphereGeometry(1, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.55);
  private readonly ringGeo = new THREE.RingGeometry(0.76, 1, 32);
  private readonly puffGeo = new THREE.IcosahedronGeometry(1, 1);
  private readonly craterGeo = new THREE.CircleGeometry(1, 20);
  private readonly craterMat = new THREE.MeshBasicMaterial({
    color: 0x0f0e0d,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly debrisSlots: DebrisSlot[] = [];
  private debrisCursor = 0;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.group.name = 'EffectsGroup';
    this.scene.add(this.group);

    this.ringGeo.rotateX(-Math.PI / 2);
    this.craterGeo.rotateX(-Math.PI / 2);

    // Light flash pool
    for (let i = 0; i < 4; i += 1) {
      const light = new THREE.PointLight(0xff8c2b, 0, 260, 1.5);
      this.group.add(light);
      this.flashes.push({ light, age: 1, maxAge: 1, peakIntensity: 0 });
    }

    // Debris instanced mesh
    const debrisGeo = new THREE.BoxGeometry(1.4, 0.9, 1.6);
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.08,
    });
    this.debrisMesh = new THREE.InstancedMesh(debrisGeo, debrisMat, MAX_DEBRIS);
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debrisMesh.frustumCulled = false;

    const palette = [0x4b5563, 0x6b7280, 0x7c2d12, 0x9a3412, 0x374151, 0x57534e];
    for (let i = 0; i < MAX_DEBRIS; i += 1) {
      this.debrisSlots.push({
        active: false,
        pos: new THREE.Vector3(0, -9999, 0),
        vel: new THREE.Vector3(),
        rot: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        scale: 0,
        age: 0,
        maxAge: 1,
        groundY: 0,
      });
      this.dummy.position.set(0, -9999, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
      this.tmpColor.setHex(palette[i % palette.length]);
      this.debrisMesh.setColorAt(i, this.tmpColor);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) {
      this.debrisMesh.instanceColor.needsUpdate = true;
    }
    this.group.add(this.debrisMesh);
  }

  public spawnExplosion(pos: THREE.Vector3, radius: number, intensity = 1.0, leaveCrater = true): void {
    const r = Math.max(1, radius);

    // 1. Shockwave dome + ring
    const domeMat = new THREE.MeshBasicMaterial({
      color: 0xffaa33,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const dome = new THREE.Mesh(this.domeGeo, domeMat);
    dome.position.copy(pos);
    dome.scale.setScalar(r * 0.12);
    this.group.add(dome);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffd27d,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    ring.position.set(pos.x, pos.y + 0.8, pos.z);
    ring.scale.setScalar(r * 0.15);
    this.group.add(ring);

    this.shockwaves.push({
      dome,
      ring,
      age: 0,
      maxAge: 0.32 + intensity * 0.09,
      targetRadius: r,
    });

    // 2. Pooled flash light
    const slot = this.flashes.reduce((best, cur) => (cur.age / cur.maxAge > best.age / best.maxAge ? cur : best));
    slot.light.position.set(pos.x, pos.y + Math.max(6, r * 0.3), pos.z);
    slot.light.distance = r * 1.35;
    slot.peakIntensity = 120 * intensity;
    slot.maxAge = 0.2 + intensity * 0.06;
    slot.age = 0;

    // 3. Fireball puffs
    const fireCount = Math.min(18, Math.round(7 + intensity * 6));
    for (let i = 0; i < fireCount; i += 1) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xffd166 : 0xf97316,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.puffGeo, mat);
      const ang = Math.random() * Math.PI * 2;
      const dist = Math.random() * r * 0.18;
      const speed = r * (0.2 + Math.random() * 0.36);
      mesh.position.set(
        pos.x + Math.cos(ang) * dist,
        pos.y + r * (0.06 + Math.random() * 0.12),
        pos.z + Math.sin(ang) * dist,
      );
      this.group.add(mesh);
      this.puffs.push({
        mesh,
        vel: new THREE.Vector3(
          Math.cos(ang) * speed,
          r * (0.44 + Math.random() * 0.54),
          Math.sin(ang) * speed,
        ),
        age: 0,
        maxAge: 0.28 + Math.random() * 0.27,
        startScale: r * (0.14 + Math.random() * 0.12),
        endScale: r * (0.19 + Math.random() * 0.12),
        isFire: true,
      });
    }

    // 4. Smoke plumes
    const smokeCount = Math.min(14, Math.round(5 + intensity * 4));
    for (let i = 0; i < smokeCount; i += 1) {
      const shade = 0.14 + Math.random() * 0.16;
      const mat = new THREE.MeshLambertMaterial({
        color: new THREE.Color(shade, shade * 0.95, shade * 0.9),
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.puffGeo, mat);
      const ang = Math.random() * Math.PI * 2;
      const dist = Math.random() * r * 0.18;
      const speed = r * (0.09 + Math.random() * 0.13);
      mesh.position.set(
        pos.x + Math.cos(ang) * dist,
        pos.y + r * (0.13 + Math.random() * 0.14),
        pos.z + Math.sin(ang) * dist,
      );
      this.group.add(mesh);
      this.puffs.push({
        mesh,
        vel: new THREE.Vector3(
          Math.cos(ang) * speed,
          r * (0.28 + Math.random() * 0.32),
          Math.sin(ang) * speed,
        ),
        age: 0,
        maxAge: 0.78 + Math.random() * 0.65,
        startScale: r * (0.16 + Math.random() * 0.12),
        endScale: r * (0.22 + Math.random() * 0.12),
        isFire: false,
      });
    }

    // 5. Debris chunks
    const debrisCount = Math.min(42, Math.round(14 + intensity * 16));
    for (let i = 0; i < debrisCount; i += 1) {
      const ds = this.debrisSlots[this.debrisCursor];
      this.debrisCursor = (this.debrisCursor + 1) % MAX_DEBRIS;
      const ang = Math.random() * Math.PI * 2;
      const spd = r * (0.24 + Math.random() * 0.34);
      ds.active = true;
      ds.pos.set(pos.x, pos.y + 2, pos.z);
      ds.vel.set(Math.cos(ang) * spd, 12 + Math.random() * 18, Math.sin(ang) * spd);
      ds.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      ds.rotVel.set((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
      ds.scale = (0.7 + Math.random() * 1.5) * Math.min(1.8, Math.sqrt(intensity));
      ds.age = 0;
      ds.maxAge = 2.0 + Math.random() * 2.2;
      ds.groundY = Math.max(0, pos.y - 2);
    }

    // 6. Crater scorch decal
    if (leaveCrater) this.addCrater(pos, Math.max(2.5, r * 0.52));
  }

  private addCrater(pos: THREE.Vector3, radius: number): void {
    let crater: THREE.Mesh;
    if (this.craters.length < MAX_CRATERS) {
      crater = new THREE.Mesh(this.craterGeo, this.craterMat);
      this.craters.push(crater);
      this.group.add(crater);
    } else {
      crater = this.craters[this.craterCursor];
      this.craterCursor = (this.craterCursor + 1) % MAX_CRATERS;
    }
    crater.position.set(pos.x, pos.y + 0.35 + (this.craterCursor % 5) * 0.02, pos.z);
    crater.scale.setScalar(radius);
    crater.rotation.y = Math.random() * Math.PI * 2;
  }

  public addPersistentSmoke(pos: THREE.Vector3, scale = 1.0): void {
    // Avoid stacking duplicate emitters on the exact same landmark
    for (const e of this.smokeEmitters) {
      if (e.pos.distanceToSquared(pos) < 120) {
        e.scale = Math.max(e.scale, scale);
        return;
      }
    }
    this.smokeEmitters.push({
      pos: pos.clone(),
      scale,
      timer: Math.random() * 0.3,
    });
  }

  public update(dt: number): void {
    // Shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i -= 1) {
      const sw = this.shockwaves[i];
      sw.age += dt;
      const t = sw.age / sw.maxAge;
      if (t >= 1) {
        this.group.remove(sw.dome);
        this.group.remove(sw.ring);
        (sw.dome.material as THREE.Material).dispose();
        (sw.ring.material as THREE.Material).dispose();
        this.shockwaves.splice(i, 1);
        continue;
      }
      const easeOut = 1 - Math.pow(1 - t, 3);
      const s = (0.15 + 0.85 * easeOut) * sw.targetRadius;
      sw.dome.scale.set(s * 0.72, s * 0.56, s * 0.72);
      sw.ring.scale.setScalar(s);
      (sw.dome.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.45;
      (sw.ring.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.68;
    }

    // Flash lights
    for (const f of this.flashes) {
      if (f.age < f.maxAge) {
        f.age += dt;
        const t = Math.min(1, f.age / f.maxAge);
        f.light.intensity = f.peakIntensity * Math.pow(1 - t, 2);
      } else {
        f.light.intensity = 0;
      }
    }

    // Persistent smoke emitters
    for (const e of this.smokeEmitters) {
      e.timer -= dt;
      if (e.timer <= 0 && this.puffs.length < 180) {
        e.timer = 0.42 + Math.random() * 0.35;
        const shade = 0.12 + Math.random() * 0.12;
        const isEmber = Math.random() < 0.18;
        const mat = isEmber
          ? new THREE.MeshBasicMaterial({ color: 0xea580c, transparent: true, opacity: 0.78, depthWrite: false })
          : new THREE.MeshLambertMaterial({ color: new THREE.Color(shade, shade, shade), transparent: true, opacity: 0.52, depthWrite: false });
        const mesh = new THREE.Mesh(this.puffGeo, mat);
        mesh.position.set(
          e.pos.x + (Math.random() - 0.5) * 5 * e.scale,
          e.pos.y + Math.random() * 4,
          e.pos.z + (Math.random() - 0.5) * 5 * e.scale,
        );
        this.group.add(mesh);
        this.puffs.push({
          mesh,
          vel: new THREE.Vector3(1 + (Math.random() - 0.5), 7 + Math.random() * 5, Math.random() - 0.5),
          age: 0,
          maxAge: isEmber ? 0.55 + Math.random() * 0.35 : 2.6 + Math.random() * 1.4,
          startScale: (isEmber ? 1.2 : 2.2) * e.scale,
          endScale: (isEmber ? 2 : 4) * e.scale,
          isFire: isEmber,
        });
      }
    }

    // Fire & smoke puffs
    for (let i = this.puffs.length - 1; i >= 0; i -= 1) {
      const p = this.puffs[i];
      p.age += dt;
      const t = p.age / p.maxAge;
      if (t >= 1) {
        this.group.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.puffs.splice(i, 1);
        continue;
      }
      p.mesh.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.pow(0.45, dt));
      if (!p.isFire) {
        p.vel.y += 4.5 * dt;
      }
      const s = THREE.MathUtils.lerp(p.startScale, p.endScale, Math.sqrt(t));
      p.mesh.scale.setScalar(s);
      if (p.isFire) {
        const mat = p.mesh.material as THREE.MeshBasicMaterial;
        mat.opacity = (1 - t) * 0.92;
        mat.color.setHex(t < 0.35 ? 0xfef08a : t < 0.7 ? 0xf97316 : 0x7c2d12);
      } else {
        const mat = p.mesh.material as THREE.MeshLambertMaterial;
        mat.opacity = (1 - t) * 0.58;
      }
    }

    // Debris instances
    let dirty = false;
    for (let i = 0; i < MAX_DEBRIS; i += 1) {
      const ds = this.debrisSlots[i];
      if (!ds.active) continue;
      dirty = true;
      ds.age += dt;
      if (ds.age >= ds.maxAge) {
        ds.active = false;
        this.dummy.position.set(0, -9999, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      ds.vel.y -= 78 * dt;
      ds.pos.addScaledVector(ds.vel, dt);
      if (ds.pos.y < ds.groundY) {
        ds.pos.y = ds.groundY;
        ds.vel.y *= -0.34;
        ds.vel.x *= 0.65;
        ds.vel.z *= 0.65;
      }
      ds.rot.addScaledVector(ds.rotVel, dt);
      const shrink = ds.age > ds.maxAge * 0.72 ? 1 - (ds.age - ds.maxAge * 0.72) / (ds.maxAge * 0.28) : 1;
      this.dummy.position.copy(ds.pos);
      this.dummy.rotation.set(ds.rot.x, ds.rot.y, ds.rot.z);
      this.dummy.scale.setScalar(Math.max(0.001, ds.scale * shrink));
      this.dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (dirty) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public clearAll(): void {
    for (const sw of this.shockwaves) {
      this.group.remove(sw.dome);
      this.group.remove(sw.ring);
      (sw.dome.material as THREE.Material).dispose();
      (sw.ring.material as THREE.Material).dispose();
    }
    this.shockwaves.length = 0;

    for (const p of this.puffs) {
      this.group.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    }
    this.puffs.length = 0;

    for (const c of this.craters) {
      this.group.remove(c);
    }
    this.craters.length = 0;
    this.craterCursor = 0;

    this.smokeEmitters.length = 0;

    for (let i = 0; i < MAX_DEBRIS; i += 1) {
      this.debrisSlots[i].active = false;
      this.dummy.position.set(0, -9999, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;

    for (const f of this.flashes) {
      f.light.intensity = 0;
      f.age = f.maxAge;
    }
  }

  public dispose(): void {
    this.clearAll();
    this.domeGeo.dispose();
    this.ringGeo.dispose();
    this.puffGeo.dispose();
    this.craterGeo.dispose();
    this.craterMat.dispose();
    this.debrisMesh.geometry.dispose();
    this.debrisMesh.dispose();
    (this.debrisMesh.material as THREE.Material).dispose();
    this.scene.remove(this.group);
  }
}
