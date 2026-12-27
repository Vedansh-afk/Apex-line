import { useCallback, useEffect, useRef, useState } from 'react';
import { RacingEngine } from './game/RacingEngine';
import { MultiplayerClient } from './game/netClient';
import { TRACK_LIST } from './game/tracks';
import type { TrackSpline } from './game/trackMath';
import {
  DEFAULT_P1_CAR,
  DEFAULT_P2_CAR,
  type CarCustomization,
  type GameMode,
  type GamePhase,
  type GraphicsSettings,
  type HudState,
  type RoomStatePayload,
  type TrackId,
} from './game/types';
import { TitleOverlay } from './components/TitleOverlay';
import { GarageDock } from './components/GarageDock';
import { MultiplayerModal } from './components/MultiplayerModal';
import { RaceHud } from './components/RaceHud';
import { PhotoModeOverlay } from './components/PhotoModeOverlay';
import { PauseModal, ResultsModal } from './components/GameModals';
import { SettingsModal } from './components/SettingsModal';
import { OrientationGuard } from './components/OrientationGuard';
import { OfflineIndicator } from './components/OfflineIndicator';
import { GyroscopeController, type GyroOutput } from './game/gyro';
import { bindWakeLockVisibility, setWakeLockWanted } from './game/wakeLock';
import {
  DEFAULT_CONTROL_SETTINGS,
  detectMobileDevice,
  getDefaultGraphicsForDevice,
  loadControlSettings,
  saveControlSettings,
  tryLockLandscape,
  type ControlSettings,
} from './game/settings';

const EMPTY_HUD: HudState = {
  countdown: 0,
  goFlash: 0,
  raceTimeMs: 0,
  p1: null,
  p2: null,
  standings: [],
  minimapDots: [],
  results: [],
  activeCamera: 'chase',
  wrongWayP1: false,
  wrongWayP2: false,
  speedAlert: null,
};

function loadSavedCar(key: string, fallback: CarCustomization): CarCustomization {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as Partial<CarCustomization>) };
  } catch {
    return fallback;
  }
}

