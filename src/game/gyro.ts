import {
  applyGyroDeadzoneAndSmooth,
  computeLandscapeTilt,
  shortestAngleDeltaDeg,
} from './settings';

export interface GyroOutput {
  roll: number; // -1..1 normalized (steering / camera yaw)
  pitch: number; // -1..1 normalized (camera pitch)
  rawRollDeg: number;
  rawPitchDeg: number;
  calibrated: boolean;
  active: boolean;
  supported: boolean;
  permissionState: 'unknown' | 'granted' | 'denied' | 'unsupported';
}

export class GyroscopeController {
  private listening = false;
  private enabled = false;
  private sensitivity = 1.15;
  private deadzoneDeg = 2.2;
  private onUpdate?: (state: GyroOutput) => void;

  private baselineSet = false;
  private baseRollDeg = 0;
  private basePitchDeg = 0;
  private lastRawRollDeg = 0;
  private lastRawPitchDeg = 0;
  private smoothRoll = 0;
  private smoothPitch = 0;
  private supported = false;
  private permissionState: GyroOutput['permissionState'] = 'unknown';

  constructor(onUpdate?: (state: GyroOutput) => void) {
    this.onUpdate = onUpdate;
    this.supported = typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;
    if (!this.supported) {
      this.permissionState = 'unsupported';
    }
  }

  getState(): GyroOutput {
    return {
      roll: this.smoothRoll,
      pitch: this.smoothPitch,
      rawRollDeg: this.lastRawRollDeg,
      rawPitchDeg: this.lastRawPitchDeg,
      calibrated: this.baselineSet,
      active: this.enabled && this.listening,
      supported: this.supported,
      permissionState: this.permissionState,
    };
  }

  configure(opts: { sensitivity?: number; deadzoneDeg?: number }): void {
    if (opts.sensitivity !== undefined) this.sensitivity = opts.sensitivity;
    if (opts.deadzoneDeg !== undefined) this.deadzoneDeg = opts.deadzoneDeg;
  }

  /** Requests permission on iOS 13+ devices (must be called from a user click/tap gesture). */
  async requestPermission(): Promise<GyroOutput['permissionState']> {
    if (!this.supported) {
      this.permissionState = 'unsupported';
      return this.permissionState;
    }
    const devOri = DeviceOrientationEvent as typeof DeviceOrientationEvent & {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof devOri.requestPermission === 'function') {
      try {
        const res = await devOri.requestPermission();
        this.permissionState = res === 'granted' ? 'granted' : 'denied';
        return this.permissionState;
      } catch {
        this.permissionState = 'denied';
        return this.permissionState;
      }
    }
    this.permissionState = 'granted';
    return this.permissionState;
  }

  async setEnabled(enabled: boolean, fromUserGesture = false): Promise<boolean> {
    this.enabled = enabled;
    if (!enabled) {
      this.stopListening();
      this.smoothRoll = 0;
      this.smoothPitch = 0;
      this.onUpdate?.(this.getState());
      return false;
    }
    if (!this.supported) {
      this.permissionState = 'unsupported';
      this.enabled = false;
      this.onUpdate?.(this.getState());
      return false;
    }
    if (fromUserGesture || this.permissionState === 'unknown') {
      const perm = await this.requestPermission();
      if (perm === 'denied' || perm === 'unsupported') {
        this.enabled = false;
        this.onUpdate?.(this.getState());
        return false;
      }
    }
    this.startListening();
    return true;
  }

  calibrate(): void {
    this.baseRollDeg = this.lastRawRollDeg;
    this.basePitchDeg = this.lastRawPitchDeg;
    this.baselineSet = true;
    this.smoothRoll = 0;
    this.smoothPitch = 0;
    this.onUpdate?.(this.getState());
  }

  resetCalibration(): void {
    this.baselineSet = false;
    this.baseRollDeg = 0;
    this.basePitchDeg = 0;
    this.smoothRoll = 0;
    this.smoothPitch = 0;
    this.onUpdate?.(this.getState());
  }

  private getScreenAngle(): number {
    if (typeof window === 'undefined') return 0;
    if (screen.orientation && typeof screen.orientation.angle === 'number') {
      return screen.orientation.angle;
    }
    const legacy = (window as Window & { orientation?: number }).orientation;
    return typeof legacy === 'number' ? legacy : 0;
  }

  private handleOrientation = (e: DeviceOrientationEvent): void => {
    if (!this.enabled) return;
    if (e.beta === null || e.gamma === null) return;

    const { rollDeg, pitchDeg } = computeLandscapeTilt(e.beta, e.gamma, this.getScreenAngle());
    this.lastRawRollDeg = rollDeg;
    this.lastRawPitchDeg = pitchDeg;

    if (!this.baselineSet) {
      this.baseRollDeg = rollDeg;
      this.basePitchDeg = pitchDeg;
      this.baselineSet = true;
    }

    const dRoll = shortestAngleDeltaDeg(rollDeg, this.baseRollDeg);
    const dPitch = shortestAngleDeltaDeg(pitchDeg, this.basePitchDeg);

    this.smoothRoll = applyGyroDeadzoneAndSmooth({
      prevValue: this.smoothRoll,
      rawDeltaDeg: dRoll,
      deadzoneDeg: this.deadzoneDeg,
      maxRangeDeg: 28,
      sensitivity: this.sensitivity,
      alpha: 0.16,
    });
    this.smoothPitch = applyGyroDeadzoneAndSmooth({
      prevValue: this.smoothPitch,
      rawDeltaDeg: dPitch,
      deadzoneDeg: this.deadzoneDeg,
      maxRangeDeg: 24,
      sensitivity: this.sensitivity,
      alpha: 0.14,
    });

    this.onUpdate?.(this.getState());
  };

  private handleOrientationChange = (): void => {
    // Re-center baseline cleanly when flipping between landscape-left and landscape-right
    this.baselineSet = false;
    this.smoothRoll = 0;
    this.smoothPitch = 0;
  };

  private startListening(): void {
    if (this.listening || typeof window === 'undefined') return;
    window.addEventListener('deviceorientation', this.handleOrientation, true);
    window.addEventListener('orientationchange', this.handleOrientationChange);
    this.listening = true;
  }

  private stopListening(): void {
    if (!this.listening || typeof window === 'undefined') return;
    window.removeEventListener('deviceorientation', this.handleOrientation, true);
    window.removeEventListener('orientationchange', this.handleOrientationChange);
    this.listening = false;
  }

  dispose(): void {
    this.enabled = false;
    this.stopListening();
  }
}
