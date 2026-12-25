import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  AssetDiagnostics,
  CarPreset,
  ModelLoadStage,
  ModelLoadStatus,
  SILVIA_MODEL_URL,
  SILVIA_MODEL_VERSION,
} from './types';
import {
  buildCacheKey,
  createInitialDiagnostics,
  detectLowMemoryDevice,
  fetchValidatedGlb,
  glbCache,
  yieldToMainThread,
} from './AssetLoader';

export interface WheelRig {
  pivot: THREE.Group; // steers on Y (front wheels)
  spinner: THREE.Group; // rolls on X
  isFront: boolean;
}

type WheelSlot = 'FL' | 'FR' | 'RL' | 'RR';

interface WheelBucket {
  pos: number[];
  norm: number[];
  uv: number[];
  uv1: number[];
}

const WHEEL_MAT_PATTERN = /^(tire|rims|spoke|rotor|lugnut|badge_rims|badge)/i;
const TIRE_MAT_PATTERN = /^tire$/i;
const BRAKE_MAT_PATTERN = /redgls/i;
const WINDOW_MAT_PATTERN = /window|ambergls|redgls/i;
const SHADOW_CASTER_PATTERN = /(PaintTNR|Carbon1|^plastic$|^tire$)/i;

const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _n0 = new THREE.Vector3();
const _n1 = new THREE.Vector3();
const _n2 = new THREE.Vector3();
const _centroid = new THREE.Vector3();
const _normalMat = new THREE.Matrix3();
const _meshToRoot = new THREE.Matrix4();
const _invWrapperParent = new THREE.Matrix4();
const _unitX = new THREE.Vector3(1, 0, 0);
const _tmpQuat = new THREE.Quaternion();
const _tmpOffset = new THREE.Vector3();

/**
 * Fits the exact 3D wheel spindle axis (smallest covariance eigenvector) and true center
 * for a set of wheel/tire vertices via Jacobi 3x3 eigendecomposition.
 * Eliminates wobble on wheels with baked-in stance camber (e.g. Silvia S15's 3.000° camber).
 */
function fitWheelAxisAndCenter(points: number[]): {
  center: THREE.Vector3;
  axis: THREE.Vector3;
  radius: number;
} {
  const n = Math.floor(points.length / 3);
  if (n < 6) {
    return {
      center: new THREE.Vector3(),
      axis: new THREE.Vector3(1, 0, 0),
      radius: 0.29,
    };
  }

  let mx = 0;
  let my = 0;
  let mz = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    mx += points[o];
    my += points[o + 1];
    mz += points[o + 2];
  }
  mx /= n;
  my /= n;
  mz /= n;

  // Symmetric 3x3 covariance matrix
  const A = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const dx = points[o] - mx;
    const dy = points[o + 1] - my;
    const dz = points[o + 2] - mz;
    A[0][0] += dx * dx;
    A[0][1] += dx * dy;
    A[0][2] += dx * dz;
    A[1][1] += dy * dy;
    A[1][2] += dy * dz;
    A[2][2] += dz * dz;
  }
  A[1][0] = A[0][1];
  A[2][0] = A[0][2];
  A[2][1] = A[1][2];

  // Jacobi rotations
  const V = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let iter = 0; iter < 40; iter++) {
    let p = 0;
    let q = 1;
    let maxOff = Math.abs(A[0][1]);
    if (Math.abs(A[0][2]) > maxOff) {
      p = 0;
      q = 2;
      maxOff = Math.abs(A[0][2]);
    }
    if (Math.abs(A[1][2]) > maxOff) {
      p = 1;
      q = 2;
      maxOff = Math.abs(A[1][2]);
    }
    if (maxOff < 1e-12) break;

    const phi = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]);
    const c = Math.cos(phi);
    const s = Math.sin(phi);

    for (let k = 0; k < 3; k++) {
      const apk = A[p][k];
      const aqk = A[q][k];
      A[p][k] = c * apk - s * aqk;
      A[q][k] = s * apk + c * aqk;
    }
    for (let k = 0; k < 3; k++) {
      const akp = A[k][p];
      const akq = A[k][q];
      A[k][p] = c * akp - s * akq;
      A[k][q] = s * akp + c * akq;
    }
    for (let k = 0; k < 3; k++) {
      const vkp = V[k][p];
      const vkq = V[k][q];
      V[k][p] = c * vkp - s * vkq;
      V[k][q] = s * vkp + c * vkq;
    }
  }

  // Pick eigenvector corresponding to smallest eigenvalue (the tire spindle axis)
  let minIdx = 0;
  if (A[1][1] < A[minIdx][minIdx]) minIdx = 1;
  if (A[2][2] < A[minIdx][minIdx]) minIdx = 2;

  const axis = new THREE.Vector3(V[0][minIdx], V[1][minIdx], V[2][minIdx]).normalize();
  // Ensure axis points along +X so +spinner.rotation.x ALWAYS rolls forward along +Z
  if (axis.x < 0) axis.negate();

  // Compute exact outer radial distance from fitted spindle line
  let maxR = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const dx = points[o] - mx;
    const dy = points[o + 1] - my;
    const dz = points[o + 2] - mz;
    const proj = dx * axis.x + dy * axis.y + dz * axis.z;
    const rx = dx - proj * axis.x;
    const ry = dy - proj * axis.y;
    const rz = dz - proj * axis.z;
    const r = Math.hypot(rx, ry, rz);
    if (r > maxR) maxR = r;
  }

  return {
    center: new THREE.Vector3(mx, my, mz),
    axis,
    radius: maxR > 0.1 ? maxR : 0.29,
  };
}

function getMeshMaterialName(mesh: THREE.Mesh): string {
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  return mat?.name || mesh.name || '';
}

function getMatArray(mesh: THREE.Mesh): THREE.Material[] {
  return Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
}

function createEmptyBucket(): WheelBucket {
  return { pos: [], norm: [], uv: [], uv1: [] };
}