function loadSavedGraphics(isMobile: boolean): GraphicsSettings {
  const fallback = getDefaultGraphicsForDevice(isMobile);
  try {
    const raw = localStorage.getItem('apex_graphics_v2');
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as Partial<GraphicsSettings>) };
  } catch {
    return fallback;
  }
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<RacingEngine | null>(null);
  const netRef = useRef<MultiplayerClient | null>(null);

  const [phase, setPhase] = useState<GamePhase>('title');
  const [mode, setMode] = useState<GameMode>('single');
  const [trackId, setTrackId] = useState<TrackId>('coastal');
  const [laps, setLaps] = useState(3);
  const [botCount, setBotCount] = useState(5);
  const [p1Car, setP1Car] = useState<CarCustomization>(() => loadSavedCar('apex_p1_car', DEFAULT_P1_CAR));
  const [p2Car, setP2Car] = useState<CarCustomization>(() => loadSavedCar('apex_p2_car', DEFAULT_P2_CAR));
  const [isMobileDevice] = useState(() => detectMobileDevice());
  const [graphics, setGraphics] = useState<GraphicsSettings>(() => loadSavedGraphics(detectMobileDevice()));
  const [hud, setHud] = useState<HudState>(EMPTY_HUD);
  const [spline, setSpline] = useState<TrackSpline | null>(null);
  const [garageOpen, setGarageOpen] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [multiplayerOpen, setMultiplayerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [controls, setControls] = useState<ControlSettings>(() => loadControlSettings());
  const [gyroState, setGyroState] = useState<GyroOutput>({
    roll: 0,
    pitch: 0,
    rawRollDeg: 0,
    rawPitchDeg: 0,
    calibrated: false,
    active: false,
    supported: typeof window !== 'undefined' && 'DeviceOrientationEvent' in window,
    permissionState: 'unknown',
  });
  const gyroRef = useRef<GyroscopeController | null>(null);
  const controlsRef = useRef(controls);
  controlsRef.current = controls;

  // Multiplayer room state
  const [netConnected, setNetConnected] = useState(false);
  const [netPlayerId, setNetPlayerId] = useState<string | null>(null);
  const [netRoom, setNetRoom] = useState<RoomStatePayload | null>(null);
  const [netError, setNetError] = useState<string | null>(null);
  const [netCountdown, setNetCountdown] = useState<number | null>(null);
  const [driverName, setDriverName] = useState('Driver 1');

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const garageRef = useRef(garageOpen);
  garageRef.current = garageOpen;
  const photoRef = useRef(photoOpen);
  photoRef.current = photoOpen;
  const mpRef = useRef(multiplayerOpen);
  mpRef.current = multiplayerOpen;
  const settingsRef = useRef(settingsOpen);
  settingsRef.current = settingsOpen;

  // Mount isolated WebGL RacingEngine once
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const engine = new RacingEngine({
      container: el,
      initialTrack: trackId,
      initialMode: mode,
      initialLaps: laps,
      initialBotCount: botCount,
      initialP1Car: p1Car,
      initialP2Car: p2Car,
      initialGraphics: graphics,
      callbacks: {
        onHudUpdate: (nextHud) => setHud(nextHud),
        onPhaseChange: (nextPhase) => setPhase(nextPhase),
        onTrackBoundsReady: (sp) => setSpline(sp),
        onLocalCarState: (st) => netRef.current?.sendCarState(st),
      },
    });
    engineRef.current = engine;

    // Support ?autostart=1 for instant gameplay launch
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      engine.startRace({ skipCountdown: true });
    }

    const gyro = new GyroscopeController((gs) => {
      setGyroState(gs);
      engineRef.current?.setGyroInput({
        active: gs.active,
        mode: controlsRef.current.gyroMode,
        roll: gs.roll,
        pitch: gs.pitch,
      });
    });
    gyro.configure({
      sensitivity: controlsRef.current.gyroSensitivity,
      deadzoneDeg: controlsRef.current.gyroDeadzoneDeg,
    });
    gyroRef.current = gyro;
    if (controlsRef.current.gyroEnabled) {
      gyro.setEnabled(true, false).catch(() => {});
    }

    engine.setHapticsEnabled(controlsRef.current.haptics);

    const cleanupWakeLock = bindWakeLockVisibility();

    return () => {
      cleanupWakeLock();
      gyro.dispose();
      gyroRef.current = null;
      engine.dispose();
      engineRef.current = null;
      netRef.current?.disconnect();
      netRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep mobile screen awake while actively racing
  useEffect(() => {
    setWakeLockWanted(phase === 'playing' && !photoOpen);
  }, [phase, photoOpen]);

  // Global keyboard shortcuts (Enter/Space on Title, Escape pause, P photo mode, T reset, R restart)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if (typing) return;

      if (e.code === 'KeyP' && !e.repeat && !mpRef.current && phaseRef.current !== 'gameover') {
        const next = !photoRef.current;
        setPhotoOpen(next);
        engineRef.current?.setPhotoMode(next);
        return;
      }

      if (phaseRef.current === 'title' && !garageRef.current && !mpRef.current && !photoRef.current && !settingsRef.current) {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur?.();
          engineRef.current?.startRace({ mode, trackId, laps, botCount });
        }
      } else if (e.code === 'Escape') {
        if (settingsRef.current) {
          setSettingsOpen(false);
        } else if (photoRef.current) {
          setPhotoOpen(false);
          engineRef.current?.setPhotoMode(false);
        } else if (garageRef.current) {
          setGarageOpen(false);
          engineRef.current?.setGarageOpen(false);
        } else if (mpRef.current) {
          setMultiplayerOpen(false);
        } else if (phaseRef.current === 'playing') {
          engineRef.current?.setPaused(true);
        } else if (phaseRef.current === 'paused') {
          engineRef.current?.setPaused(false);
        }
      } else if (e.code === 'KeyT' && phaseRef.current === 'playing' && !photoRef.current && !settingsRef.current) {
        engineRef.current?.resetHeroToTrack();
      } else if (e.code === 'KeyR' && phaseRef.current === 'playing' && mode !== 'online' && !photoRef.current && !settingsRef.current) {
        engineRef.current?.startRace({ mode, trackId, laps, botCount });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [botCount, laps, mode, trackId]);

  const handleSelectTrack = useCallback((id: TrackId) => {
    setTrackId(id);
    engineRef.current?.setTrack(id);
  }, []);

  const handleSelectMode = useCallback((next: GameMode) => {
    setMode(next);
    engineRef.current?.setMode(next);
    if (next === 'split2p') {
      setBotCount(2);
      engineRef.current?.setBotCount(2);
    } else if (next === 'single') {
      setBotCount(5);
      engineRef.current?.setBotCount(5);
    }
  }, []);

  const handleChangeCar = useCallback((slot: 1 | 2, car: CarCustomization) => {
    if (slot === 1) {
      setP1Car(car);
      try {
        localStorage.setItem('apex_p1_car', JSON.stringify(car));
      } catch {
        // ignore storage errors
      }
      netRef.current?.updateCar(car);
    } else {
      setP2Car(car);
      try {
        localStorage.setItem('apex_p2_car', JSON.stringify(car));
      } catch {
        // ignore storage errors
      }
    }
    engineRef.current?.updateCarCustomization(slot, car);
  }, []);

  const handleChangeGraphics = useCallback((next: GraphicsSettings) => {
    setGraphics(next);
    try {
      localStorage.setItem('apex_graphics_v2', JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    engineRef.current?.updateGraphics(next);
  }, []);

  const handleChangeControls = useCallback((next: ControlSettings) => {
    setControls(next);
    saveControlSettings(next);
    gyroRef.current?.configure({
      sensitivity: next.gyroSensitivity,
      deadzoneDeg: next.gyroDeadzoneDeg,
    });
    const gs = gyroRef.current?.getState();
    engineRef.current?.setHapticsEnabled(next.haptics);
    engineRef.current?.setGyroInput({
      active: Boolean(next.gyroEnabled && gs?.active),
      mode: next.gyroMode,
      roll: gs?.roll ?? 0,
      pitch: gs?.pitch ?? 0,
    });
  }, []);

  const handleToggleGyro = useCallback(async (enabled: boolean) => {
    const active = await (gyroRef.current?.setEnabled(enabled, true) ?? Promise.resolve(false));
    const next: ControlSettings = { ...controlsRef.current, gyroEnabled: active };
    setControls(next);
    saveControlSettings(next);
    if (gyroRef.current) setGyroState(gyroRef.current.getState());
  }, []);

  const handleStartRace = useCallback(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    setGarageOpen(false);
    setMultiplayerOpen(false);
    setSettingsOpen(false);
    engineRef.current?.setGarageOpen(false);
    if (isMobileDevice) {
      tryLockLandscape(false).catch(() => {});
    }
    engineRef.current?.startRace({ mode, trackId, laps, botCount });
  }, [botCount, isMobileDevice, laps, mode, trackId]);

  const ensureNetClient = useCallback(async () => {
    setNetError(null);
    if (!netRef.current) {
      netRef.current = new MultiplayerClient({
        onConnected: (id) => {
          setNetConnected(true);
          setNetPlayerId(id);
        },
        onRoomState: (room) => {
          setNetRoom(room);
          setTrackId(room.trackId);
          setLaps(room.laps);
          setNetCountdown(null);
          engineRef.current?.setTrack(room.trackId);
        },
        onCountdown: (room, sec) => {
          setNetRoom(room);
          setNetCountdown(sec);
        },
        onRaceGo: (room) => {
          setNetRoom(room);
          setNetCountdown(null);
          setMultiplayerOpen(false);
          setGarageOpen(false);
          setMode('online');
          engineRef.current?.startRace({
            mode: 'online',
            trackId: room.trackId,
            laps: room.laps,
            onlinePlayers: room.players,
            localPlayerId: netRef.current?.playerId ?? null,
            skipCountdown: true,
          });
        },
        onPeerState: (st) => {
          engineRef.current?.applyRemotePeerState(st);
        },
        onError: (msg) => setNetError(msg),
        onDisconnect: () => {
          setNetConnected(false);
          setNetRoom(null);
        },
      });
    }
    try {
      await netRef.current.connect();
      setNetConnected(true);
    } catch (err) {
      setNetError(err instanceof Error ? err.message : 'Unable to connect to multiplayer server.');
    }
  }, []);

  const handleOpenMultiplayer = useCallback(() => {
    setGarageOpen(false);
    engineRef.current?.setGarageOpen(false);
    setMultiplayerOpen(true);
    ensureNetClient();
  }, [ensureNetClient]);

  const handleNextTrack = useCallback(() => {
    const idx = TRACK_LIST.findIndex((t) => t.id === trackId);
    const next = TRACK_LIST[(idx + 1) % TRACK_LIST.length].id;
    setTrackId(next);
    engineRef.current?.startRace({ mode: mode === 'online' ? 'single' : mode, trackId: next, laps, botCount });
  }, [botCount, laps, mode, trackId]);

  const handleReturnTitle = useCallback(() => {
    setGarageOpen(false);
    setMultiplayerOpen(false);
    engineRef.current?.setGarageOpen(false);
    engineRef.current?.returnToTitle();
  }, []);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#090b0f]">
      {/* Isolated WebGL canvas container — React state never tears down the canvas */}
      <div ref={mountRef} className="absolute inset-0 h-full w-full" />

      {phase === 'title' && !garageOpen && !photoOpen && (
        <TitleOverlay
          selectedTrack={trackId}
          spline={spline}
          mode={mode}
          laps={laps}
          botCount={botCount}
          graphics={graphics}
          onSelectTrack={handleSelectTrack}
          onSelectMode={handleSelectMode}
          onChangeLaps={(n) => {
            setLaps(n);
            engineRef.current?.setLaps(n);
          }}
          onChangeBots={(n) => {
            setBotCount(n);
            engineRef.current?.setBotCount(n);
          }}
          onChangeGraphics={handleChangeGraphics}
          onStartRace={handleStartRace}
          onOpenGarage={() => {
            setGarageOpen(true);
            engineRef.current?.setGarageOpen(true);
          }}
          onOpenMultiplayer={handleOpenMultiplayer}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      {garageOpen && !photoOpen && (
        <GarageDock
          p1Car={p1Car}
          p2Car={p2Car}
          graphics={graphics}
          showP2Tab={mode === 'split2p'}
          onChangeCar={handleChangeCar}
          onChangeGraphics={handleChangeGraphics}
          onClose={() => {
            setGarageOpen(false);
            engineRef.current?.setGarageOpen(false);
          }}
          onStartRace={handleStartRace}
          onOpenPhotoMode={() => {
            setPhotoOpen(true);
            engineRef.current?.setPhotoMode(true);
          }}
        />
      )}

      {multiplayerOpen && (
        <MultiplayerModal
          connected={netConnected}
          playerId={netPlayerId}
          room={netRoom}
          error={netError}
          playerName={driverName}
          selectedTrack={trackId}
          laps={laps}
          countdownSec={netCountdown}
          onChangeName={setDriverName}
          onCreateRoom={() => {
            setNetError(null);
            netRef.current?.createRoom(driverName || 'Driver 1', trackId, laps, p1Car);
          }}
          onJoinRoom={(code) => {
            setNetError(null);
            netRef.current?.joinRoom(code, driverName || 'Driver', p1Car);
          }}
          onLeaveRoom={() => {
            netRef.current?.leaveRoom();
            setNetRoom(null);
            setNetCountdown(null);
          }}
          onSetTrack={(tid, nextLaps) => {
            setTrackId(tid);
            setLaps(nextLaps);
            netRef.current?.setTrack(tid, nextLaps);
          }}
          onStartRace={() => netRef.current?.startRace()}
          onClose={() => setMultiplayerOpen(false)}
        />
      )}

      {(phase === 'playing' || phase === 'paused') && !photoOpen && (
        <RaceHud
          hud={hud}
          mode={mode}
          trackId={trackId}
          spline={spline}
          muted={muted}
          showMobileControls={
            phase === 'playing' &&
            mode !== 'split2p' &&
            (controls.mobileControls === 'always' ||
              (controls.mobileControls === 'auto' && isMobileDevice))
          }
          controlSettings={controls}
          gyroActive={controls.gyroEnabled && gyroState.active}
          onToggleMute={() => {
            const next = engineRef.current?.toggleMute() ?? false;
            setMuted(next);
          }}
          onCycleCamera={() => engineRef.current?.cycleCamera()}
          onOpenPhotoMode={() => {
            setPhotoOpen(true);
            engineRef.current?.setPhotoMode(true);
          }}
          onOpenSettings={() => {
            if (phase === 'playing') engineRef.current?.setPaused(true);
            setSettingsOpen(true);
          }}
          onResetCar={() => engineRef.current?.resetHeroToTrack()}
          onTouchInput={(partial) => engineRef.current?.setTouchInput(partial)}
          onCameraDragState={(active) => engineRef.current?.setCameraDragActive(active)}
          onCameraLook={(dyaw, dpitch) => engineRef.current?.addCameraLook(dyaw, dpitch)}
          onCalibrateGyro={() => gyroRef.current?.calibrate()}
          onPause={() => engineRef.current?.setPaused(phase === 'playing')}
          onRestart={() => engineRef.current?.startRace({ mode, trackId, laps, botCount })}
        />
      )}

      {photoOpen && (
        <PhotoModeOverlay
          onOrbit={(dx, dy, dz) => engineRef.current?.orbitPhoto(dx, dy, dz)}
          onPreset={(preset) => engineRef.current?.setPhotoPreset(preset)}
          onParamsChange={(params) => engineRef.current?.setPhotoParams(params)}
          onCapture={(filter) => engineRef.current?.capturePhoto(filter) ?? ''}
          onClose={() => {
            setPhotoOpen(false);
            engineRef.current?.setPhotoMode(false);
          }}
        />
      )}

      {phase === 'paused' && !settingsOpen && (
        <PauseModal
          graphics={graphics}
          onChangeGraphics={handleChangeGraphics}
          onResume={() => engineRef.current?.setPaused(false)}
          onRestart={() => engineRef.current?.startRace({ mode, trackId, laps, botCount })}
          onOpenSettings={() => setSettingsOpen(true)}
          onTitle={handleReturnTitle}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          graphics={graphics}
          controls={controls}
          gyroState={gyroState}
          onChangeGraphics={handleChangeGraphics}
          onChangeControls={handleChangeControls}
          onToggleGyro={handleToggleGyro}
          onCalibrateGyro={() => gyroRef.current?.calibrate()}
          onResetGyro={() => gyroRef.current?.resetCalibration()}
          onResetAll={() => {
            handleChangeGraphics(getDefaultGraphicsForDevice(isMobileDevice));
            gyroRef.current?.setEnabled(false, false).catch(() => {});
            gyroRef.current?.resetCalibration();
            handleChangeControls({ ...DEFAULT_CONTROL_SETTINGS });
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {phase === 'gameover' && (
        <ResultsModal
          results={hud.results}
          onPlayAgain={() => {
            if (mode === 'online' && netRoom) {
              netRef.current?.rematch();
              setMultiplayerOpen(true);
              handleReturnTitle();
            } else {
              engineRef.current?.startRace({ mode, trackId, laps, botCount });
            }
          }}
          onNextTrack={handleNextTrack}
          onOpenGarage={() => {
            handleReturnTitle();
            setGarageOpen(true);
            engineRef.current?.setGarageOpen(true);
          }}
          onTitle={handleReturnTitle}
        />
      )}

      <OfflineIndicator />
      <OrientationGuard />
    </div>
  );
}
