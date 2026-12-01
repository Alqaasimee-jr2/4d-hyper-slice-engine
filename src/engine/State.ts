// ============================================================================
// Reactive Engine State, Auto-Choreography, and Persistent Tier Preferences
// ============================================================================

import type { Rot4DAngles } from './Math4D';
import { SCENE_PRESETS, type ScenePreset } from './Presets';
import type { QualityMode } from './QualityTiers';

const STORAGE_KEY_QUALITY = 'hyperslice_quality_mode_v1';

export type TouchDragMode = 'orbit3d' | 'sculpt4d';

export interface EngineState {
  // Quality & playback
  qualityMode: QualityMode;
  paused: boolean;
  autoCinema: boolean;
  activePresetId: string;
  zenMode: boolean;
  devOverlayOpen: boolean;
  touchDragMode: TouchDragMode;

  // 3D Camera
  camYaw: number;
  camPitch: number;
  camDist: number;

  // 4D Geometry & Embedding
  projMode: 0 | 1; // 0 = Hyperplane Cross-Section, 1 = Inverse Stereographic S3
  wSlice: number;
  rot4D: Rot4DAngles;
  spinSpeeds: Rot4DAngles;

  // 3-Way Barycentric Morph & Topology
  weights: [number, number, number]; // [Tesseract, Julia, Clifford]
  viscosity: number;
  hollow: number;
  juliaC: [number, number, number, number];
  animateJuliaC: boolean;

  // Optical Material & Volumetrics
  glassMix: number;
  filmThickness: number;
  wIridescence: number;
  volDensity: number;
}

function loadSavedQualityMode(): QualityMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_QUALITY);
    if (raw === 'auto' || raw === 'eco' || raw === 'balanced' || raw === 'high' || raw === 'ultra') {
      return raw;
    }
  } catch {
    // Ignore storage restriction in sandboxed iframes
  }
  return 'auto';
}

export function saveQualityMode(mode: QualityMode): void {
  try {
    localStorage.setItem(STORAGE_KEY_QUALITY, mode);
  } catch {
    // Ignore storage restriction
  }
}

export function normalizeBarycentric(w: [number, number, number]): [number, number, number] {
  const x = Math.max(0, w[0]);
  const y = Math.max(0, w[1]);
  const z = Math.max(0, w[2]);
  const sum = x + y + z;
  if (sum < 1e-6) return [1, 0, 0];
  return [x / sum, y / sum, z / sum];
}

export class StateStore {
  public state: EngineState;
  private listeners = new Set<() => void>();
  public elapsed = 0;

  constructor() {
    const initial = SCENE_PRESETS[0];
    this.state = {
      qualityMode: loadSavedQualityMode(),
      paused: false,
      autoCinema: initial.autoCinema,
      activePresetId: initial.id,
      zenMode: false,
      devOverlayOpen: false,
      touchDragMode: 'orbit3d',

      camYaw: 0.52,
      camPitch: 0.28,
      camDist: 3.85,

      projMode: initial.projMode,
      wSlice: initial.wSlice,
      rot4D: { ...initial.rot4D },
      spinSpeeds: { ...initial.spinSpeeds },

      weights: normalizeBarycentric(initial.weights),
      viscosity: initial.viscosity,
      hollow: initial.hollow,
      juliaC: [-0.22, 0.64, 0.28, -0.16],
      animateJuliaC: true,

      glassMix: initial.glassMix,
      filmThickness: initial.filmThickness,
      wIridescence: initial.wIridescence,
      volDensity: initial.volDensity,
    };
  }

  public subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  public notify(): void {
    for (const fn of this.listeners) fn();
  }

  public update(patch: Partial<EngineState>): void {
    Object.assign(this.state, patch);
    if (patch.weights) {
      this.state.weights = normalizeBarycentric(patch.weights);
    }
    if (patch.qualityMode) {
      saveQualityMode(patch.qualityMode);
    }
    this.notify();
  }

  public applyPreset(preset: ScenePreset): void {
    this.state.activePresetId = preset.id;
    this.state.projMode = preset.projMode;
    this.state.weights = normalizeBarycentric([...preset.weights]);
    this.state.viscosity = preset.viscosity;
    this.state.hollow = preset.hollow;
    this.state.wSlice = preset.wSlice;
    this.state.rot4D = { ...preset.rot4D };
    this.state.spinSpeeds = { ...preset.spinSpeeds };
    this.state.glassMix = preset.glassMix;
    this.state.filmThickness = preset.filmThickness;
    this.state.wIridescence = preset.wIridescence;
    this.state.volDensity = preset.volDensity;
    this.state.autoCinema = preset.autoCinema;
    this.state.paused = false;
    this.notify();
  }

