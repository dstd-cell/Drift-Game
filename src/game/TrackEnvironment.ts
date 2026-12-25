import * as THREE from 'three';
import { ProceduralTextures } from './textures';
import { TrackMinimapData } from './types';

export interface TrackSample {
  x: number;
  z: number;
  tx: number; // unit tangent X (forward)
  tz: number; // unit tangent Z (forward)
  nx: number; // unit normal X (pointing RIGHT of travel direction)
  nz: number; // unit normal Z
  s: number; // cumulative arc length (m)
  curvature: number; // signed curvature (+ = right turn, - = left turn)
}

export interface ClosestTrackInfo {
  sampleIndex: number;
  sample: TrackSample;
  lateral: number; // signed distance along normal (+ right, - left)
  absDist: number;
  onAsphalt: boolean;
  onCurb: boolean;
  offTrack: boolean;
  s: number;
  progress: number; // 0..1 around loop
}

export interface BarrierCollider {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  nx: number; // inward normal pointing toward playable area
  nz: number;
  halfThickness: number;
}

export interface TrackBoundaryZone {
  centerX: number;
  centerZ: number;
  leftRoadX: number;
  leftRoadZ: number;
  rightRoadX: number;
  rightRoadZ: number;
  leftCurbX: number;
  leftCurbZ: number;
  rightCurbX: number;
  rightCurbZ: number;
  leftBarrierX: number;
  leftBarrierZ: number;
  rightBarrierX: number;
  rightBarrierZ: number;
}

export const TRACK_HALF_WIDTH = 6.2; // 12.4m wide clear drivable asphalt
export const CURB_WIDTH = 1.1; // red/white curb outer edge at 7.3m
export const RUNOFF_WIDTH = 3.3; // safety clearance zone before guardrails
export const SHOULDER_OUTER_OFFSET = TRACK_HALF_WIDTH + CURB_WIDTH + 1.4; // 8.7m
export const TIRE_CENTER_OFFSET = TRACK_HALF_WIDTH + CURB_WIDTH + 2.15; // 9.45m (outer edge of curb + safety margin)
export const BARRIER_OFFSET = TRACK_HALF_WIDTH + CURB_WIDTH + RUNOFF_WIDTH; // 10.6m
export const BARRIER_HALF_THICKNESS = 0.24;
export const TIRE_OUTER_RADIUS = 0.67; // matches TorusGeometry(0.46, 0.21)

// Exact facility AABBs (world XZ) to keep barriers, tires, signs, poles, and trees out of buildings
const GRANDSTAND_BOUNDS = { minX: -45, maxX: 41, minZ: -124, maxZ: -95.5 };
const PADDOCK_BOUNDS = { minX: -88, maxX: 25, minZ: 90.5, maxZ: 127 };

// Control points traced clockwise directly from the Drift Racing Circuit Map reference:
// North Main Straight (W->E, Start/Finish) -> NE Hairpin -> East S-Curve ->
// SE Sweeping Bowl -> South Pit/Garage Straight -> SW Hairpin ->
// Inner-West Drift Straight -> Center Diagonal S-Bend -> NW Hairpin back to North Straight.
const RAW_CONTROL_POINTS: Array<[number, number]> = [
  [-120, -90], // Exit NW corner onto Main Straight
  [-52, -90],  // North Main Straight west
  [18, -90],   // Start / Finish straight (right of center)
  [84, -90],   // North Main Straight east braking zone
  [132, -76],  // NE Hairpin entry
  [140, -44],  // NE Hairpin outer apex
  [110, -25],  // NE Hairpin exit heading West
  [66, -24],   // East Upper S-Curve inner bend
  [54, 4],     // East S-Curve switchback
  [92, 20],    // East S-Curve exit heading SE
  [142, 34],   // SE Sweeper entry
  [162, 74],   // SE Sweeper outer apex
  [124, 98],   // SE Sweeper exit heading West
  [58, 92],    // South-East connector
  [-6, 86],    // South Pit/Garage Straight east
  [-82, 86],   // South Pit/Garage Straight west
  [-138, 76],  // SW Hairpin entry
  [-154, 44],  // SW Hairpin outer apex
  [-118, 25],  // SW Hairpin exit heading East
  [-46, 26],   // Inner-West drift straight
  [4, 4],      // Center technical corner
  [-30, -30],  // Diagonal S-bend back NW
  [-92, -28],  // NW Inner S-curve
  [-138, -42], // Far-West connector heading North
  [-148, -72], // NW Final corner entry
];

function createParkedCar(bodyColor: string, accentColor: string): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: bodyColor,
    roughness: 0.3,
    metalness: 0.6,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    roughness: 0.12,
    metalness: 0.9,
  });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.92, metalness: 0.05 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xd4d4d8, roughness: 0.25, metalness: 0.85 });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.56, 4.3), bodyMat);
  chassis.position.y = 0.55;
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  g.add(chassis);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.48, 2.05), glassMat);
  cabin.position.set(0, 1.0, -0.18);
  cabin.castShadow = true;
  g.add(cabin);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.08, 1.45), bodyMat);
  roof.position.set(0, 1.25, -0.2);
  g.add(roof);

  const wing = new THREE.Mesh(
    new THREE.BoxGeometry(1.66, 0.06, 0.28),
    new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.4, metalness: 0.4 })
  );
  wing.position.set(0, 0.98, -1.98);
  g.add(wing);

  const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.24, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.26, 8);
  rimGeo.rotateZ(Math.PI / 2);
  const offsets: Array<[number, number]> = [
    [-0.86, 1.32],
    [0.86, 1.32],
    [-0.86, -1.32],
    [0.86, -1.32],
  ];
  for (const [ox, oz] of offsets) {
    const w = new THREE.Mesh(wheelGeo, tireMat);
    w.position.set(ox, 0.32, oz);
    g.add(w);
    const r = new THREE.Mesh(rimGeo, rimMat);
    r.position.set(ox, 0.32, oz);
    g.add(r);
  }
  return g;
}

export class TrackEnvironment {
  public readonly group = new THREE.Group();
  public readonly curve: THREE.CatmullRomCurve3;
  public readonly samples: TrackSample[] = [];
  public readonly totalLength: number;
  public readonly startFinishIndex: number;
  public readonly checkpointIndices: number[] = [];
  public readonly minimapData: TrackMinimapData;

  private readonly barrierColliders: BarrierCollider[] = [];
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly challengeMarkersGroup = new THREE.Group();

  // Track spatial bounds for minimap & tree exclusion
  public readonly bounds = { minX: -200, maxX: 200, minZ: -150, maxZ: 150 };

  // Precomputed fast coarse distance lookup grid
  private readonly sampleCount = 460;

  // Exact tire barrier circle colliders matching visual torus radius
  private readonly tireWallCircles: Array<{ x: number; z: number; r: number }> = [];

  constructor(textures: ProceduralTextures, enableShadows: boolean) {
    // Scale slightly so exact track length lands right around 1.24 km
    const scale = 0.92;
    const pts = RAW_CONTROL_POINTS.map(([x, z]) => new THREE.Vector3(x * scale, 0, z * scale));
    this.curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.45);
    this.totalLength = this.curve.getLength();

