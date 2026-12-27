import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';
import {
  type CameraMode,
  type CarCustomization,
  type CarHudSnapshot,
  type GameMode,
  type GamePhase,
  type GraphicsSettings,
  type HudState,
  type InputState,
  type NetCarState,
  type OnlinePlayerInfo,
  type RaceResultEntry,
  type TrackId,
} from './types';
import { TRACKS, getLightingProfile } from './tracks';
import {
  buildTrackSpline,
  getStartGridPose,
  sortRaceStandings,
  type TrackSpline,
} from './trackMath';
import {
  createInitialCarState,
  resolveCarCollision,
  stepCarPhysics,
  type CarPhysicsState,
} from './physics';
import { BOT_ROSTER, computeBotInput, type BotProfile } from './bots';
import { createTexturePack, type ProceduralTexturePack } from './textures';
import { createCarModel, type CarModelRig } from './carModel';
import { buildTrackWorld, createHdrSkyScene, type BuiltTrackWorld } from './trackBuilder';
import { VolumetricSmokeSystem } from './shaders/volumetricSmoke';
import { createPostPipeline, type PostPipelineHandle } from './shaders/postPipeline';
import { getAtmosphereProfile } from './shaders/atmosphere';
import { RacingAudioEngine } from './audio';
import { computeTargetPixelRatio, detectMobileDevice, triggerHaptic, type GyroMode } from './settings';
import {
  advanceSectorTelemetry,
  computeAeroMode,
  createSectorTracker,
  sampleGhostPose,
  stepTireTemperature,
  type GhostFrame,
  type SectorTrackerState,
} from './telemetry';

interface ActiveActor {
  id: string;
  label: string;
  isPlayer: boolean;
  isP1: boolean;
  isP2: boolean;
  isBot: boolean;
  isRemote: boolean;
  botProfile?: BotProfile;
  custom: CarCustomization;
  physics: CarPhysicsState;
  model: CarModelRig;
  remoteTarget?: NetCarState;
  sectorTracker: SectorTrackerState;
  tireTempC: number;
}

export interface EngineCallbacks {
  onHudUpdate: (hud: HudState) => void;
  onPhaseChange: (phase: GamePhase) => void;
  onLocalCarState?: (state: NetCarState) => void;
  onTrackBoundsReady?: (spline: TrackSpline) => void;
}

export interface EngineOptions {
  container: HTMLElement;
  callbacks: EngineCallbacks;
  initialTrack: TrackId;
  initialMode: GameMode;
  initialLaps: number;
  initialBotCount: number;
  initialP1Car: CarCustomization;
  initialP2Car: CarCustomization;
  initialGraphics: GraphicsSettings;
}

// Pre-allocated scratch math helpers (zero GC inside render loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _sunProj = new THREE.Vector3();
const _carProj = new THREE.Vector3();
const _exhProj = new THREE.Vector3();
const _screenSun = new THREE.Vector2();
const _screenCar = new THREE.Vector2();
const _screenExh = new THREE.Vector2();
const _velDir = new THREE.Vector2();
const _sunViewDir = new THREE.Vector3();
const _invProj = new THREE.Matrix4();

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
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

export class RacingEngine {
  readonly isSoftwareGl: boolean;
  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera1: THREE.PerspectiveCamera;
  private camera2: THREE.PerspectiveCamera;
  private pmremGenerator: THREE.PMREMGenerator;
  private baseEnvMap: THREE.Texture;
  private cubeRenderTarget: THREE.WebGLCubeRenderTarget;
  private cubeCamera: THREE.CubeCamera;
  private csm: CSM | null = null;
  private fallbackKeyLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private postPipeline: PostPipelineHandle | null = null;
  private textures: ProceduralTexturePack | null = null;
  private world: BuiltTrackWorld | null = null;
  private smoke: VolumetricSmokeSystem | null = null;
  private audio = new RacingAudioEngine();

  private trackId: TrackId;
  private spline: TrackSpline;
  private mode: GameMode;
  private laps: number;
  private botCount: number;
  private p1Car: CarCustomization;
  private p2Car: CarCustomization;
  private graphics: GraphicsSettings;
  private phase: GamePhase = 'title';
  private garageOpen = false;
  private cameraMode: CameraMode = 'chase';
  private onlinePlayers: OnlinePlayerInfo[] = [];
  private localPlayerId: string | null = null;

  private actors: ActiveActor[] = [];
  private keys = new Set<string>();
  private frameId = 0;
  private disposed = false;
  private lastTimestamp = performance.now();
  private elapsedTime = 0;
  private lastHudPush = 0;
  private lastNetPush = 0;
  private lastCubeUpdate = -10;
  private resizeObserver: ResizeObserver;

  private countdownTimer = 0; // seconds remaining before GO
  private lastCountdownBeep = -1;
  private goFlash = 0;
  private raceTimeMs = 0;
  private hitstopTimer = 0;
  private shakeTrauma = 0;
  private draftingMap = new Map<string, boolean>();
  private bestLapFlashTimer = 0;
  private lastP1BestLap: number | null = null;
  private pointerX = 0; // -1..1 for subtle title camera parallax
  private pointerY = 0;
  private orbitAngle = 0.88; // dramatic front-side 3/4 hero angle
  private resultsSnapshot: RaceResultEntry[] = [];
  private sessionBestSectorsMs: [number | null, number | null, number | null] = [null, null, null];
  private currentLapGhostRecording: GhostFrame[] = [];
  private bestLapGhostFrames: GhostFrame[] = [];
  private ghostLastSampleMs = -100;
  private ghostLastBestLapMs: number | null = null;
  private ghostModel: CarModelRig | null = null;
  private ghostSpin = 0;

  private cam1Pos = new THREE.Vector3(0, 6, -12);
  private cam1Look = new THREE.Vector3(0, 1, 0);
  private cam2Pos = new THREE.Vector3(0, 6, -12);
  private cam2Look = new THREE.Vector3(0, 1, 0);

  // Interactive Photo Mode state
  private photoMode = false;
  private photoOrbit = { yaw: 0.78, pitch: 0.14, dist: 5.8, height: 0.82, fov: 40, exposure: 1.08 };
  // Touch driving inputs (merged into P1 controls on mobile/tablet)
  private touchInput: Partial<InputState> = {};
  // Mobile device detection & battery/thermal pause state
  private isMobile = false;
  private pageHidden = false;
  // Touch camera look & gyroscope state (smoothly offsets camera without fighting steering)
  private camYawOffset = 0;
  private camPitchOffset = 0;
  private camDragActive = false;
  private camIdleTime = 0;
  private gyroMode: GyroMode = 'camera';
  private gyroRoll = 0;
  private gyroPitch = 0;
  private gyroActive = false;
  // Adaptive low-end dynamic resolution scaler
  private activeResScale = 1.0;
  private slowFrameAccum = 0;
  private slowFrameTimer = 0;
  private slowFrameCount = 0;
  private hapticsEnabled = true;

  constructor(options: EngineOptions) {
    this.container = options.container;
    this.callbacks = options.callbacks;
    this.trackId = options.initialTrack;
    this.mode = options.initialMode;
    this.laps = options.initialLaps;
    this.botCount = options.initialBotCount;
    this.p1Car = { ...options.initialP1Car };
    this.p2Car = { ...options.initialP2Car };
    this.graphics = { ...options.initialGraphics };
    this.spline = buildTrackSpline(TRACKS[this.trackId], 320);

    this.isSoftwareGl = detectSoftwareGl();
    this.isMobile = detectMobileDevice();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl && !this.isMobile,
      powerPreference: this.isMobile ? 'default' : 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = TRACKS[this.trackId].exposure;
    this.activeResScale = Math.max(0.5, Math.min(1.0, this.graphics.resolutionScale));
    this.renderer.setPixelRatio(this.computeEffectivePixelRatio());
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && this.graphics.shadowQuality !== 'off' && this.graphics.cascadedShadows;
    this.renderer.shadowMap.type = this.graphics.shadowQuality === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.setAttribute('data-testid', 'game-canvas');
    this.container.appendChild(this.renderer.domElement);

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);

    this.scene = new THREE.Scene();
    this.camera1 = new THREE.PerspectiveCamera(62, w / h, 0.3, 1400);
    this.camera2 = new THREE.PerspectiveCamera(62, (w * 0.5) / h, 0.3, 1400);

