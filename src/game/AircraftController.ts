import * as THREE from 'three';
import { FLIGHT_LIMITS, getReticleRadius, GRAVITY, WEAPONS } from './constants';
import type { CampusBounds, WeaponId } from './types';

export interface FlightInput {
  throttleUp: boolean;
  throttleDown: boolean;
  turnLeft: boolean;
  turnRight: boolean;
  climb: boolean;
  descend: boolean;
  /** Analog turn: +1 = left, -1 = right */
  turnAxis?: number;
  /** Analog throttle: +1 = boost, -1 = brake */
  throttleAxis?: number;
  /** Analog altitude: +1 = climb, -1 = descend */
  altitudeAxis?: number;
}

export class AircraftController {
  public readonly group = new THREE.Group();
  public readonly reticleGroup = new THREE.Group();
  private readonly dropLine: THREE.Line;
  private readonly outerRing: THREE.Mesh;
  private readonly afterburners: THREE.Mesh[] = [];
  private readonly strobes: THREE.Mesh[] = [];

  private position = new THREE.Vector3(-40, FLIGHT_LIMITS.defaultAlt, 520);
  private yaw = 0; // 0 faces -Z (into campus from East Gate toward Library)
  private speed = FLIGHT_LIMITS.cruiseSpeed;
  private roll = 0;
  private pitch = 0;
  private ccipPoint = new THREE.Vector3(0, 2, 0);
  private pulseTime = 0;

  constructor(scene: THREE.Scene) {
    this.group.name = 'StrikeBomber';
    this.buildModel();
    scene.add(this.group);

    // Build ground CCIP reticle
    this.reticleGroup.name = 'CCIPReticle';
    this.reticleGroup.renderOrder = 5;
    const outerGeo = new THREE.RingGeometry(0.88, 1.0, 64);
    outerGeo.rotateX(-Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.78,
      depthTest: false,
      toneMapped: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.outerRing = new THREE.Mesh(outerGeo, outerMat);
    this.reticleGroup.add(this.outerRing);

    const dotGeo = new THREE.CircleGeometry(1.5, 16).rotateX(-Math.PI / 2);
    const dotMat = new THREE.MeshBasicMaterial({
      color: 0xff2028, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    });
    this.reticleGroup.add(new THREE.Mesh(dotGeo, dotMat));

    const innerGeo = new THREE.RingGeometry(2.3, 2.9, 24);
    innerGeo.rotateX(-Math.PI / 2);
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      toneMapped: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.reticleGroup.add(new THREE.Mesh(innerGeo, innerMat));

    // Cross ticks
    const tickGeo = new THREE.BoxGeometry(3.6, 0.2, 0.45);
    const tickMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, toneMapped: false,
    });
    for (let i = 0; i < 4; i += 1) {
      const tick = new THREE.Mesh(tickGeo, tickMat);
      const ang = (i * Math.PI) / 2;
      tick.position.set(Math.cos(ang) * 6.2, 0.1, Math.sin(ang) * 6.2);
      tick.rotation.y = -ang;
      this.reticleGroup.add(tick);
    }

    scene.add(this.reticleGroup);

