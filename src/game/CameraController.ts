import * as THREE from 'three';
import { CameraMode } from './types';

export class CameraController {
  public mode: CameraMode = 'chase';
  private shakeIntensity = 0;
  private titleTime = 0;
  private desiredPos = new THREE.Vector3();
  private desiredTarget = new THREE.Vector3();
  private currentTarget = new THREE.Vector3();
  private currentFov = 62;
  private smoothedYaw = 0;
  private initialized = false;

  // Free-Look Orbit camera state
  private orbitAzimuth = Math.PI; // radians around car (+Y up); 0 looks from +Z toward origin
  private orbitPitch = 0.36; // radians above horizon
  private orbitDistance = 8.2; // meters from car target
  private readonly minOrbitPitch = 0.08;
  private readonly maxOrbitPitch = 1.25;
  private readonly minOrbitDist = 4.0;
  private readonly maxOrbitDist = 18.0;
  private readonly defaultOrbitPitch = 0.36;
  private readonly defaultOrbitDist = 8.2;
  private readonly minCameraY = 0.65;

  public cycleMode(carYaw?: number): CameraMode {
    if (this.mode === 'chase') {
      this.mode = 'orbit';
      this.orbitAzimuth = (this.initialized ? this.smoothedYaw : carYaw ?? 0) + Math.PI;
      this.orbitPitch = this.defaultOrbitPitch;
      this.orbitDistance = this.defaultOrbitDist;
    } else {
      this.mode = 'chase';
    }
    return this.mode;
  }

  public orbitDrag(deltaYawRad: number, deltaPitchRad: number) {
    if (this.mode !== 'orbit') return;
    this.orbitAzimuth -= deltaYawRad;
    this.orbitPitch = THREE.MathUtils.clamp(
      this.orbitPitch + deltaPitchRad,
      this.minOrbitPitch,
      this.maxOrbitPitch
    );
  }

  public orbitZoom(deltaDist: number) {
    if (this.mode !== 'orbit') return;
    this.orbitDistance = THREE.MathUtils.clamp(
      this.orbitDistance + deltaDist,
      this.minOrbitDist,
      this.maxOrbitDist
    );
  }

  public resetOrbit(carYaw: number) {
    this.orbitAzimuth = carYaw + Math.PI;
    this.orbitPitch = this.defaultOrbitPitch;
    this.orbitDistance = this.defaultOrbitDist;
  }

  public addShake(amount: number) {
    this.shakeIntensity = Math.min(0.95, Math.max(this.shakeIntensity, amount));
  }

  public resetToCar(camera: THREE.PerspectiveCamera, carX: number, carZ: number, carYaw: number) {
    this.smoothedYaw = carYaw;
    this.resetOrbit(carYaw);
    const fx = Math.sin(carYaw);
    const fz = Math.cos(carYaw);
    if (this.mode === 'orbit') {
      const cosP = Math.cos(this.orbitPitch);
      camera.position.set(
        carX + Math.sin(this.orbitAzimuth) * cosP * this.orbitDistance,
        Math.max(this.minCameraY, 0.95 + Math.sin(this.orbitPitch) * this.orbitDistance),
        carZ + Math.cos(this.orbitAzimuth) * cosP * this.orbitDistance
      );
      this.currentTarget.set(carX, 0.95, carZ);
    } else {
      camera.position.set(carX - fx * 7.8, 3.3, carZ - fz * 7.8);
      this.currentTarget.set(carX + fx * 3.0, 1.1, carZ + fz * 3.0);
    }
    camera.lookAt(this.currentTarget);
    this.initialized = true;
  }

  public updateTitleCamera(camera: THREE.PerspectiveCamera, dt: number, carX: number, carZ: number) {
    this.titleTime += dt;
    // Slow sweeping panoramic orbit showcasing the full Start/Finish straight, Grandstand,
    // circuit layout, and parked drift car!
    const t = this.titleTime * 0.16;
    const phase = Math.sin(t) * 0.5 + 0.5;
    // Blend smoothly between close heroic rear-3/4 view and sweeping elevated circuit overview
    const elev = 12 + phase * 34;
    const dist = 24 + phase * 58;
    const angle = Math.PI * 0.72 + Math.sin(t * 0.65) * 0.55;

    this.desiredPos.set(
      carX + Math.sin(angle) * dist,
      elev,
      carZ + Math.cos(angle) * dist
    );
    this.desiredTarget.set(
      THREE.MathUtils.lerp(carX + 6, 0, phase * 0.68),
      1.0,
      THREE.MathUtils.lerp(carZ, -14, phase * 0.65)
    );

    if (!this.initialized) {
      camera.position.copy(this.desiredPos);
      this.currentTarget.copy(this.desiredTarget);
      this.initialized = true;
    } else {
      const k = 1 - Math.exp(-1.8 * dt);
      camera.position.lerp(this.desiredPos, k);
      this.currentTarget.lerp(this.desiredTarget, k);
    }

    camera.fov = THREE.MathUtils.damp(camera.fov, 54, 4, dt);
    camera.updateProjectionMatrix();
    camera.lookAt(this.currentTarget);
  }

