import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  AssetDiagnostics,
  CAR_PRESETS,
  CarPreset,
  ChallengeSummary,
  GameMode,
  GameScreen,
  GameSettings,
  HudTelemetry,
  InputState,
  ModelLoadStatus,
  SILVIA_MODEL_URL,
  SILVIA_MODEL_VERSION,
  TrackMinimapData,
} from './types';
import { createProceduralTextures, ProceduralTextures } from './textures';
import { TrackEnvironment } from './TrackEnvironment';
import { VehicleModel } from './VehicleModel';
import { VehiclePhysics } from './VehiclePhysics';
import { EffectsSystem } from './EffectsSystem';
import { CHALLENGE_TARGET_SCORE, DriftScoring } from './DriftScoring';
import { CameraController } from './CameraController';
import { AudioManager } from './AudioManager';
import { InputManager } from './InputManager';

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export interface EngineCallbacks {
  onTelemetry: (t: HudTelemetry) => void;
  onScreenChange: (screen: GameScreen) => void;
  onChallengeComplete: (summary: ChallengeSummary) => void;
  onModelStatus: (status: ModelLoadStatus) => void;
}

export class GameEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  private isSoftwareGl: boolean;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sunLight: THREE.DirectionalLight;
  private textures: ProceduralTextures;
  private track: TrackEnvironment;
  private vehicleModel: VehicleModel;
  private physics: VehiclePhysics;
  private effects: EffectsSystem;
  private scoring = new DriftScoring();
  private camCtrl = new CameraController();
  private audio = new AudioManager();
  private input: InputManager;

  private screen: GameScreen = 'title';
  private mode: GameMode = 'free';
  private settings: GameSettings;
  private currentPreset: CarPreset = CAR_PRESETS[0];

  private frameId = 0;
  private lastTimeMs = 0;
  private hudEmitAccum = 0;
  private disposed = false;

  // Pre-allocated math helpers (zero GC in loop)
  private _rearLeftWorld = new THREE.Vector3();
  private _rearRightWorld = new THREE.Vector3();

  private boundResize: () => void;
  private boundOrientationChange: () => void;
  private boundContextLost: (e: Event) => void;
  private boundContextRestored: () => void;
  private resizeObserver: ResizeObserver | null = null;
  private orientationTimer: number | null = null;

  constructor(container: HTMLElement, settings: GameSettings, callbacks: EngineCallbacks) {
    this.container = container;
    this.settings = { ...settings };
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    // 1. WebGLRenderer with software WebGL guard & ACES filmic tone mapping
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setSize(width, height);
    const enableShadows = !this.isSoftwareGl && settings.graphicsQuality !== 'low';
    this.renderer.shadowMap.enabled = enableShadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.applyPixelRatio();

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    // 2. Scene, Sky gradient & Horizon-matched fog
    this.scene = new THREE.Scene();
    const skyColor = new THREE.Color(0x9bc4e8);
    this.scene.background = skyColor;
    this.scene.fog = new THREE.FogExp2(0xbad4ea, 0.0021);

    // Studio environment reflections (PMREM RoomEnvironment) on every device
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = envTex;
    pmrem.dispose();

    // Procedural sunlit sky dome
    this.buildSkyDome();

    // 3. Camera
    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.25, 1100);

    // 4. Balanced warm/cool outdoor motorsport lighting rig
    const hemi = new THREE.HemisphereLight(0xc2e2ff, 0x4c6036, 0.85);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 2.2);
    this.sunLight.position.set(110, 145, -70);
    this.sunLight.castShadow = enableShadows;
    const shadowSize = settings.graphicsQuality === 'high' ? 2048 : 1024;
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 360;
    const sd = 85;
    this.sunLight.shadow.camera.left = -sd;
    this.sunLight.shadow.camera.right = sd;
    this.sunLight.shadow.camera.top = sd;
    this.sunLight.shadow.camera.bottom = -sd;
    this.sunLight.shadow.bias = -0.0006;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    const rimFill = new THREE.DirectionalLight(0x9dc2f0, 0.52);
    rimFill.position.set(-100, 55, 110);
    this.scene.add(rimFill);

    // 5. Procedural textures & full 3D circuit
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.textures = createProceduralTextures(maxAniso);

    this.track = new TrackEnvironment(this.textures, enableShadows);
    this.scene.add(this.track.group);

    // 6. Player RWD Drift Coupe & physics (starts with procedural fallback, upgrades seamlessly to Silvia S15 GLB)
    this.vehicleModel = new VehicleModel(this.currentPreset, this.textures.contactShadow, enableShadows);
    this.scene.add(this.vehicleModel.root);
    this.physics = new VehiclePhysics(this.currentPreset);
    this.startLoadExternalCar();

    // 7. Tire smoke, skid marks, sparks
    this.effects = new EffectsSystem(this.textures.smokePuff, settings.graphicsQuality);
    this.scene.add(this.effects.group);

    // Place car cleanly on the Start / Finish straight
    const spawn = this.track.getSpawnTransform();
    this.physics.reset(spawn.x, spawn.z, spawn.yaw, this.track.startFinishIndex - 4);
    this.syncCarTransform();
    this.camCtrl.updateTitleCamera(this.camera, 0, this.physics.x, this.physics.z);

    // 8. Audio defaults
    this.audio.setMuted(settings.audioMuted);
    this.audio.setVolume(settings.audioVolume);

    // 9. Input manager
    this.input = new InputManager({
      onReset: () => {
        if (this.screen === 'playing') this.resetVehicle();
      },
      onCameraSwitch: () => {
        if (this.screen === 'playing') this.cycleCamera();
      },
      onPauseToggle: () => {
        if (this.screen === 'playing') this.pause();
        else if (this.screen === 'paused') this.resume();
      },
      onStartConfirm: () => {
        if (this.screen === 'title') this.startGame(this.mode);
      },
      onFirstInteract: () => this.audio.unlock(),
    });

    // 10. Pre-warm shaders on GPU devices
    if (!this.isSoftwareGl) {
      try {
        this.renderer.compile(this.scene, this.camera);
      } catch {
        // ignore
      }
    }

    // 11. Resize, orientationchange & WebGL context listeners
    this.boundResize = this.handleResize.bind(this);
    this.boundOrientationChange = () => {
      this.handleResize();
      if (this.orientationTimer !== null) window.clearTimeout(this.orientationTimer);
      this.orientationTimer = window.setTimeout(() => {
        this.orientationTimer = null;
        this.handleResize();
      }, 150);
    };
    this.boundContextLost = (e: Event) => {
      e.preventDefault();
    };
    this.boundContextRestored = () => {
      this.handleResize();
    };
    window.addEventListener('resize', this.boundResize);
    window.addEventListener('orientationchange', this.boundOrientationChange);
    window.visualViewport?.addEventListener('resize', this.boundResize);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }
    this.renderer.domElement.addEventListener('webglcontextlost', this.boundContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.boundContextRestored);

    // Emit initial telemetry snapshot
    this.emitTelemetry();

    // Start render loop
    this.lastTimeMs = performance.now();
    this.scheduleNextFrame();
  }

  public getMinimapData(): TrackMinimapData {
    return this.track.minimapData;
  }

  public startGame(mode: GameMode) {
    this.audio.unlock();
    this.mode = mode;
    this.screen = 'playing';
    this.track.setChallengeMarkersVisible(mode === 'challenge');
    this.effects.clearSkidMarks();
    this.scoring.reset(mode);
    const spawn = this.track.getSpawnTransform();
    this.physics.reset(spawn.x, spawn.z, spawn.yaw, this.track.startFinishIndex - 4);
    this.syncCarTransform();
    this.camCtrl.resetToCar(this.camera, this.physics.x, this.physics.z, this.physics.yaw);
    this.input.clearAll();
    this.audio.setPaused(false);
    this.callbacks.onScreenChange('playing');
    this.emitTelemetry();
  }

  public restart() {
    this.startGame(this.mode);
  }

  public pause() {
    if (this.screen !== 'playing') return;
    this.screen = 'paused';
    this.input.clearAll();
    this.audio.setPaused(true);
    this.callbacks.onScreenChange('paused');
  }

  public resume() {
    if (this.screen !== 'paused') return;
    this.audio.unlock();
    this.screen = 'playing';
    this.audio.setPaused(false);
    this.lastTimeMs = performance.now();
    this.callbacks.onScreenChange('playing');
  }

  public goToTitle() {
    this.screen = 'title';
    this.input.clearAll();
    this.audio.setPaused(true);
    this.track.setChallengeMarkersVisible(false);
    const spawn = this.track.getSpawnTransform();
    this.physics.reset(spawn.x, spawn.z, spawn.yaw, this.track.startFinishIndex - 4);
    this.syncCarTransform();
    this.callbacks.onScreenChange('title');
  }

  public resetVehicle() {
    // Respawn car smoothly back on centerline of current track section!
    const sample = this.track.getSampleAtIndex(this.physics.lastTrackIndex);
    const yaw = Math.atan2(sample.tx, sample.tz);
    this.physics.reset(sample.x, sample.z, yaw, this.physics.lastTrackIndex);
    this.effects.breakSkidLine();
    this.syncCarTransform();
    this.camCtrl.resetToCar(this.camera, this.physics.x, this.physics.z, this.physics.yaw);
    this.emitTelemetry();
  }

  public cycleCamera() {
    this.camCtrl.cycleMode(this.physics.yaw);
    this.emitTelemetry();
  }

  public orbitDrag(deltaYawRad: number, deltaPitchRad: number) {
    this.camCtrl.orbitDrag(deltaYawRad, deltaPitchRad);
  }

  public orbitZoom(deltaDist: number) {
    this.camCtrl.orbitZoom(deltaDist);
  }

  public resetOrbitCamera() {
    this.camCtrl.resetOrbit(this.physics.yaw);
  }

  public selectCar(preset: CarPreset) {
    this.currentPreset = preset;
    this.physics.setPreset(preset);
    this.vehicleModel.applyPreset(preset);
  }

  public setTouchControl(control: keyof InputState, pressed: boolean) {
    this.input.setTouchControl(control, pressed);
  }

  public retryLoadCarModel() {
    this.startLoadExternalCar(false);
  }

  public forceRefreshCarModel() {
    this.startLoadExternalCar(true);
  }

  public async clearCarModelCache(): Promise<void> {
    await this.vehicleModel.clearCachedModel(SILVIA_MODEL_URL, SILVIA_MODEL_VERSION);
    this.callbacks.onModelStatus({
      state: this.vehicleModel.hasExternalModel ? 'loaded' : 'error',
      stage: this.vehicleModel.hasExternalModel ? 'MODEL READY' : 'ERROR',
      progressPercent: this.vehicleModel.hasExternalModel ? 100 : null,
      downloadedBytes: this.vehicleModel.getDiagnostics().downloadedBytes,
      expectedBytes: this.vehicleModel.getDiagnostics().expectedBytes,
      diagnostics: this.vehicleModel.getDiagnostics(),
    });
  }

  public getAssetDiagnostics(): AssetDiagnostics {
    return this.vehicleModel.getDiagnostics();
  }

  private startLoadExternalCar(forceRefresh = false) {
    const enableShadows = !this.isSoftwareGl && this.settings.graphicsQuality !== 'low';
    const maxAniso =
      this.settings.graphicsQuality === 'low'
        ? 2
        : Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    this.vehicleModel.loadExternalModel(SILVIA_MODEL_URL, {
      version: SILVIA_MODEL_VERSION,
      forceRefresh,
      maxAnisotropy: maxAniso,
      enableShadows,
      onStatus: (status) => this.callbacks.onModelStatus(status),
      onReady: () => {
        if (!this.disposed && !this.isSoftwareGl) {
          try {
            this.renderer.compile(this.scene, this.camera);
          } catch {
            // ignore
          }
        }
      },
    });
  }

  public applySettings(next: GameSettings) {
    this.settings = { ...next };
    this.audio.setMuted(next.audioMuted);
    this.audio.setVolume(next.audioVolume);
    this.applyPixelRatio();

    const enableShadows = !this.isSoftwareGl && next.graphicsQuality !== 'low';
    this.renderer.shadowMap.enabled = enableShadows;
    this.sunLight.castShadow = enableShadows;
    this.vehicleModel.setShadowsEnabled(enableShadows);
  }

  private applyPixelRatio() {
    if (this.isSoftwareGl) {
      this.renderer.setPixelRatio(1);
      return;
    }
    const maxDpr =
      this.settings.graphicsQuality === 'low'
        ? 1.0
        : this.settings.graphicsQuality === 'medium'
        ? 1.5
        : Math.min(window.devicePixelRatio || 1, 2.0);
    this.renderer.setPixelRatio(maxDpr);
  }

  private buildSkyDome() {
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, '#2d68b2'); // crisp zenith blue
    grad.addColorStop(0.45, '#76aee0'); // bright mid sky
    grad.addColorStop(0.75, '#c7def0'); // sunlit horizon haze
    grad.addColorStop(1.0, '#dde7d8'); // subtle ground bounce mist
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 16, 256);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(580, 24, 16),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false })
    );
    this.scene.add(sky);
  }

  private handleResize() {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, true);
    this.applyPixelRatio();
  }

  private syncCarTransform() {
    this.vehicleModel.root.position.set(this.physics.x, 0, this.physics.z);
    this.vehicleModel.root.rotation.y = this.physics.yaw;
    // Keep shadow frustum tightly centered around the player car for razor-sharp shadows everywhere!
    if (this.sunLight.castShadow) {
      this.sunLight.target.position.set(this.physics.x, 0, this.physics.z);
      this.sunLight.position.set(this.physics.x + 80, 110, this.physics.z - 55);
    }
  }

  private scheduleNextFrame() {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(() => this.tick(), 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = requestAnimationFrame(() => this.tick());
    }
  }

  private tick() {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = (now - this.lastTimeMs) / 1000;
    this.lastTimeMs = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    if (this.screen === 'title') {
      this.camCtrl.updateTitleCamera(this.camera, dt, this.physics.x, this.physics.z);
      // Subtle parked car idle light glow
      this.vehicleModel.updateVisuals({
        dt,
        steerAngleRad: 0.22,
        wheelSpinSpeed: 0,
        rearWheelSpinBoost: 0,
        suspensionPitch: 0,
        suspensionRoll: 0,
        curbBounce: 0,
        braking: false,
        handbrake: false,
        exhaustFlash: 0,
      });
    } else if (this.screen === 'playing') {
      const inp = this.input.getState();

      // Step physics
      const res = this.physics.step(dt, inp, this.track, this.settings.steeringSensitivity);

      if (res.impactStrength > 0.08) {
        this.camCtrl.addShake(res.impactStrength * 0.85);
        this.effects.emitSparks(res.impactPosX, res.impactPosZ, res.impactStrength);
        this.audio.playImpact(res.impactStrength);
      }
      if (res.justShifted) {
        this.audio.playGearShift(res.shiftUp);
      }

      this.syncCarTransform();

      // Update visual car model
      this.vehicleModel.updateVisuals({
        dt,
        steerAngleRad: this.physics.steerAngle,
        wheelSpinSpeed: this.physics.forwardSpeed / this.vehicleModel.wheelRadius,
        rearWheelSpinBoost: this.physics.wheelSpinBoost,
        suspensionPitch: this.physics.suspensionPitch,
        suspensionRoll: this.physics.suspensionRoll,
        curbBounce: this.physics.curbBounce,
        braking: inp.brake,
        handbrake: inp.handbrake,
        exhaustFlash: this.physics.exhaustFlash,
      });

      // Compute world positions of rear wheel contact patches (zero GC)
      this.vehicleModel.root.updateMatrixWorld(true);
      this._rearLeftWorld.copy(this.vehicleModel.rearWheelLocalPositions[0]).applyMatrix4(this.vehicleModel.root.matrixWorld);
      this._rearRightWorld.copy(this.vehicleModel.rearWheelLocalPositions[1]).applyMatrix4(this.vehicleModel.root.matrixWorld);

      // Update smoke, skid marks, sparks
      this.effects.update(
        dt,
        this._rearLeftWorld,
        this._rearRightWorld,
        this.physics.vx,
        this.physics.vz,
        this.physics.speed,
        this.physics.rearSlipIntensity,
        inp.brake || inp.handbrake,
        this.physics.offTrack
      );

      // Drift scoring & lap progression
      const scoreRes = this.scoring.update({
        dt,
        isDrifting: this.physics.isDrifting,
        driftAngleDeg: this.physics.driftAngleDeg,
        speedMs: this.physics.speed,
        offTrack: this.physics.offTrack,
        impactStrength: res.impactStrength,
        track: this.track,
        sampleIndex: this.physics.lastTrackIndex,
      });

      if (scoreRes.bankedJustNow) {
        this.audio.playBankChime();
      }
      if (scoreRes.challengeEnded) {
        this.screen = 'challenge_complete';
        this.input.clearAll();
        this.audio.setPaused(true);
        this.callbacks.onChallengeComplete(this.scoring.buildChallengeSummary());
        this.callbacks.onScreenChange('challenge_complete');
      }

      // Dynamic camera follow
      this.camCtrl.updateDriving(
        this.camera,
        dt,
        this.physics.x,
        this.physics.z,
        this.physics.yaw,
        this.physics.vx,
        this.physics.vz,
        this.physics.speed,
        this.physics.driftAngleRad,
        res.onCurb
      );

      // Dynamic Web Audio feedback
      this.audio.update({
        active: true,
        rpm: this.physics.rpm,
        maxRpm: this.physics.maxRpm,
        speedMs: this.physics.speed,
        throttle: inp.throttle,
        slipIntensity: this.physics.rearSlipIntensity,
        handbrake: inp.handbrake,
      });

      // Emit HUD telemetry at ~20 Hz so React stays super responsive
      this.hudEmitAccum += dt;
      if (this.hudEmitAccum >= 0.05) {
        this.hudEmitAccum = 0;
        this.emitTelemetry();
      }
    }

    this.renderer.render(this.scene, this.camera);
    this.scheduleNextFrame();
  }

  private emitTelemetry() {
    const inp = this.input.getState();
    const mm = this.track.toMinimapCoord(this.physics.x, this.physics.z);
    this.callbacks.onTelemetry({
      speedKmh: Math.round(this.physics.speed * 3.6),
      rpm: Math.round(this.physics.rpm),
      maxRpm: this.physics.maxRpm,
      gear: this.physics.gear,
      totalScore: Math.round(this.scoring.totalScore),
      currentDriftScore: Math.round(this.scoring.currentDriftScore),
      comboMultiplier: this.scoring.comboMultiplier,
      comboTimerRatio: this.scoring.getComboTimerRatio(),
      driftAngleDeg: Math.round(this.physics.driftAngleDeg),
      isDrifting: this.physics.isDrifting,
      bestScore: Math.round(this.scoring.bestScore),
      lap: this.scoring.lap,
      totalLaps: this.mode === 'challenge' ? this.scoring.totalLapsChallenge : 0,
      lapTimeSec: this.scoring.lapTimeSec,
      bestLapSec: this.scoring.bestLapSec,
      challengeTimeLeftSec: this.scoring.challengeTimeLeftSec,
      challengeTargetScore: CHALLENGE_TARGET_SCORE,
      maxCombo: this.scoring.maxCombo,
      lastBankedPopup: this.scoring.lastBankedPopup,
      cameraMode: this.camCtrl.mode,
      offTrack: this.physics.offTrack,
      wrongWay: this.physics.wrongWay,
      carNormX: mm.x,
      carNormY: mm.y,
      carYawRad: this.physics.yaw,
      brakeActive: inp.brake,
      handbrakeActive: inp.handbrake,
      steerAngleNorm: this.physics.steerAngle / 0.62,
    });
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    if (this.orientationTimer !== null) {
      window.clearTimeout(this.orientationTimer);
      this.orientationTimer = null;
    }
    window.removeEventListener('resize', this.boundResize);
    window.removeEventListener('orientationchange', this.boundOrientationChange);
    window.visualViewport?.removeEventListener('resize', this.boundResize);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.renderer.domElement.removeEventListener('webglcontextlost', this.boundContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.boundContextRestored);
    this.input.dispose();
    this.audio.dispose();
    this.effects.dispose();
    this.vehicleModel.dispose();
    this.track.dispose();
    this.textures.dispose();
    this.renderer.dispose();
  }
}