    // Faint vertical ballistic indicator line
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 100, 0),
      new THREE.Vector3(0, 0, 0),
    ]);
    const lineMat = new THREE.LineBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.dropLine = new THREE.Line(lineGeo, lineMat);
    this.dropLine.frustumCulled = false;
    scene.add(this.dropLine);

    this.applyTransform();
  }

  private buildModel(): void {
    const hullMat = new THREE.MeshStandardMaterial({
      color: 0x71849c,
      roughness: 0.4,
      metalness: 0.2,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x425268,
      roughness: 0.48,
      metalness: 0.25,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.35,
      metalness: 0.15,
    });
    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0x39718f,
      emissive: 0x0c4a6e,
      emissiveIntensity: 0.25,
      roughness: 0.1,
      metalness: 0.05,
    });

    // Fuselage pointing along -Z
    const body = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.55, 16, 12), hullMat);
    body.rotation.x = Math.PI / 2;
    this.group.add(body);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(1.3, 5.2, 12), darkMat);
    nose.rotation.x = -Math.PI / 2;
    nose.position.z = -10.6;
    this.group.add(nose);

    const tail = new THREE.Mesh(new THREE.ConeGeometry(1.55, 4.6, 12), hullMat);
    tail.rotation.x = Math.PI / 2;
    tail.position.z = 10.3;
    this.group.add(tail);

    // Cockpit canopy
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(1.15, 12, 8), canopyMat);
    canopy.scale.set(0.95, 0.72, 2.35);
    canopy.position.set(0, 1.12, -5.6);
    this.group.add(canopy);

    // Swept main wings
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 2.8);
    wingShape.lineTo(13.5, -3.2);
    wingShape.lineTo(13.5, -5.2);
    wingShape.lineTo(0, -3.8);
    wingShape.closePath();

    const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.42, bevelEnabled: false });
    wingGeo.rotateX(-Math.PI / 2);

    const rightWing = new THREE.Mesh(wingGeo, hullMat);
    rightWing.position.set(0.4, 0.15, 0.5);
    this.group.add(rightWing);

    const leftWing = rightWing.clone();
    leftWing.scale.x = -1;
    this.group.add(leftWing);

    // Wing stripes
    const stripeGeo = new THREE.BoxGeometry(0.65, 0.5, 2.8);
    const rStripe = new THREE.Mesh(stripeGeo, accentMat);
    rStripe.position.set(10.2, 0.35, 3.6);
    this.group.add(rStripe);
    const lStripe = rStripe.clone();
    lStripe.position.x = -10.2;
    this.group.add(lStripe);

    // Horizontal & twin vertical stabilizers
    const hStab = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.28, 2.6), hullMat);
    hStab.position.set(0, 0.4, 8.2);
    this.group.add(hStab);

    const vStabGeo = new THREE.BoxGeometry(0.32, 3.4, 2.8);
    for (const side of [-1, 1]) {
      const vStab = new THREE.Mesh(vStabGeo, darkMat);
      vStab.position.set(side * 2.5, 1.9, 8.4);
      vStab.rotation.z = side * -0.18;
      this.group.add(vStab);
    }

    // Twin jet engines + glowing afterburners
    const podGeo = new THREE.CylinderGeometry(0.88, 0.8, 5.4, 10);
    podGeo.rotateX(Math.PI / 2);
    const flameGeo = new THREE.ConeGeometry(0.68, 4.2, 10);
    flameGeo.rotateX(Math.PI / 2);

    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(podGeo, darkMat);
      pod.position.set(side * 3.6, -0.55, 2.2);
      this.group.add(pod);

      const flameMat = new THREE.MeshBasicMaterial({
        color: 0xff9f1c,
        transparent: true,
        opacity: 0.82,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flame = new THREE.Mesh(flameGeo, flameMat);
      flame.position.set(side * 3.6, -0.55, 6.8);
      this.group.add(flame);
      this.afterburners.push(flame);
    }

    // Wingtip strobe lights (red left, green right)
    const strobeGeo = new THREE.SphereGeometry(0.38, 8, 8);
    const lStrobe = new THREE.Mesh(strobeGeo, new THREE.MeshBasicMaterial({ color: 0xef4444 }));
    lStrobe.position.set(-13.8, 0.35, 5.2);
    this.group.add(lStrobe);
    const rStrobe = new THREE.Mesh(strobeGeo, new THREE.MeshBasicMaterial({ color: 0x22c55e }));
    rStrobe.position.set(13.8, 0.35, 5.2);
    this.group.add(rStrobe);
    this.strobes.push(lStrobe, rStrobe);

    // Subtle cast shadow
    this.group.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial) {
        child.castShadow = true;
      }
    });
  }

  public reset(bounds: CampusBounds): void {
    const cx = (bounds.minX + bounds.maxX) * 0.5;
    this.resetToSpawn(cx + 20, FLIGHT_LIMITS.defaultAlt, bounds.maxZ - 80, 0.05);
  }

  public resetToSpawn(x: number, y: number, z: number, yaw: number): void {
    this.position.set(x, THREE.MathUtils.clamp(y, FLIGHT_LIMITS.minAlt, FLIGHT_LIMITS.maxAlt), z);
    this.yaw = yaw;
    this.speed = FLIGHT_LIMITS.cruiseSpeed;
    this.roll = 0;
    this.pitch = 0;
    this.applyTransform();
  }

  public update(
    dt: number,
    input: FlightInput,
    bounds: CampusBounds,
    selectedWeapon: WeaponId,
    groundYAtReticle: number,
    active: boolean,
  ): void {
    this.pulseTime += dt;

    if (active) {
      const throttle = THREE.MathUtils.clamp(
        (input.throttleUp ? 1 : 0) - (input.throttleDown ? 1 : 0) + (input.throttleAxis ?? 0),
        -1,
        1,
      );
      if (Math.abs(throttle) > 0.05) {
        this.speed = THREE.MathUtils.clamp(
          this.speed + throttle * FLIGHT_LIMITS.accel * dt,
          FLIGHT_LIMITS.minSpeed,
          FLIGHT_LIMITS.maxSpeed,
        );
      } else {
        this.speed = THREE.MathUtils.lerp(this.speed, FLIGHT_LIMITS.cruiseSpeed, dt * 0.25);
      }

      const yawInput = THREE.MathUtils.clamp(
        (input.turnLeft ? 1 : 0) - (input.turnRight ? 1 : 0) + (input.turnAxis ?? 0),
        -1,
        1,
      );
      this.yaw += yawInput * FLIGHT_LIMITS.turnRate * dt;

      const targetRoll = yawInput * 0.62;
      this.roll = THREE.MathUtils.lerp(this.roll, targetRoll, Math.min(1, dt * 6.5));

      const altInput = THREE.MathUtils.clamp(
        (input.climb ? 1 : 0) - (input.descend ? 1 : 0) + (input.altitudeAxis ?? 0),
        -1,
        1,
      );
      this.position.y = THREE.MathUtils.clamp(
        this.position.y + altInput * FLIGHT_LIMITS.climbRate * dt,
        FLIGHT_LIMITS.minAlt,
        FLIGHT_LIMITS.maxAlt,
      );
      const targetPitch = altInput * 0.22;
      this.pitch = THREE.MathUtils.lerp(this.pitch, targetPitch, Math.min(1, dt * 6.0));
    }

    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);
    this.position.x += forwardX * this.speed * dt;
    this.position.z += forwardZ * this.speed * dt;

    // Gentle soft-return boundary turn so players never lose the campus
    const pad = 40;
    if (
      this.position.x < bounds.minX - pad ||
      this.position.x > bounds.maxX + pad ||
      this.position.z < bounds.minZ - pad ||
      this.position.z > bounds.maxZ + pad
    ) {
      const cx = (bounds.minX + bounds.maxX) * 0.5;
      const cz = (bounds.minZ + bounds.maxZ) * 0.5;
      const desiredYaw = Math.atan2(-(cx - this.position.x), -(cz - this.position.z));
      let diff = desiredYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * Math.min(1, dt * 2.2);
      this.position.x = THREE.MathUtils.clamp(this.position.x, bounds.minX - 180, bounds.maxX + 180);
      this.position.z = THREE.MathUtils.clamp(this.position.z, bounds.minZ - 180, bounds.maxZ + 180);
    }

    this.applyTransform();

    // Animate afterburners & wingtip strobes
    const ratio = this.getSpeedRatio();
    const flicker = 0.92 + Math.sin(this.pulseTime * 8) * 0.06;
    for (const flame of this.afterburners) {
      flame.scale.set(0.85 + ratio * 0.4, 0.85 + ratio * 0.4, (0.55 + ratio * 1.15) * flicker);
    }
    const pulse = 1 + Math.sin(this.pulseTime * 2.4) * 0.08;
    for (const st of this.strobes) {
      st.scale.setScalar(pulse);
    }

    // Update exact ballistic CCIP prediction
    const heightAbove = Math.max(8, this.position.y - 2.6 - groundYAtReticle);
    const fallTime = Math.sqrt((2 * heightAbove) / GRAVITY);
    this.ccipPoint.set(
      this.position.x + forwardX * this.speed * fallTime,
      groundYAtReticle + 0.8,
      this.position.z + forwardZ * this.speed * fallTime,
    );

    const weapon = WEAPONS[selectedWeapon];
    this.reticleGroup.position.copy(this.ccipPoint);
    this.outerRing.scale.setScalar(getReticleRadius(weapon));
    (this.outerRing.material as THREE.MeshBasicMaterial).color.set(weapon.color);

    const linePos = this.dropLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    linePos.setXYZ(0, this.position.x, this.position.y - 1.5, this.position.z);
    linePos.setXYZ(1, this.ccipPoint.x, this.ccipPoint.y, this.ccipPoint.z);
    linePos.needsUpdate = true;
    (this.dropLine.material as THREE.LineBasicMaterial).color.set(weapon.color);
  }

  private applyTransform(): void {
    this.group.position.copy(this.position);
    this.group.rotation.order = 'YXZ';
    this.group.rotation.y = this.yaw;
    this.group.rotation.x = this.pitch;
    this.group.rotation.z = this.roll;
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public setReticleVisible(visible: boolean): void {
    this.reticleGroup.visible = visible;
    this.dropLine.visible = visible;
  }

  public getPosition(): THREE.Vector3 {
    return this.position.clone();
  }

  public getVelocity(): THREE.Vector3 {
    return new THREE.Vector3(-Math.sin(this.yaw) * this.speed, 0, -Math.cos(this.yaw) * this.speed);
  }

  public getForwardVector(): THREE.Vector3 {
    return new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  public getBombSpawnPoint(): THREE.Vector3 {
    return new THREE.Vector3(this.position.x, this.position.y - 2.6, this.position.z);
  }

  public getCcipPoint(): THREE.Vector3 {
    return this.ccipPoint.clone();
  }

  public getSpeed(): number {
    return this.speed;
  }

  public getSpeedRatio(): number {
    return (this.speed - FLIGHT_LIMITS.minSpeed) / (FLIGHT_LIMITS.maxSpeed - FLIGHT_LIMITS.minSpeed);
  }

  public getAltitude(): number {
    return this.position.y;
  }

  public getHeadingDeg(): number {
    // 0 = North (-Z), 90 = East (+X)
    let deg = THREE.MathUtils.radToDeg(-this.yaw) % 360;
    if (deg < 0) deg += 360;
    return Math.round(deg);
  }

  public getYaw(): number {
    return this.yaw;
  }

  public dispose(): void {
    for (const child of this.reticleGroup.children) {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        child.material.dispose();
      }
    }
    this.dropLine.geometry.dispose();
    (this.dropLine.material as THREE.Material).dispose();
  }
}
