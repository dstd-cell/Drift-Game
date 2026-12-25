import { CarPreset, InputState } from './types';
import { TrackEnvironment } from './TrackEnvironment';

export interface PhysicsStepResult {
  impactStrength: number; // 0 if none, >0 on guardrail collision
  impactPosX: number;
  impactPosZ: number;
  justShifted: boolean;
  shiftUp: boolean;
  onCurb: boolean;
  offTrack: boolean;
}

const GEAR_RATIOS = [0, 3.2, 2.15, 1.55, 1.22, 0.98, 0.82]; // index = gear (1..6)
const SHIFT_UP_SPEEDS = [0, 14, 24, 34, 43, 52, 999]; // m/s approx thresholds

export class VehiclePhysics {
  public x = 0;
  public z = 0;
  public yaw = 0; // radians; local forward is (+sin(yaw), 0, +cos(yaw))
  public vx = 0;
  public vz = 0;
  public yawRate = 0;
  public steerAngle = 0; // radians

  public rpm = 900;
  public readonly maxRpm = 8400;
  public gear = 1; // -1 = R, 1..6
  public shiftCooldown = 0;

  // Derived drift telemetry
  public speed = 0; // m/s signed forward-ish magnitude
  public forwardSpeed = 0;
  public lateralSpeed = 0;
  public driftAngleRad = 0;
  public driftAngleDeg = 0;
  public rearSlipIntensity = 0; // 0..1 drives smoke, skid marks, tire squeal
  public isDrifting = false;
  public wheelSpinBoost = 0;

  // Visual suspension springs
  public suspensionPitch = 0;
  public suspensionRoll = 0;
  public curbBounce = 0;
  public exhaustFlash = 0;

  // Track hints
  public lastTrackIndex = 0;
  public offTrack = false;
  public wrongWay = false;

  private prevThrottle = false;
  private rearTraction = 1.0; // 0.18 when handbrake locks rear -> smoothly recovers to 1.0
  private preset: CarPreset;

  constructor(preset: CarPreset) {
    this.preset = preset;
  }

  public setPreset(preset: CarPreset) {
    this.preset = preset;
  }

  public reset(x: number, z: number, yaw: number, trackIndex = 0) {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.vx = 0;
    this.vz = 0;
    this.yawRate = 0;
    this.steerAngle = 0;
    this.rpm = 900;
    this.gear = 1;
    this.shiftCooldown = 0;
    this.speed = 0;
    this.forwardSpeed = 0;
    this.lateralSpeed = 0;
    this.driftAngleRad = 0;
    this.driftAngleDeg = 0;
    this.rearSlipIntensity = 0;
    this.isDrifting = false;
    this.wheelSpinBoost = 0;
    this.suspensionPitch = 0;
    this.suspensionRoll = 0;
    this.curbBounce = 0;
    this.exhaustFlash = 0;
    this.lastTrackIndex = trackIndex;
    this.offTrack = false;
    this.wrongWay = false;
    this.rearTraction = 1.0;
    this.prevThrottle = false;
  }

  public step(
    dt: number,
    input: InputState,
    track: TrackEnvironment,
    steeringSensitivity: number
  ): PhysicsStepResult {
    const result: PhysicsStepResult = {
      impactStrength: 0,
      impactPosX: this.x,
      impactPosZ: this.z,
      justShifted: false,
      shiftUp: false,
      onCurb: false,
      offTrack: false,
    };

    // Local forward & right basis vectors
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    // Right vector in XZ (+Y up): forward × up = (-fz, fx)? Wait:
    // +Z forward, +Y up => left is +X, right is -X in right-handed coords!
    // Let's verify: cross((0,0,1), (0,1,0)) = (-1,0,0).
    // So +steerAngle rotates yaw LEFT (+Y CCW), so steering LEFT sets steerInput = +1!
    const rx = Math.cos(this.yaw); // local +X (left side of car when facing +Z)
    const rz = -Math.sin(this.yaw);

    // Project world velocity onto local basis
    let vForward = this.vx * fx + this.vz * fz;
    let vLeft = this.vx * rx + this.vz * rz;
    const totalSpeed = Math.hypot(vForward, vLeft);

    // Track surface query
    const trackInfo = track.closestTrackInfo(this.x, this.z, this.lastTrackIndex);
    this.lastTrackIndex = trackInfo.sampleIndex;
    this.offTrack = trackInfo.offTrack;
    result.offTrack = trackInfo.offTrack;
    result.onCurb = trackInfo.onCurb;

    // Wrong-way detection
    const headingDot = fx * trackInfo.sample.tx + fz * trackInfo.sample.tz;
    this.wrongWay = totalSpeed > 4.0 && headingDot < -0.35;

    // Steering input (+1 = left, -1 = right)
    const rawSteer = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    // Speed-sensitive max wheel lock (wider steering lock while drifting so players can counter-steer smoothly!)
    const baseMaxSteer = 0.62; // ~35 deg front lock
    const driftSteerBonus = this.isDrifting ? 0.14 : 0;
    const speedFade = Math.max(0.55, 1 - totalSpeed * 0.008);
    const maxSteer = (baseMaxSteer + driftSteerBonus) * speedFade;
    const targetSteer = rawSteer * maxSteer;
    const steerRate = rawSteer !== 0 ? 7.8 * steeringSensitivity : 9.5;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, steerRate * dt);

