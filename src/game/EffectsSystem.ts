import * as THREE from 'three';

interface SmokeParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  startSize: number;
  endSize: number;
  maxOpacity: number;
  isDust: boolean;
  rot: number;
  sprite: THREE.Sprite;
}

interface SparkParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
}

export class EffectsSystem {
  public readonly group = new THREE.Group();

  // Tire smoke pool
  private smokePool: SmokeParticle[] = [];
  private smokeCursor = 0;
  private smokeEmitAccum = 0;

  // Skid marks ring buffer (2 tracks x maxSegments quads)
  private readonly maxSkidSegments: number;
  private skidPositions: Float32Array;
  private skidColors: Float32Array;
  private skidMesh: THREE.Mesh;
  private skidGeo: THREE.BufferGeometry;
  private skidCursor = 0;
  private prevRearLeft = new THREE.Vector3();
  private prevRearRight = new THREE.Vector3();
  private hasPrevSkid = false;
  private skidAlphaDecayTimer = 0;

  // Impact sparks using InstancedMesh
  private readonly maxSparks = 48;
  private sparks: SparkParticle[] = [];
  private sparkCursor = 0;
  private sparkMesh: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();

  private disposables: Array<{ dispose: () => void }> = [];

  constructor(smokeTexture: THREE.Texture, quality: 'low' | 'medium' | 'high') {
    const smokeCount = quality === 'low' ? 60 : quality === 'medium' ? 110 : 165;
    this.maxSkidSegments = quality === 'low' ? 280 : quality === 'medium' ? 460 : 680;

    // 1. Pooled tire smoke sprites
    for (let i = 0; i < smokeCount; i++) {
      const mat = new THREE.SpriteMaterial({
        map: smokeTexture,
        color: 0xf1f5f9,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      this.disposables.push(mat);
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.group.add(sprite);
      this.smokePool.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 1,
        startSize: 0.7,
        endSize: 3.4,
        maxOpacity: 0.5,
        isDust: false,
        rot: 0,
        sprite,
      });
    }

    // 2. Skid mark ring buffer geometry (6 vertices per quad = 2 triangles)
    const totalVerts = this.maxSkidSegments * 6;
    this.skidPositions = new Float32Array(totalVerts * 3);
    this.skidColors = new Float32Array(totalVerts * 4);
    this.skidGeo = new THREE.BufferGeometry();
    this.skidGeo.setAttribute('position', new THREE.BufferAttribute(this.skidPositions, 3));
    this.skidGeo.setAttribute('color', new THREE.BufferAttribute(this.skidColors, 4));
    this.skidGeo.setDrawRange(0, totalVerts);
    this.disposables.push(this.skidGeo);

    const skidMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.disposables.push(skidMat);

    this.skidMesh = new THREE.Mesh(this.skidGeo, skidMat);
    this.skidMesh.frustumCulled = false;
    this.group.add(this.skidMesh);

    // 3. Impact spark InstancedMesh
    const sparkGeo = new THREE.BoxGeometry(0.08, 0.08, 0.36);
    const sparkMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
    this.disposables.push(sparkGeo, sparkMat);
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, this.maxSparks);
    this.sparkMesh.frustumCulled = false;
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.maxSparks; i++) {
      this.sparks.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 0.35 });
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.sparkMesh);
  }

  public clearSkidMarks() {
    this.skidColors.fill(0);
    this.skidPositions.fill(0);
    this.skidGeo.attributes.color.needsUpdate = true;
    this.skidGeo.attributes.position.needsUpdate = true;
    this.hasPrevSkid = false;
  }

  public breakSkidLine() {
    this.hasPrevSkid = false;
  }

  public emitSparks(worldX: number, worldZ: number, intensity: number) {
    const count = Math.min(20, Math.max(6, Math.floor(intensity * 22)));
    for (let i = 0; i < count; i++) {
      const sp = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % this.maxSparks;
      sp.active = true;
      sp.x = worldX + (Math.random() - 0.5) * 0.4;
      sp.y = 0.55 + Math.random() * 0.4;
      sp.z = worldZ + (Math.random() - 0.5) * 0.4;
      const ang = Math.random() * Math.PI * 2;
      const spd = 4 + Math.random() * 9 * (0.4 + intensity);
      sp.vx = Math.cos(ang) * spd;
      sp.vy = 2.5 + Math.random() * 5;
      sp.vz = Math.sin(ang) * spd;
      sp.age = 0;
      sp.life = 0.24 + Math.random() * 0.22;
    }
  }

  private writeSkidQuad(
    p0x: number,
    p0z: number,
    p1x: number,
    p1z: number,
    alpha: number,
    isDirt: boolean
  ) {
    const dx = p1x - p0x;
    const dz = p1z - p0z;
    const len = Math.hypot(dx, dz);
    if (len < 0.08 || len > 4.0) return;

    const halfW = 0.19;
    const nx = (-dz / len) * halfW;
    const nz = (dx / len) * halfW;
    const y = 0.075;

    const base = this.skidCursor * 6;
    this.skidCursor = (this.skidCursor + 1) % this.maxSkidSegments;

    const setVert = (offset: number, vx: number, vz: number, a: number) => {
      const vi = (base + offset) * 3;
      this.skidPositions[vi] = vx;
      this.skidPositions[vi + 1] = y;
      this.skidPositions[vi + 2] = vz;

      const ci = (base + offset) * 4;
      if (isDirt) {
        this.skidColors[ci] = 0.26;
        this.skidColors[ci + 1] = 0.22;
        this.skidColors[ci + 2] = 0.14;
      } else {
        this.skidColors[ci] = 0.04;
        this.skidColors[ci + 1] = 0.04;
        this.skidColors[ci + 2] = 0.05;
      }
      this.skidColors[ci + 3] = a;
    };

    const ax = p0x - nx, az = p0z - nz;
    const bx = p0x + nx, bz = p0z + nz;
    const cx = p1x - nx, cz = p1z - nz;
    const dx2 = p1x + nx, dz2 = p1z + nz;

    setVert(0, ax, az, alpha);
    setVert(1, cx, cz, alpha);
    setVert(2, bx, bz, alpha);
    setVert(3, bx, bz, alpha);
    setVert(4, cx, cz, alpha);
    setVert(5, dx2, dz2, alpha);

    this.skidGeo.attributes.position.needsUpdate = true;
    this.skidGeo.attributes.color.needsUpdate = true;
  }

  private emitSmoke(
    wx: number,
    wz: number,
    carVx: number,
    carVz: number,
    slip: number,
    offTrack: boolean
  ) {
    const p = this.smokePool[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % this.smokePool.length;
    p.active = true;
    p.x = wx + (Math.random() - 0.5) * 0.28;
    p.y = 0.26 + Math.random() * 0.12;
    p.z = wz + (Math.random() - 0.5) * 0.28;
    p.vx = carVx * 0.12 + (Math.random() - 0.5) * 1.4;
    p.vy = 0.9 + Math.random() * 1.15;
    p.vz = carVz * 0.12 + (Math.random() - 0.5) * 1.4;
    p.age = 0;
    p.life = offTrack ? 0.8 + Math.random() * 0.35 : 0.95 + Math.random() * 0.55;
    p.startSize = 0.65 + slip * 0.45;
    p.endSize = 2.6 + slip * 2.1;
    p.maxOpacity = offTrack ? 0.34 : 0.28 + slip * 0.32;
    p.isDust = offTrack;
    p.rot = Math.random() * Math.PI * 2;
    p.sprite.visible = true;
    const mat = p.sprite.material as THREE.SpriteMaterial;
    mat.color.setHex(offTrack ? 0xb59b6d : 0xf1f5f9);
    mat.rotation = p.rot;
  }

  public update(
    dt: number,
    rearLeftWorld: THREE.Vector3,
    rearRightWorld: THREE.Vector3,
    carVx: number,
    carVz: number,
    speed: number,
    slipIntensity: number,
    braking: boolean,
    offTrack: boolean
  ) {
    // 1. Skid marks on asphalt when slipping or hard-braking
    const shouldSkid = speed > 3.0 && (slipIntensity > 0.18 || (braking && speed > 10));
    if (shouldSkid) {
      if (this.hasPrevSkid) {
        const alpha = Math.min(0.68, Math.max(0.18, slipIntensity * 0.72));
        this.writeSkidQuad(
          this.prevRearLeft.x,
          this.prevRearLeft.z,
          rearLeftWorld.x,
          rearLeftWorld.z,
          alpha,
          offTrack
        );
        this.writeSkidQuad(
          this.prevRearRight.x,
          this.prevRearRight.z,
          rearRightWorld.x,
          rearRightWorld.z,
          alpha,
          offTrack
        );
      }
      this.prevRearLeft.copy(rearLeftWorld);
      this.prevRearRight.copy(rearRightWorld);
      this.hasPrevSkid = true;
    } else {
      this.hasPrevSkid = false;
    }

    // Periodically fade older skid marks gently so the buffer stays crisp & temporary
    this.skidAlphaDecayTimer += dt;
    if (this.skidAlphaDecayTimer > 0.45) {
      this.skidAlphaDecayTimer = 0;
      const col = this.skidColors;
      let changed = false;
      for (let i = 3; i < col.length; i += 4) {
        if (col[i] > 0.005) {
          col[i] *= 0.965;
          changed = true;
        }
      }
      if (changed) {
        this.skidGeo.attributes.color.needsUpdate = true;
      }
    }

    // 2. Tire smoke puffs
    const shouldSmoke = speed > 2.5 && (slipIntensity > 0.16 || (offTrack && speed > 6));
    if (shouldSmoke) {
      const rate = offTrack ? 26 : 18 + slipIntensity * 34;
      this.smokeEmitAccum += dt * rate;
      while (this.smokeEmitAccum >= 1) {
        this.smokeEmitAccum -= 1;
        this.emitSmoke(rearLeftWorld.x, rearLeftWorld.z, carVx, carVz, slipIntensity, offTrack);
        this.emitSmoke(rearRightWorld.x, rearRightWorld.z, carVx, carVz, slipIntensity, offTrack);
      }
    }

    // Animate active smoke particles
    for (let i = 0; i < this.smokePool.length; i++) {
      const p = this.smokePool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      const t = p.age / p.life;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= 0.96;
      p.vz *= 0.96;
      p.sprite.position.set(p.x, p.y, p.z);
      const size = p.startSize + (p.endSize - p.startSize) * Math.sqrt(t);
      p.sprite.scale.set(size, size, 1);
      const fadeIn = Math.min(1, t * 5);
      const fadeOut = 1 - t * t;
      (p.sprite.material as THREE.SpriteMaterial).opacity = p.maxOpacity * fadeIn * fadeOut;
    }

    // Animate impact sparks
    let sparksDirty = false;
    for (let i = 0; i < this.maxSparks; i++) {
      const sp = this.sparks[i];
      if (!sp.active) continue;
      sparksDirty = true;
      sp.age += dt;
      if (sp.age >= sp.life) {
        sp.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      sp.vy -= 14 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.z += sp.vz * dt;
      if (sp.y < 0.08) {
        sp.y = 0.08;
        sp.vy *= -0.35;
      }
      this.dummy.position.set(sp.x, sp.y, sp.z);
      this.dummy.rotation.set(0, Math.atan2(sp.vx, sp.vz), 0);
      const s = 1 - sp.age / sp.life;
      this.dummy.scale.set(s, s, s * 1.4);
      this.dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (sparksDirty) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose() {
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