    // HDR Skybox PMREM environment map generator (baked per track inside rebuildWorldAndActors)
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.pmremGenerator.compileEquirectangularShader();
    const initCfg = TRACKS[this.trackId];
    const initSky = createHdrSkyScene(initCfg, new THREE.Vector3(...initCfg.sunDirection).normalize());
    this.baseEnvMap = this.pmremGenerator.fromScene(initSky, 0.015).texture;
    initSky.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        (obj as THREE.Mesh).geometry.dispose();
        const mat = (obj as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat.dispose();
      }
    });
    this.scene.environment = this.baseEnvMap;

    // Live CubeCamera for dynamic reflections on hero car paint & glass
    const cubeRes = this.isSoftwareGl || this.isMobile ? 64 : 128;
    this.cubeRenderTarget = new THREE.WebGLCubeRenderTarget(cubeRes, {
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
    this.cubeCamera = new THREE.CubeCamera(0.8, 950, this.cubeRenderTarget);
    this.scene.add(this.cubeCamera);

    // Three-point warm/cool outdoor lighting rig
    this.hemiLight = new THREE.HemisphereLight(0x8ec5f0, 0x5e5645, 1.15);
    this.scene.add(this.hemiLight);

    this.fallbackKeyLight = new THREE.DirectionalLight(0xffdfb0, 2.5);
    this.fallbackKeyLight.position.set(80, 55, -60);
    this.scene.add(this.fallbackKeyLight);

    this.rimLight = new THREE.DirectionalLight(0x9bc4f5, 0.55);
    this.rimLight.position.set(-70, 30, 80);
    this.scene.add(this.rimLight);

    // Allocate post-processing lazily only when enabled to save mobile GPU RAM
    this.syncPostPipeline();

    // Build initial world & grid
    this.rebuildWorldAndActors();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera1);
    }

    // Event bindings
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerdown', this.handleFirstGestureUnlock, { passive: true });
    window.addEventListener('touchstart', this.handleFirstGestureUnlock, { passive: true });
    window.addEventListener('orientationchange', this.handleOrientationChange);
    window.addEventListener('resize', this.handleWindowResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    document.body.dataset.state = 'title';
    this.lastTimestamp = performance.now();
    this.tick(this.lastTimestamp);
  }

  private handleFirstGestureUnlock = (): void => {
    this.audio.unlock();
  };

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
  };

  private handleContextRestored = (): void => {
    if (this.disposed) return;
    this.rebuildWorldAndActors();
    this.applyRenderResolution();
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera1);
    }
  };

  private syncPostPipeline(): void {
    const wantsPost =
      !this.isSoftwareGl &&
      this.graphics.postProcessing &&
      this.graphics.lightingEnabled &&
      this.graphics.preset !== 'fast';
    if (wantsPost && !this.postPipeline) {
      this.postPipeline = createPostPipeline(this.renderer, this.scene, this.camera1, {
        isMobile: this.isMobile,
      });
    } else if (!wantsPost && this.postPipeline) {
      this.postPipeline.dispose();
      this.postPipeline = null;
    }
  }

  private computeEffectivePixelRatio(): number {
    return computeTargetPixelRatio({
      isSoftwareGl: this.isSoftwareGl,
      isMobile: this.isMobile,
      width: this.container.clientWidth || window.innerWidth,
      height: this.container.clientHeight || window.innerHeight,
      devicePixelRatio: window.devicePixelRatio || 1,
      preset: this.graphics.preset,
      resolutionScale: this.graphics.resolutionScale,
      activeResScale: this.activeResScale,
    });
  }

  private applyRenderResolution(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const pr = this.computeEffectivePixelRatio();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    if (this.postPipeline) {
      this.postPipeline.resize(w, h);
    }
  }

  private handleResize(): void {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.applyRenderResolution();
    if (this.mode === 'split2p' && this.phase !== 'title') {
      this.camera1.aspect = (w * 0.5) / h;
      this.camera2.aspect = (w * 0.5) / h;
      this.camera2.updateProjectionMatrix();
    } else {
      this.camera1.aspect = w / h;
    }
    this.camera1.updateProjectionMatrix();
  }

  private handlePointerMove = (e: PointerEvent): void => {
    this.pointerX = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    this.pointerY = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
  };

  private handleWindowResize = (): void => {
    this.handleResize();
  };

  private handleOrientationChange = (): void => {
    window.setTimeout(() => this.handleResize(), 120);
  };

  private handleVisibilityChange = (): void => {
    this.pageHidden = document.hidden;
    if (this.pageHidden) {
      this.keys.clear();
      this.touchInput = {};
      this.camDragActive = false;
      this.audio.suspend();
    } else {
      this.lastTimestamp = performance.now();
      if (this.phase === 'playing' && !this.photoMode) {
        this.audio.resume();
      }
    }
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.touchInput = {};
    this.camDragActive = false;
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      const target = e.target as HTMLElement | null;
      if (!target || (target.tagName !== 'INPUT' && target.tagName !== 'SELECT' && target.tagName !== 'TEXTAREA')) {
        e.preventDefault();
      }
    }
    this.audio.unlock();
    this.keys.add(e.code);

    if (e.code === 'KeyC' && !e.repeat && this.phase === 'playing') {
      this.cycleCamera();
    }
    if (e.code === 'KeyM' && !e.repeat) {
      this.toggleMute();
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private restoreMaterialHooks(root: THREE.Object3D | null | undefined): void {
    if (!root) return;
    root.traverse((obj) => {
      const matProp = (obj as THREE.Mesh).material;
      if (!matProp) return;
      const mats = Array.isArray(matProp) ? matProp : [matProp];
      for (const mat of mats) {
        if (!mat || !mat.userData.__hasSavedHook) continue;
        const origCompile = mat.userData.__origOnBeforeCompile as THREE.Material['onBeforeCompile'] | null;
        const origKey = mat.userData.__origCacheKey as THREE.Material['customProgramCacheKey'] | null;
        if (origCompile) {
          mat.onBeforeCompile = origCompile;
        } else {
          delete (mat as { onBeforeCompile?: THREE.Material['onBeforeCompile'] }).onBeforeCompile;
        }
        if (origKey) {
          mat.customProgramCacheKey = origKey;
        } else {
          delete (mat as { customProgramCacheKey?: THREE.Material['customProgramCacheKey'] }).customProgramCacheKey;
        }
        mat.userData.__csmInstance = null;
        mat.needsUpdate = true;
      }
    });
  }

  private syncCsmMaterials(): void {
    if (!this.csm) return;
    const activeCsm = this.csm;
    const setupOnObject = (root: THREE.Object3D | null | undefined) => {
      if (!root) return;
      root.traverse((obj) => {
        const matProp = (obj as THREE.Mesh).material;
        if (!matProp) return;
        const mats = Array.isArray(matProp) ? matProp : [matProp];
        for (const mat of mats) {
          if (
            !mat ||
            !(mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial)
          ) {
            continue;
          }
          if (mat.userData.__csmInstance === activeCsm) continue;
          if (!mat.userData.__hasSavedHook) {
            mat.userData.__hasSavedHook = true;
            mat.userData.__origOnBeforeCompile = Object.prototype.hasOwnProperty.call(mat, 'onBeforeCompile')
              ? mat.onBeforeCompile
              : null;
            mat.userData.__origCacheKey = Object.prototype.hasOwnProperty.call(mat, 'customProgramCacheKey')
              ? mat.customProgramCacheKey
              : null;
          }
          const origCompile = mat.userData.__origOnBeforeCompile as THREE.Material['onBeforeCompile'] | null;
          const origKey = mat.userData.__origCacheKey as THREE.Material['customProgramCacheKey'] | null;
          activeCsm.setupMaterial(mat);
          const csmCompile = mat.onBeforeCompile;
          if (origCompile) {
            mat.onBeforeCompile = function (shader, renderer) {
              origCompile.call(this, shader, renderer);
              csmCompile.call(this, shader, renderer);
            };
          }
          mat.customProgramCacheKey = function () {
            const base = origKey ? origKey.call(this) : 'std';
            return `${base}-csm-${activeCsm.cascades}-${activeCsm.fade ? 1 : 0}`;
          };
          mat.userData.__csmInstance = activeCsm;
          mat.needsUpdate = true;
        }
      });
    };
    setupOnObject(this.world?.group);
    for (const actor of this.actors) {
      setupOnObject(actor.model.root);
    }
  }

  private setupCsm(sunDir: THREE.Vector3, sunColor: string, sunIntensity: number): void {
    if (this.csm) {
      this.csm.remove();
      this.csm.dispose();
      this.csm = null;
      // Restore custom shader hooks (POM, SSS, foliage flutter, clearcoat) stripped by CSM.dispose()
      this.restoreMaterialHooks(this.world?.group);
      for (const actor of this.actors) {
        this.restoreMaterialHooks(actor.model.root);
      }
    }

    const useLighting = this.graphics.lightingEnabled;
    const useCsm = useLighting && !this.isSoftwareGl && this.graphics.cascadedShadows && this.graphics.shadowQuality !== 'off';
    this.renderer.shadowMap.enabled = useCsm;
    this.renderer.shadowMap.type = this.graphics.shadowQuality === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.fallbackKeyLight.visible = useLighting && !useCsm;
    this.fallbackKeyLight.color.set(sunColor);
    this.fallbackKeyLight.intensity = useLighting ? sunIntensity : 0;
    this.fallbackKeyLight.position.copy(sunDir).multiplyScalar(140);

    if (useCsm) {
      const isMedium = this.graphics.shadowQuality === 'medium';
      const lp = getLightingProfile(TRACKS[this.trackId], this.graphics.sunlightStyle);
      this.csm = new CSM({
        maxFar: isMedium ? 200 : 280,
        cascades: isMedium ? 2 : 3,
        mode: 'practical',
        parent: this.scene,
        shadowMapSize: isMedium ? 1024 : 2048,
        shadowBias: -0.00024,
        lightDirection: sunDir.clone().negate(),
        lightIntensity: sunIntensity,
        camera: this.camera1,
      });
      this.csm.fade = true;
      for (const light of this.csm.lights) {
        light.color.set(sunColor);
        light.shadow.bias = -0.00024;
        light.shadow.normalBias = isMedium ? 0.032 : 0.020;
        light.shadow.radius = isMedium ? lp.shadowRadiusMedium : lp.shadowRadiusHigh;
      }
      this.syncCsmMaterials();
    }
  }

  private clearActors(): void {
    for (const a of this.actors) {
      this.scene.remove(a.model.root);
      a.model.dispose();
    }
    this.actors = [];
    if (this.ghostModel) {
      this.scene.remove(this.ghostModel.root);
      this.ghostModel.dispose();
      this.ghostModel = null;
    }
  }

  private rebuildWorldAndActors(): void {
    const config = TRACKS[this.trackId];
    this.spline = buildTrackSpline(config, 320);
    this.callbacks.onTrackBoundsReady?.(this.spline);

    // Tear down old world
    if (this.world) {
      this.scene.remove(this.world.group);
      this.world.dispose();
      this.world = null;
    }
    if (this.textures) {
      this.textures.dispose();
      this.textures = null;
    }
    if (this.smoke) {
      this.scene.remove(this.smoke.mesh);
      this.smoke.dispose();
      this.smoke = null;
    }
    this.clearActors();

    // Scene atmosphere & horizon-matched fog
    const initLp = getLightingProfile(config, this.graphics.sunlightStyle);
    this.scene.background = new THREE.Color(config.skyHorizonColor);
    this.scene.fog = new THREE.FogExp2(config.fogColor, config.fogDensity);
    this.renderer.toneMappingExposure = initLp.exposure;

    this.hemiLight.color.set(config.hemiSkyColor);
    this.hemiLight.groundColor.set(config.hemiGroundColor);
    this.hemiLight.intensity = initLp.hemiIntensity;

    // Generate photoscanned/procedural textures & world meshes
    this.textures = createTexturePack(this.renderer, config.curbColorA, config.curbColorB, {
      isMobile: this.isMobile,
    });
    this.world = buildTrackWorld(config, this.spline, this.textures, {
      pomEnabled: this.graphics.parallaxOcclusion,
      leafTranslucencyEnabled: this.graphics.leafTranslucency,
      rippleEnabled: this.graphics.rippleSimulation,
      isSoftwareGl: this.isSoftwareGl,
    });
    this.scene.add(this.world.group);

    // Bake photorealistic HDR Skybox PMREM environment matching current track sun & clouds
    const hdrSky = createHdrSkyScene(config, this.world.sunDir);
    const nextEnv = this.pmremGenerator.fromScene(hdrSky, 0.015).texture;
    hdrSky.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        (obj as THREE.Mesh).geometry.dispose();
        const mat = (obj as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat.dispose();
      }
    });
    const oldEnv = this.baseEnvMap;
    this.baseEnvMap = nextEnv;
    this.scene.environment = this.baseEnvMap;
    oldEnv.dispose();

    this.setupCsm(this.world.sunDir, config.sunColor, initLp.sunIntensity);

    this.smoke = new VolumetricSmokeSystem(this.world.sunDir, config.sunColor);
    this.smoke.setEnabled(this.graphics.volumetricSmoke && !this.graphics.reducedParticles);
    this.scene.add(this.smoke.mesh);

    this.spawnGridActors();
    this.applyLightingAndFastMode();
    this.snapCamerasToShowcase();
    this.lastCubeUpdate = -10;
  }

  private applyLightingAndFastMode(): void {
    const cfg = TRACKS[this.trackId];
    const lightsOn = this.graphics.lightingEnabled;
    const isFast = this.graphics.preset === 'fast';

    if (lightsOn) {
      const lp = getLightingProfile(cfg, this.graphics.sunlightStyle);
      this.hemiLight.color.set(cfg.hemiSkyColor);
      this.hemiLight.groundColor.set(cfg.hemiGroundColor);
      this.hemiLight.intensity = lp.hemiIntensity;
      this.rimLight.intensity = lp.rimIntensity;
      this.fallbackKeyLight.intensity = lp.sunIntensity;
      if (this.csm) {
        for (const light of this.csm.lights) {
          light.intensity = lp.sunIntensity;
          light.shadow.radius = this.graphics.shadowQuality === 'medium' ? lp.shadowRadiusMedium : lp.shadowRadiusHigh;
        }
      }
      if (!this.photoMode) {
        this.renderer.toneMappingExposure = lp.exposure;
      }
    } else {
      // Crisp neutral flat daylight ambient so track, cars, trees & buildings remain clearly readable with zero lighting FX
      this.hemiLight.color.set('#eef3f8');
      this.hemiLight.groundColor.set('#c4cbd4');
      this.hemiLight.intensity = 1.78;
      this.rimLight.intensity = 0;
      this.fallbackKeyLight.intensity = 0;
      if (!this.photoMode) {
        this.renderer.toneMappingExposure = 1.0;
      }
    }

    if (this.world) {
      this.world.sunMesh.visible = lightsOn;
      for (const entry of this.world.emissiveMaterials) {
        entry.mat.emissiveIntensity = lightsOn ? entry.baseIntensity : 0;
      }
      for (const obj of this.world.glowObjects) {
        obj.visible = lightsOn;
      }
      for (const obj of this.world.fastHideObjects) {
        obj.visible = !isFast;
      }
      this.world.motesMesh.visible = lightsOn && !isFast && !this.graphics.reducedParticles;
      const sssOn = this.graphics.leafTranslucency && lightsOn && !isFast ? 1.0 : 0.0;
      for (const sss of this.world.sssUniformsList) {
        sss.uSssEnabled.value = sssOn;
      }
      const volOn = this.graphics.godRays && lightsOn && !isFast ? 1.0 : 0.0;
      for (const vol of this.world.volumetricUniformsList) {
        vol.uEnabled.value = volOn;
      }
      this.world.skyUniforms.uAtmosEnabled.value =
        this.graphics.atmosphericScattering && lightsOn && !isFast ? 1.0 : 0.0;
    }

    const carHeadlightsOn = lightsOn && (cfg.hasFloodlights || this.trackId === 'canyon');
    for (const actor of this.actors) {
      for (const bm of actor.model.headlightBeamMeshes) {
        bm.visible = carHeadlightsOn;
      }
      actor.model.underglowMat.uniforms.uIntensity.value = lightsOn ? actor.model.underglowMat.uniforms.uIntensity.value : 0;
    }
  }

  private spawnGridActors(): void {
    if (!this.textures) return;
    this.clearActors();

    const makeActor = (params: {
      id: string;
      label: string;
      slot: number;
      isPlayer: boolean;
      isP1: boolean;
      isP2: boolean;
      isBot: boolean;
      isRemote: boolean;
      botProfile?: BotProfile;
      custom: CarCustomization;
    }): ActiveActor => {
      const pose = getStartGridPose(this.spline, params.slot);
      const phys = createInitialCarState(params.id, params.custom.chassis, pose, this.spline.samples.length - 4, 0.985 - params.slot * 0.004);
      const model = createCarModel(
        params.custom,
        this.textures!.carbonTexture,
        this.textures!.contactShadow,
        this.graphics.clearcoatFlakes,
        this.textures!.headlightConeTexture
      );
      const lightsOn = this.graphics.lightingEnabled && (TRACKS[this.trackId].hasFloodlights || this.trackId === 'canyon');
      for (const bm of model.headlightBeamMeshes) {
        bm.visible = lightsOn;
      }
      model.root.position.set(phys.x, phys.y, phys.z);
      model.root.rotation.y = phys.heading;
      if (this.world) {
        model.flakeUniforms.uSunDir.value.copy(this.world.sunDir);
      }
      model.setEnvMap(this.baseEnvMap);
      this.scene.add(model.root);

      return {
        ...params,
        physics: phys,
        model,
        sectorTracker: createSectorTracker(0),
        tireTempC: 64,
      };
    };

    if (this.mode === 'online' && this.onlinePlayers.length > 0) {
      this.onlinePlayers.forEach((op, idx) => {
        const isMe = op.id === this.localPlayerId;
        this.actors.push(
          makeActor({
            id: op.id,
            label: op.name,
            slot: idx,
            isPlayer: isMe,
            isP1: isMe,
            isP2: false,
            isBot: false,
            isRemote: !isMe,
            custom: isMe ? this.p1Car : op.car,
          })
        );
      });
    } else if (this.mode === 'split2p') {
      this.actors.push(
        makeActor({
          id: 'p1',
          label: 'P1',
          slot: 0,
          isPlayer: true,
          isP1: true,
          isP2: false,
          isBot: false,
          isRemote: false,
          custom: this.p1Car,
        })
      );
      this.actors.push(
        makeActor({
          id: 'p2',
          label: 'P2',
          slot: 1,
          isPlayer: true,
          isP1: false,
          isP2: true,
          isBot: false,
          isRemote: false,
          custom: this.p2Car,
        })
      );
      const bots = Math.min(4, this.botCount);
      for (let i = 0; i < bots; i++) {
        const prof = BOT_ROSTER[i % BOT_ROSTER.length];
        this.actors.push(
          makeActor({
            id: prof.id,
            label: prof.name,
            slot: i + 2,
            isPlayer: false,
            isP1: false,
            isP2: false,
            isBot: true,
            isRemote: false,
            botProfile: prof,
            custom: prof.car,
          })
        );
      }
    } else {
      // Single player vs bots
      this.actors.push(
        makeActor({
          id: 'p1',
          label: 'You',
          slot: Math.min(this.botCount, 2),
          isPlayer: true,
          isP1: true,
          isP2: false,
          isBot: false,
          isRemote: false,
          custom: this.p1Car,
        })
      );
      let slot = 0;
      for (let i = 0; i < this.botCount; i++) {
        if (slot === Math.min(this.botCount, 2)) slot++;
        const prof = BOT_ROSTER[i % BOT_ROSTER.length];
        this.actors.push(
          makeActor({
            id: prof.id,
            label: prof.name,
            slot,
            isPlayer: false,
            isP1: false,
            isP2: false,
            isBot: true,
            isRemote: false,
            botProfile: prof,
            custom: prof.car,
          })
        );
        slot++;
      }
    }

    if (this.mode === 'single' && this.textures) {
      const ghost = createCarModel(
        this.p1Car,
        this.textures.carbonTexture,
        this.textures.contactShadow,
        false,
        this.textures.headlightConeTexture
      );
      ghost.setGhostMode(true);
      ghost.root.visible = false;
      this.scene.add(ghost.root);
      this.ghostModel = ghost;
    }

    this.syncCsmMaterials();
    this.pushHud(true);
  }

  private snapCamerasToShowcase(): void {
    const hero = this.actors.find((a) => a.isP1) || this.actors[0];
    if (!hero) return;
    const angle = hero.physics.heading + this.orbitAngle;
    this.cam1Pos.set(hero.physics.x + Math.sin(angle) * 7.6, hero.physics.y + 1.65, hero.physics.z + Math.cos(angle) * 7.6);
    this.cam1Look.set(hero.physics.x - 0.8, hero.physics.y + 0.72, hero.physics.z);
    this.camera1.position.copy(this.cam1Pos);
    this.camera1.lookAt(this.cam1Look);
  }

  // --- Public Control API called by React shell ---

  startRace(options?: {
    mode?: GameMode;
    trackId?: TrackId;
    laps?: number;
    botCount?: number;
    onlinePlayers?: OnlinePlayerInfo[];
    localPlayerId?: string | null;
    skipCountdown?: boolean;
  }): void {
    if (!options?.skipCountdown) {
      this.audio.unlock();
    }
    let needsWorldRebuild = false;
    if (options?.trackId && options.trackId !== this.trackId) {
      this.trackId = options.trackId;
      needsWorldRebuild = true;
    }
    if (options?.mode) this.mode = options.mode;
    if (options?.laps !== undefined) this.laps = options.laps;
    if (options?.botCount !== undefined) this.botCount = options.botCount;
    if (options?.onlinePlayers) this.onlinePlayers = options.onlinePlayers;
    if (options?.localPlayerId !== undefined) this.localPlayerId = options.localPlayerId;

    this.keys.clear();
    this.touchInput = {};
    this.camYawOffset = 0;
    this.camPitchOffset = 0;
    this.camDragActive = false;
    this.resultsSnapshot = [];
    this.raceTimeMs = 0;
    this.countdownTimer = options?.skipCountdown ? 0 : 3.0;
    this.lastCountdownBeep = 4;
    this.goFlash = options?.skipCountdown ? 1.0 : 0;
    this.shakeTrauma = 0;
    this.hitstopTimer = 0;
    this.draftingMap.clear();
    this.bestLapFlashTimer = 0;
    this.lastP1BestLap = null;
    this.sessionBestSectorsMs = [null, null, null];
    this.currentLapGhostRecording = [];
    this.bestLapGhostFrames = [];
    this.ghostLastSampleMs = -100;
    this.ghostLastBestLapMs = null;
    this.ghostSpin = 0;

    if (needsWorldRebuild) {
      this.rebuildWorldAndActors();
    } else {
      this.spawnGridActors();
    }

    this.phase = 'playing';
    document.body.dataset.state = 'playing';
    this.garageOpen = false;
    this.handleResize();
    this.snapChaseCamerasImmediate();
    this.callbacks.onPhaseChange('playing');
    this.pushHud(true);
  }

  private snapChaseCamerasImmediate(): void {
    const p1 = this.actors.find((a) => a.isP1);
    if (p1) {
      const fx = Math.sin(p1.physics.heading);
      const fz = Math.cos(p1.physics.heading);
      this.cam1Pos.set(p1.physics.x - fx * 7.8, p1.physics.y + 3.1, p1.physics.z - fz * 7.8);
      this.cam1Look.set(p1.physics.x + fx * 6, p1.physics.y + 1.1, p1.physics.z + fz * 6);
    }
    const p2 = this.actors.find((a) => a.isP2);
    if (p2) {
      const fx = Math.sin(p2.physics.heading);
      const fz = Math.cos(p2.physics.heading);
      this.cam2Pos.set(p2.physics.x - fx * 7.8, p2.physics.y + 3.1, p2.physics.z - fz * 7.8);
      this.cam2Look.set(p2.physics.x + fx * 6, p2.physics.y + 1.1, p2.physics.z + fz * 6);
    }
  }

  setPaused(paused: boolean): void {
    if (this.phase !== 'playing' && this.phase !== 'paused') return;
    this.phase = paused ? 'paused' : 'playing';
    document.body.dataset.state = this.phase;
    if (paused) {
      this.keys.clear();
      this.touchInput = {};
      this.camDragActive = false;
      this.audio.updateContinuous({ active: false, rpm: 0, speedMs: 0, drifting: false, inPuddle: false, boosting: false });
    } else {
      this.lastTimestamp = performance.now();
      this.audio.resume();
    }
    this.callbacks.onPhaseChange(this.phase);
  }

  returnToTitle(): void {
    this.phase = 'title';
    document.body.dataset.state = 'title';
    this.keys.clear();
    this.touchInput = {};
    this.camYawOffset = 0;
    this.camPitchOffset = 0;
    this.camDragActive = false;
    this.sessionBestSectorsMs = [null, null, null];
    this.currentLapGhostRecording = [];
    this.bestLapGhostFrames = [];
    this.ghostLastSampleMs = -100;
    this.ghostLastBestLapMs = null;
    if (this.ghostModel) {
      this.ghostModel.root.visible = false;
    }
    this.audio.updateContinuous({ active: false, rpm: 0, speedMs: 0, drifting: false, inPuddle: false, boosting: false });
    this.handleResize();
    this.spawnGridActors();
    this.callbacks.onPhaseChange('title');
    this.pushHud(true);
  }

  setGarageOpen(open: boolean): void {
    this.garageOpen = open;
  }

  setTrack(trackId: TrackId): void {
    if (trackId === this.trackId) return;
    this.trackId = trackId;
    this.rebuildWorldAndActors();
    this.pushHud(true);
  }

  setMode(mode: GameMode): void {
    this.mode = mode;
    if (this.phase === 'title') {
      this.spawnGridActors();
    }
  }

  setBotCount(count: number): void {
    this.botCount = count;
    if (this.phase === 'title') {
      this.spawnGridActors();
    }
  }

  setLaps(laps: number): void {
    this.laps = laps;
  }

  updateCarCustomization(playerSlot: 1 | 2, custom: CarCustomization): void {
    if (playerSlot === 1) {
      this.p1Car = { ...custom };
      const actor = this.actors.find((a) => a.isP1);
      if (actor) {
        actor.custom = { ...custom };
        actor.physics.chassis = custom.chassis;
        actor.model.applyCustomization(custom, this.graphics.clearcoatFlakes);
      }
      if (this.ghostModel) {
        this.ghostModel.applyCustomization(custom, false);
      }
    } else {
      this.p2Car = { ...custom };
      const actor = this.actors.find((a) => a.isP2);
      if (actor) {
        actor.custom = { ...custom };
        actor.physics.chassis = custom.chassis;
        actor.model.applyCustomization(custom, this.graphics.clearcoatFlakes);
      }
    }
  }

  updateGraphics(next: GraphicsSettings): void {
    const csmChanged =
      next.cascadedShadows !== this.graphics.cascadedShadows ||
      next.shadowQuality !== this.graphics.shadowQuality ||
      next.lightingEnabled !== this.graphics.lightingEnabled;
    const resChanged =
      next.resolutionScale !== this.graphics.resolutionScale ||
      next.preset !== this.graphics.preset ||
      next.autoOptimize !== this.graphics.autoOptimize;
    this.graphics = { ...next };

    if (resChanged) {
      this.activeResScale = Math.max(0.5, Math.min(1.0, next.resolutionScale));
      this.slowFrameAccum = 0;
      this.slowFrameCount = 0;
      this.slowFrameTimer = 0;
      this.applyRenderResolution();
    }

    if (this.world) {
      this.world.pomUniforms.uPomEnabled.value = next.parallaxOcclusion ? 1.0 : 0.0;
      this.world.leafUniforms.uTranslucencyEnabled.value = next.leafTranslucency ? 1.0 : 0.0;
      this.world.waterUniforms.uRippleEnabled.value = next.rippleSimulation ? 1.0 : 0.0;
      const sssOn = next.leafTranslucency && next.lightingEnabled && next.preset !== 'fast' ? 1.0 : 0.0;
      for (const sss of this.world.sssUniformsList) {
        sss.uSssEnabled.value = sssOn;
      }
      const volOn = next.godRays && next.lightingEnabled && next.preset !== 'fast' ? 1.0 : 0.0;
      for (const vol of this.world.volumetricUniformsList) {
        vol.uEnabled.value = volOn;
      }
      this.world.skyUniforms.uAtmosEnabled.value =
        next.atmosphericScattering && next.lightingEnabled && next.preset !== 'fast' ? 1.0 : 0.0;
      if (csmChanged || next.sunlightStyle !== this.graphics.sunlightStyle) {
        const cfg = TRACKS[this.trackId];
        const lp = getLightingProfile(cfg, next.sunlightStyle);
        this.setupCsm(this.world.sunDir, cfg.sunColor, lp.sunIntensity);
      }
    }
    if (this.smoke) {
      this.smoke.setEnabled(next.volumetricSmoke && !next.reducedParticles && next.preset !== 'fast');
    }
    for (const a of this.actors) {
      a.model.flakeUniforms.uFlakeEnabled.value = next.clearcoatFlakes ? 1.0 : 0.0;
      a.model.setEnvMap(next.dynamicReflections && next.lightingEnabled ? this.cubeRenderTarget.texture : this.baseEnvMap);
    }
    this.syncPostPipeline();
    this.applyLightingAndFastMode();
  }

  setHapticsEnabled(enabled: boolean): void {
    this.hapticsEnabled = enabled;
  }

  applyRemotePeerState(state: NetCarState): void {
    const actor = this.actors.find((a) => a.id === state.id && a.isRemote);
    if (actor) {
      actor.remoteTarget = state;
    }
  }

  cycleCamera(): void {
    const order: CameraMode[] = ['chase', 'low', 'hood', 'orbit'];
    const idx = order.indexOf(this.cameraMode);
    this.cameraMode = order[(idx + 1) % order.length];
    this.pushHud(true);
  }

  toggleMute(): boolean {
    this.audio.unlock();
    const next = !this.audio.isMuted();
    this.audio.setMuted(next);
    return next;
  }

  setTouchInput(partial: Partial<InputState>): void {
    this.audio.unlock();
    this.touchInput = { ...this.touchInput, ...partial };
  }

  setCameraDragActive(active: boolean): void {
    this.camDragActive = active;
    if (active) this.camIdleTime = 0;
  }

  addCameraLook(deltaYaw: number, deltaPitch: number): void {
    if (this.photoMode) {
      this.orbitPhoto(deltaYaw * 120, deltaPitch * 120, 0);
      return;
    }
    this.camYawOffset = THREE.MathUtils.clamp(this.camYawOffset + deltaYaw, -1.65, 1.65);
    this.camPitchOffset = THREE.MathUtils.clamp(this.camPitchOffset + deltaPitch, -0.35, 0.72);
    this.camIdleTime = 0;
  }

  setGyroInput(opts: { active: boolean; mode: GyroMode; roll: number; pitch: number }): void {
    this.gyroActive = opts.active;
    this.gyroMode = opts.mode;
    this.gyroRoll = THREE.MathUtils.clamp(opts.roll, -1, 1);
    this.gyroPitch = THREE.MathUtils.clamp(opts.pitch, -1, 1);
  }

  resetCameraLook(): void {
    this.camYawOffset = 0;
    this.camPitchOffset = 0;
  }

  resetHeroToTrack(): void {
    const hero = this.actors.find((a) => a.isP1) || this.actors[0];
    if (!hero) return;
    const sp = this.spline.samples[hero.physics.sampleIndex % this.spline.samples.length];
    if (!sp) return;
    hero.physics.x = sp.x;
    hero.physics.y = sp.y + 0.08;
    hero.physics.z = sp.z;
    hero.physics.heading = Math.atan2(sp.tx, sp.tz);
    hero.physics.vx = 0;
    hero.physics.vz = 0;
    hero.physics.speed = 0;
    hero.physics.lateralSpeed = 0;
    hero.physics.angularVel = 0;
    hero.physics.steerAngle = 0;
    hero.physics.roadPitchAngle = -Math.asin(THREE.MathUtils.clamp(sp.ty, -0.4, 0.4));
    hero.physics.roadRollAngle = -sp.bankAngle;
    hero.physics.suspensionBumpY = 0;
    hero.physics.wrongWay = false;
    this.updateActorVisuals(hero, 0.016);
    this.snapChaseCamerasImmediate();
  }

  setPhotoMode(active: boolean): void {
    this.photoMode = active;
    if (active) {
      const hero = this.actors.find((a) => a.isP1) || this.actors[0];
      if (hero) {
        this.photoOrbit.yaw = 0.78;
        this.photoOrbit.pitch = 0.14;
        this.photoOrbit.dist = 5.8;
        this.photoOrbit.height = 0.82;
        this.photoOrbit.fov = 40;
        this.photoOrbit.exposure = getLightingProfile(TRACKS[this.trackId], this.graphics.sunlightStyle).exposure;
      }
      this.keys.clear();
      this.audio.updateContinuous({ active: false, rpm: 0, speedMs: 0, drifting: false, inPuddle: false, boosting: false });
    } else {
      const lp = getLightingProfile(TRACKS[this.trackId], this.graphics.sunlightStyle);
      this.renderer.toneMappingExposure = this.graphics.lightingEnabled ? lp.exposure : 1.0;
    }
  }

  setPhotoParams(partial: Partial<{ dist: number; height: number; fov: number; exposure: number; yaw: number; pitch: number }>): void {
    this.photoOrbit = { ...this.photoOrbit, ...partial };
    this.renderer.toneMappingExposure = this.photoOrbit.exposure;
  }

  setPhotoPreset(preset: 'hero' | 'wheel' | 'rear' | 'top' | 'profile'): void {
    if (preset === 'hero') this.photoOrbit = { ...this.photoOrbit, yaw: 0.78, pitch: 0.14, dist: 5.8, height: 0.82, fov: 40 };
    else if (preset === 'wheel') this.photoOrbit = { ...this.photoOrbit, yaw: 1.25, pitch: -0.02, dist: 3.1, height: 0.45, fov: 36 };
    else if (preset === 'rear') this.photoOrbit = { ...this.photoOrbit, yaw: 2.55, pitch: 0.16, dist: 5.1, height: 0.88, fov: 42 };
    else if (preset === 'top') this.photoOrbit = { ...this.photoOrbit, yaw: 0.35, pitch: 1.05, dist: 7.4, height: 0.72, fov: 38 };
    else if (preset === 'profile') this.photoOrbit = { ...this.photoOrbit, yaw: Math.PI * 0.5, pitch: 0.06, dist: 6.4, height: 0.78, fov: 34 };
  }

  orbitPhoto(dx: number, dy: number, dz: number): void {
    this.photoOrbit.yaw -= dx * 0.008;
    this.photoOrbit.pitch = THREE.MathUtils.clamp(this.photoOrbit.pitch + dy * 0.006, -0.06, 1.28);
    this.photoOrbit.dist = THREE.MathUtils.clamp(this.photoOrbit.dist + dz * 0.006, 2.4, 15.0);
  }

  capturePhoto(cssFilter: string): string {
    this.renderFrame();
    const srcCanvas = this.renderer.domElement;
    const out = document.createElement('canvas');
    out.width = srcCanvas.width;
    out.height = srcCanvas.height;
    const ctx = out.getContext('2d');
    if (ctx) {
      if (cssFilter && cssFilter !== 'none') {
        ctx.filter = cssFilter;
      }
      ctx.drawImage(srcCanvas, 0, 0);
      ctx.filter = 'none';
    }
    return out.toDataURL('image/png');
  }

  private readP1Input(): InputState {
    const split = this.mode === 'split2p';
    const up = this.keys.has('KeyW') || (!split && this.keys.has('ArrowUp'));
    const down = this.keys.has('KeyS') || (!split && this.keys.has('ArrowDown'));
    const left = this.keys.has('KeyA') || (!split && this.keys.has('ArrowLeft'));
    const right = this.keys.has('KeyD') || (!split && this.keys.has('ArrowRight'));
    const handbrake = this.keys.has('Space') || this.keys.has('KeyB') || !!this.touchInput.handbrake;
    const boost =
      this.keys.has('ShiftLeft') ||
      this.keys.has('KeyN') ||
      (!split && this.keys.has('ShiftRight')) ||
      !!this.touchInput.boost;
    const keySteer = (right ? 1 : 0) - (left ? 1 : 0);
    const touchSteer = this.touchInput.steer ?? 0;
    const gyroSteer =
      this.gyroActive && (this.gyroMode === 'steer' || this.gyroMode === 'both')
        ? this.gyroRoll
        : 0;
    const combinedSteer = keySteer !== 0
      ? keySteer
      : THREE.MathUtils.clamp(touchSteer + gyroSteer, -1, 1);
    return {
      throttle: up ? 1 : (this.touchInput.throttle ?? 0),
      brake: down ? 1 : (this.touchInput.brake ?? 0),
      steer: combinedSteer,
      handbrake,
      boost,
    };
  }

  private readP2Input(): InputState {
    const up = this.keys.has('ArrowUp');
    const down = this.keys.has('ArrowDown');
    const left = this.keys.has('ArrowLeft');
    const right = this.keys.has('ArrowRight');
    const handbrake = this.keys.has('ShiftRight') || this.keys.has('Slash') || this.keys.has('Period');
    const boost =
      this.keys.has('KeyT') ||
      this.keys.has('Enter') ||
      this.keys.has('Numpad0') ||
      this.keys.has('KeyL');
    return {
      throttle: up ? 1 : 0,
      brake: down ? 1 : 0,
      steer: (right ? 1 : 0) - (left ? 1 : 0),
      handbrake,
      boost,
    };
  }

  private updateStartGantryLights(): void {
    if (!this.world) return;
    const lights = this.world.startLights;
    if (this.phase !== 'playing' || this.countdownTimer <= 0) {
      for (const l of lights) {
        l.emissive.set('#22c55e');
        l.emissiveIntensity = this.goFlash > 0 ? 3.5 : 0.4;
      }
      return;
    }
    const litCount = Math.max(0, Math.min(4, 4 - Math.floor(this.countdownTimer)));
    lights.forEach((l, i) => {
      l.emissive.set('#ef4444');
      l.emissiveIntensity = i < litCount ? 4.0 : 0.12;
    });
  }

  private updateDynamicReflection(hero: ActiveActor): void {
    if (
      this.isSoftwareGl ||
      !this.graphics.dynamicReflections ||
      !this.graphics.lightingEnabled ||
      this.graphics.preset === 'fast' ||
      this.graphics.preset === 'low'
    ) {
      return;
    }
    const interval = this.isMobile
      ? (this.graphics.preset === 'balanced' ? 0.85 : 0.55)
      : (this.graphics.preset === 'balanced' ? 0.65 : 0.28);
    if (this.elapsedTime - this.lastCubeUpdate < interval) return;
    this.lastCubeUpdate = this.elapsedTime;

    hero.model.root.visible = false;
    this.cubeCamera.position.set(hero.physics.x, hero.physics.y + 1.25, hero.physics.z);
    this.cubeCamera.update(this.renderer, this.scene);
    hero.model.root.visible = true;

    for (const a of this.actors) {
      if (a.isPlayer || this.phase === 'title') {
        a.model.setEnvMap(this.cubeRenderTarget.texture);
      }
    }
  }

  private updateActorVisuals(actor: ActiveActor, dt: number): void {
    const p = actor.physics;
    const m = actor.model;

    m.root.position.set(p.x, p.y, p.z);
    m.root.rotation.order = 'YXZ';
    m.root.rotation.set(p.roadPitchAngle, p.heading, p.roadRollAngle, 'YXZ');
    m.bodyPivot.position.y = p.suspensionBumpY;
    m.bodyPivot.rotation.x = p.pitch;
    m.bodyPivot.rotation.z = p.roll;

    // Front wheel steer + spin on all 4 wheels
    m.wheelPivots.fl.rotation.y = p.steerAngle;
    m.wheelPivots.fr.rotation.y = p.steerAngle;
    for (const sp of m.wheelSpinners) {
      sp.rotation.x = p.wheelSpin;
    }

    // Brake, F1 rain light, neon underglow & exhaust glow lights (calibrated for selective HDR bloom)
    const trackCfg = TRACKS[this.trackId];
    const lightsOn = this.graphics.lightingEnabled;
    m.brakeLightsMat.emissiveIntensity = lightsOn
      ? (p.brakeLight ? 4.2 : (trackCfg.hasFloodlights ? 2.1 : 1.15))
      : 0;
    const blink = Math.sin(this.elapsedTime * 16.0) > 0;
    m.rainLightMat.emissiveIntensity = lightsOn && (trackCfg.wetness > 0.3 || p.inPuddle || p.brakeLight) && blink ? 3.6 : 0;
    m.exhaustGlowMat.opacity = lightsOn && p.boosting ? 0.88 + Math.random() * 0.08 : 0.0;
    m.flakeUniforms.uTime.value = this.elapsedTime;
    if (this.world) {
      m.flakeUniforms.uSunDir.value.copy(this.world.sunDir);
    }
    m.setActiveAero(computeAeroMode(p.speed, p.brakeLight, p.boosting), dt);

    // Dynamic emissive neon ground underglow reacting to Turbo & Drift
    const ugColor = m.underglowMat.uniforms.uColor.value as THREE.Color;
    if (!lightsOn) {
      m.underglowMat.uniforms.uIntensity.value = 0;
    } else if (p.boosting) {
      ugColor.set('#22d3ee');
      m.underglowMat.uniforms.uIntensity.value = 0.85;
    } else if (p.drifting || p.handbraking) {
      ugColor.set(trackCfg.id === 'twilight' ? '#f43f5e' : '#f59e0b');
      m.underglowMat.uniforms.uIntensity.value = 0.68;
    } else {
      ugColor.set(trackCfg.id === 'twilight' ? '#06b6d4' : trackCfg.accentHex);
      m.underglowMat.uniforms.uIntensity.value = trackCfg.id === 'twilight' ? 0.42 : 0.14;
    }

    // Speed-streak trail ribbon behind fast / boosting cars (motion blur feel)
    const speedNorm = Math.max(0, Math.min(1, (Math.abs(p.speed) - 22) / 52));
    const streakMat = m.speedStreakMesh.material as THREE.ShaderMaterial;
    streakMat.uniforms.uIntensity.value = this.graphics.motionBlur ? (p.boosting ? Math.max(speedNorm, 0.78) : speedNorm) : 0;
    m.speedStreakMesh.visible = this.graphics.motionBlur && (speedNorm > 0.08 || p.boosting);

    // Push ripples into interactive puddle shader + emit volumetric smoke / spray
    if (this.world && this.graphics.rippleSimulation && this.graphics.preset !== 'fast' && p.puddleSplashIntensity > 0.05) {
      this.world.pushRipple(p.x, p.z, this.elapsedTime, p.puddleSplashIntensity);
    }

    if (this.smoke && this.phase === 'playing') {
      const fx = Math.sin(p.heading);
      const fz = Math.cos(p.heading);
      const rx = -fz;
      const rz = fx;
      const rearX = p.x - fx * 1.45;
      const rearZ = p.z - fz * 1.45;

      if (p.inPuddle && Math.abs(p.speed) > 8 && Math.random() < 0.75) {
        this.smoke.emit(rearX + rx * 0.9, p.y + 0.2, rearZ + rz * 0.9, -p.vx * 0.18, 2.2, -p.vz * 0.18, 2, 0.55, 0.55);
        this.smoke.emit(rearX - rx * 0.9, p.y + 0.2, rearZ - rz * 0.9, -p.vx * 0.18, 2.2, -p.vz * 0.18, 2, 0.55, 0.55);
      } else if (p.drifting && Math.random() < 0.85) {
        this.smoke.emit(rearX + rx * 0.85, p.y + 0.18, rearZ + rz * 0.85, -p.vx * 0.08, 0.85, -p.vz * 0.08, 0, 0.65, 1.05);
        this.smoke.emit(rearX - rx * 0.85, p.y + 0.18, rearZ - rz * 0.85, -p.vx * 0.08, 0.85, -p.vz * 0.08, 0, 0.65, 1.05);
      } else if (p.surface === 'offroad' && Math.abs(p.speed) > 10 && Math.random() < 0.5) {
        this.smoke.emit(rearX + (Math.random() - 0.5) * 1.4, p.y + 0.2, rearZ + (Math.random() - 0.5) * 1.4, 0, 1.0, 0, 1, 0.7, 0.9);
      }

      if (p.onBoostPad && Math.random() < 0.85) {
        this.smoke.emitSparks(rearX, p.y + 0.28, rearZ, p.vx, p.vz, 4);
      }
      if (p.boosting && Math.random() < 0.95) {
        this.smoke.emit(p.x - fx * 2.35, p.y + 0.34, p.z - fz * 2.35, -fx * 9, 0.16, -fz * 9, 3, 0.42, 0.24);
      }
    }

    // Remote peer interpolation
    if (actor.isRemote && actor.remoteTarget) {
      const rt = actor.remoteTarget;
      const lerpK = Math.min(1, dt * 11);
      p.x += (rt.x - p.x) * lerpK;
      p.y += (rt.y - p.y) * lerpK;
      p.z += (rt.z - p.z) * lerpK;
      let dh = rt.heading - p.heading;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      p.heading += dh * lerpK;
      p.speed = rt.speed;
      p.vx = rt.vx;
      p.vz = rt.vz;
      p.steerAngle = rt.steerAngle;
      p.brakeLight = rt.brakeLight;
      p.boosting = rt.boosting;
      p.drifting = rt.drifting;
      p.lap = rt.lap;
      p.checkpoint = rt.checkpoint;
      p.totalProgress = rt.progress;
      p.finished = rt.finished;
      p.finishTimeMs = rt.finished ? rt.totalTimeMs : 0;
      p.bestLapMs = rt.bestLapMs;
      p.driftScore = rt.driftScore;
      p.wheelSpin += (rt.speed / 0.36) * dt;
    }
  }

  private updateFollowCamera(
    cam: THREE.PerspectiveCamera,
    camPos: THREE.Vector3,
    camLook: THREE.Vector3,
    actor: ActiveActor,
    dt: number,
    isPrimary: boolean
  ): void {
    const p = actor.physics;
    const fx = Math.sin(p.heading);
    const fz = Math.cos(p.heading);
    const rx = -fz;
    const rz = fx;
    const damp = 1 - Math.exp(-8.5 * dt);
    const lookDamp = 1 - Math.exp(-12.5 * dt);

    const speedNorm = Math.min(1, Math.abs(p.speed) / 85);
    const isDrafting = this.draftingMap.get(actor.id) === true;
    const targetFov = 60 + speedNorm * 16 + (p.boosting ? 7 : 0) + (isDrafting ? 3.2 : 0);
    cam.fov += (targetFov - cam.fov) * (1 - Math.exp(-6 * dt));
    cam.updateProjectionMatrix();

    // Smoothly auto-center right-side touch camera look after player stops dragging
    let yawLook = 0;
    let pitchLook = 0;
    if (isPrimary) {
      if (!this.camDragActive) {
        this.camIdleTime += dt;
        if (this.camIdleTime > 1.35) {
          const recenter = 1 - Math.exp(-3.2 * dt);
          this.camYawOffset *= 1 - recenter;
          this.camPitchOffset *= 1 - recenter;
          if (Math.abs(this.camYawOffset) < 0.002) this.camYawOffset = 0;
          if (Math.abs(this.camPitchOffset) < 0.002) this.camPitchOffset = 0;
        }
      }
      const gyroCamYaw =
        this.gyroActive && (this.gyroMode === 'camera' || this.gyroMode === 'both')
          ? this.gyroRoll * 0.65
          : 0;
      const gyroCamPitch =
        this.gyroActive && (this.gyroMode === 'camera' || this.gyroMode === 'both')
          ? this.gyroPitch * 0.28
          : 0;
      yawLook = THREE.MathUtils.clamp(this.camYawOffset + gyroCamYaw, -1.75, 1.75);
      pitchLook = THREE.MathUtils.clamp(this.camPitchOffset + gyroCamPitch, -0.35, 0.72);
    }

    const lookHeading = p.heading - yawLook;
    const lfx = Math.sin(lookHeading);
    const lfz = Math.cos(lookHeading);

    if (this.cameraMode === 'hood') {
      _v1.set(p.x + fx * 0.55, p.y + 1.28, p.z + fz * 0.55);
      _v2.set(p.x + lfx * 28, p.y + 1.0 - pitchLook * 6.5, p.z + lfz * 28);
      camPos.copy(_v1);
      camLook.copy(_v2);
    } else if (this.cameraMode === 'low') {
      _v1.set(p.x - lfx * 5.6 + rx * p.lateralSpeed * 0.08, Math.max(p.y + 0.55, p.y + 1.55 + pitchLook * 1.4), p.z - lfz * 5.6 + rz * p.lateralSpeed * 0.08);
      _v2.set(p.x + lfx * 9, p.y + 0.9 - pitchLook * 1.1, p.z + lfz * 9);
      camPos.lerp(_v1, damp);
      camLook.lerp(_v2, lookDamp);
    } else if (this.cameraMode === 'orbit') {
      const a = this.elapsedTime * 0.38 - yawLook;
      _v1.set(p.x + Math.sin(a) * 9.5, Math.max(p.y + 1.1, p.y + 3.6 + pitchLook * 2.2), p.z + Math.cos(a) * 9.5);
      _v2.set(p.x, p.y + 0.8, p.z);
      camPos.lerp(_v1, damp);
      camLook.lerp(_v2, lookDamp);
    } else {
      const dist = 7.4 + speedNorm * 1.45;
      _v1.set(p.x - lfx * dist + rx * p.lateralSpeed * 0.06, Math.max(p.y + 0.85, p.y + 2.85 + speedNorm * 0.35 + pitchLook * 2.4), p.z - lfz * dist + rz * p.lateralSpeed * 0.06);
      _v2.set(p.x + lfx * 7.5, p.y + 1.15 - pitchLook * 1.6, p.z + lfz * 7.5);
      camPos.lerp(_v1, damp);
      camLook.lerp(_v2, lookDamp);
    }

    cam.position.copy(camPos);
    if (isPrimary && this.shakeTrauma > 0.005) {
      const s = this.shakeTrauma * this.shakeTrauma * 0.42;
      cam.position.x += (Math.random() - 0.5) * s;
      cam.position.y += (Math.random() - 0.5) * s * 0.7;
    }
    cam.lookAt(camLook);
    // Subtle cornering bank roll
    cam.rotation.z += THREE.MathUtils.clamp(-p.roll * 0.38, -0.036, 0.036);
  }

  private tick = (now: number): void => {
    if (this.disposed) return;
    if (this.pageHidden) {
      // Sleep gently while tab/app is backgrounded to avoid battery drain & overheating on mobile
      this.frameId = window.setTimeout(() => this.tick(performance.now()), 250);
      return;
    }
    const rawDt = (now - this.lastTimestamp) / 1000;
    this.lastTimestamp = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    this.elapsedTime += dt;

    // Update global shader clocks & procedural rotating landmarks
    if (this.world) {
      this.world.leafUniforms.uTime.value = this.elapsedTime;
      this.world.skyUniforms.uTime.value = this.elapsedTime;
      this.world.waterUniforms.uTime.value = this.elapsedTime;
      for (const vol of this.world.volumetricUniformsList) {
        vol.uTime.value = this.elapsedTime;
      }
      if (this.graphics.preset !== 'fast') {
        for (const rotor of this.world.animatedRotors) {
          rotor.obj.rotation[rotor.axis] += rotor.speed * dt;
        }
        this.world.updateAnimations(this.elapsedTime);
      }
    }
    if (this.bestLapFlashTimer > 0) {
      this.bestLapFlashTimer = Math.max(0, this.bestLapFlashTimer - dt);
    }
    this.updateStartGantryLights();

    if (this.photoMode) {
      if (this.ghostModel) this.ghostModel.root.visible = false;
      const hero = this.actors.find((a) => a.isP1) || this.actors[0];
      if (hero) {
        const yawWorld = hero.physics.heading + this.photoOrbit.yaw;
        const cp = Math.cos(this.photoOrbit.pitch);
        const sp = Math.sin(this.photoOrbit.pitch);
        const targetX = hero.physics.x;
        const targetY = hero.physics.y + this.photoOrbit.height;
        const targetZ = hero.physics.z;
        _v1.set(
          targetX + Math.sin(yawWorld) * cp * this.photoOrbit.dist,
          Math.max(hero.physics.y + 0.25, targetY + sp * this.photoOrbit.dist),
          targetZ + Math.cos(yawWorld) * cp * this.photoOrbit.dist
        );
        this.camera1.position.lerp(_v1, 1 - Math.exp(-12 * dt));
        this.camera1.lookAt(targetX, targetY, targetZ);
        this.camera1.fov = this.photoOrbit.fov;
        this.camera1.updateProjectionMatrix();
        this.renderer.toneMappingExposure = this.photoOrbit.exposure;
        this.updateDynamicReflection(hero);
      }
    } else if (this.phase === 'title') {
      if (this.ghostModel) this.ghostModel.root.visible = false;
      const hero = this.actors.find((a) => a.isP1) || this.actors[0];
      // Show only the hero car during title/garage showcase so it commands the frame
      for (const a of this.actors) {
        a.model.root.visible = a === hero;
      }
      if (hero) {
        this.orbitAngle += dt * (this.garageOpen ? 0.14 : 0.1);
        const vw = this.container.clientWidth || window.innerWidth;
        const vh = this.container.clientHeight || window.innerHeight;
        const isShortLandscape = vh <= 500 && vw > vh;
        const isPortrait = vh > vw;
        const radius = this.garageOpen
          ? (isShortLandscape ? 7.6 : 6.4)
          : isShortLandscape
            ? 8.7
            : isPortrait
              ? 8.9
              : 7.6;
        const height = this.garageOpen
          ? (isShortLandscape ? 1.88 : 1.72)
          : isShortLandscape
            ? 1.52
            : 1.58;
        const angle = hero.physics.heading + this.orbitAngle + this.pointerX * 0.2;
        const focusOffset = this.garageOpen ? 0 : isShortLandscape ? 1.85 : isPortrait ? 0 : 1.3;
        const fx = Math.sin(hero.physics.heading);
        const fz = Math.cos(hero.physics.heading);
        const rx = -fz;
        const rz = fx;
        _v1.set(
          hero.physics.x + Math.sin(angle) * radius,
          hero.physics.y + height - this.pointerY * 0.2,
          hero.physics.z + Math.cos(angle) * radius
        );
        _v2.set(
          hero.physics.x + rx * focusOffset + fx * 0.25,
          hero.physics.y + (this.garageOpen && isShortLandscape ? 0.24 : isPortrait ? 0.88 : 0.68),
          hero.physics.z + rz * focusOffset + fz * 0.25
        );
        this.cam1Pos.lerp(_v1, 1 - Math.exp(-3.5 * dt));
        this.cam1Look.lerp(_v2, 1 - Math.exp(-5.0 * dt));
        this.camera1.position.copy(this.cam1Pos);
        this.camera1.lookAt(this.cam1Look);
        this.camera1.fov = 46;
        this.camera1.updateProjectionMatrix();
        this.updateActorVisuals(hero, dt);
        this.updateDynamicReflection(hero);
      }
      this.audio.updateContinuous({ active: false, rpm: 0, speedMs: 0, drifting: false, inPuddle: false, boosting: false });
    } else if (this.phase === 'playing') {
      for (const a of this.actors) {
        a.model.root.visible = true;
      }
      // Hitstop freeze for heavy collisions while camera shake still ticks
      this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 1.9);
      this.goFlash = Math.max(0, this.goFlash - dt * 1.6);

      if (this.hitstopTimer > 0) {
        this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      } else if (this.countdownTimer > 0) {
        this.countdownTimer = Math.max(0, this.countdownTimer - dt);
        const secInt = Math.ceil(this.countdownTimer);
        if (secInt !== this.lastCountdownBeep && secInt >= 1 && secInt <= 3) {
          this.lastCountdownBeep = secInt;
          this.audio.playBeep(false);
        }
        if (this.countdownTimer === 0) {
          this.goFlash = 1.0;
          this.audio.playBeep(true);
          triggerHaptic(60, this.hapticsEnabled);
        }
        for (const a of this.actors) {
          this.updateActorVisuals(a, dt);
        }
      } else {
        this.raceTimeMs += dt * 1000;
        const leaderProg = this.actors.reduce((mx, a) => Math.max(mx, a.physics.totalProgress), -1);
        const wetness = TRACKS[this.trackId].wetness;

        for (const a of this.actors) {
          if (a.isRemote) {
            this.updateActorVisuals(a, dt);
            continue;
          }
          const prevLap = a.physics.lap;
          const prevFinished = a.physics.finished;
          const inp: InputState = a.isP1
            ? this.readP1Input()
            : a.isP2
              ? this.readP2Input()
              : a.botProfile
                ? computeBotInput(a.physics, a.botProfile, this.spline, this.actors.map((x) => x.physics), leaderProg)
                : { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };

          stepCarPhysics(a.physics, inp, this.spline, dt, this.raceTimeMs, this.laps, wetness, this.elapsedTime);

          const crossedFinish = a.physics.lap > prevLap || (a.physics.finished && !prevFinished);
          advanceSectorTelemetry(
            a.sectorTracker,
            a.physics.prevTrackT,
            a.physics.trackT,
            crossedFinish,
            this.raceTimeMs,
            this.sessionBestSectorsMs
          );
          a.tireTempC = stepTireTemperature(a.tireTempC, {
            speedMs: a.physics.speed,
            drifting: a.physics.drifting,
            surface: a.physics.surface,
            brakeLight: a.physics.brakeLight,
            dt,
          });

          if (a.isP1 && this.mode === 'single') {
            const lapElapsedMs = Math.max(0, this.raceTimeMs - a.physics.lapStartTimeMs);
            const preLineStart = a.physics.lap === 1 && a.physics.checkpoint === 0 && a.physics.trackT > 0.75;
            if (!preLineStart && !a.physics.finished && this.currentLapGhostRecording.length < 3600) {
              if (this.currentLapGhostRecording.length === 0 || lapElapsedMs - this.ghostLastSampleMs >= 45) {
                this.currentLapGhostRecording.push({
                  tMs: lapElapsedMs,
                  x: a.physics.x,
                  y: a.physics.y,
                  z: a.physics.z,
                  heading: a.physics.heading,
                  roadPitch: a.physics.roadPitchAngle,
                  roadRoll: a.physics.roadRollAngle,
                  steerAngle: a.physics.steerAngle,
                });
                this.ghostLastSampleMs = lapElapsedMs;
              }
            }
            if (crossedFinish) {
              const bestLap = a.physics.bestLapMs;
              if (
                bestLap !== null &&
                bestLap > 4000 &&
                (this.ghostLastBestLapMs === null || bestLap <= this.ghostLastBestLapMs) &&
                this.currentLapGhostRecording.length > 10
              ) {
                this.bestLapGhostFrames = [...this.currentLapGhostRecording];
                this.ghostLastBestLapMs = bestLap;
              }
              this.currentLapGhostRecording = [];
              this.ghostLastSampleMs = -100;
            }
          }

          // Slipstream / drafting surge behind another car on straights & sweepers
          let isDrafting = false;
          if (!a.physics.finished && a.physics.speed > 22) {
            const fx = Math.sin(a.physics.heading);
            const fz = Math.cos(a.physics.heading);
            const rx = -fz;
            const rz = fx;
            for (const other of this.actors) {
              if (other === a) continue;
              const dx = other.physics.x - a.physics.x;
              const dz = other.physics.z - a.physics.z;
              const ahead = dx * fx + dz * fz;
              const lat = Math.abs(dx * rx + dz * rz);
              if (ahead > 5.5 && ahead < 26 && lat < 2.8) {
                isDrafting = true;
                break;
              }
            }
            if (isDrafting) {
              a.physics.vx += fx * 8.5 * dt;
              a.physics.vz += fz * 8.5 * dt;
              a.physics.nitro = Math.min(100, a.physics.nitro + 8 * dt);
            }
          }
          this.draftingMap.set(a.id, isDrafting);

          if (a.isP1 && a.physics.lap > prevLap && !a.physics.finished) {
            const newBest = a.physics.bestLapMs;
            if (newBest !== null && (this.lastP1BestLap === null || newBest < this.lastP1BestLap)) {
              this.lastP1BestLap = newBest;
              this.bestLapFlashTimer = 2.6;
            }
            this.audio.playLapChime(false);
          }
          if (a.isP1 && a.physics.finished && !prevFinished) {
            const newBest = a.physics.bestLapMs;
            if (newBest !== null && (this.lastP1BestLap === null || newBest < this.lastP1BestLap)) {
              this.lastP1BestLap = newBest;
              this.bestLapFlashTimer = 2.6;
            }
            this.audio.playLapChime(true);
            this.finishRace();
          }
          if (a.physics.collisionImpulse > 0.22 && this.smoke) {
            this.smoke.emitSparks(a.physics.x, a.physics.y + 0.35, a.physics.z, a.physics.vx, a.physics.vz, 7);
          }
          if ((a.isP1 || a.isP2) && a.physics.collisionImpulse > 0.2) {
            this.shakeTrauma = Math.min(1, this.shakeTrauma + a.physics.collisionImpulse * 0.6);
            this.audio.playImpact(a.physics.collisionImpulse);
          }
          this.updateActorVisuals(a, dt);
        }

        // Pairwise car collisions
        for (let i = 0; i < this.actors.length; i++) {
          for (let j = i + 1; j < this.actors.length; j++) {
            const A = this.actors[i];
            const B = this.actors[j];
            if (A.isRemote || B.isRemote) continue;
            const imp = resolveCarCollision(A.physics, B.physics);
            if (imp > 0.25 && this.smoke) {
              const mx = (A.physics.x + B.physics.x) * 0.5;
              const mz = (A.physics.z + B.physics.z) * 0.5;
              this.smoke.emitSparks(mx, A.physics.y + 0.45, mz, A.physics.vx, A.physics.vz, 10);
            }
            if (imp > 0.25 && (A.isP1 || B.isP1 || A.isP2 || B.isP2)) {
              this.shakeTrauma = Math.min(1, this.shakeTrauma + imp * 0.8);
              this.audio.playImpact(imp);
              triggerHaptic(imp > 0.55 ? [40, 25, 30] : 22, this.hapticsEnabled);
              if (imp > 0.62) this.hitstopTimer = 0.04;
            }
          }
        }
      }

      // Best-Lap Ghost Car + Cameras & Dynamic Reflections
      const p1 = this.actors.find((a) => a.isP1) || this.actors[0];
      if (this.ghostModel) {
        if (
          this.countdownTimer <= 0 &&
          this.mode === 'single' &&
          p1 &&
          !p1.physics.finished &&
          this.bestLapGhostFrames.length > 10
        ) {
          const ghostElapsed = Math.max(0, this.raceTimeMs - p1.physics.lapStartTimeMs);
          const pose = sampleGhostPose(this.bestLapGhostFrames, ghostElapsed);
          if (pose) {
            this.ghostModel.root.visible = true;
            this.ghostModel.root.position.set(pose.x, pose.y, pose.z);
            this.ghostModel.root.rotation.order = 'YXZ';
            this.ghostModel.root.rotation.set(pose.roadPitch, pose.heading, pose.roadRoll, 'YXZ');
            this.ghostModel.wheelPivots.fl.rotation.y = pose.steerAngle;
            this.ghostModel.wheelPivots.fr.rotation.y = pose.steerAngle;
            this.ghostSpin += dt * 42;
            for (const sp of this.ghostModel.wheelSpinners) {
              sp.rotation.x = this.ghostSpin;
            }
          } else {
            this.ghostModel.root.visible = false;
          }
        } else {
          this.ghostModel.root.visible = false;
        }
      }
      if (p1) {
        this.updateFollowCamera(this.camera1, this.cam1Pos, this.cam1Look, p1, dt, true);
        this.updateDynamicReflection(p1);
        this.audio.updateContinuous({
          active: this.countdownTimer <= 0,
          rpm: p1.physics.rpm,
          speedMs: p1.physics.speed,
          drifting: p1.physics.drifting,
          inPuddle: p1.physics.inPuddle,
          boosting: p1.physics.boosting,
        });
      }
      const p2 = this.actors.find((a) => a.isP2);
      if (p2 && this.mode === 'split2p') {
        this.updateFollowCamera(this.camera2, this.cam2Pos, this.cam2Look, p2, dt, false);
      }

      // Broadcast online state at 20Hz
      if (this.mode === 'online' && p1 && this.callbacks.onLocalCarState && now - this.lastNetPush > 50) {
        this.lastNetPush = now;
        this.callbacks.onLocalCarState({
          id: p1.id,
          x: p1.physics.x,
          y: p1.physics.y,
          z: p1.physics.z,
          heading: p1.physics.heading,
          vx: p1.physics.vx,
          vz: p1.physics.vz,
          steerAngle: p1.physics.steerAngle,
          speed: p1.physics.speed,
          lap: p1.physics.lap,
          checkpoint: p1.physics.checkpoint,
          progress: p1.physics.totalProgress,
          brakeLight: p1.physics.brakeLight,
          boosting: p1.physics.boosting,
          drifting: p1.physics.drifting,
          finished: p1.physics.finished,
          totalTimeMs: p1.physics.totalTimeMs,
          bestLapMs: p1.physics.bestLapMs,
          driftScore: p1.physics.driftScore,
        });
      }
    }

    // Smoke simulation update
    if (this.smoke) {
      this.smoke.update(dt, this.elapsedTime);
    }

    // Cascaded Shadow Maps update
    if (this.csm) {
      this.csm.update();
    }

    // Render Pass
    this.renderFrame();

    // Resolution stays locked unless the user explicitly enables Auto-Scale in Settings
    if (!this.isSoftwareGl && this.graphics.autoOptimize && this.graphics.preset !== 'ultra' && this.phase === 'playing' && this.activeResScale > 0.6) {
      this.slowFrameAccum += rawDt;
      this.slowFrameCount++;
      if (this.slowFrameCount >= 24) {
        const avgDt = this.slowFrameAccum / this.slowFrameCount;
        this.slowFrameAccum = 0;
        this.slowFrameCount = 0;
        if (avgDt > 0.036) {
          this.slowFrameTimer += avgDt * 24;
          if (this.slowFrameTimer > 2.8) {
            this.slowFrameTimer = 0;
            this.activeResScale = Math.max(0.6, Math.round((this.activeResScale - 0.1) * 100) / 100);
            this.applyRenderResolution();
          }
        } else {
          this.slowFrameTimer = 0;
        }
      }
    }

    // Throttled HUD snapshot push (~12Hz)
    if (now - this.lastHudPush > 80) {
      this.pushHud(false);
      this.lastHudPush = now;
    }

    // Schedule next frame safely for both GPU and software WebGL
    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick(performance.now()));
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private renderFrame(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const hero = this.actors.find((a) => a.isP1) || this.actors[0];

    if (this.mode === 'split2p' && this.phase === 'playing') {
      const halfW = Math.floor(w * 0.5);
      this.renderer.setScissorTest(true);
      this.renderer.setViewport(0, 0, halfW, h);
      this.renderer.setScissor(0, 0, halfW, h);
      this.renderer.render(this.scene, this.camera1);

      this.renderer.setViewport(halfW, 0, w - halfW, h);
      this.renderer.setScissor(halfW, 0, w - halfW, h);
      this.renderer.render(this.scene, this.camera2);
      this.renderer.setScissorTest(false);
      return;
    }

    if (this.postPipeline && this.graphics.postProcessing && this.graphics.lightingEnabled && this.graphics.preset !== 'fast' && !this.isSoftwareGl && this.world && hero) {
      const cfg = TRACKS[this.trackId];
      // Project sun position to screen UV for God Rays
      _sunProj.copy(this.world.sunMesh.position).project(this.camera1);
      const sunInFront = _sunProj.z < 1 && _sunProj.z > -1;
      _screenSun.set(_sunProj.x * 0.5 + 0.5, _sunProj.y * 0.5 + 0.5);

      // Project hero car & exhaust for Heat Haze & Motion Blur
      _carProj.set(hero.physics.x, hero.physics.y + 0.8, hero.physics.z).project(this.camera1);
      _screenCar.set(_carProj.x * 0.5 + 0.5, _carProj.y * 0.5 + 0.5);

      const fx = Math.sin(hero.physics.heading);
      const fz = Math.cos(hero.physics.heading);
      _exhProj.set(hero.physics.x - fx * 2.5, hero.physics.y + 0.45, hero.physics.z - fz * 2.5).project(this.camera1);
      _screenExh.set(_exhProj.x * 0.5 + 0.5, _exhProj.y * 0.5 + 0.5);

      const speedNorm = Math.min(1, Math.max(0, Math.abs(hero.physics.speed) / 80));
      _velDir.set(hero.physics.lateralSpeed * -0.02, 0.1 + speedNorm * 0.18);
      _sunViewDir.copy(this.world.sunDir).transformDirection(this.camera1.matrixWorldInverse).normalize();
      _invProj.copy(this.camera1.projectionMatrix).invert();

      // Per-track Bloom & Cinematic Split-Tone Color Grading driven by Soft vs Hard Sunlight profile
      const isCyber = cfg.id === 'twilight';
      const lp = getLightingProfile(cfg, this.graphics.sunlightStyle);
      this.postPipeline.bloomPass.enabled = this.graphics.emissiveBloom;
      this.postPipeline.bloomPass.strength = lp.bloomStrength;
      this.postPipeline.bloomPass.threshold = lp.bloomThreshold;

      const gradeShadows =
        isCyber ? '#1c2444' :
        cfg.id === 'alpine' ? '#1e2c3d' :
        cfg.id === 'canyon' ? '#332028' : '#19263a';
      const gradeHighlights =
        isCyber ? '#aeeeff' :
        cfg.id === 'alpine' ? '#eef5fc' :
        cfg.id === 'canyon' ? '#ffd8aa' : '#ffe8c8';

      const atmos = getAtmosphereProfile(cfg.id);
      this.postPipeline.updateUniforms({
        time: this.elapsedTime,
        sunScreen: _screenSun,
        sunVisible: sunInFront ? 1.0 : 0.0,
        sunColor: cfg.sunColor,
        fogColor: cfg.fogColor,
        fogDensity: cfg.fogDensity,
        godRayStrength: this.graphics.godRays ? lp.godRayStrength : 0,
        heatHazeStrength: this.graphics.heatHaze ? lp.heatHazeStrength : 0,
        exhaustScreen: _screenExh,
        exhaustActive: hero.physics.boosting ? 1.35 : 0.35,
        motionBlurStrength: this.graphics.motionBlur && this.phase === 'playing' && !this.photoMode ? (hero.physics.boosting ? 0.78 : 0.56) : 0,
        velocityDir: _velDir,
        carScreenPos: _screenCar,
        carSpeedNorm: this.phase === 'playing' && !this.photoMode ? speedNorm : 0,
        ssrStrength:
          this.graphics.dynamicReflections &&
          this.graphics.preset !== 'low' &&
          !(this.isMobile && this.graphics.preset === 'balanced')
            ? (this.isMobile ? 0.24 : 0.38 + cfg.wetness * 0.38)
            : 0,
        aoStrength: this.graphics.ambientOcclusion
          ? (this.graphics.preset === 'low' ? 0.28 : this.graphics.preset === 'balanced' ? 0.44 : 0.62)
          : 0,
        cameraNear: this.camera1.near,
        cameraFar: this.camera1.far,
        projectionMatrix: this.camera1.projectionMatrix,
        inverseProjectionMatrix: _invProj,
        sunViewDir: _sunViewDir,
        gradeShadows,
        gradeHighlights,
        gradeContrast: lp.gradeContrast,
        gradeSaturation: lp.gradeSaturation,
        highlightRolloff: lp.highlightRolloff,
        atmosphereEnabled: this.graphics.atmosphericScattering,
        rayleighColor: atmos.rayleighColor,
        mieG: atmos.mieG,
        aerialStrength: atmos.aerialStrength,
      });
      this.postPipeline.composer.render();
    } else {
      this.renderer.setViewport(0, 0, w, h);
      this.renderer.render(this.scene, this.camera1);
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || !gl.fenceSync) {
      this.frameId = window.setTimeout(cb, 20);
      return;
    }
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
        this.frameId = window.setTimeout(cb, 20);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private finishRace(): void {
    const sorted = sortRaceStandings(
      this.actors.map((a) => ({
        id: a.id,
        finished: a.physics.finished,
        finishTimeMs: a.physics.finishTimeMs || this.raceTimeMs + 5000,
        totalProgress: a.physics.totalProgress,
        actor: a,
      }))
    );
    this.resultsSnapshot = sorted.map((s, idx) => ({
      id: s.actor.id,
      label: s.actor.label,
      color: s.actor.custom.paintColor,
      isPlayer: s.actor.isPlayer,
      isBot: s.actor.isBot,
      position: idx + 1,
      totalTimeMs: s.actor.physics.finished
        ? s.actor.physics.finishTimeMs
        : Math.round(this.raceTimeMs + (this.laps - s.actor.physics.totalProgress) * 28000),
      bestLapMs: s.actor.physics.bestLapMs,
      maxSpeedKmh: Math.round(s.actor.physics.maxSpeedKmh),
      driftScore: Math.round(s.actor.physics.driftScore),
      finished: s.actor.physics.finished,
    }));
    this.phase = 'gameover';
    document.body.dataset.state = 'gameover';
    this.audio.updateContinuous({ active: false, rpm: 0, speedMs: 0, drifting: false, inPuddle: false, boosting: false });
    this.callbacks.onPhaseChange('gameover');
    this.pushHud(true);
  }

  private toCarHud(actor: ActiveActor, pos: number, total: number): CarHudSnapshot {
    const p = actor.physics;
    const aeroMode = computeAeroMode(p.speed, p.brakeLight, p.boosting);
    return {
      id: actor.id,
      label: actor.label,
      isPlayer: actor.isPlayer,
      color: actor.custom.paintColor,
      speedKmh: Math.round(Math.abs(p.speed) * 3.6),
      rpmNorm: Math.max(0, Math.min(1, (p.rpm - 1200) / 7400)),
      gear: p.gear,
      nitro: Math.round(p.nitro),
      lap: p.lap,
      totalLaps: this.laps,
      position: pos,
      totalCars: total,
      lapTimeMs: Math.max(0, this.raceTimeMs - p.lapStartTimeMs),
      bestLapMs: p.bestLapMs,
      totalTimeMs: this.raceTimeMs,
      driftScore: Math.round(p.driftScore),
      drifting: p.drifting,
      boosting: p.boosting,
      drafting: Boolean(this.draftingMap.get(actor.id)),
      handbraking: p.handbraking,
      driftCombo: Math.round(p.driftCombo),
      surface: p.surface,
      aeroMode,
      tireTempC: Math.round(actor.tireTempC),
      activeSector: actor.sectorTracker.activeSector,
      sectorTimesMs: [...actor.sectorTracker.currentSectorsMs],
      sectorStatuses: [...actor.sectorTracker.statuses],
      lastSectorDeltaMs: this.raceTimeMs < actor.sectorTracker.deltaExpiresAtMs ? actor.sectorTracker.lastDeltaMs : null,
      ghostActive: Boolean(actor.isP1 && this.ghostModel?.root.visible),
      finished: p.finished,
      wrongWay: p.wrongWay,
      maxSpeedKmh: Math.round(p.maxSpeedKmh),
      progress: p.totalProgress,
      trackX: p.x,
      trackZ: p.z,
      heading: p.heading,
    };
  }

  private pushHud(force: boolean): void {
    if (this.disposed && !force) return;
    const ranked = sortRaceStandings(
      this.actors.map((a) => ({
        id: a.id,
        finished: a.physics.finished,
        finishTimeMs: a.physics.finishTimeMs,
        totalProgress: a.physics.totalProgress,
        actor: a,
      }))
    );
    const total = ranked.length;
    let p1Snap: CarHudSnapshot | null = null;
    let p2Snap: CarHudSnapshot | null = null;
    const leaderProg = ranked[0]?.totalProgress ?? 0;

    const standings = ranked.map((r, i) => {
      if (r.actor.isP1) p1Snap = this.toCarHud(r.actor, i + 1, total);
      if (r.actor.isP2) p2Snap = this.toCarHud(r.actor, i + 1, total);
      const metersBehind = Math.max(0, Math.round((leaderProg - r.totalProgress) * this.spline.totalLength));
      return {
        id: r.actor.id,
        label: r.actor.label,
        color: r.actor.custom.paintColor,
        position: i + 1,
        isPlayer: r.actor.isPlayer,
        gapLabel: i === 0 ? 'LEAD' : `+${metersBehind}m`,
      };
    });

    this.callbacks.onHudUpdate({
      countdown: this.phase === 'playing' ? Math.ceil(this.countdownTimer) : 0,
      goFlash: this.goFlash,
      raceTimeMs: this.raceTimeMs,
      p1: p1Snap,
      p2: p2Snap,
      standings,
      minimapDots: this.actors.map((a) => ({
        id: a.id,
        x: a.physics.x,
        y: a.physics.y,
        z: a.physics.z,
        heading: a.physics.heading,
        color: a.custom.paintColor,
        isP1: a.isP1,
        isP2: a.isP2,
      })),
      results: this.resultsSnapshot,
      activeCamera: this.cameraMode,
      wrongWayP1: (p1Snap as CarHudSnapshot | null)?.wrongWay ?? false,
      wrongWayP2: (p2Snap as CarHudSnapshot | null)?.wrongWay ?? false,
      speedAlert:
        this.bestLapFlashTimer > 0
          ? 'NEW BEST LAP!'
          : (p1Snap as CarHudSnapshot | null)?.surface === 'wet'
            ? 'WET SURFACE'
            : null,
    } as HudState);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerdown', this.handleFirstGestureUnlock);
    window.removeEventListener('touchstart', this.handleFirstGestureUnlock);
    window.removeEventListener('orientationchange', this.handleOrientationChange);
    window.removeEventListener('resize', this.handleWindowResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.resizeObserver.disconnect();
    this.audio.dispose();
    this.clearActors();
    if (this.world) this.world.dispose();
    if (this.textures) this.textures.dispose();
    if (this.smoke) this.smoke.dispose();
    if (this.postPipeline) this.postPipeline.dispose();
    if (this.csm) {
      this.csm.remove();
      this.csm.dispose();
      this.csm = null;
    }
    this.cubeRenderTarget.dispose();
    this.baseEnvMap.dispose();
    this.pmremGenerator.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