    // Surface grip modifier (slightly looser on grass/dirt, slightly sharper on asphalt)
    const surfaceGrip = trackInfo.offTrack ? 0.72 : trackInfo.onCurb ? 0.94 : 1.0;
    const grassDrag = trackInfo.offTrack ? 1.55 : 0;

    // Compute longitudinal drive & braking forces
    const p = this.preset;
    let longAccel = 0;
    const reverseMode = vForward < 0.8 && input.brake && !input.throttle;

    if (this.shiftCooldown > 0) this.shiftCooldown -= dt;

    if (input.throttle && this.shiftCooldown <= 0) {
      const powerBand = 0.84 + 0.24 * Math.min(1, this.rpm / 6200);
      const speedRatio = Math.max(0, vForward) / p.maxSpeed;
      const topFade = Math.max(0, 1 - speedRatio * speedRatio);
      longAccel += p.accelForce * powerBand * topFade;
      if (this.offTrack) longAccel *= 0.72;
    }

    if (input.brake) {
      if (vForward > 1.2) {
        longAccel -= 30.0 * surfaceGrip; // strong braking
      } else {
        // Reverse
        if (vForward > -14) longAccel -= 15.0;
      }
    }

    if (input.handbrake) {
      if (totalSpeed > 0.8) {
        // Rear-biased braking force: locks rear tires & scrubs forward speed progressively
        longAccel -= Math.sign(vForward) * Math.min(Math.abs(vForward) * 3.1, 16.5) * surfaceGrip;
      } else {
        // Hold cleanly stationary when handbrake is pulled at near-zero speed
        vForward *= Math.exp(-16 * dt);
        vLeft *= Math.exp(-16 * dt);
      }
    } else if (!input.throttle && !input.brake && vForward > 0.6) {
      // Natural RPM-proportional engine braking when lifting off independent GAS
      const engineBrake = 1.15 + (this.rpm / this.maxRpm) * 1.95;
      longAccel -= engineBrake;
    }

    // Apply aerodynamic drag + rolling resistance
    const drag = 0.0085 * totalSpeed * totalSpeed + 0.42 + grassDrag;
    if (totalSpeed > 0.05) {
      longAccel -= Math.sign(vForward) * drag;
    }

    vForward += longAccel * dt;
    if (!input.throttle && !input.brake && Math.abs(vForward) < (input.handbrake ? 0.55 : 0.25)) {
      vForward = 0;
    }

    // ---- Rear-Wheel-Drive Drift Dynamics with Progressive Rear Traction ----
    const steerMag = Math.abs(this.steerAngle);
    const slipSpeed = Math.abs(vLeft);
    const canSlide = totalSpeed > 4.5;
    const throttleOversteer = input.throttle && steerMag > 0.12 && totalSpeed > 6.5;
    const brakeDriftKick = input.handbrake && totalSpeed > 4.5;

    // Update rear tire traction: drops swiftly on handbrake hold, recovers progressively on release
    if (input.handbrake && canSlide) {
      this.rearTraction += (0.18 - this.rearTraction) * Math.min(1, 9.2 * dt);
    } else if (input.handbrake) {
      // Stationary handbrake holds rear locked without inducing drift momentum
      this.rearTraction = Math.min(this.rearTraction, 0.35);
    } else {
      const recoveryRate =
        this.isDrifting && input.throttle
          ? 0.42 // preserve active throttle drift smoothly after releasing handbrake
          : slipSpeed > 2.2
          ? 0.68 // allow graceful transition out of a slide off-throttle
          : 1.35; // crisp straight-line stability recovery
      this.rearTraction += (1.0 - this.rearTraction) * Math.min(1, recoveryRate * dt);
    }