function buildGeometryFromBucket(
  bucket: WheelBucket,
  center: THREE.Vector3,
  invCamberQuat: THREE.Quaternion
): THREE.BufferGeometry | null {
  if (bucket.pos.length < 9) return null;
  const count = bucket.pos.length / 3;
  const posArr = new Float32Array(bucket.pos.length);
  for (let i = 0; i < count; i++) {
    const o = i * 3;
    // Transform vertex into camber-aligned spinner local space centered at the true spindle axis
    _tmpOffset
      .set(bucket.pos[o] - center.x, bucket.pos[o + 1] - center.y, bucket.pos[o + 2] - center.z)
      .applyQuaternion(invCamberQuat);
    posArr[o] = _tmpOffset.x;
    posArr[o + 1] = _tmpOffset.y;
    posArr[o + 2] = _tmpOffset.z;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  if (bucket.norm.length === bucket.pos.length) {
    const normArr = new Float32Array(bucket.norm.length);
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      _tmpOffset
        .set(bucket.norm[o], bucket.norm[o + 1], bucket.norm[o + 2])
        .applyQuaternion(invCamberQuat)
        .normalize();
      normArr[o] = _tmpOffset.x;
      normArr[o + 1] = _tmpOffset.y;
      normArr[o + 2] = _tmpOffset.z;
    }
    geo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  } else {
    geo.computeVertexNormals();
  }
  if (bucket.uv.length === count * 2) {
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(bucket.uv), 2));
  }
  if (bucket.uv1.length === count * 2) {
    geo.setAttribute('uv1', new THREE.BufferAttribute(new Float32Array(bucket.uv1), 2));
  }
  geo.computeBoundingSphere();
  return geo;
}

export class VehicleModel {
  public readonly root = new THREE.Group();
  public readonly bodyPivot = new THREE.Group(); // suspension pitch/roll/heave
  public wheels: WheelRig[] = [];
  public exhaustFlames: THREE.Mesh[] = [];
  public rearWheelLocalPositions: [THREE.Vector3, THREE.Vector3];
  public frontWheelLocalPositions: [THREE.Vector3, THREE.Vector3];
  public wheelRadius = 0.34;
  public hasExternalModel = false;

  private shadowPlane: THREE.Mesh;
  private fallbackBodyGroup = new THREE.Group();
  private fallbackWheelsGroup = new THREE.Group();
  private fallbackWheels: WheelRig[] = [];
  private fallbackExhaustFlames: THREE.Mesh[] = [];
  private externalBodyGroup = new THREE.Group();
  private externalWheelsGroup = new THREE.Group();
  private externalExhaustFlames: THREE.Mesh[] = [];
  private externalBrakeMats: THREE.MeshStandardMaterial[] = [];
  private externalShadowMeshes: THREE.Mesh[] = [];
  private externalDisposables: Array<{ dispose: () => void }> = [];

  private paintMat: THREE.MeshPhysicalMaterial;
  private accentMat: THREE.MeshStandardMaterial;
  private brakeLightMat: THREE.MeshStandardMaterial;
  private caliperMat: THREE.MeshStandardMaterial;
  private rimMat: THREE.MeshStandardMaterial;
  private wingGroup = new THREE.Group();
  private disposables: Array<{ dispose: () => void }> = [];
  private abortController: AbortController | null = null;
  private isDisposed = false;
  private enableShadows: boolean;
  private loadedCacheKey: string | null = null;
  private diagnostics: AssetDiagnostics = createInitialDiagnostics(
    SILVIA_MODEL_URL,
    SILVIA_MODEL_VERSION
  );