    // Pre-sample the closed spline uniformly by arc length
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < this.sampleCount; i++) {
      const u = i / this.sampleCount;
      const p = this.curve.getPointAt(u);
      const t = this.curve.getTangentAt(u);
      const len = Math.hypot(t.x, t.z) || 1;
      const tx = t.x / len;
      const tz = t.z / len;
      // Right-hand normal when travelling along (tx, tz) in XZ plane (+Y up)
      // forward × up = (tx, 0, tz) × (0, 1, 0) = (-tz, 0, tx)
      const nx = -tz;
      const nz = tx;

      this.samples.push({
        x: p.x,
        z: p.z,
        tx,
        tz,
        nx,
        nz,
        s: u * this.totalLength,
        curvature: 0,
      });

      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }

    this.bounds = {
      minX: minX - 28,
      maxX: maxX + 28,
      minZ: minZ - 28,
      maxZ: maxZ + 28,
    };

    // Compute signed curvature (+ = right turn, - = left turn)
    for (let i = 0; i < this.sampleCount; i++) {
      const prev = this.samples[(i - 2 + this.sampleCount) % this.sampleCount];
      const next = this.samples[(i + 2) % this.sampleCount];
      const ds = (4 / this.sampleCount) * this.totalLength;
      const cross = prev.tx * next.tz - prev.tz * next.tx;
      const dot = prev.tx * next.tx + prev.tz * next.tz;
      const dTheta = Math.atan2(cross, dot);
      this.samples[i].curvature = dTheta / ds;
    }

    // Locate Start/Finish closest to the right-of-center North Straight (x≈16, z≈-82.8)
    let bestSF = 0;
    let bestSFDist = Infinity;
    for (let i = 0; i < this.sampleCount; i++) {
      const sp = this.samples[i];
      if (sp.z < -60) {
        const d = Math.hypot(sp.x - 16, sp.z - -82.8);
        if (d < bestSFDist) {
          bestSFDist = d;
          bestSF = i;
        }
      }
    }
    this.startFinishIndex = bestSF;

    // 4 evenly spaced checkpoints around the lap (offset from Start/Finish)
    for (let k = 1; k <= 4; k++) {
      const idx = (this.startFinishIndex + Math.floor((k * this.sampleCount) / 5)) % this.sampleCount;
      this.checkpointIndices.push(idx);
    }

    // Build minimap normalized points (aspect-preserved inside 0..100 box)
    const spanX = this.bounds.maxX - this.bounds.minX;
    const spanZ = this.bounds.maxZ - this.bounds.minZ;
    const maxSpan = Math.max(spanX, spanZ);
    const padX = (maxSpan - spanX) * 0.5;
    const padZ = (maxSpan - spanZ) * 0.5;
    const toNorm = (x: number, z: number) => ({
      x: 6 + ((x - this.bounds.minX + padX) / maxSpan) * 88,
      y: 6 + ((z - this.bounds.minZ + padZ) / maxSpan) * 88,
    });

    const minimapPoints = [];
    for (let i = 0; i < this.sampleCount; i += 4) {
      minimapPoints.push(toNorm(this.samples[i].x, this.samples[i].z));
    }
    this.minimapData = {
      points: minimapPoints,
      startPoint: toNorm(this.samples[bestSF].x, this.samples[bestSF].z),
      bounds: this.bounds,
    };

    // Build entire 3D world using unified ground elevation & boundary system
    this.buildTerrain(textures);
    this.buildTrackRibbon(textures, enableShadows);
    this.buildCurbs(textures);
    this.buildStartFinishGantry(textures, enableShadows);
    this.buildRoadMarkings(textures);
    this.buildHatchedAprons(textures);
    this.buildSafetyBarriersAndTires(textures, enableShadows);
    this.buildGrandstand(textures, enableShadows);
    this.buildPitAndPaddock(textures, enableShadows);
    this.buildTracksideBanners(textures, enableShadows);
    this.buildLightPoles(enableShadows);
    this.buildChallengeMarkers();
    this.buildTreesAndHorizonHills(enableShadows);
  }

  /**
   * Returns exact ground surface elevation at world (x, z) so every prop sits flush with zero floating/sinking.
   */
  public getGroundHeightAt(x: number, z: number): number {
    if (
      x >= GRANDSTAND_BOUNDS.minX + 2 &&
      x <= GRANDSTAND_BOUNDS.maxX - 2 &&
      z >= GRANDSTAND_BOUNDS.minZ + 2 &&
      z <= GRANDSTAND_BOUNDS.maxZ + 0.5
    ) {
      return 0.14; // Grandstand concrete apron
    }
    if (
      x >= PADDOCK_BOUNDS.minX + 2 &&
      x <= PADDOCK_BOUNDS.maxX - 2 &&
      z >= PADDOCK_BOUNDS.minZ + 0.5 &&
      z <= PADDOCK_BOUNDS.maxZ - 2
    ) {
      return 0.12; // Pit & Paddock concrete apron
    }
    return 0; // Main flat grass park terrain
  }

  /**
   * Computes exact left/right road, curb, and barrier boundaries at any track sample index.
   */
  public getBoundariesAt(index: number): TrackBoundaryZone {
    const s = this.getSampleAtIndex(index);
    const curbOuter = TRACK_HALF_WIDTH + CURB_WIDTH;
    return {
      centerX: s.x,
      centerZ: s.z,
      leftRoadX: s.x - s.nx * TRACK_HALF_WIDTH,
      leftRoadZ: s.z - s.nz * TRACK_HALF_WIDTH,
      rightRoadX: s.x + s.nx * TRACK_HALF_WIDTH,
      rightRoadZ: s.z + s.nz * TRACK_HALF_WIDTH,
      leftCurbX: s.x - s.nx * curbOuter,
      leftCurbZ: s.z - s.nz * curbOuter,
      rightCurbX: s.x + s.nx * curbOuter,
      rightCurbZ: s.z + s.nz * curbOuter,
      leftBarrierX: s.x - s.nx * BARRIER_OFFSET,
      leftBarrierZ: s.z - s.nz * BARRIER_OFFSET,
      rightBarrierX: s.x + s.nx * BARRIER_OFFSET,
      rightBarrierZ: s.z + s.nz * BARRIER_OFFSET,
    };
  }

  /**
   * Strict clearance check against EVERY point on the track centerline spline.
   */
  private isClearOfTrack(x: number, z: number, minDistFromCenter: number): boolean {
    const minDistSq = minDistFromCenter * minDistFromCenter;
    for (let i = 0; i < this.sampleCount; i++) {
      const s = this.samples[i];
      const dx = x - s.x;
      const dz = z - s.z;
      if (dx * dx + dz * dz < minDistSq) return false;
    }
    return true;
  }

  private isInsideFacility(x: number, z: number, pad = 0): boolean {
    const inStand =
      x >= GRANDSTAND_BOUNDS.minX - pad &&
      x <= GRANDSTAND_BOUNDS.maxX + pad &&
      z >= GRANDSTAND_BOUNDS.minZ - pad &&
      z <= GRANDSTAND_BOUNDS.maxZ + pad;
    const inPaddock =
      x >= PADDOCK_BOUNDS.minX - pad &&
      x <= PADDOCK_BOUNDS.maxX + pad &&
      z >= PADDOCK_BOUNDS.minZ - pad &&
      z <= PADDOCK_BOUNDS.maxZ + pad;
    return inStand || inPaddock;
  }

  public setChallengeMarkersVisible(visible: boolean) {
    this.challengeMarkersGroup.visible = visible;
  }

  public toMinimapCoord(x: number, z: number): { x: number; y: number } {
    const spanX = this.bounds.maxX - this.bounds.minX;
    const spanZ = this.bounds.maxZ - this.bounds.minZ;
    const maxSpan = Math.max(spanX, spanZ);
    const padX = (maxSpan - spanX) * 0.5;
    const padZ = (maxSpan - spanZ) * 0.5;
    return {
      x: 6 + ((x - this.bounds.minX + padX) / maxSpan) * 88,
      y: 6 + ((z - this.bounds.minZ + padZ) / maxSpan) * 88,
    };
  }

  public getSpawnTransform(): { x: number; z: number; yaw: number } {
    const idx = (this.startFinishIndex - 4 + this.sampleCount) % this.sampleCount;
    const s = this.samples[idx];
    const yaw = Math.atan2(s.tx, s.tz);
    return { x: s.x, z: s.z, yaw };
  }

  public getSampleAtIndex(index: number): TrackSample {
    const wrapped = ((index % this.sampleCount) + this.sampleCount) % this.sampleCount;
    return this.samples[wrapped];
  }

  public getSampleCount(): number {
    return this.sampleCount;
  }

  public closestTrackInfo(x: number, z: number, hintIndex?: number): ClosestTrackInfo {
    let bestIdx = 0;
    let bestDistSq = Infinity;

    if (hintIndex !== undefined && hintIndex >= 0 && hintIndex < this.sampleCount) {
      const window = 34;
      for (let d = -window; d <= window; d++) {
        const i = (hintIndex + d + this.sampleCount) % this.sampleCount;
        const s = this.samples[i];
        const dx = x - s.x;
        const dz = z - s.z;
        const distSq = dx * dx + dz * dz;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          bestIdx = i;
        }
      }
      if (bestDistSq > 40 * 40) {
        for (let i = 0; i < this.sampleCount; i++) {
          const s = this.samples[i];
          const dx = x - s.x;
          const dz = z - s.z;
          const distSq = dx * dx + dz * dz;
          if (distSq < bestDistSq) {
            bestDistSq = distSq;
            bestIdx = i;
          }
        }
      }
    } else {
      for (let i = 0; i < this.sampleCount; i++) {
        const s = this.samples[i];
        const dx = x - s.x;
        const dz = z - s.z;
        const distSq = dx * dx + dz * dz;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          bestIdx = i;
        }
      }
    }

    const s = this.samples[bestIdx];
    const dx = x - s.x;
    const dz = z - s.z;
    const lateral = dx * s.nx + dz * s.nz;
    const absDist = Math.abs(lateral);
    const onAsphalt = absDist <= TRACK_HALF_WIDTH;
    const onCurb = absDist > TRACK_HALF_WIDTH && absDist <= TRACK_HALF_WIDTH + CURB_WIDTH;
    const offTrack = absDist > TRACK_HALF_WIDTH + CURB_WIDTH;

    const rel = (bestIdx - this.startFinishIndex + this.sampleCount) % this.sampleCount;
    const progress = rel / this.sampleCount;

    return {
      sampleIndex: bestIdx,
      sample: s,
      lateral,
      absDist,
      onAsphalt,
      onCurb,
      offTrack,
      s: s.s,
      progress,
    };
  }

  /**
   * Resolves hard collision strictly matched 1:1 to visible guardrails, facility walls, and tire stacks.
   * Never creates invisible walls inside the drivable road.
   */
  public resolveBarrierCollision(
    x: number,
    z: number,
    radius: number,
    hintIndex?: number
  ): { x: number; z: number; nx: number; nz: number; hit: boolean } {
    let px = x;
    let pz = z;
    let hit = false;
    let outNx = 0;
    let outNz = 0;

    // 1. World perimeter boundary clamp
    const maxWorldX = 225;
    const maxWorldZ = 160;
    if (px < -maxWorldX + radius) {
      px = -maxWorldX + radius;
      outNx = 1;
      outNz = 0;
      hit = true;
    } else if (px > maxWorldX - radius) {
      px = maxWorldX - radius;
      outNx = -1;
      outNz = 0;
      hit = true;
    }
    if (pz < -maxWorldZ + radius) {
      pz = -maxWorldZ + radius;
      outNx = 0;
      outNz = 1;
      hit = true;
    } else if (pz > maxWorldZ - radius) {
      pz = maxWorldZ - radius;
      outNx = 0;
      outNz = -1;
      hit = true;
    }

    // 2. Skip barrier checks entirely when safely on asphalt (guarantees unobstructed racing line!)
    const closest = this.closestTrackInfo(px, pz, hintIndex);
    if (closest.absDist + radius <= TRACK_HALF_WIDTH + CURB_WIDTH + 0.4) {
      return { x: px, z: pz, nx: outNx, nz: outNz, hit };
    }

    // 3. Tire stack circle colliders (exact outer tire radius)
    for (let i = 0; i < this.tireWallCircles.length; i++) {
      const c = this.tireWallCircles[i];
      const dx = px - c.x;
      const dz = pz - c.z;
      const minD = c.r + radius;
      const dSq = dx * dx + dz * dz;
      if (dSq < minD * minD && dSq > 0.0001) {
        const d = Math.sqrt(dSq);
        const nx = dx / d;
        const nz = dz / d;
        px = c.x + nx * minD;
        pz = c.z + nz * minD;
        outNx = nx;
        outNz = nz;
        hit = true;
      }
    }

    // 4. Guardrail & concrete wall segment colliders (exact physical segment distance)
    for (let i = 0; i < this.barrierColliders.length; i++) {
      const b = this.barrierColliders[i];
      const abx = b.bx - b.ax;
      const abz = b.bz - b.az;
      const lenSq = abx * abx + abz * abz;
      if (lenSq < 0.001) continue;
      let t = ((px - b.ax) * abx + (pz - b.az) * abz) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const cx = b.ax + abx * t;
      const cz = b.az + abz * t;
      const dx = px - cx;
      const dz = pz - cz;
      const dSq = dx * dx + dz * dz;
      const contactDist = radius + b.halfThickness;
      if (dSq < contactDist * contactDist) {
        const dist = Math.sqrt(dSq) || 0.001;
        const sideDot = dx * b.nx + dz * b.nz;
        // Push outward along visible face normal when hitting face, or radial normal at endpoints
        const pushNx = sideDot >= -0.05 && t > 0 && t < 1 ? b.nx : dx / dist;
        const pushNz = sideDot >= -0.05 && t > 0 && t < 1 ? b.nz : dz / dist;
        const overlap = contactDist - dist;
        px += pushNx * overlap;
        pz += pushNz * overlap;
        outNx = pushNx;
        outNz = pushNz;
        hit = true;
      }
    }

    return { x: px, z: pz, nx: outNx, nz: outNz, hit };
  }

  private trackDisposable<T extends { dispose: () => void }>(d: T): T {
    this.disposables.push(d);
    return d;
  }

  private buildTerrain(textures: ProceduralTextures) {
    // Main flat playable racing park ground (1000m x 800m so never clipped at horizon)
    const groundGeo = this.trackDisposable(new THREE.PlaneGeometry(1100, 900, 1, 1));
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        map: textures.grassColor,
        roughness: 0.94,
        metalness: 0.0,
      })
    );
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.position.y = 0;
    ground.receiveShadow = true;
    this.group.add(ground);

    // Subtle sandy/gravel runoff base beneath the entire track perimeter so curbs blend naturally
    const shoulderGeo = this.buildRibbonGeometry(TRACK_HALF_WIDTH + CURB_WIDTH + 1.4, 0.015, 0.05);
    const shoulderMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: 0x6b675b,
        roughness: 0.96,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: 1,
      })
    );
    const shoulder = new THREE.Mesh(shoulderGeo, shoulderMat);
    shoulder.receiveShadow = true;
    this.group.add(shoulder);
  }

  private buildRibbonGeometry(halfWidth: number, yOffset: number, uvVScale: number): THREE.BufferGeometry {
    const N = this.sampleCount;
    const positions = new Float32Array((N + 1) * 2 * 3);
    const uvs = new Float32Array((N + 1) * 2 * 2);
    const indices: number[] = [];

    for (let i = 0; i <= N; i++) {
      const s = this.samples[i % N];
      const lx = s.x - s.nx * halfWidth;
      const lz = s.z - s.nz * halfWidth;
      const rx = s.x + s.nx * halfWidth;
      const rz = s.z + s.nz * halfWidth;

      const vBase = i * 2;
      positions[vBase * 3] = lx;
      positions[vBase * 3 + 1] = yOffset;
      positions[vBase * 3 + 2] = lz;

      positions[(vBase + 1) * 3] = rx;
      positions[(vBase + 1) * 3 + 1] = yOffset;
      positions[(vBase + 1) * 3 + 2] = rz;

      const distV = (i === N ? this.totalLength : s.s) * uvVScale;
      uvs[vBase * 2] = 0;
      uvs[vBase * 2 + 1] = distV;
      uvs[(vBase + 1) * 2] = 1;
      uvs[(vBase + 1) * 2 + 1] = distV;

      if (i < N) {
        const a = vBase;
        const b = vBase + 1;
        const c = vBase + 2;
        const d = vBase + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return this.trackDisposable(geo);
  }

  private buildTrackRibbon(textures: ProceduralTextures, _enableShadows: boolean) {
    const roadGeo = this.buildRibbonGeometry(TRACK_HALF_WIDTH, 0.04, 0.065);
    const roadMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        map: textures.asphaltColor,
        roughnessMap: textures.asphaltRoughness,
        roughness: 0.88,
        metalness: 0.04,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.receiveShadow = true;
    this.group.add(road);
  }

  private buildCurbs(textures: ProceduralTextures) {
    const curbMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        map: textures.curbColor,
        roughness: 0.78,
        metalness: 0.02,
      })
    );

    const buildEdgeStrip = (side: -1 | 1, curvatureMin: number, onlyWhenCurving: boolean) => {
      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      let segStart = 0;

      const N = this.sampleCount;
      for (let i = 0; i < N; i++) {
        const s = this.samples[i];
        const next = this.samples[(i + 1) % N];
        const isCurve = Math.abs(s.curvature) >= curvatureMin || Math.abs(next.curvature) >= curvatureMin;
        if (onlyWhenCurving && !isCurve) continue;

        const innerW = TRACK_HALF_WIDTH - 0.1;
        const outerW = TRACK_HALF_WIDTH + CURB_WIDTH;
        const hInner = 0.065;
        const hOuter = 0.14;

        const i0x = s.x + s.nx * side * innerW;
        const i0z = s.z + s.nz * side * innerW;
        const o0x = s.x + s.nx * side * outerW;
        const o0z = s.z + s.nz * side * outerW;

        const i1x = next.x + next.nx * side * innerW;
        const i1z = next.z + next.nz * side * innerW;
        const o1x = next.x + next.nx * side * outerW;
        const o1z = next.z + next.nz * side * outerW;

        const v0 = (s.s * 0.25);
        const v1 = ((i === N - 1 ? this.totalLength : next.s) * 0.25);

        positions.push(
          i0x, hInner, i0z,
          o0x, hOuter, o0z,
          i1x, hInner, i1z,
          o1x, hOuter, o1z
        );
        uvs.push(0, v0, 1, v0, 0, v1, 1, v1);

        if (side === 1) {
          indices.push(segStart, segStart + 1, segStart + 2, segStart + 1, segStart + 3, segStart + 2);
        } else {
          indices.push(segStart, segStart + 2, segStart + 1, segStart + 1, segStart + 2, segStart + 3);
        }
        segStart += 4;
      }

      if (indices.length > 0) {
        const geo = this.trackDisposable(new THREE.BufferGeometry());
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.setIndex(indices);
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, curbMat);
        mesh.receiveShadow = true;
        this.group.add(mesh);
      }
    };

    // Place iconic red/white curbs around all bends & sweeping corners
    buildEdgeStrip(-1, 0.0085, true);
    buildEdgeStrip(1, 0.0085, true);
  }

  private buildStartFinishGantry(textures: ProceduralTextures, enableShadows: boolean) {
    const sf = this.samples[this.startFinishIndex];
    const yaw = Math.atan2(sf.tx, sf.tz);

    // Checkered road line directly on asphalt
    const lineGeo = this.trackDisposable(new THREE.PlaneGeometry(TRACK_HALF_WIDTH * 2, 3.4));
    lineGeo.rotateX(-Math.PI / 2);
    const lineMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        map: textures.startFinishLine,
        roughness: 0.72,
        metalness: 0.05,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    const line = new THREE.Mesh(lineGeo, lineMat);
    line.position.set(sf.x, 0.06, sf.z);
    line.rotation.y = yaw;
    line.receiveShadow = true;
    this.group.add(line);

    // Steel overhead Start / Finish gantry
    const gantry = new THREE.Group();
    gantry.position.set(sf.x, 0, sf.z);
    gantry.rotation.y = yaw;

    const steelMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x1e2229, roughness: 0.36, metalness: 0.82 })
    );
    const redMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.42, metalness: 0.25 })
    );

    const span = TRACK_HALF_WIDTH * 2 + 6.2; // inner base faces at ±8.55m — generous clearance outside curbs!
    const height = 7.4;

    const pillarGeo = this.trackDisposable(new THREE.BoxGeometry(0.9, height, 0.9));
    for (const side of [-1, 1]) {
      const p = new THREE.Mesh(pillarGeo, steelMat);
      p.position.set(side * (span * 0.5), height * 0.5, 0);
      p.castShadow = enableShadows;
      gantry.add(p);

      const base = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(1.4, 0.55, 1.4)), redMat);
      base.position.set(side * (span * 0.5), 0.275, 0);
      gantry.add(base);
    }

    // Overhead bridge beam & sponsor signboard
    const beam = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(span + 1.2, 1.5, 1.1)), steelMat);
    beam.position.set(0, height - 0.5, 0);
    beam.castShadow = enableShadows;
    gantry.add(beam);

    const signMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ map: textures.bannerDrift, roughness: 0.45, metalness: 0.1 })
    );
    const signGeo = this.trackDisposable(new THREE.PlaneGeometry(span - 1.2, 1.85));
    const frontSign = new THREE.Mesh(signGeo, signMat);
    frontSign.position.set(0, height - 0.4, 0.62);
    gantry.add(frontSign);

    const backSign = new THREE.Mesh(signGeo, signMat);
    backSign.position.set(0, height - 0.4, -0.62);
    backSign.rotation.y = Math.PI;
    gantry.add(backSign);

    // Starting light pods (green glow = GO!)
    const lightPodGeo = this.trackDisposable(new THREE.BoxGeometry(0.65, 1.0, 0.32));
    const greenGlow = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: 0x22c55e,
        emissive: 0x22c55e,
        emissiveIntensity: 1.6,
        roughness: 0.2,
      })
    );
    for (let i = -2; i <= 2; i++) {
      const pod = new THREE.Mesh(lightPodGeo, steelMat);
      pod.position.set(i * 1.4, height - 1.9, -0.45);
      gantry.add(pod);
      const lens = new THREE.Mesh(this.trackDisposable(new THREE.CircleGeometry(0.18, 12)), greenGlow);
      lens.position.set(i * 1.4, height - 1.9, -0.63);
      lens.rotation.y = Math.PI;
      gantry.add(lens);
    }

    this.group.add(gantry);
  }

  private buildRoadMarkings(textures: ProceduralTextures) {
    // White directional arrows spaced around the circuit (matching the map reference)
    const arrowMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        map: textures.roadArrow,
        transparent: true,
        opacity: 0.9,
        roughness: 0.8,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        depthWrite: false,
      })
    );
    const arrowGeo = this.trackDisposable(new THREE.PlaneGeometry(3.2, 5.2));
    arrowGeo.rotateX(-Math.PI / 2);

    const step = 36;
    for (let i = 18; i < this.sampleCount; i += step) {
      if (Math.abs(i - this.startFinishIndex) < 10) continue;
      const s = this.samples[i];
      const arrow = new THREE.Mesh(arrowGeo, arrowMat);
      arrow.position.set(s.x, 0.06, s.z);
      // Local +Z faces along forward travel; texture arrow points toward -Z in plane space, so rotate + PI
      arrow.rotation.y = Math.atan2(s.tx, s.tz) + Math.PI;
      this.group.add(arrow);
    }
  }

  private buildHatchedAprons(textures: ProceduralTextures) {
    // Iconic diagonal white striped runoff/junction pads matching the reference circuit map
    const mat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        map: textures.hatchedApron,
        roughness: 0.9,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      })
    );

    const aprons: Array<{ x: number; z: number; w: number; l: number; rot: number }> = [
      { x: -116, z: -4, w: 18, l: 26, rot: 0.2 }, // West gap between upper & lower loops
      { x: 24, z: -44, w: 16, l: 28, rot: -0.68 }, // Center-East diagonal runoff
      { x: 22, z: 54, w: 24, l: 22, rot: 0.55 }, // South-Center runoff apron
    ];

    for (const a of aprons) {
      const geo = this.trackDisposable(new THREE.PlaneGeometry(a.w, a.l));
      geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(a.x, 0.025, a.z);
      m.rotation.y = a.rot;
      m.receiveShadow = true;
      this.group.add(m);
    }
  }

  private isFarEnoughFromOtherTrackSegments(x: number, z: number, ownIndex: number, minDist: number): boolean {
    const minDistSq = minDist * minDist;
    for (let i = 0; i < this.sampleCount; i += 2) {
      let di = Math.abs(i - ownIndex);
      if (di > this.sampleCount * 0.5) di = this.sampleCount - di;
      if (di < 20) continue; // ignore nearby own ribbon
      const s = this.samples[i];
      const dx = x - s.x;
      const dz = z - s.z;
      if (dx * dx + dz * dz < minDistSq) return false;
    }
    return true;
  }

  private buildSafetyBarriersAndTires(textures: ProceduralTextures, enableShadows: boolean) {
    const railMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.42, metalness: 0.72 })
    );
    const postMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x374151, roughness: 0.52, metalness: 0.75 })
    );
    const hazardMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ map: textures.barrierHazard, roughness: 0.58, metalness: 0.12 })
    );
    const tireMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x18191d, roughness: 0.92, metalness: 0.04 })
    );
    const tireWhiteMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0xe5e7eb, roughness: 0.85, metalness: 0.04 })
    );
    const tireRedMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.8, metalness: 0.04 })
    );

    const tirePositions: THREE.Matrix4[] = [];
    const tireRedPositions: THREE.Matrix4[] = [];
    const tireWhitePositions: THREE.Matrix4[] = [];
    const postPositions: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    const step = 3;
    const N = this.sampleCount;
    const barrierMinClear = BARRIER_OFFSET - 0.55; // strict clearance against ALL track segments
    const tireMinClear = TRACK_HALF_WIDTH + CURB_WIDTH + 1.35; // 8.65m minimum from any centerline

    const isSegmentClear = (ax: number, az: number, bx: number, bz: number, ownIdx: number, minDist: number): boolean => {
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      if (this.isInsideFacility(mx, mz, 0.5)) return false;
      return (
        this.isFarEnoughFromOtherTrackSegments(ax, az, ownIdx, minDist) &&
        this.isFarEnoughFromOtherTrackSegments(mx, mz, ownIdx, minDist) &&
        this.isFarEnoughFromOtherTrackSegments(bx, bz, ownIdx, minDist)
      );
    };

    const tryPlaceBarrier = (side: -1 | 1) => {
      for (let i = 0; i < N; i += step) {
        const s0 = this.samples[i];
        const s1 = this.samples[(i + step) % N];
        const bx0 = s0.x + s0.nx * side * BARRIER_OFFSET;
        const bz0 = s0.z + s0.nz * side * BARRIER_OFFSET;
        const bx1 = s1.x + s1.nx * side * BARRIER_OFFSET;
        const bz1 = s1.z + s1.nz * side * BARRIER_OFFSET;
        const mx = (bx0 + bx1) * 0.5;
        const mz = (bz0 + bz1) * 0.5;

        // Check start, mid, and end against ALL non-adjacent road segments AND facility footprints
        if (!isSegmentClear(bx0, bz0, bx1, bz1, i, barrierMinClear)) {
          continue;
        }

        // Clean wide openings for North Grandstand & South Pit Lane (concrete walls cover those fronts)
        const isGrandstandFront = side === -1 && s0.z < -70 && s0.x > -43 && s0.x < 40;
        const isPitLaneExit = side === -1 && s0.z > 65 && s0.x > -86 && s0.x < 22;

        const segLen = Math.hypot(bx1 - bx0, bz1 - bz0);
        const angle = Math.atan2(bx1 - bx0, bz1 - bz0);
        const isHardCorner = Math.abs(s0.curvature) > 0.015;
        const groundY = this.getGroundHeightAt(mx, mz);

        if (!isGrandstandFront && !isPitLaneExit) {
          // Grounded guardrail beam flush at groundY (no floating gap!)
          const barrierH = 0.92;
          const barrierGeo = this.trackDisposable(
            new THREE.BoxGeometry(BARRIER_HALF_THICKNESS * 2, barrierH, segLen + 0.18)
          );
          const barrier = new THREE.Mesh(barrierGeo, isHardCorner ? hazardMat : railMat);
          barrier.position.set(mx, groundY + barrierH * 0.5, mz);
          barrier.rotation.y = angle;
          barrier.castShadow = enableShadows;
          barrier.receiveShadow = true;
          this.group.add(barrier);

          // Grounded vertical steel H-post at segment start
          dummy.position.set(bx0, this.getGroundHeightAt(bx0, bz0) + 0.54, bz0);
          dummy.rotation.set(0, angle, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          postPositions.push(dummy.matrix.clone());

          // Exact 1:1 collider matching visible barrier geometry
          const inNx = -s0.nx * side;
          const inNz = -s0.nz * side;
          this.barrierColliders.push({
            ax: bx0,
            az: bz0,
            bx: bx1,
            bz: bz1,
            nx: inNx,
            nz: inNz,
            halfThickness: BARRIER_HALF_THICKNESS,
          });
        }

        // Stacked racing tires strictly outside curb & shoulder safety margin
        const isOuterCurve = isHardCorner && s0.curvature * side < 0;
        const isInnerCurve = Math.abs(s0.curvature) > 0.02 && s0.curvature * side > 0;
        if ((isOuterCurve || isInnerCurve) && i % 6 === 0) {
          const offset = isInnerCurve ? TIRE_CENTER_OFFSET - 0.15 : TIRE_CENTER_OFFSET;
          const tx = s0.x + s0.nx * side * offset;
          const tz = s0.z + s0.nz * side * offset;
          if (
            !this.isInsideFacility(tx, tz, 1.0) &&
            this.isClearOfTrack(tx, tz, tireMinClear)
          ) {
            const stackH = isOuterCurve ? 3 : 2;
            const tireGroundY = this.getGroundHeightAt(tx, tz);
            // Each TorusGeometry(0.46, 0.21) rotated flat has total height 0.42m (half-height 0.21m)
            for (let h = 0; h < stackH; h++) {
              dummy.position.set(tx, tireGroundY + 0.21 + h * 0.40, tz);
              dummy.rotation.set(Math.PI / 2, 0, ((i * 0.73 + h * 1.1) % Math.PI));
              dummy.scale.set(1, 1, 1);
              dummy.updateMatrix();
              if (h === stackH - 1 && (i / 6) % 2 === 0) {
                if ((i / 12) % 2 === 0) tireRedPositions.push(dummy.matrix.clone());
                else tireWhitePositions.push(dummy.matrix.clone());
              } else {
                tirePositions.push(dummy.matrix.clone());
              }
            }
            // Exact visual radius matching TorusGeometry outer edge (0.46 + 0.21 = 0.67m)
            this.tireWallCircles.push({ x: tx, z: tz, r: TIRE_OUTER_RADIUS });
          }
        }
      }
    };

    tryPlaceBarrier(-1);
    tryPlaceBarrier(1);

    // Instanced vertical steel support posts for all guardrails
    if (postPositions.length > 0) {
      const postGeo = this.trackDisposable(new THREE.BoxGeometry(0.18, 1.08, 0.18));
      const postInst = new THREE.InstancedMesh(postGeo, postMat, postPositions.length);
      for (let i = 0; i < postPositions.length; i++) postInst.setMatrixAt(i, postPositions[i]);
      postInst.instanceMatrix.needsUpdate = true;
      postInst.castShadow = enableShadows;
      postInst.computeBoundingSphere();
      this.group.add(postInst);
    }

    const tireGeo = this.trackDisposable(new THREE.TorusGeometry(0.46, 0.21, 8, 16));
    const addTireInst = (matrices: THREE.Matrix4[], mat: THREE.Material) => {
      if (matrices.length === 0) return;
      const inst = new THREE.InstancedMesh(tireGeo, mat, matrices.length);
      for (let i = 0; i < matrices.length; i++) inst.setMatrixAt(i, matrices[i]);
      inst.instanceMatrix.needsUpdate = true;
      inst.castShadow = enableShadows;
      inst.receiveShadow = true;
      inst.computeBoundingSphere();
      this.group.add(inst);
    };
    addTireInst(tirePositions, tireMat);
    addTireInst(tireRedPositions, tireRedMat);
    addTireInst(tireWhitePositions, tireWhiteMat);
  }

  private buildGrandstand(textures: ProceduralTextures, enableShadows: boolean) {
    // Positioned right behind the North Main Straight overlooking Start / Finish (matching map!)
    const standX = -2;
    const standZ = -108;
    const baseY = this.getGroundHeightAt(standX, standZ);
    const stand = new THREE.Group();
    stand.position.set(standX, baseY, standZ);

    const concreteMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ map: textures.concreteColor, roughness: 0.88, metalness: 0.04 })
    );
    const steelMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.72 })
    );
    const roofMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.55, metalness: 0.35 })
    );
    const crowdMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ map: textures.crowdStand, roughness: 0.85, metalness: 0.0 })
    );

    const apronH = 0.14;
    // Trackside apron slab under grandstand
    const apron = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(82, apronH, 24)), concreteMat);
    apron.position.set(0, apronH * 0.5, 1.5);
    apron.receiveShadow = true;
    stand.add(apron);

    // Solid concrete back wall grounded flush on apron top
    const backWallH = 7.2;
    const backWall = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(64.8, backWallH, 0.9)),
      concreteMat
    );
    backWall.position.set(0, apronH + backWallH * 0.5, -8.3);
    backWall.castShadow = enableShadows;
    backWall.receiveShadow = true;
    stand.add(backWall);

    // Stepped grounded bleacher tiers so seating never sinks underground or floats
    const tierCount = 5;
    for (let t = 0; t < tierCount; t++) {
      const th = 1.2 + t * 1.15;
      const tier = new THREE.Mesh(
        this.trackDisposable(new THREE.BoxGeometry(64, th, 2.25)),
        t % 2 === 0 ? concreteMat : crowdMat
      );
      tier.position.set(0, apronH + th * 0.5, 1.6 - t * 2.15);
      tier.castShadow = enableShadows;
      tier.receiveShadow = true;
      stand.add(tier);
    }

    // Side structural cheek walls grounded flush on apron
    for (const sx of [-32.2, 32.2]) {
      const sideWall = new THREE.Mesh(
        this.trackDisposable(new THREE.BoxGeometry(0.6, 5.2, 11.4)),
        concreteMat
      );
      sideWall.position.set(sx, apronH + 2.6, -2.6);
      sideWall.castShadow = enableShadows;
      sideWall.receiveShadow = true;
      stand.add(sideWall);
    }

    // Rear structural canopy pillars grounded from apron top to roof underside
    const roofY = 11.35;
    const roofZ = -1.6;
    const roofTilt = 0.12;
    for (const sx of [-32, -16, 0, 16, 32]) {
      const colTop = roofY + (-8.5 - roofZ) * -Math.tan(roofTilt) - 0.1;
      const colH = colTop - apronH;
      const col = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(0.65, colH, 0.65)), steelMat);
      col.position.set(sx, apronH + colH * 0.5, -8.5);
      col.castShadow = enableShadows;
      stand.add(col);

      // Angled overhead truss beam supporting the cantilevered canopy forward
      const beam = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(0.45, 0.48, 14.5)), steelMat);
      beam.position.set(sx, roofY - 0.35, -1.6);
      beam.rotation.x = roofTilt;
      beam.castShadow = enableShadows;
      stand.add(beam);
    }

    // Front corner canopy support columns resting cleanly on apron outside sightline center
    for (const sx of [-32, 32]) {
      const fColTop = roofY + (5.2 - roofZ) * -Math.tan(roofTilt) - 0.1;
      const fColH = fColTop - apronH;
      const fCol = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(0.48, fColH, 0.48)), steelMat);
      fCol.position.set(sx, apronH + fColH * 0.5, 5.2);
      fCol.castShadow = enableShadows;
      stand.add(fCol);
    }

    // Sloped grandstand roof canopy
    const roof = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(67, 0.45, 15.5)), roofMat);
    roof.position.set(0, roofY, roofZ);
    roof.rotation.x = roofTilt;
    roof.castShadow = enableShadows;
    stand.add(roof);

    // Trackside barrier wall along grandstand front (grounded on apron)
    const wallH = 0.92;
    const wallZ = 11.2;
    const wallD = 0.6;
    const wall = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(68, wallH, wallD)), concreteMat);
    wall.position.set(0, apronH + wallH * 0.5, wallZ);
    wall.castShadow = enableShadows;
    wall.receiveShadow = true;
    stand.add(wall);

    // Iconic front DRIFT banners mounted flush on the track-facing (+Z) side of the wall above apron
    const bannerMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ map: textures.bannerDrift, roughness: 0.48, metalness: 0.08 })
    );
    const apexMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ map: textures.bannerApex, roughness: 0.48, metalness: 0.08 })
    );
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(
        this.trackDisposable(new THREE.BoxGeometry(15.2, 1.75, 0.18)),
        i % 2 === 0 ? bannerMat : apexMat
      );
      b.position.set(-24 + i * 16, apronH + 0.875, wallZ + wallD * 0.5 + 0.11);
      b.castShadow = enableShadows;
      stand.add(b);
    }

    // Matching collision boundary for visible grandstand front wall
    this.barrierColliders.push({
      ax: standX - 34,
      az: standZ + wallZ,
      bx: standX + 34,
      bz: standZ + wallZ,
      nx: 0,
      nz: 1,
      halfThickness: wallD * 0.5 + 0.08,
    });

    this.group.add(stand);
  }

  private buildPitAndPaddock(textures: ProceduralTextures, enableShadows: boolean) {
    // Located South of the bottom straight — matching the Pit Area, Garages, Tent & 6 parked cars in the map!
    const padX = -48;
    const padZ = 108;
    const baseY = this.getGroundHeightAt(padX, padZ);
    const paddock = new THREE.Group();
    paddock.position.set(padX, baseY, padZ);

    const concreteMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ map: textures.concreteColor, roughness: 0.9, metalness: 0.02 })
    );
    const wallMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.72, metalness: 0.08 })
    );
    const roofMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55, metalness: 0.42 })
    );
    const shutterMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ map: textures.garageShutter, roughness: 0.55, metalness: 0.65 })
    );
    const tentMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.85, metalness: 0.02 })
    );
    const redMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.5, metalness: 0.15 })
    );
    const tireMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.92, metalness: 0.05 })
    );
    const glassMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.18, metalness: 0.85 })
    );

    const apronH = 0.12;
    // Concrete paddock apron
    const apron = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(108, apronH, 34)), concreteMat);
    apron.position.set(16, apronH * 0.5, 0);
    apron.receiveShadow = true;
    paddock.add(apron);

    // Pit garage building (4 bays with rolling shutters facing the track, grounded flush on apron)
    const garageH = 5.2;
    const garage = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(40, garageH, 11)), wallMat);
    garage.position.set(-14, apronH + garageH * 0.5, -2);
    garage.castShadow = enableShadows;
    garage.receiveShadow = true;
    paddock.add(garage);

    const gRoof = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(42, 0.55, 13.5)), roofMat);
    gRoof.position.set(-14, apronH + garageH + 0.275, -2);
    gRoof.castShadow = enableShadows;
    paddock.add(gRoof);

    const fascia = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(42.2, 0.8, 0.35)), redMat);
    fascia.position.set(-14, apronH + garageH + 0.28, -8.8);
    paddock.add(fascia);

    for (let i = 0; i < 4; i++) {
      const door = new THREE.Mesh(this.trackDisposable(new THREE.PlaneGeometry(7.2, 3.8)), shutterMat);
      door.position.set(-27.5 + i * 9, apronH + 1.9, -7.56);
      door.rotation.y = Math.PI;
      paddock.add(door);
    }

    // White Paddock Canopy Tent (columns aligned flush to exact scaled pyramid corners)
    const tentRoofY = 5.4;
    const tentRoofH = 3.2;
    const tentRoof = new THREE.Mesh(this.trackDisposable(new THREE.ConeGeometry(11.5, tentRoofH, 4)), tentMat);
    tentRoof.rotation.y = Math.PI / 4;
    tentRoof.scale.set(1.4, 1, 0.95);
    tentRoof.position.set(36, tentRoofY, 2);
    tentRoof.castShadow = enableShadows;
    paddock.add(tentRoof);

    const tentBottomY = tentRoofY - tentRoofH * 0.5;
    const tentColH = tentBottomY - apronH;
    const tentColGeo = this.trackDisposable(new THREE.CylinderGeometry(0.16, 0.18, tentColH, 8));
    for (const dx of [-11.0, 11.0]) {
      for (const dz of [-7.4, 7.4]) {
        const col = new THREE.Mesh(tentColGeo, roofMat);
        col.position.set(36 + dx, apronH + tentColH * 0.5, 2 + dz);
        col.castShadow = enableShadows;
        paddock.add(col);
      }
    }

    // Shipping / service container grounded flush on apron
    const blueContainer = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(3.2, 3.0, 9.5)),
      this.trackDisposable(new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.65, metalness: 0.35 }))
    );
    blueContainer.position.set(57, apronH + 1.5, 4);
    blueContainer.castShadow = enableShadows;
    blueContainer.receiveShadow = true;
    paddock.add(blueContainer);

    // Yellow service van with grounded wheels resting cleanly on apron top
    const vanGroup = new THREE.Group();
    vanGroup.position.set(52, apronH, 4);
    const vanBody = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(2.75, 2.35, 8.0)),
      this.trackDisposable(new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.52, metalness: 0.25 }))
    );
    vanBody.position.y = 0.42 + 1.175;
    vanBody.castShadow = enableShadows;
    vanBody.receiveShadow = true;
    vanGroup.add(vanBody);
    const vanGlass = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(2.45, 0.85, 0.14)), glassMat);
    vanGlass.position.set(0, 2.15, -4.02);
    vanGroup.add(vanGlass);
    const vanWheelGeo = this.trackDisposable(new THREE.CylinderGeometry(0.42, 0.42, 0.32, 12));
    vanWheelGeo.rotateZ(Math.PI / 2);
    for (const wx of [-1.32, 1.32]) {
      for (const wz of [-2.45, 2.45]) {
        const w = new THREE.Mesh(vanWheelGeo, tireMat);
        w.position.set(wx, 0.42, wz);
        vanGroup.add(w);
      }
    }
    paddock.add(vanGroup);

    // 6 Parked sports cars matching the exact colors in the reference map parking lot!
    const parkingColors = ['#dc2626', '#2563eb', '#f8fafc', '#e2e8f0', '#f59e0b', '#18181b'];
    parkingColors.forEach((col, idx) => {
      const car = createParkedCar(col, '#111827');
      car.position.set(-30 + idx * 4.9, apronH, 9.5);
      paddock.add(car);
    });

    // Low concrete pit wall separating track from paddock (grounded flush on apron)
    const pitWallH = 1.0;
    const pitWallZ = -16.5;
    const pitWallD = 0.6;
    const pitWall = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(72, pitWallH, pitWallD)), wallMat);
    pitWall.position.set(4, apronH + pitWallH * 0.5, pitWallZ);
    pitWall.castShadow = enableShadows;
    pitWall.receiveShadow = true;
    paddock.add(pitWall);

    // Matching collision boundary for visible pit wall
    this.barrierColliders.push({
      ax: padX + 4 - 36,
      az: padZ + pitWallZ,
      bx: padX + 4 + 36,
      bz: padZ + pitWallZ,
      nx: 0,
      nz: -1,
      halfThickness: pitWallD * 0.5 + 0.08,
    });

    this.group.add(paddock);
  }

  private buildTracksideBanners(textures: ProceduralTextures, enableShadows: boolean) {
    const mats = [
      this.trackDisposable(new THREE.MeshStandardMaterial({ map: textures.bannerDrift, roughness: 0.55 })),
      this.trackDisposable(new THREE.MeshStandardMaterial({ map: textures.bannerApex, roughness: 0.55 })),
    ];
    const postMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.48, metalness: 0.72 })
    );
    const footingMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.9, metalness: 0.05 })
    );
    const boardGeo = this.trackDisposable(new THREE.BoxGeometry(10.5, 1.45, 0.22));
    const postGeo = this.trackDisposable(new THREE.BoxGeometry(0.18, 1.88, 0.18));
    const footGeo = this.trackDisposable(new THREE.BoxGeometry(0.46, 0.16, 0.46));

    const placements = [48, 92, 145, 225, 310, 390];
    placements.forEach((idx, k) => {
      const s = this.samples[idx % this.sampleCount];
      const side = k % 2 === 0 ? -1 : 1;
      const bx = s.x + s.nx * side * (BARRIER_OFFSET + 1.55);
      const bz = s.z + s.nz * side * (BARRIER_OFFSET + 1.55);
      if (this.isInsideFacility(bx, bz, 1.5)) return;
      if (!this.isClearOfTrack(bx, bz, BARRIER_OFFSET + 0.85)) return;
      if (!this.isFarEnoughFromOtherTrackSegments(bx, bz, idx, BARRIER_OFFSET + 0.6)) return;

      const groundY = this.getGroundHeightAt(bx, bz);
      const g = new THREE.Group();
      g.position.set(bx, groundY, bz);
      // Orient local +Z face straight inward toward track centerline so board runs parallel to barrier
      g.rotation.y = Math.atan2(-s.nx * side, -s.nz * side);

      const b = new THREE.Mesh(boardGeo, mats[k % 2]);
      b.position.set(0, 0.38 + 0.725, 0);
      b.castShadow = enableShadows;
      b.receiveShadow = true;
      g.add(b);

      for (const px of [-3.9, 3.9]) {
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(px, 0.94, -0.14);
        post.castShadow = enableShadows;
        g.add(post);

        const foot = new THREE.Mesh(footGeo, footingMat);
        foot.position.set(px, 0.08, -0.14);
        foot.receiveShadow = true;
        g.add(foot);
      }

      this.group.add(g);
    });
  }

  private buildLightPoles(enableShadows: boolean) {
    const poleMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x3f4754, roughness: 0.45, metalness: 0.78 })
    );
    const plinthMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.9, metalness: 0.04 })
    );
    const bulbMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0xfff8e7, emissive: 0xffe4b5, emissiveIntensity: 1.0 })
    );

    const plinthGeo = this.trackDisposable(new THREE.BoxGeometry(0.92, 0.56, 0.92));
    const poleGeo = this.trackDisposable(new THREE.CylinderGeometry(0.12, 0.2, 10.4, 8));
    const armGeo = this.trackDisposable(new THREE.BoxGeometry(0.18, 0.18, 2.2));
    const headGeo = this.trackDisposable(new THREE.BoxGeometry(2.2, 0.24, 0.72));
    const bulbGeo = this.trackDisposable(new THREE.BoxGeometry(1.9, 0.1, 0.52));

    // Procedurally placed outside outer barrier line facing inward toward the track
    const stride = Math.max(1, Math.floor(this.sampleCount / 11));
    for (let i = 18; i < this.sampleCount; i += stride) {
      const s = this.samples[i];
      const side = -1; // outer edge of clockwise loop
      const px = s.x + s.nx * side * (BARRIER_OFFSET + 3.2);
      const pz = s.z + s.nz * side * (BARRIER_OFFSET + 3.2);
      if (this.isInsideFacility(px, pz, 2.5)) continue;
      if (!this.isClearOfTrack(px, pz, BARRIER_OFFSET + 1.6)) continue;

      const groundY = this.getGroundHeightAt(px, pz);
      const g = new THREE.Group();
      g.position.set(px, groundY, pz);
      g.rotation.y = Math.atan2(-s.nx * side, -s.nz * side);

      const plinth = new THREE.Mesh(plinthGeo, plinthMat);
      plinth.position.y = 0.28;
      plinth.castShadow = enableShadows;
      plinth.receiveShadow = true;
      g.add(plinth);

      const p = new THREE.Mesh(poleGeo, poleMat);
      p.position.y = 0.56 + 5.2;
      p.castShadow = enableShadows;
      g.add(p);

      // Cantilever arm physically connecting pole top to lamp housing
      const arm = new THREE.Mesh(armGeo, poleMat);
      arm.position.set(0, 10.87, 1.05);
      arm.castShadow = enableShadows;
      g.add(arm);

      const h = new THREE.Mesh(headGeo, poleMat);
      h.position.set(0, 10.76, 1.95);
      h.castShadow = enableShadows;
      g.add(h);

      const b = new THREE.Mesh(bulbGeo, bulbMat);
      b.position.set(0, 10.62, 1.95);
      g.add(b);

      this.group.add(g);
    }
  }

  private buildChallengeMarkers() {
    // Glowing drift clipping-point cones strictly OUTSIDE curb edge on the shoulder (road stays 100% clear)
    const coneMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: 0xef4444,
        emissive: 0xdc2626,
        emissiveIntensity: 0.7,
        roughness: 0.4,
      })
    );
    const baseMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.92, metalness: 0.04 })
    );
    const coneGeo = this.trackDisposable(new THREE.ConeGeometry(0.34, 1.25, 10));
    const baseGeo = this.trackDisposable(new THREE.BoxGeometry(0.84, 0.08, 0.84));
    const markerOffset = TRACK_HALF_WIDTH + CURB_WIDTH + 0.95; // 8.25m from centerline (outside curb)

    for (let i = 0; i < this.sampleCount; i += 4) {
      const s = this.samples[i];
      if (Math.abs(s.curvature) > 0.021) {
        const outerSide = s.curvature > 0 ? -1 : 1;
        const cx = s.x + s.nx * outerSide * markerOffset;
        const cz = s.z + s.nz * outerSide * markerOffset;
        if (this.isInsideFacility(cx, cz, 0.8)) continue;
        if (!this.isClearOfTrack(cx, cz, TRACK_HALF_WIDTH + CURB_WIDTH + 0.45)) continue;

        const gy = this.getGroundHeightAt(cx, cz);
        const cg = new THREE.Group();
        cg.position.set(cx, gy, cz);

        const base = new THREE.Mesh(baseGeo, baseMat);
        base.position.y = 0.04;
        base.receiveShadow = true;
        cg.add(base);

        const m = new THREE.Mesh(coneGeo, coneMat);
        m.position.y = 0.08 + 0.625;
        cg.add(m);

        this.challengeMarkersGroup.add(cg);
      }
    }
    this.challengeMarkersGroup.visible = false;
    this.group.add(this.challengeMarkersGroup);
  }

  private buildTreesAndHorizonHills(enableShadows: boolean) {
    // Rolling perimeter hills outside the circuit so the outdoor horizon feels lush and natural
    const hillMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x3b5927, roughness: 0.96, metalness: 0.0 })
    );
    const hillGeo = this.trackDisposable(new THREE.ConeGeometry(75, 38, 9));
    for (let i = 0; i < 26; i++) {
      const ang = (i / 26) * Math.PI * 2;
      const rx = 310 + Math.sin(i * 3.1) * 45;
      const rz = 235 + Math.cos(i * 2.4) * 35;
      const h = new THREE.Mesh(hillGeo, hillMat);
      const sx = 1.0 + Math.abs(Math.sin(i * 1.7)) * 1.1;
      const sy = 0.65 + Math.abs(Math.cos(i * 2.2)) * 1.05;
      h.scale.set(sx, sy, sx);
      const hx = Math.cos(ang) * rx;
      const hz = Math.sin(ang) * rz;
      h.position.set(hx, this.getGroundHeightAt(hx, hz) + 19 * sy - 1.5, hz);
      h.receiveShadow = false;
      this.group.add(h);
    }

    // Multi-part InstancedMesh Trees (bark trunk + 2-tier leafy crown with per-instance tint)
    const trunkGeo = this.trackDisposable(new THREE.CylinderGeometry(0.32, 0.48, 3.6, 6));
    const lowerCrownGeo = this.trackDisposable(new THREE.DodecahedronGeometry(2.8, 0));
    const upperCrownGeo = this.trackDisposable(new THREE.DodecahedronGeometry(2.1, 0));

    const trunkMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.95, metalness: 0.0 })
    );
    const crownMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0.0 })
    );

    const treeData: Array<{ x: number; z: number; s: number; rot: number; tint: THREE.Color }> = [];
    const palette = [0x3d6b29, 0x4b7c2f, 0x2f5a21, 0x588536, 0x386624];

    const isTreeSpotValid = (x: number, z: number, clearance: number): boolean => {
      if (this.isInsideFacility(x, z, 5.5)) return false;
      return this.isClearOfTrack(x, z, clearance);
    };

    // 1. Surrounding dense forest belt outside the track complex (crowns clear of barriers & camera)
    for (let i = 0; i < 320; i++) {
      const x = (Math.random() - 0.5) * 560;
      const z = (Math.random() - 0.5) * 420;
      const distCenter = Math.hypot(x / 185, z / 130);
      if (distCenter > 0.95 && isTreeSpotValid(x, z, BARRIER_OFFSET + 7.2)) {
        const s = 0.85 + Math.random() * 0.72;
        treeData.push({
          x,
          z,
          s,
          rot: Math.random() * Math.PI * 2,
          tint: new THREE.Color(palette[i % palette.length]),
        });
      }
    }

    // 2. Decorative trees inside corner grass islands (crowns strictly clear of asphalt & curbs)
    const islandCandidates: Array<[number, number]> = [
      [-95, -58], [-62, -62], [-22, -64], [104, -56], [82, -52],
      [112, 4], [122, 62], [88, 60], [56, 52], [-46, 56], [-84, 56],
      [-118, 54], [-102, 2], [-66, -4], [26, -6], [14, -40],
      [-126, -68], [134, 80], [-20, 56], [62, -60],
    ];
    islandCandidates.forEach(([x, z], idx) => {
      for (let j = 0; j < 2; j++) {
        const tx = x + (Math.random() - 0.5) * 14;
        const tz = z + (Math.random() - 0.5) * 12;
        if (isTreeSpotValid(tx, tz, TRACK_HALF_WIDTH + CURB_WIDTH + 6.2)) {
          treeData.push({
            x: tx,
            z: tz,
            s: 0.72 + Math.random() * 0.45,
            rot: Math.random() * Math.PI * 2,
            tint: new THREE.Color(palette[(idx + j) % palette.length]),
          });
        }
      }
    });

    const count = treeData.length;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    const lowers = new THREE.InstancedMesh(lowerCrownGeo, crownMat, count);
    const uppers = new THREE.InstancedMesh(upperCrownGeo, crownMat, count);

    const dummy = new THREE.Object3D();
    treeData.forEach((td, i) => {
      const gy = this.getGroundHeightAt(td.x, td.z);
      dummy.position.set(td.x, gy + 1.8 * td.s, td.z);
      dummy.rotation.set(0, td.rot, 0);
      dummy.scale.set(td.s, td.s, td.s);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);

      dummy.position.set(td.x, gy + 4.3 * td.s, td.z);
      dummy.rotation.set(0.15, td.rot, 0.1);
      dummy.scale.set(td.s, td.s * 0.9, td.s);
      dummy.updateMatrix();
      lowers.setMatrixAt(i, dummy.matrix);
      lowers.setColorAt(i, td.tint);

      dummy.position.set(td.x + 0.35 * td.s, gy + 6.2 * td.s, td.z - 0.25 * td.s);
      dummy.rotation.set(-0.1, td.rot + 0.8, 0.15);
      dummy.scale.set(td.s, td.s * 0.88, td.s);
      dummy.updateMatrix();
      uppers.setMatrixAt(i, dummy.matrix);
      uppers.setColorAt(i, td.tint.clone().offsetHSL(0.01, 0.04, 0.04));
    });

    trunks.instanceMatrix.needsUpdate = true;
    lowers.instanceMatrix.needsUpdate = true;
    uppers.instanceMatrix.needsUpdate = true;
    if (lowers.instanceColor) lowers.instanceColor.needsUpdate = true;
    if (uppers.instanceColor) uppers.instanceColor.needsUpdate = true;

    lowers.castShadow = enableShadows;
    trunks.castShadow = enableShadows;
    trunks.computeBoundingSphere();
    lowers.computeBoundingSphere();
    uppers.computeBoundingSphere();

    this.group.add(trunks, lowers, uppers);
  }

  public dispose() {
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