  /**
   * Returns true if the scene has active continuous motion (auto-spin, cinema tour, or animated Julia).
   * Used to distinguish dynamic motion (no temporal accumulation) from static rest (progressive refinement + sleep).
   */
  public isSceneAnimating(): boolean {
    if (this.state.paused) return false;
    if (this.state.autoCinema) return true;
    const s = this.state.spinSpeeds;
    const spinMag =
      Math.abs(s.xw) + Math.abs(s.yw) + Math.abs(s.zw) + Math.abs(s.xy) + Math.abs(s.xz) + Math.abs(s.yz);
    if (spinMag > 0.002) return true;
    if (this.state.animateJuliaC && this.state.weights[1] > 0.006) return true;
    return false;
  }

  /**
   * Advances 4D rotations, Julia quaternion orbit, and Auto-Cinema Tour choreography.
   * On Baseline Tier 0, Auto-Cinema emphasizes Tesseract <-> Clifford liquid fusion with brief
   * tasteful Julia visits so sustained thermals stay effortless.
   */
  public stepSimulation(dt: number, activeTier: 0 | 1 | 2 | 3): boolean {
    if (this.state.paused || dt <= 0) return false;
    const clampedDt = Math.min(dt, 0.1);
    this.elapsed += clampedDt;
    const t = this.elapsed;
    let changed = false;

    const s = this.state.spinSpeeds;
    const r = this.state.rot4D;
    for (const key of ['xw', 'yw', 'zw', 'xy', 'xz', 'yz'] as const) {
      if (Math.abs(s[key]) > 0.001) {
        r[key] = (r[key] + s[key] * clampedDt) % (Math.PI * 2);
        changed = true;
      }
    }

    if (this.state.autoCinema) {
      // Smooth 28-second choreographed cycle:
      // Phase 0: Hollow Tesseract -> Phase 1: Liquid Fusion -> Phase 2: Clifford Torus -> Phase 3: Quaternion Julia -> back
      const phase = (t * 0.22) % (Math.PI * 2);
      const pT = Math.pow(Math.max(0, Math.cos(phase)), 1.6) + 0.18 * Math.max(0, Math.sin(phase * 0.5));
      const pC = Math.pow(Math.max(0, Math.cos(phase - (2.0 * Math.PI) / 3.0)), 1.6);
      const juliaAmp = activeTier === 0 ? 0.55 : 0.95;
      const pJ = Math.pow(Math.max(0, Math.cos(phase - (4.0 * Math.PI) / 3.0)), 2.2) * juliaAmp;

      this.state.weights = normalizeBarycentric([pT + 0.04, pJ, pC + 0.04]);
      this.state.wSlice = 0.42 * Math.sin(t * 0.47) * (this.state.projMode === 0 ? 1.0 : 0.45);
      this.state.glassMix = 0.06 + 0.34 * Math.pow(0.5 + 0.5 * Math.sin(t * 0.29 - 0.8), 2.0);
      changed = true;
    }

    if (this.state.animateJuliaC && this.state.weights[1] > 0.005) {
      this.state.juliaC = [
        -0.22 + 0.16 * Math.cos(t * 0.41),
        0.63 + 0.11 * Math.sin(t * 0.33),
        0.26 * Math.sin(t * 0.27 + 1.1),
        -0.18 * Math.cos(t * 0.37),
      ];
      changed = true;
    }

    return changed;
  }

  /**
   * Computes an exact 2*PI-periodic state snapshot for u in [0, 1) during Seamless Loop Capture.
   */
  public applyPeriodicLoopPhase(u: number, baseRot: Rot4DAngles, baseWSlice: number): void {
    const tau = u * Math.PI * 2;
    this.state.rot4D = {
      xw: baseRot.xw + tau,
      yw: baseRot.yw + Math.sin(tau) * 0.45,
      zw: baseRot.zw + tau,
      xy: baseRot.xy + Math.cos(tau) * 0.20,
      xz: baseRot.xz,
      yz: baseRot.yz,
    };
    this.state.wSlice = baseWSlice + 0.36 * Math.sin(tau);
    if (this.state.autoCinema) {
      const pT = 0.52 + 0.46 * Math.cos(tau);
      const pC = 0.52 - 0.46 * Math.cos(tau);
      const pJ = 0.28 * Math.pow(Math.max(0, Math.sin(tau)), 2.0);
      this.state.weights = normalizeBarycentric([pT, pJ, pC]);
    }
    if (this.state.weights[1] > 0.005) {
      this.state.juliaC = [
        -0.22 + 0.14 * Math.cos(tau),
        0.63 + 0.10 * Math.sin(tau),
        0.24 * Math.sin(tau + 1.0),
        -0.16 * Math.cos(tau),
      ];
    }
  }
}
