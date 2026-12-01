// ============================================================================
// Unified Hardware Quality Tier System & Selector Mapping (HD 720p - 1440p Tuned)
// ============================================================================

export type TierId = 0 | 1 | 2 | 3;
export type QualityMode = 'auto' | 'eco' | 'balanced' | 'high' | 'ultra';

export interface TierSpec {
  id: TierId;
  shortName: string;
  label: string;
  selectorKey: Exclude<QualityMode, 'auto'>;
  maxSteps: number;
  juliaIter: number;
  juliaExperimentalFlag: boolean;
  juliaScalePenalty: number;
  volSamples: number;
  glassMode: 0 | 1 | 2 | 3;
  bloomChainDepth: number;
  bloomStrength: number;
  minScaleCSS: number;
  interactScaleCSS: number;
  restScaleCSS: number;
  maxScaleCSS: number;
  maxInternalPixels: number;
  targetFps: 30 | 60;
  frameBudgetMs: number;
  stepRelaxBase: number;
  stepRelaxJulia: number;
  refinementFrames: number;
}

export const TIER_SPECS: Record<TierId, TierSpec> = {
  0: {
    id: 0,
    shortName: 'Baseline',
    label: 'Baseline · Eco (Redmi Pad 2)',
    selectorKey: 'eco',
    maxSteps: 56,
    juliaIter: 6,
    juliaExperimentalFlag: true,
    juliaScalePenalty: 0.76,
    volSamples: 0,
    glassMode: 0,
    bloomChainDepth: 1,
    bloomStrength: 0.26,
    // Note: On Redmi Pad 2 (2560x1600 physical, DPR=2.0), 1.0x CSS is already 1280x800 (quarter physical pixels).
    // 0.65x CSS = 832x520 (~540p live motion); 0.90x CSS = 1152x720 (true 720p HD at rest); 0.42x safety floor.
    minScaleCSS: 0.42,
    interactScaleCSS: 0.65,
    restScaleCSS: 0.90,
    maxScaleCSS: 0.92,
    maxInternalPixels: 860_000,
    targetFps: 30,
    frameBudgetMs: 33.33,
    stepRelaxBase: 0.76,
    stepRelaxJulia: 0.68,
    refinementFrames: 6,
  },
  1: {
    id: 1,
    shortName: 'Balanced',
    label: 'Balanced (720p–900p)',
    selectorKey: 'balanced',
    maxSteps: 76,
    juliaIter: 8,
    juliaExperimentalFlag: false,
    juliaScalePenalty: 0.85,
    volSamples: 4,
    glassMode: 1,
    bloomChainDepth: 2,
    bloomStrength: 0.28,
    minScaleCSS: 0.60,
    interactScaleCSS: 0.85,
    restScaleCSS: 1.10,
    maxScaleCSS: 1.15,
    maxInternalPixels: 1_550_000,
    targetFps: 60,
    frameBudgetMs: 16.67,
    stepRelaxBase: 0.80,
    stepRelaxJulia: 0.73,
    refinementFrames: 8,
  },
  2: {
    id: 2,
    shortName: 'High',
    label: 'High (1080p HD)',
    selectorKey: 'high',
    maxSteps: 96,
    juliaIter: 9,
    juliaExperimentalFlag: false,
    juliaScalePenalty: 0.90,
    volSamples: 8,
    glassMode: 2,
    bloomChainDepth: 3,
    bloomStrength: 0.30,
    minScaleCSS: 0.80,
    interactScaleCSS: 1.05,
    restScaleCSS: 1.35,
    maxScaleCSS: 1.35,
    maxInternalPixels: 2_450_000,
    targetFps: 60,
    frameBudgetMs: 16.67,
    stepRelaxBase: 0.83,
    stepRelaxJulia: 0.76,
    refinementFrames: 10,
  },
  3: {
    id: 3,
    shortName: 'Ultra',
    label: 'Ultra (1440p+ Supersampled)',
    selectorKey: 'ultra',
    maxSteps: 128,
    juliaIter: 11,
    juliaExperimentalFlag: false,
    juliaScalePenalty: 0.94,
    volSamples: 14,
    glassMode: 3,
    bloomChainDepth: 4,
    bloomStrength: 0.32,
    minScaleCSS: 1.0,
    interactScaleCSS: 1.25,
    restScaleCSS: 1.60,
    maxScaleCSS: 1.65,
    maxInternalPixels: 4_100_000,
    targetFps: 60,
    frameBudgetMs: 16.67,
    stepRelaxBase: 0.86,
    stepRelaxJulia: 0.79,
    refinementFrames: 12,
  },
};

export function modeToTier(mode: QualityMode, autoTier: TierId): TierId {
  switch (mode) {
    case 'eco':
      return 0;
    case 'balanced':
      return 1;
    case 'high':
      return 2;
    case 'ultra':
      return 3;
    case 'auto':
    default:
      return autoTier;
  }
}

export const SCALER_HYSTERESIS = {
  dropBudgetRatio: 1.12,
  dropConsecutiveFrames: 8,
  dropStepCSS: 0.08,

  climbBudgetRatio: 0.66,
  climbConsecutiveFrames: 75,
  climbStepCSS: 0.05,
  postDropCooldownMs: 2600,

  tierDemoteAtFloorFrames: 42,
  tierPromoteAtCeilFrames: 150,
  maxAutoTier: 2 as TierId,
};