  constructor(preset: CarPreset, contactShadowTex: THREE.Texture, enableShadows: boolean) {
    this.enableShadows = enableShadows;
    this.root.add(this.bodyPivot);
    this.bodyPivot.add(this.fallbackBodyGroup);
    this.root.add(this.fallbackWheelsGroup);

    // Default procedural wheelbase & track dimensions (1 unit = 1 meter, forward = +Z)
    const wheelRadius = 0.34;
    const wheelWidth = 0.28;
    const frontZ = 1.38;
    const rearZ = -1.36;
    const halfTrack = 0.89;

    this.frontWheelLocalPositions = [
      new THREE.Vector3(-halfTrack, 0.04, frontZ),
      new THREE.Vector3(halfTrack, 0.04, frontZ),
    ];
    this.rearWheelLocalPositions = [
      new THREE.Vector3(-halfTrack, 0.04, rearZ),
      new THREE.Vector3(halfTrack, 0.04, rearZ),
    ];

    // Grounded contact shadow directly beneath chassis
    const shadowGeo = this.track(new THREE.PlaneGeometry(2.9, 5.4));
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = this.track(
      new THREE.MeshBasicMaterial({
        map: contactShadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.62,
      })
    );
    this.shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowPlane.position.y = 0.035;
    this.root.add(this.shadowPlane);

    // PBR Materials for procedural fallback vehicle
    this.paintMat = this.track(
      new THREE.MeshPhysicalMaterial({
        color: preset.bodyColor,
        metalness: 0.62,
        roughness: 0.24,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
      })
    );
    this.accentMat = this.track(
      new THREE.MeshStandardMaterial({
        color: preset.accentColor,
        roughness: 0.42,
        metalness: 0.35,
      })
    );
    const carbonMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x16181d,
        roughness: 0.38,
        metalness: 0.52,
      })
    );
    const glassMat = this.track(
      new THREE.MeshPhysicalMaterial({
        color: 0x0b1018,
        metalness: 0.15,
        roughness: 0.06,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
      })
    );
    const headlightMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xe0f2fe,
        emissiveIntensity: 1.8,
        roughness: 0.15,
      })
    );
    this.brakeLightMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xdc2626,
        emissive: 0xef4444,
        emissiveIntensity: 0.65,
        roughness: 0.2,
      })
    );
    const chromeMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xe5e7eb,
        metalness: 0.94,
        roughness: 0.16,
      })
    );
    this.caliperMat = this.track(
      new THREE.MeshStandardMaterial({
        color: preset.caliperColor,
        metalness: 0.4,
        roughness: 0.32,
      })
    );
    this.rimMat = this.track(
      new THREE.MeshStandardMaterial({
        color: preset.rimColor,
        metalness: 0.88,
        roughness: 0.2,
      })
    );

    // 1. Primary silhouette: Extruded beveled sport coupe side profile along X
    const profile = new THREE.Shape();
    profile.moveTo(-2.16, 0.26);
    profile.lineTo(-2.22, 0.66);
    profile.lineTo(-2.12, 0.9);
    profile.lineTo(-1.35, 0.94);
    profile.lineTo(-0.62, 1.32);
    profile.lineTo(0.28, 1.33);
    profile.lineTo(0.95, 0.9);
    profile.lineTo(1.98, 0.72);
    profile.lineTo(2.26, 0.56);
    profile.lineTo(2.26, 0.24);
    profile.closePath();

    const bodyGeo = this.track(
      new THREE.ExtrudeGeometry(profile, {
        depth: 1.72,
        bevelEnabled: true,
        bevelThickness: 0.12,
        bevelSize: 0.08,
        bevelSegments: 3,
      })
    );
    bodyGeo.translate(0, 0, -0.86);
    bodyGeo.rotateY(-Math.PI / 2);
    const bodyMesh = new THREE.Mesh(bodyGeo, this.paintMat);
    bodyMesh.castShadow = enableShadows;
    bodyMesh.receiveShadow = true;
    this.fallbackBodyGroup.add(bodyMesh);

    // 2. Dark undertray / side skirts / widebody rocker panels
    const skirtGeo = this.track(new THREE.BoxGeometry(1.98, 0.14, 4.46));
    const skirt = new THREE.Mesh(skirtGeo, carbonMat);
    skirt.position.set(0, 0.22, 0.02);
    skirt.castShadow = enableShadows;
    this.fallbackBodyGroup.add(skirt);

    // 3. Front aggressive aero splitter + intercooler grille
    const splitter = new THREE.Mesh(this.track(new THREE.BoxGeometry(2.04, 0.06, 0.52)), carbonMat);
    splitter.position.set(0, 0.21, 2.24);
    this.fallbackBodyGroup.add(splitter);

    const grille = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.18, 0.24, 0.12)), carbonMat);
    grille.position.set(0, 0.42, 2.3);
    this.fallbackBodyGroup.add(grille);

    // 4. Widebody fender flares over all 4 wheels
    const flareGeo = this.track(new THREE.CylinderGeometry(0.47, 0.47, 0.24, 16, 1, false, 0, Math.PI));
    flareGeo.rotateZ(Math.PI / 2);
    for (const [fx, fz] of [
      [-0.92, frontZ],
      [0.92, frontZ],
      [-0.94, rearZ],
      [0.94, rearZ],
    ]) {
      const f = new THREE.Mesh(flareGeo, this.paintMat);
      f.position.set(fx, 0.36, fz);
      this.fallbackBodyGroup.add(f);
    }

    // 5. Recessed tinted glass cabin greenhouse
    const greenhouseGeo = this.track(new THREE.BoxGeometry(1.56, 0.42, 1.98));
    const greenhouse = new THREE.Mesh(greenhouseGeo, glassMat);
    greenhouse.position.set(0, 1.11, -0.16);
    this.fallbackBodyGroup.add(greenhouse);

    const windshield = new THREE.Mesh(this.track(new THREE.PlaneGeometry(1.52, 0.84)), glassMat);
    windshield.position.set(0, 1.11, 0.64);
    windshield.rotation.x = -0.96;
    this.fallbackBodyGroup.add(windshield);

    const rearGlass = new THREE.Mesh(this.track(new THREE.PlaneGeometry(1.5, 0.9)), glassMat);
    rearGlass.position.set(0, 1.13, -1.04);
    rearGlass.rotation.x = 1.04;
    rearGlass.rotation.y = Math.PI;
    this.fallbackBodyGroup.add(rearGlass);

    const roofCap = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.48, 0.05, 0.96)), this.accentMat);
    roofCap.position.set(0, 1.38, -0.17);
    this.fallbackBodyGroup.add(roofCap);

    // 6. Sculpted hood vent
    const hoodVent = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.68, 0.04, 0.52)), carbonMat);
    hoodVent.position.set(0, 0.83, 1.38);
    hoodVent.rotation.x = 0.16;
    this.fallbackBodyGroup.add(hoodVent);

    // 7. LED projector headlights
    for (const sx of [-0.66, 0.66]) {
      const hl = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.42, 0.12, 0.14)), headlightMat);
      hl.position.set(sx, 0.61, 2.26);
      hl.rotation.y = sx > 0 ? -0.18 : 0.18;
      this.fallbackBodyGroup.add(hl);
    }

    // 8. Full-width glowing rear brake/tail light bar
    const tailBar = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.74, 0.12, 0.09)), this.brakeLightMat);
    tailBar.position.set(0, 0.72, -2.26);
    this.fallbackBodyGroup.add(tailBar);

    const tailHousing = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.82, 0.2, 0.07)), carbonMat);
    tailHousing.position.set(0, 0.72, -2.24);
    this.fallbackBodyGroup.add(tailHousing);

    // 9. Rear aero diffuser + dual titanium exhaust pipes + flame cones
    const diffuser = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.66, 0.2, 0.22)), carbonMat);
    diffuser.position.set(0, 0.26, -2.22);
    this.fallbackBodyGroup.add(diffuser);

    const pipeGeo = this.track(new THREE.CylinderGeometry(0.068, 0.068, 0.28, 12));
    pipeGeo.rotateX(Math.PI / 2);
    const flameGeo = this.track(new THREE.ConeGeometry(0.09, 0.65, 8));
    flameGeo.rotateX(-Math.PI / 2);
    const flameMat = this.track(
      new THREE.MeshBasicMaterial({
        color: 0xff8c1a,
        transparent: true,
        opacity: 0.9,
      })
    );
    for (const ex of [-0.52, 0.52]) {
      const pipe = new THREE.Mesh(pipeGeo, chromeMat);
      pipe.position.set(ex, 0.27, -2.31);
      this.fallbackBodyGroup.add(pipe);

      const flame = new THREE.Mesh(flameGeo, flameMat);
      flame.position.set(ex, 0.27, -2.68);
      flame.visible = false;
      this.fallbackExhaustFlames.push(flame);
      this.fallbackBodyGroup.add(flame);
    }

    // 10. Side aero mirrors
    const mirrorGeo = this.track(new THREE.BoxGeometry(0.24, 0.1, 0.16));
    for (const mx of [-0.98, 0.98]) {
      const m = new THREE.Mesh(mirrorGeo, this.accentMat);
      m.position.set(mx, 0.95, 0.64);
      this.fallbackBodyGroup.add(m);
    }

    // 11. Rear Wing
    this.fallbackBodyGroup.add(this.wingGroup);
    this.rebuildWing(preset.wingStyle);

    // 12. Four detailed procedural wheel assemblies
    const tireGeo = this.track(new THREE.CylinderGeometry(wheelRadius, wheelRadius, wheelWidth, 22));
    tireGeo.rotateZ(Math.PI / 2);
    const tireMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x16171a, roughness: 0.9, metalness: 0.05 })
    );
    const rimRingGeo = this.track(new THREE.CylinderGeometry(0.23, 0.23, wheelWidth + 0.02, 16));
    rimRingGeo.rotateZ(Math.PI / 2);
    const spokeGeo = this.track(new THREE.BoxGeometry(wheelWidth + 0.04, 0.41, 0.055));
    const rotorGeo = this.track(new THREE.CylinderGeometry(0.18, 0.18, 0.06, 14));
    rotorGeo.rotateZ(Math.PI / 2);
    const rotorMat = this.track(new THREE.MeshStandardMaterial({ color: 0x6b7280, metalness: 0.85, roughness: 0.35 }));
    const caliperGeo = this.track(new THREE.BoxGeometry(0.12, 0.16, 0.11));

    const wheelSpecs: Array<{ x: number; z: number; isFront: boolean }> = [
      { x: -halfTrack, z: frontZ, isFront: true },
      { x: halfTrack, z: frontZ, isFront: true },
      { x: -halfTrack, z: rearZ, isFront: false },
      { x: halfTrack, z: rearZ, isFront: false },
    ];

    for (const ws of wheelSpecs) {
      const pivot = new THREE.Group();
      pivot.position.set(ws.x, wheelRadius, ws.z);

      const spinner = new THREE.Group();
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = enableShadows;
      spinner.add(tire);

      const rim = new THREE.Mesh(rimRingGeo, this.rimMat);
      spinner.add(rim);

      for (let k = 0; k < 3; k++) {
        const spoke = new THREE.Mesh(spokeGeo, this.rimMat);
        spoke.rotation.x = (k * Math.PI) / 3;
        spinner.add(spoke);
      }

      const rotor = new THREE.Mesh(rotorGeo, rotorMat);
      rotor.position.x = ws.x > 0 ? -0.04 : 0.04;
      spinner.add(rotor);

      const caliper = new THREE.Mesh(caliperGeo, this.caliperMat);
      caliper.position.set(ws.x > 0 ? -0.04 : 0.04, 0.08, ws.isFront ? -0.14 : 0.14);
      pivot.add(caliper);

      pivot.add(spinner);
      this.fallbackWheelsGroup.add(pivot);
      this.fallbackWheels.push({ pivot, spinner, isFront: ws.isFront });
    }

    this.wheels = this.fallbackWheels;
    this.exhaustFlames = this.fallbackExhaustFlames;
  }

  public getDiagnostics(): AssetDiagnostics {
    return { ...this.diagnostics, errorHistory: [...this.diagnostics.errorHistory] };
  }

  public async clearCachedModel(url: string, version: string): Promise<void> {
    await glbCache.delete(buildCacheKey(url, version));
    if (this.diagnostics.cacheKey === buildCacheKey(url, version)) {
      this.diagnostics = {
        ...this.diagnostics,
        cacheStatus: 'miss',
        updatedAt: Date.now(),
      };
    }
  }

  public loadExternalModel(
    url: string,
    options: {
      version?: string;
      forceRefresh?: boolean;
      maxAnisotropy: number;
      enableShadows: boolean;
      onStatus: (status: ModelLoadStatus) => void;
      onReady?: () => void;
    }
  ) {
    const version = options.version ?? SILVIA_MODEL_VERSION;
    const cacheKey = buildCacheKey(url, version);
    if (this.isDisposed) return;

    // Avoid re-downloading or re-parsing the exact same model if already mounted
    if (this.hasExternalModel && this.loadedCacheKey === cacheKey && !options.forceRefresh) {
      this.diagnostics = {
        ...this.diagnostics,
        stage: 'MODEL READY',
        initStatus: 'external_active',
        updatedAt: Date.now(),
      };
      options.onStatus({
        state: 'loaded',
        stage: 'MODEL READY',
        progressPercent: 100,
        downloadedBytes: this.diagnostics.downloadedBytes,
        expectedBytes: this.diagnostics.expectedBytes,
        diagnostics: this.getDiagnostics(),
      });
      return;
    }

    this.abortController?.abort();
    const controller = new AbortController();
    this.abortController = controller;
    this.enableShadows = options.enableShadows;

    const isLowMem = detectLowMemoryDevice();
    const effectiveAniso = isLowMem ? Math.min(2, options.maxAnisotropy) : options.maxAnisotropy;

    this.diagnostics = {
      ...createInitialDiagnostics(url, version),
      stage: 'DOWNLOADING MODEL',
      initStatus: this.hasExternalModel ? 'external_active' : 'fallback_active',
      isLowMemoryDevice: isLowMem,
      updatedAt: Date.now(),
    };

    const emit = (
      state: ModelLoadStatus['state'],
      stage: ModelLoadStage,
      message?: string
    ) => {
      if (this.isDisposed || controller.signal.aborted) return;
      this.diagnostics = {
        ...this.diagnostics,
        stage,
        updatedAt: Date.now(),
      };
      options.onStatus({
        state,
        stage,
        progressPercent: this.diagnostics.progressPercent,
        downloadedBytes: this.diagnostics.downloadedBytes,
        expectedBytes: this.diagnostics.expectedBytes,
        message,
        diagnostics: this.getDiagnostics(),
      });
    };

    emit('loading', 'DOWNLOADING MODEL');

    (async () => {
      let bufferRef: ArrayBuffer | null = null;
      try {
        // STAGE 1: Download (or reuse validated IndexedDB cache)
        const dl = await fetchValidatedGlb({
          url,
          version,
          forceRefresh: options.forceRefresh,
          signal: controller.signal,
          maxRetries: 3,
          baseBackoffMs: 1200,
          connectTimeoutMs: 20000,
          stallTimeoutMs: 15000,
          totalTimeoutMs: 90000,
          onCacheStatus: (status) => {
            this.diagnostics.cacheStatus = status;
          },
          onAttempt: (attempt, maxRetries, retryNote) => {
            this.diagnostics.attempt = attempt;
            this.diagnostics.maxRetries = maxRetries;
            if (retryNote) {
              this.diagnostics.lastError = retryNote;
            }
            emit('loading', 'DOWNLOADING MODEL', retryNote);
          },
          onProgress: ({ downloadedBytes, expectedBytes, progressPercent }) => {
            this.diagnostics.downloadedBytes = downloadedBytes;
            this.diagnostics.expectedBytes = expectedBytes;
            this.diagnostics.progressPercent = progressPercent;
            emit('loading', 'DOWNLOADING MODEL');
          },
        });

        if (this.isDisposed || controller.signal.aborted) return;

        bufferRef = dl.buffer;
        this.diagnostics.cacheStatus = dl.cacheStatus;
        this.diagnostics.downloadedBytes = dl.downloadedBytes;
        this.diagnostics.expectedBytes = dl.expectedBytes;
        this.diagnostics.progressPercent = 100;
        this.diagnostics.downloadDurationMs = dl.downloadDurationMs;
        this.diagnostics.attempt = dl.attemptsUsed;
        if (dl.errorHistory.length > 0) {
          this.diagnostics.errorHistory = [...dl.errorHistory];
        }

        // STAGE 2: Explicit validation report (yield so UI paints stage label)
        emit('loading', 'VALIDATING MODEL');
        await yieldToMainThread();
        if (this.isDisposed || controller.signal.aborted) return;

        if (!dl.validation.valid) {
          throw new Error(dl.validation.reason || 'GLB binary validation failed.');
        }
        this.diagnostics.validationMessage = `Valid GLB v2 (${dl.validation.meshCount ?? 0} meshes, ${dl.validation.materialCount ?? 0} materials)`;
        this.diagnostics.glbMeshCount = dl.validation.meshCount ?? null;
        this.diagnostics.glbMaterialCount = dl.validation.materialCount ?? null;

        // STAGE 3: Parse 3D asset with GLTFLoader
        emit('loading', 'PARSING 3D ASSET');
        await yieldToMainThread();
        if (this.isDisposed || controller.signal.aborted) return;

        const parseStart = performance.now();
        const loader = new GLTFLoader();
        const gltfScene = await new Promise<THREE.Object3D>((resolve, reject) => {
          loader.parse(
            bufferRef!,
            '',
            (gltf) => {
              if (!gltf || !gltf.scene) {
                reject(new Error('GLTFLoader returned an empty scene.'));
                return;
              }
              resolve(gltf.scene);
            },
            (err) => {
              const reason = err instanceof Error ? err.message : String(err);
              reject(new Error(`GLB parse failed: ${reason}`));
            }
          );
        });
        this.diagnostics.parseDurationMs = Math.round(performance.now() - parseStart);
        // Release raw 20MB ArrayBuffer reference immediately to ease mobile RAM pressure
        bufferRef = null;

        if (this.isDisposed || controller.signal.aborted) {
          this.disposeObjectTree(gltfScene);
          return;
        }

        // STAGE 4: Prepare vehicle (ground alignment, orientation, wheel split, material tuning, atomic swap)
        emit('loading', 'PREPARING VEHICLE');
        await yieldToMainThread();
        if (this.isDisposed || controller.signal.aborted) {
          this.disposeObjectTree(gltfScene);
          return;
        }

        const initStart = performance.now();
        try {
          this.mountExternalModel(gltfScene, effectiveAniso);
          this.loadedCacheKey = cacheKey;
          this.diagnostics.initDurationMs = Math.round(performance.now() - initStart);
          this.diagnostics.initStatus = 'external_active';
          this.diagnostics.lastError = null;
        } catch (mountErr) {
          this.disposeObjectTree(gltfScene);
          throw mountErr;
        }

        // STAGE 5: Ready
        emit('loaded', 'MODEL READY');
        options.onReady?.();
      } catch (err) {
        bufferRef = null;
        if (this.isDisposed || (err instanceof DOMException && err.name === 'AbortError' && controller.signal.aborted)) {
          return;
        }
        const e = err as Error & { errorHistory?: string[] };
        const detail = e?.message || 'Unknown error';
        const message = `Failed to load Nissan Silvia S15 (${detail}). Using fallback vehicle.`;
        if (Array.isArray(e?.errorHistory) && e.errorHistory.length > 0) {
          this.diagnostics.errorHistory = [...e.errorHistory];
        } else {
          this.diagnostics.errorHistory = [...this.diagnostics.errorHistory, detail];
        }
        this.diagnostics.lastError = detail;
        this.diagnostics.initStatus = this.hasExternalModel ? 'external_active' : 'fallback_active';
        console.warn('[VehicleModel] Asset load pipeline failed:', err);
        emit('error', 'ERROR', message);
      } finally {
        if (this.abortController === controller) {
          this.abortController = null;
        }
      }
    })();
  }

  private mountExternalModel(gltfScene: THREE.Object3D, maxAnisotropy: number) {
    // 1. Place raw GLB scene inside wrapper rotated 180 deg on Y so front nose aligns with +Z
    const modelWrapper = new THREE.Group();
    modelWrapper.add(gltfScene);
    modelWrapper.rotation.y = Math.PI;
    modelWrapper.updateMatrixWorld(true);

    // 2. Measure vehicle bounds and identify tire meshes
    const tireMeshes: THREE.Mesh[] = [];
    const wheelMeshes: THREE.Mesh[] = [];
    const allMeshes: THREE.Mesh[] = [];

    gltfScene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        allMeshes.push(mesh);
        const matName = getMeshMaterialName(mesh);
        if (TIRE_MAT_PATTERN.test(matName)) tireMeshes.push(mesh);
        if (WHEEL_MAT_PATTERN.test(matName)) wheelMeshes.push(mesh);
      }
    });

    if (allMeshes.length === 0) {
      throw new Error('Loaded GLB contains no meshes.');
    }

    // Check scale (target real-world coupe length ~4.5m if model is unexpectedly tiny or huge)
    const rawBox = new THREE.Box3().setFromObject(modelWrapper);
    const rawSize = rawBox.getSize(new THREE.Vector3());
    const maxHoriz = Math.max(rawSize.x, rawSize.z);
    if (maxHoriz > 0.01 && (maxHoriz < 3.0 || maxHoriz > 6.5)) {
      const targetLen = 4.55;
      const s = targetLen / rawSize.z;
      modelWrapper.scale.setScalar(s);
      modelWrapper.updateMatrixWorld(true);
    }

    // 3. Measure exact tire bottom & collect tire vertices per quadrant for PCA spindle-axis fitting
    _invWrapperParent.identity();
    let tireMinY = Infinity;
    let tireMaxY = -Infinity;
    const quadrantPts: Record<WheelSlot, number[]> = {
      FL: [],
      FR: [],
      RL: [],
      RR: [],
    };

    if (tireMeshes.length > 0) {
      for (const tm of tireMeshes) {
        const pos = tm.geometry.getAttribute('position');
        if (!pos) continue;
        _meshToRoot.copy(tm.matrixWorld);
        for (let i = 0; i < pos.count; i++) {
          _v0.fromBufferAttribute(pos, i).applyMatrix4(_meshToRoot);
          if (_v0.y < tireMinY) tireMinY = _v0.y;
          if (_v0.y > tireMaxY) tireMaxY = _v0.y;
          const slot: WheelSlot = _v0.z >= 0 ? (_v0.x >= 0 ? 'FL' : 'FR') : _v0.x >= 0 ? 'RL' : 'RR';
          quadrantPts[slot].push(_v0.x, _v0.y, _v0.z);
        }
      }
    }

    // Ground align so bottom of tires sits flush at y = 0.0
    const groundMinY = Number.isFinite(tireMinY) ? tireMinY : new THREE.Box3().setFromObject(modelWrapper).min.y;
    modelWrapper.position.y -= groundMinY;
    modelWrapper.updateMatrixWorld(true);

    // 4. Optimize materials & track disposables
    const prevBodyGroup = this.externalBodyGroup;
    const prevWheelsGroup = this.externalWheelsGroup;
    const prevDisposables = this.externalDisposables;
    const seenMaterials = new Set<THREE.Material>();
    const seenTextures = new Set<THREE.Texture>();
    const seenGeos = new Set<THREE.BufferGeometry>();
    const nextBrakeMats: THREE.MeshStandardMaterial[] = [];
    const nextShadowMeshes: THREE.Mesh[] = [];
    const nextDisposables: Array<{ dispose: () => void }> = [];

    for (const mesh of allMeshes) {
      if (mesh.geometry) seenGeos.add(mesh.geometry);
      const mats = getMatArray(mesh);
      for (const mat of mats) {
        if (seenMaterials.has(mat)) continue;
        seenMaterials.add(mat);

        const std = mat as THREE.MeshStandardMaterial;
        const name = mat.name || '';

        if (std.isMeshStandardMaterial) {
          // Cap texture anisotropy for Android mobile bandwidth while keeping sharp grazing angles
          for (const tex of [std.map, std.normalMap, std.roughnessMap, std.metalnessMap, std.emissiveMap]) {
            if (tex && !seenTextures.has(tex)) {
              seenTextures.add(tex);
              tex.anisotropy = maxAnisotropy;
              nextDisposables.push(tex);
            }
          }

          if (/PaintTNR/i.test(name)) {
            std.envMapIntensity = 1.15;
            std.roughness = Math.min(std.roughness, 0.22);
          } else if (/rims|spoke|rotor/i.test(name)) {
            std.envMapIntensity = 1.05;
          } else {
            std.envMapIntensity = 0.85;
          }

          if (WINDOW_MAT_PATTERN.test(name) && std.transparent) {
            std.depthWrite = false;
            std.envMapIntensity = 1.15;
          }

          if (BRAKE_MAT_PATTERN.test(name)) {
            std.emissive = new THREE.Color(0xff1e1e);
            std.emissiveIntensity = 0.55;
            nextBrakeMats.push(std);
          }
        }
        nextDisposables.push(mat);
      }
    }

    // 5. Build grounded wheel rigs by fitting exact 3D cambered spindle axes & splitting merged wheel meshes
    const hasValidFourWheels =
      quadrantPts.FL.length >= 18 &&
      quadrantPts.FR.length >= 18 &&
      quadrantPts.RL.length >= 18 &&
      quadrantPts.RR.length >= 18;

    const newWheels: WheelRig[] = [];
    const nextWheelsGroup = new THREE.Group();
    const nextBodyGroup = new THREE.Group();

    const wheelCenterMap = new Map<WheelSlot, THREE.Vector3>();
    const wheelInvCamberMap = new Map<WheelSlot, THREE.Quaternion>();
    if (hasValidFourWheels) {
      const slots: WheelSlot[] = ['FL', 'FR', 'RL', 'RR'];
      let radiusSum = 0;
      const wheelRigMap = new Map<WheelSlot, WheelRig>();

      for (const slot of slots) {
        const fitted = fitWheelAxisAndCenter(quadrantPts[slot]);
        // Shift Y by -groundMinY to match grounded modelWrapper
        fitted.center.y -= groundMinY;
        wheelCenterMap.set(slot, fitted.center);
        radiusSum += fitted.radius;

        // 3-node wobble-free hierarchy:
        //   steerPivot (Y-axis steering only, front wheels only)
        //     -> camberFrame (fixed quaternion matching exact baked camber axis, e.g. 3.000°)
        //          -> spinner (X-axis rolling spin only, vertices transformed into this exact frame)
        const camberQuat = new THREE.Quaternion().setFromUnitVectors(_unitX, fitted.axis);
        const invCamberQuat = camberQuat.clone().invert();
        wheelInvCamberMap.set(slot, invCamberQuat);

        const pivot = new THREE.Group();
        pivot.position.copy(fitted.center);

        const camberFrame = new THREE.Group();
        camberFrame.quaternion.copy(camberQuat);

        const spinner = new THREE.Group();
        camberFrame.add(spinner);
        pivot.add(camberFrame);
        nextWheelsGroup.add(pivot);

        const rig: WheelRig = { pivot, spinner, isFront: slot === 'FL' || slot === 'FR' };
        wheelRigMap.set(slot, rig);
        newWheels.push(rig);
      }

      this.wheelRadius = Math.max(0.24, Math.min(0.42, radiusSum / 4));
      _tmpQuat.identity();

      const wheelMeshSet = new Set<THREE.Mesh>(wheelMeshes);
      const removedWheelMeshes: THREE.Mesh[] = [];

      for (const mesh of wheelMeshes) {
        const geo = mesh.geometry;
        const posAttr = geo.getAttribute('position');
        if (!posAttr) continue;
        const normAttr = geo.getAttribute('normal');
        const uvAttr = geo.getAttribute('uv');
        const uv1Attr = geo.getAttribute('uv1');
        const indexAttr = geo.index;
        const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(posAttr.count / 3);
        if (triCount === 0) continue;

        _meshToRoot.copy(mesh.matrixWorld);
        _normalMat.getNormalMatrix(_meshToRoot);

        const buckets: Record<WheelSlot, WheelBucket> = {
          FL: createEmptyBucket(),
          FR: createEmptyBucket(),
          RL: createEmptyBucket(),
          RR: createEmptyBucket(),
        };

        let assignedCount = 0;
        let strayCount = 0;

        for (let t = 0; t < triCount; t++) {
          const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
          const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
          const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;

          _v0.fromBufferAttribute(posAttr, i0).applyMatrix4(_meshToRoot);
          _v1.fromBufferAttribute(posAttr, i1).applyMatrix4(_meshToRoot);
          _v2.fromBufferAttribute(posAttr, i2).applyMatrix4(_meshToRoot);

          _centroid.copy(_v0).add(_v1).add(_v2).multiplyScalar(1 / 3);
          const slot: WheelSlot =
            _centroid.z >= 0
              ? _centroid.x >= 0
                ? 'FL'
                : 'FR'
              : _centroid.x >= 0
              ? 'RL'
              : 'RR';

          const center = wheelCenterMap.get(slot)!;
          if (_centroid.distanceTo(center) > 0.62) {
            strayCount++;
            continue;
          }

          const b = buckets[slot];
          b.pos.push(_v0.x, _v0.y, _v0.z, _v1.x, _v1.y, _v1.z, _v2.x, _v2.y, _v2.z);

          if (normAttr) {
            _n0.fromBufferAttribute(normAttr, i0).applyMatrix3(_normalMat).normalize();
            _n1.fromBufferAttribute(normAttr, i1).applyMatrix3(_normalMat).normalize();
            _n2.fromBufferAttribute(normAttr, i2).applyMatrix3(_normalMat).normalize();
            b.norm.push(_n0.x, _n0.y, _n0.z, _n1.x, _n1.y, _n1.z, _n2.x, _n2.y, _n2.z);
          }

          if (uvAttr) {
            b.uv.push(
              uvAttr.getX(i0), uvAttr.getY(i0),
              uvAttr.getX(i1), uvAttr.getY(i1),
              uvAttr.getX(i2), uvAttr.getY(i2)
            );
          }
          if (uv1Attr) {
            b.uv1.push(
              uv1Attr.getX(i0), uv1Attr.getY(i0),
              uv1Attr.getX(i1), uv1Attr.getY(i1),
              uv1Attr.getX(i2), uv1Attr.getY(i2)
            );
          }
          assignedCount++;
        }

        // Only replace merged wheel mesh if it cleanly belongs to the 4 wheel quadrants
        if (assignedCount > 0 && strayCount < assignedCount * 0.1) {
          const matName = getMeshMaterialName(mesh);
          const shouldCastShadow = TIRE_MAT_PATTERN.test(matName);
          for (const slot of slots) {
            const center = wheelCenterMap.get(slot)!;
            const invCamberQuat = wheelInvCamberMap.get(slot)!;
            const splitGeo = buildGeometryFromBucket(buckets[slot], center, invCamberQuat);
            if (!splitGeo) continue;
            nextDisposables.push(splitGeo);
            const part = new THREE.Mesh(splitGeo, mesh.material);
            part.castShadow = shouldCastShadow && this.enableShadows;
            part.receiveShadow = TIRE_MAT_PATTERN.test(matName);
            if (shouldCastShadow) nextShadowMeshes.push(part);
            part.matrixAutoUpdate = false;
            part.updateMatrix();
            wheelRigMap.get(slot)!.spinner.add(part);
          }
          removedWheelMeshes.push(mesh);
        }
      }

      // Remove original merged wheel meshes & free their old GPU buffers
      for (const wm of removedWheelMeshes) {
        wm.parent?.remove(wm);
        seenGeos.delete(wm.geometry);
        wm.geometry.dispose();
      }

      // Update smoke/skid contact patch local positions to exact Silvia tires
      const fl = wheelCenterMap.get('FL')!;
      const fr = wheelCenterMap.get('FR')!;
      const rl = wheelCenterMap.get('RL')!;
      const rr = wheelCenterMap.get('RR')!;
      this.frontWheelLocalPositions = [
        new THREE.Vector3(fr.x, 0.04, fr.z),
        new THREE.Vector3(fl.x, 0.04, fl.z),
      ];
      this.rearWheelLocalPositions = [
        new THREE.Vector3(rr.x, 0.04, rr.z),
        new THREE.Vector3(rl.x, 0.04, rl.z),
      ];
    }

    // Track remaining static body geometries and optimize shadow/matrix flags for Android mobile
    for (const geo of seenGeos) {
      nextDisposables.push(geo);
    }

    for (const mesh of allMeshes) {
      if (!mesh.parent) continue; // already split and removed
      const matName = getMeshMaterialName(mesh);
      const isTransparent = WINDOW_MAT_PATTERN.test(matName);
      const isMajorSilhouette = SHADOW_CASTER_PATTERN.test(matName);
      mesh.castShadow = isMajorSilhouette && this.enableShadows;
      mesh.receiveShadow = !isTransparent;
      if (isMajorSilhouette) nextShadowMeshes.push(mesh);
      mesh.updateMatrix();
      mesh.matrixAutoUpdate = false;
    }

    nextBodyGroup.add(modelWrapper);

    // Subtle exhaust backfire flame cones aligned behind the Silvia rear bumper
    const bodyBox = new THREE.Box3().setFromObject(nextBodyGroup);
    const bodySize = bodyBox.getSize(new THREE.Vector3());
    const rearBumperZ = bodyBox.min.z;

    const flameGeo = new THREE.ConeGeometry(0.085, 0.58, 8);
    flameGeo.rotateX(-Math.PI / 2);
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0xff8c1a,
      transparent: true,
      opacity: 0.9,
    });
    nextDisposables.push(flameGeo, flameMat);
    const nextExhaustFlames: THREE.Mesh[] = [];
    for (const ex of [-0.52, 0.52]) {
      const flame = new THREE.Mesh(flameGeo, flameMat);
      flame.position.set(ex, 0.25, rearBumperZ - 0.3);
      flame.visible = false;
      nextExhaustFlames.push(flame);
      nextBodyGroup.add(flame);
    }

    // Fit soft contact shadow directly underneath the Silvia footprint
    const shadowScaleX = (bodySize.x + 0.9) / 2.9;
    const shadowScaleZ = (bodySize.z + 0.9) / 5.4;
    this.shadowPlane.scale.set(shadowScaleX, 1, shadowScaleZ);

    // Atomic swap: remove & dispose any previously mounted external model so zero duplicates or leaks remain
    if (prevBodyGroup.parent) prevBodyGroup.parent.remove(prevBodyGroup);
    if (prevWheelsGroup.parent) prevWheelsGroup.parent.remove(prevWheelsGroup);
    for (const d of prevDisposables) {
      d.dispose();
    }

    this.fallbackBodyGroup.visible = false;
    this.fallbackWheelsGroup.visible = false;

    this.externalBodyGroup = nextBodyGroup;
    this.externalWheelsGroup = nextWheelsGroup;
    this.externalBrakeMats = nextBrakeMats;
    this.externalShadowMeshes = nextShadowMeshes;
    this.externalDisposables = nextDisposables;
    this.externalExhaustFlames = nextExhaustFlames;

    this.bodyPivot.add(this.externalBodyGroup);
    this.root.add(this.externalWheelsGroup);

    this.wheels = newWheels;
    this.exhaustFlames = this.externalExhaustFlames;
    this.hasExternalModel = true;
  }

  public setShadowsEnabled(enableShadows: boolean) {
    this.enableShadows = enableShadows;
    for (const m of this.externalShadowMeshes) {
      m.castShadow = enableShadows;
    }
    this.fallbackBodyGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = enableShadows;
      }
    });
    this.fallbackWheelsGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = enableShadows;
      }
    });
  }

  public applyPreset(preset: CarPreset) {
    // Always keep fallback car synced to preset colors
    this.paintMat.color.set(preset.bodyColor);
    this.accentMat.color.set(preset.accentColor);
    this.caliperMat.color.set(preset.caliperColor);
    this.rimMat.color.set(preset.rimColor);
    this.rebuildWing(preset.wingStyle);
  }

  private rebuildWing(style: CarPreset['wingStyle']) {
    while (this.wingGroup.children.length > 0) {
      const child = this.wingGroup.children[0];
      this.wingGroup.remove(child);
    }
    if (style === 'none') return;

    const strutMat = this.accentMat;
    if (style === 'ducktail') {
      const duck = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.14, 0.28), this.paintMat);
      duck.position.set(0, 1.0, -2.06);
      duck.rotation.x = 0.48;
      this.wingGroup.add(duck);
      return;
    }

    const blade = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.05, style === 'twin' ? 0.34 : 0.28), strutMat);
    blade.position.set(0, style === 'twin' ? 1.38 : 1.28, -1.96);
    blade.rotation.x = 0.1;
    this.wingGroup.add(blade);

    if (style === 'twin') {
      const upper = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.045, 0.22), this.paintMat);
      upper.position.set(0, 1.5, -2.05);
      upper.rotation.x = 0.18;
      this.wingGroup.add(upper);
    }

    for (const ex of [-0.99, 0.99]) {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.3, 0.44), this.paintMat);
      plate.position.set(ex, style === 'twin' ? 1.4 : 1.28, -1.98);
      this.wingGroup.add(plate);
    }
    for (const ux of [-0.48, 0.48]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.42, 0.2), strutMat);
      strut.position.set(ux, 1.08, -1.92);
      strut.rotation.x = -0.18;
      this.wingGroup.add(strut);
    }
  }

  public updateVisuals(params: {
    dt: number;
    steerAngleRad: number;
    wheelSpinSpeed: number;
    rearWheelSpinBoost: number;
    suspensionPitch: number;
    suspensionRoll: number;
    curbBounce: number;
    braking: boolean;
    handbrake: boolean;
    exhaustFlash: number; // 0..1
  }) {
    // Suspension chassis dynamics
    this.bodyPivot.rotation.x = params.suspensionPitch;
    this.bodyPivot.rotation.z = params.suspensionRoll;
    this.bodyPivot.position.y = params.curbBounce;

    // Wheel steering (front only) & rolling spin (rear locks realistically when handbrake is held)
    const twoPi = Math.PI * 2;
    for (const w of this.wheels) {
      if (w.isFront) {
        w.pivot.rotation.y = params.steerAngleRad;
        w.spinner.rotation.x = (w.spinner.rotation.x + params.wheelSpinSpeed * params.dt) % twoPi;
      } else {
        w.pivot.rotation.y = 0;
        const rearSpin = params.handbrake ? 0 : params.wheelSpinSpeed + params.rearWheelSpinBoost;
        w.spinner.rotation.x = (w.spinner.rotation.x + rearSpin * params.dt) % twoPi;
      }
    }

    // Dynamic brake light brightness
    const brakeOn = params.braking || params.handbrake;
    if (this.hasExternalModel) {
      for (const bm of this.externalBrakeMats) {
        bm.emissiveIntensity = brakeOn ? 3.4 : 0.55;
      }
    } else {
      this.brakeLightMat.emissiveIntensity = brakeOn ? 3.2 : 0.65;
    }

    // Exhaust backfire flames
    const showFlame = params.exhaustFlash > 0.08;
    for (const f of this.exhaustFlames) {
      f.visible = showFlame;
      if (showFlame) {
        const s = 0.6 + params.exhaustFlash * 1.1;
        f.scale.set(0.85, 0.85, s);
      }
    }
  }

  private disposeObjectTree(obj: THREE.Object3D) {
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        m.geometry?.dispose();
        for (const mat of getMatArray(m)) {
          mat.dispose();
        }
      }
    });
  }

  private track<T extends { dispose: () => void }>(d: T): T {
    this.disposables.push(d);
    return d;
  }

  public dispose() {
    this.isDisposed = true;
    this.abortController?.abort();
    this.abortController = null;
    for (const d of this.externalDisposables) {
      d.dispose();
    }
    this.externalDisposables = [];
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables = [];
  }
}