  public updateDriving(
    camera: THREE.PerspectiveCamera,
    dt: number,
    carX: number,
    carZ: number,
    carYaw: number,
    vx: number,
    vz: number,
    speedMs: number,
    driftAngleRad: number,
    curbShake: boolean
  ) {
    // Wrap angular difference so camera never spins 360° around atan2 seam
    const wrapDiff = (target: number, current: number) => {
      let d = target - current;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return d;
    };

    // Blend velocity heading slightly into car yaw so chase camera frames corners during a slide
    let aimYaw = carYaw;
    if (speedMs > 5) {
      const velYaw = Math.atan2(vx, vz);
      const forwardDot = Math.sin(carYaw) * (vx / speedMs) + Math.cos(carYaw) * (vz / speedMs);
      if (forwardDot > 0.1) {
        const diff = wrapDiff(velYaw, carYaw);
        aimYaw = carYaw + diff * 0.38;
      }
    }

    this.smoothedYaw += wrapDiff(aimYaw, this.smoothedYaw) * (1 - Math.exp(-6.2 * dt));

    const fx = Math.sin(this.smoothedYaw);
    const fz = Math.cos(this.smoothedYaw);
    const speedRatio = Math.min(1, speedMs / 52);

    if (this.mode === 'chase') {
      const dist = 7.4 + speedRatio * 2.1;
      const height = 3.0 + speedRatio * 0.55;
      this.desiredPos.set(carX - fx * dist, Math.max(this.minCameraY, height), carZ - fz * dist);
      this.desiredTarget.set(carX + fx * 3.8, 1.15, carZ + fz * 3.8);
      const targetFov = 62 + speedRatio * 14 + Math.min(4, Math.abs(driftAngleRad) * 6);
      this.currentFov = THREE.MathUtils.damp(this.currentFov, targetFov, 5, dt);
    } else {
      // Free-Look Orbit camera: vehicle stays centered as the orbit target
      const cosP = Math.cos(this.orbitPitch);
      const sinP = Math.sin(this.orbitPitch);
      const offsetX = Math.sin(this.orbitAzimuth) * cosP * this.orbitDistance;
      const offsetY = sinP * this.orbitDistance;
      const offsetZ = Math.cos(this.orbitAzimuth) * cosP * this.orbitDistance;
      const targetY = 0.95;
      this.desiredTarget.set(carX, targetY, carZ);
      this.desiredPos.set(
        carX + offsetX,
        Math.max(this.minCameraY, targetY + offsetY),
        carZ + offsetZ
      );
      this.currentFov = THREE.MathUtils.damp(this.currentFov, 58, 6, dt);
    }

    const posLambda = this.mode === 'orbit' ? 11.5 : 9.5;
    camera.position.x = THREE.MathUtils.damp(camera.position.x, this.desiredPos.x, posLambda, dt);
    camera.position.y = Math.max(
      this.minCameraY,
      THREE.MathUtils.damp(camera.position.y, this.desiredPos.y, posLambda, dt)
    );
    camera.position.z = THREE.MathUtils.damp(camera.position.z, this.desiredPos.z, posLambda, dt);

    const lookLambda = this.mode === 'orbit' ? 14 : 12;
    this.currentTarget.x = THREE.MathUtils.damp(this.currentTarget.x, this.desiredTarget.x, lookLambda, dt);
    this.currentTarget.y = THREE.MathUtils.damp(this.currentTarget.y, this.desiredTarget.y, lookLambda, dt);
    this.currentTarget.z = THREE.MathUtils.damp(this.currentTarget.z, this.desiredTarget.z, lookLambda, dt);

    // Subtle decaying impact shake + light curb vibration
    if (curbShake && speedMs > 5) {
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.08);
    }
    let sx = 0, sy = 0;
    if (this.shakeIntensity > 0.005) {
      sx = (Math.random() - 0.5) * this.shakeIntensity * 0.55;
      sy = (Math.random() - 0.5) * this.shakeIntensity * 0.35;
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.8);
    }

    camera.fov = this.currentFov;
    camera.updateProjectionMatrix();
    camera.lookAt(this.currentTarget.x + sx, this.currentTarget.y + sy, this.currentTarget.z);
  }
}
