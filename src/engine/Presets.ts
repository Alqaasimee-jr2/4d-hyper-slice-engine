// ============================================================================
// Curated 4D Hyper-Slice Studio Presets
// ============================================================================

import type { Rot4DAngles } from './Math4D';

export interface ScenePreset {
  id: string;
  name: string;
  subtitle: string;
  projMode: 0 | 1;
  weights: [number, number, number]; // [Tesseract, Julia, Clifford]
  viscosity: number;
  hollow: number;
  wSlice: number;
  rot4D: Rot4DAngles;
  spinSpeeds: Rot4DAngles;
  glassMix: number;
  filmThickness: number;
  wIridescence: number;
  volDensity: number;
  autoCinema: boolean;
}

export const SCENE_PRESETS: readonly ScenePreset[] = [
  {
    id: 'cinema-mercury',
    name: 'Cinema Morph Tour',
    subtitle: 'Auto-choreographed 4D liquid mercury fusion',
    projMode: 0,
    weights: [0.72, 0.0, 0.28],
    viscosity: 0.28,
    hollow: 0.78,
    wSlice: 0.0,
    rot4D: { xw: 0.42, yw: 0.25, zw: 0.61, xy: 0.15, xz: 0.22, yz: 0.0 },
    spinSpeeds: { xw: 0.34, yw: 0.21, zw: 0.27, xy: 0.08, xz: 0.0, yz: 0.0 },
    glassMix: 0.08,
    filmThickness: 470,
    wIridescence: 0.72,
    volDensity: 0.52,
    autoCinema: true,
  },
  {
    id: 'tesseract-inversion',
    name: 'Tesseract Inversion',
    subtitle: 'Stereographic S3 inside-out hypercube struts',
    projMode: 1,
    weights: [1.0, 0.0, 0.0],
    viscosity: 0.22,
    hollow: 0.92,
    wSlice: 0.0,
    rot4D: { xw: 0.65, yw: 0.18, zw: 0.35, xy: 0.12, xz: 0.24, yz: 0.0 },
    spinSpeeds: { xw: 0.42, yw: 0.0, zw: 0.28, xy: 0.09, xz: 0.0, yz: 0.0 },
    glassMix: 0.0,
    filmThickness: 510,
    wIridescence: 0.82,
    volDensity: 0.48,
    autoCinema: false,
  },
  {
    id: 'clifford-villarceau',
    name: 'Dichroic Clifford',
    subtitle: 'Interlocking 4D Villarceau glass & mercury shells',
    projMode: 1,
    weights: [0.0, 0.0, 1.0],
    viscosity: 0.24,
    hollow: 0.84,
    wSlice: 0.12,
    rot4D: { xw: 0.52, yw: 0.74, zw: 0.22, xy: 0.0, xz: 0.31, yz: 0.18 },
    spinSpeeds: { xw: 0.26, yw: 0.36, zw: 0.18, xy: 0.0, xz: 0.0, yz: 0.0 },
    glassMix: 0.74,
    filmThickness: 560,
    wIridescence: 0.88,
    volDensity: 0.58,
    autoCinema: false,
  },
  {
    id: 'julia-singularity',
    name: 'Julia Singularity',
    subtitle: '4D Quaternion fractal tendrils along hidden w-axis',
    projMode: 0,
    weights: [0.0, 1.0, 0.0],
    viscosity: 0.20,
    hollow: 0.22,
    wSlice: 0.05,
    rot4D: { xw: 0.31, yw: 0.48, zw: 0.19, xy: 0.22, xz: 0.0, yz: 0.14 },
    spinSpeeds: { xw: 0.22, yw: 0.16, zw: 0.24, xy: 0.0, xz: 0.0, yz: 0.0 },
    glassMix: 0.18,
    filmThickness: 430,
    wIridescence: 0.78,
    volDensity: 0.44,
    autoCinema: false,
  },
  {
    id: 'mercury-islands',
    name: 'Liquid 4D Islands',
    subtitle: 'Hyperplane slice splitting & fusing across w',
    projMode: 0,
    weights: [0.50, 0.0, 0.50],
    viscosity: 0.42,
    hollow: 0.88,
    wSlice: 0.44,
    rot4D: { xw: 0.78, yw: 0.62, zw: 0.54, xy: 0.20, xz: 0.15, yz: 0.10 },
    spinSpeeds: { xw: 0.30, yw: 0.25, zw: 0.35, xy: 0.0, xz: 0.0, yz: 0.0 },
    glassMix: 0.24,
    filmThickness: 495,
    wIridescence: 0.92,
    volDensity: 0.60,
    autoCinema: false,
  },
];