    // Blend lateral grip continuously using rearTraction so releasing handbrake never snaps straight
    const baseFullGrip = 7.4 * p.gripFactor;
    const lockedRearGrip = 1.65;
    let blendedGrip = lockedRearGrip + (baseFullGrip - lockedRearGrip) * this.rearTraction;
    if (!brakeDriftKick && throttleOversteer) {
      blendedGrip = Math.min(blendedGrip, 2.65 / p.driftFactor);
    } else if (!brakeDriftKick && slipSpeed > 2.2) {
      blendedGrip = Math.min(blendedGrip, 2.95 / p.driftFactor);
    }
    const lateralGrip = totalSpeed < 1.5 ? 16.0 : blendedGrip * surfaceGrip;

    // Exponential lateral velocity decay
    vLeft *= Math.exp(-lateralGrip * dt);
    if (totalSpeed < 1.2 && !input.throttle) {
      vLeft = 0;
    }

    // Steering angular authority (turns nose smoothly & scales smoothly with forward speed)
    const dirSign = vForward >= -0.3 ? 1 : -1;
    const speedFactor = Math.min(1, totalSpeed / 7.5) * Math.max(0.46, 1 - totalSpeed * 0.006);
    let targetYawRate = (this.steerAngle * 3.15 * speedFactor) * dirSign;

    // Controlled RWD tail-out yaw kick when drifting or pulling handbrake (never when stationary)
    if (totalSpeed >= 1.5) {
      if (brakeDriftKick && rawSteer !== 0) {
        targetYawRate *= 1.52;
        // Inject smooth sideways momentum kick for responsive E-brake drift initiation
        vLeft -= rawSteer * 7.8 * dt;
      } else if (throttleOversteer && vForward > 6) {
        targetYawRate *= 1.24 * p.driftFactor;
        vLeft -= rawSteer * 3.6 * p.driftFactor * dt;
      } else if (this.rearTraction < 0.72 && rawSteer !== 0 && totalSpeed > 5.0) {
        // Carry gentle yaw momentum while rear traction is progressively recovering
        const slipCarry = (1 - this.rearTraction) * 0.65;
        targetYawRate *= 1 + slipCarry * 0.35;
      }
    }

    // Subtle self-stabilizing counter-steer damping so big 30-55° slides stay controllable!
    const currentSlipAngle = totalSpeed > 3 ? Math.atan2(vLeft, Math.max(Math.abs(vForward), 1)) : 0;
    const counterSteerAssist = -Math.sin(currentSlipAngle) * 0.65 * (input.throttle ? 1.0 : 1.4);
    targetYawRate += counterSteerAssist * (totalSpeed > 9 ? 0.55 : 0);

    // Smooth yaw inertia
    const yawResponsiveness = brakeDriftKick ? 6.2 : 5.4;
    this.yawRate += (targetYawRate - this.yawRate) * Math.min(1, yawResponsiveness * dt);
    // Clamp absurd spin rates so the player never feels helpless
    this.yawRate = Math.max(-2.75, Math.min(2.75, this.yawRate));

    this.yaw += this.yawRate * dt;

    // Recompute world velocity from rotated local velocities
    const nfx = Math.sin(this.yaw);
    const nfz = Math.cos(this.yaw);
    const nrx = Math.cos(this.yaw);
    const nrz = -Math.sin(this.yaw);

    this.vx = vForward * nfx + vLeft * nrx;
    this.vz = vForward * nfz + vLeft * nrz;

    // Integrate position
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // Resolve real track safety barrier & tire stack collisions
    const col = track.resolveBarrierCollision(this.x, this.z, 1.45, this.lastTrackIndex);
    if (col.hit) {
      this.x = col.x;
      this.z = col.z;
      const vn = this.vx * col.nx + this.vz * col.nz;
      if (vn < 0) {
        const impact = Math.abs(vn);
        // Restitution bounce + wall friction scrub
        const bounce = 0.35;
        this.vx -= (1 + bounce) * vn * col.nx;
        this.vz -= (1 + bounce) * vn * col.nz;
        // Mild tangential scrub so you can slide off barriers smoothly
        this.vx *= 0.84;
        this.vz *= 0.84;
        this.yawRate *= 0.4;
        if (impact > 1.8) {
          result.impactStrength = Math.min(1, impact / 22);
          result.impactPosX = col.x - col.nx * 1.1;
          result.impactPosZ = col.z - col.nz * 1.1;
        }
      }
    }

    // Re-evaluate final local drift metrics after any collision
    const finalForward = this.vx * nfx + this.vz * nfz;
    const finalLeft = this.vx * nrx + this.vz * nrz;
    this.forwardSpeed = finalForward;
    this.lateralSpeed = finalLeft;
    this.speed = Math.hypot(this.vx, this.vz);

    if (this.speed > 2.2) {
      this.driftAngleRad = Math.atan2(finalLeft, Math.max(Math.abs(finalForward), 0.5));
      this.driftAngleDeg = Math.abs((this.driftAngleRad * 180) / Math.PI);
    } else {
      this.driftAngleRad = 0;
      this.driftAngleDeg = 0;
    }

    this.isDrifting =
      this.speed > 5.5 &&
      (this.driftAngleDeg > 9.5 || (input.handbrake && Math.abs(finalLeft) > 1.4));

    const slipFromAngle = Math.max(0, Math.min(1, (this.driftAngleDeg - 7) / 36));
    const slipFromHandbrake = input.handbrake && this.speed > 4 ? 0.85 : 0;
    const slipFromWheelspin = input.throttle && this.speed < 12 && steerMag > 0.25 ? 0.5 : 0;
    this.rearSlipIntensity = Math.min(1, Math.max(slipFromAngle, slipFromHandbrake, slipFromWheelspin));

    // ---- Automatic 6-Speed Gearbox & Engine RPM ----
    if (reverseMode || finalForward < -1.0) {
      this.gear = -1;
      const targetRpm = 1100 + Math.min(1, Math.abs(finalForward) / 14) * 5200;
      this.rpm += (targetRpm - this.rpm) * Math.min(1, 10 * dt);
    } else {
      // Shift up / down cleanly based on speed
      if (this.gear < 1) this.gear = 1;
      const prevGear = this.gear;
      if (this.gear < 6 && finalForward > SHIFT_UP_SPEEDS[this.gear] && this.shiftCooldown <= 0) {
        this.gear++;
        this.shiftCooldown = 0.14;
        result.justShifted = true;
        result.shiftUp = true;
        this.exhaustFlash = 1.0; // exhaust flame pop on upshift!
      } else if (this.gear > 1 && finalForward < SHIFT_UP_SPEEDS[this.gear - 1] - 4.2) {
        this.gear--;
        this.shiftCooldown = 0.1;
        result.justShifted = true;
        result.shiftUp = false;
      }

      const ratio = GEAR_RATIOS[this.gear];
      const wheelRpm = Math.max(0, finalForward) * 44 * ratio;
      const driftRevBoost = (this.isDrifting && input.throttle ? 1350 : 0) + (this.rearSlipIntensity * 750);
      let targetRpm = 900 + wheelRpm + driftRevBoost;
      if (input.throttle && this.speed < 3) targetRpm += 1800;
      targetRpm = Math.min(this.maxRpm, Math.max(850, targetRpm));
      this.rpm += (targetRpm - this.rpm) * Math.min(1, (this.gear !== prevGear ? 20 : 9) * dt);
    }

    // Exhaust backfire pop on high-RPM throttle lift-off
    if (this.prevThrottle && !input.throttle && this.rpm > 5200) {
      this.exhaustFlash = Math.max(this.exhaustFlash, 0.85);
    }
    this.prevThrottle = input.throttle;
    this.exhaustFlash = Math.max(0, this.exhaustFlash - dt * 5.2);

    this.wheelSpinBoost = input.throttle ? this.rearSlipIntensity * 14 : 0;

    // Suspension pitch/roll springs for weighty cinematic car body feel
    const targetPitch = input.brake && finalForward > 2
      ? 0.042
      : input.throttle
      ? -0.028 * (1 - Math.min(1, this.speed / p.maxSpeed) * 0.5)
      : 0;
    const targetRoll = Math.max(-0.085, Math.min(0.085, -finalLeft * 0.0052 + this.yawRate * 0.018));
    this.suspensionPitch += (targetPitch - this.suspensionPitch) * Math.min(1, 9 * dt);
    this.suspensionRoll += (targetRoll - this.suspensionRoll) * Math.min(1, 10 * dt);
    this.curbBounce = result.onCurb ? Math.sin(performance.now() * 0.045) * 0.032 : 0;

    return result;
  }
}
