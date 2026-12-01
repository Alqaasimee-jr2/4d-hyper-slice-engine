// ============================================================================
// Multi-Pass WebGL2 4D Hyper-Slice Renderer
// Features:
// - Tier-variant async GLSL compilation (KHR_parallel_shader_compile)
// - RGBA16F HDR with automatic RGBA8 Reinhard fallback
// - Ping-pong Halton progressive accumulation when static (zero smear when moving)
// - Render-on-demand idle sleep + 30fps thermal cap on Baseline (Redmi Pad 2)
// - Moving-average dynamic CSS-pixel scaler with asymmetric hysteresis
// - Full webglcontextlost / webglcontextrestored state-preserving recovery
// - Tiled 512x512 high-resolution PNG render & fixed-size video capture pass
// ============================================================================

import { detectGPUCapabilities, type GPUCapabilities } from './Capabilities';
import { buildSO4Matrix, computeCameraBasis, halton2D, probeRaymarchSteps } from './Math4D';
import {
  modeToTier,
  SCALER_HYSTERESIS,
  TIER_SPECS,
  type TierId,
  type TierSpec,
} from './QualityTiers';
import { compileTierBundleAsync, disposeTierBundle, type TierShaderBundle } from './ShaderCompiler';
import type { StateStore } from './State';

interface FBOAttachment {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  width: number;
  height: number;
}

export interface PerfTelemetry {
  fpsInstant: number;
  fpsEma: number;
  frameMsInstant: number;
  frameMsEma: number;
  activeTier: TierId;
  tierLabel: string;
  autoTier: TierId;
  compilingTier: TierId | null;
  renderScaleCSS: number;
  internalWidth: number;
  internalHeight: number;
  cssWidth: number;
  cssHeight: number;
  dpr: number;
  isSleeping: boolean;
  refinementProgress: string;
  avgSteps: number;
  maxSteps: number;
  stepCap: number;
  stepRelax: number;
  contextLossCount: number;
  contextLostNow: boolean;
  juliaPenaltyActive: boolean;
  caps: GPUCapabilities | null;
}

export interface BenchmarkRow {
  tier: TierId;
  tierName: string;
  scene: string;
  avgFps: number;
  avgFrameMs: number;
  renderScaleCSS: number;
  internalRes: string;
  avgSteps: number;
  maxSteps: number;
}

export class HyperSliceRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private store: StateStore;
  private caps: GPUCapabilities | null = null;
  private loseContextExt: WEBGL_lose_context | null = null;

  private vao: WebGLVertexArrayObject | null = null;
  private bundles = new Map<TierId, TierShaderBundle>();
  private compilingTierPromise: Promise<void> | null = null;
  private compilingTierId: TierId | null = null;

  // Ping-pong scene FBOs + multi-level bloom FBOs
  private sceneFboA: FBOAttachment | null = null;
  private sceneFboB: FBOAttachment | null = null;
  private pingPongIndex = 0;
  private bloomDownFbos: FBOAttachment[] = [];
  private bloomUpFbos: FBOAttachment[] = [];

  // Dedicated fixed-size FBOs for tiled PNG / video capture
  private captureSceneFbo: FBOAttachment | null = null;
  private captureBloomFbo: FBOAttachment | null = null;
  private captureOutFbo: FBOAttachment | null = null;

  // Dynamic scaler & tier governor state
  private autoTier: TierId = 0;
  private activeTier: TierId = 0;
  private dynamicScaleCSS = TIER_SPECS[0].interactScaleCSS;
  private emaFrameMs = 24.0;
  private instantFrameMs = 24.0;
  private overBudgetFrames = 0;
  private underBudgetFrames = 0;
  private floorFrames = 0;
  private ceilFrames = 0;
  private lastDropTime = 0;

  // Loop, progressive refinement & sleep state
  private rafId: number | null = null;
  private lastFrameTimestamp = 0;
  private lastRenderTimestamp = 0;
  private refinementIndex = 0;
  private isInteracting = false;
  private isSleeping = false;
  private contextLostNow = false;
  private contextLossCount = 0;

  // Reusable SO(4) matrix & step probe cache
  private rotMatrix = new Float32Array(16);
  private lastProbeTime = 0;
  private probedAvgSteps = 0;
  private probedMaxSteps = 0;

  private onTelemetryListeners = new Set<(t: PerfTelemetry) => void>();
  private onStatusMessage?: (msg: string | null) => void;

  constructor(canvas: HTMLCanvasElement, store: StateStore, onStatusMessage?: (msg: string | null) => void) {
    this.canvas = canvas;
    this.store = store;
    this.onStatusMessage = onStatusMessage;

    this.bindContextEvents();
    this.bindVisibilityEvents();
    this.store.subscribe(() => {
      this.syncQualitySelection();
      this.invalidateAccumulation();
    });
  }

  public onTelemetry(fn: (t: PerfTelemetry) => void): () => void {
    this.onTelemetryListeners.add(fn);
    return () => this.onTelemetryListeners.delete(fn);
  }

  public async init(): Promise<void> {
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });

    if (!gl) {
      throw new Error('WebGL2 is unavailable on this browser/device.');
    }

    this.gl = gl;
    this.loseContextExt = gl.getExtension('WEBGL_lose_context');
    this.caps = detectGPUCapabilities(gl);
    this.vao = gl.createVertexArray();

    // Start from conservative heuristic tier (0 = Baseline for Mali-G57 or uncertain GPUs)
    this.autoTier = this.caps.heuristicTier;
    const desiredTier = modeToTier(this.store.state.qualityMode, this.autoTier);

    this.onStatusMessage?.(`Compiling 4D SDF shaders (${TIER_SPECS[desiredTier].shortName})…`);
    const bundle = await compileTierBundleAsync(
      gl,
      desiredTier,
      this.caps.useHDRHalfFloat,
      this.caps.hasParallelCompile
    );
    this.bundles.set(desiredTier, bundle);
    this.activeTier = desiredTier;

    // Run bounded startup GPU calibration if in Auto mode and heuristic suggested > Tier 0
    if (this.store.state.qualityMode === 'auto' && this.autoTier > 0) {
      await this.runStartupCalibration(gl, bundle);
    }

    const spec = TIER_SPECS[this.activeTier];
    this.dynamicScaleCSS = spec.interactScaleCSS;
    this.emaFrameMs = spec.frameBudgetMs * 0.75;
    this.onStatusMessage?.(null);

    this.wake();
  }

  private async runStartupCalibration(gl: WebGL2RenderingContext, bundle: TierShaderBundle): Promise<void> {
    // Render 3 quick 480x300 frames with 1x1 pixel sync to measure real GPU execution latency
    const calW = 480;
    const calH = 300;
    const calFbo = this.createOrResizeFBO(null, calW, calH, this.caps!.useHDRHalfFloat);
    const syncPixel = new Uint8Array(4);
    const outFbo = this.createOrResizeFBO(null, 16, 16, false);

    // 1 warm-up draw
    this.drawRaymarchPass(gl, bundle, calFbo, calW, calH, [0, 0], [1, 1], [calW, calH], [0, 0], 0, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, outFbo.fbo);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, syncPixel);

    const tStart = performance.now();
    const RUNS = 3;
    for (let i = 0; i < RUNS; i++) {
      this.drawRaymarchPass(gl, bundle, calFbo, calW, calH, [0, 0], [1, 1], [calW, calH], [0, 0], 0, null);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.finish();
    const avgMs = (performance.now() - tStart) / RUNS;

    this.deleteFBO(calFbo);
    this.deleteFBO(outFbo);

    // Conservative calibration thresholds: fail low to Baseline when uncertain
    let calibrated: TierId = 0;
    if (avgMs < 4.5) {
      calibrated = 2;
    } else if (avgMs < 11.5) {
      calibrated = 1;
    } else {
      calibrated = 0;
    }

    if (calibrated < this.autoTier) {
      this.autoTier = calibrated;
      this.requestTierSwitch(calibrated);
    }
    console.info(`[4D Hyper-Slice Engine] Startup GPU Calibration: ${avgMs.toFixed(2)}ms @ 480x300 -> Tier ${this.autoTier} (${TIER_SPECS[this.autoTier].shortName})`);
  }

  private bindContextEvents(): void {
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLostNow = true;
      this.contextLossCount++;
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.vao = null;
      this.bundles.clear();
      this.sceneFboA = null;
      this.sceneFboB = null;
      this.bloomDownFbos = [];
      this.bloomUpFbos = [];
      this.captureSceneFbo = null;
      this.captureBloomFbo = null;
      this.captureOutFbo = null;
      this.compilingTierPromise = null;
      this.compilingTierId = null;
      this.onStatusMessage?.('GPU context lost — restoring 4D session…');
      this.emitTelemetry();
    });

    this.canvas.addEventListener('webglcontextrestored', async () => {
      try {
        const gl = this.gl;
        if (!gl) return;
        this.loseContextExt = gl.getExtension('WEBGL_lose_context');
        this.caps = detectGPUCapabilities(gl);
        this.vao = gl.createVertexArray();
        const targetTier = modeToTier(this.store.state.qualityMode, this.autoTier);
        this.onStatusMessage?.('Rebuilding 4D shaders after context restore…');
        const bundle = await compileTierBundleAsync(
          gl,
          targetTier,
          this.caps.useHDRHalfFloat,
          this.caps.hasParallelCompile
        );
        this.bundles.set(targetTier, bundle);
        this.activeTier = targetTier;
        this.contextLostNow = false;
        this.refinementIndex = 0;
        this.onStatusMessage?.(null);
        this.wake();
      } catch (err) {
        console.error('Context restore error:', err);
        this.onStatusMessage?.('Failed to restore WebGL2 context. Reload page.');
      }
    });
  }

  private bindVisibilityEvents(): void {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.rafId !== null) {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
        this.isSleeping = true;
      } else {
        this.lastFrameTimestamp = 0;
        this.wake();
      }
    });

    window.addEventListener('resize', () => {
      this.invalidateAccumulation();
    });
  }

  public simulateContextLoss(restoreDelayMs = 850): boolean {
    if (!this.loseContextExt || this.contextLostNow) return false;
    this.loseContextExt.loseContext();
    window.setTimeout(() => {
      try {
        this.loseContextExt?.restoreContext();
      } catch {
        // Ignore if already restored
      }
    }, restoreDelayMs);
    return true;
  }

  public setInteracting(active: boolean): void {
    if (this.isInteracting !== active) {
      this.isInteracting = active;
      this.invalidateAccumulation();
    } else if (active) {
      this.invalidateAccumulation();
    }
  }

  public invalidateAccumulation(): void {
    this.refinementIndex = 0;
    this.wake();
  }

  public wake(): void {
    if (this.contextLostNow || document.hidden) return;
    this.isSleeping = false;
    if (this.rafId === null) {
      this.rafId = requestAnimationFrame(this.tick);
    }
  }

  private syncQualitySelection(): void {
    const desired = modeToTier(this.store.state.qualityMode, this.autoTier);
    if (desired !== this.activeTier && this.compilingTierId !== desired) {
      this.requestTierSwitch(desired);
    }
  }

  private requestTierSwitch(targetTier: TierId): void {
    const gl = this.gl;
    const caps = this.caps;
    if (!gl || !caps || this.contextLostNow) return;

    if (this.bundles.has(targetTier)) {
      this.activeTier = targetTier;
      const spec = TIER_SPECS[targetTier];
      this.dynamicScaleCSS = Math.min(Math.max(this.dynamicScaleCSS, spec.minScaleCSS), spec.maxScaleCSS);
      this.refinementIndex = 0;
      this.wake();
      return;
    }

    if (this.compilingTierPromise && this.compilingTierId === targetTier) return;
    this.compilingTierId = targetTier;
    this.onStatusMessage?.(`Compiling ${TIER_SPECS[targetTier].shortName} shader tier…`);

    this.compilingTierPromise = compileTierBundleAsync(
      gl,
      targetTier,
      caps.useHDRHalfFloat,
      caps.hasParallelCompile
    )
      .then((bundle) => {
        if (this.contextLostNow) {
          disposeTierBundle(gl, bundle);
          return;
        }
        this.bundles.set(targetTier, bundle);
        const currentDesired = modeToTier(this.store.state.qualityMode, this.autoTier);
        if (currentDesired === targetTier) {
          this.activeTier = targetTier;
          const spec = TIER_SPECS[targetTier];
          this.dynamicScaleCSS = spec.interactScaleCSS;
          this.refinementIndex = 0;
        }
      })
      .catch((err) => {
        console.warn('Lazy tier shader compile aborted:', err);
      })
      .finally(() => {
        this.compilingTierId = null;
        this.compilingTierPromise = null;
        this.onStatusMessage?.(null);
        this.wake();
      });
  }

  private computeTargetScaleCSS(spec: TierSpec, cssW: number, cssH: number, isDynamic: boolean): {
    scaleCSS: number;
    width: number;
    height: number;
    juliaPenalty: boolean;
  } {
    const baseScale = isDynamic
      ? Math.min(this.dynamicScaleCSS, spec.maxScaleCSS)
      : Math.max(this.dynamicScaleCSS, spec.restScaleCSS);

    const juliaPenalty = this.store.state.weights[1] > 0.03;
    let effective = juliaPenalty ? baseScale * spec.juliaScalePenalty : baseScale;
    effective = Math.max(spec.minScaleCSS, Math.min(spec.maxScaleCSS, effective));

    // Enforce safety internal pixel ceiling for ultra-dense panels (e.g. 2560x1600)
    const rawPixels = cssW * effective * (cssH * effective);
    if (rawPixels > spec.maxInternalPixels) {
      effective = Math.sqrt(spec.maxInternalPixels / Math.max(1, cssW * cssH));
    }

    const width = Math.max(160, Math.round(cssW * effective));
    const height = Math.max(100, Math.round(cssH * effective));
    return {
      scaleCSS: Number((width / Math.max(1, cssW)).toFixed(2)),
      width,
      height,
      juliaPenalty,
    };
  }

  private updateDynamicScaler(frameDeltaMs: number, spec: TierSpec, now: number): void {
    // Asymmetric EMA filter: react quickly to spikes, smooth gently on recovery
    const alpha = frameDeltaMs > this.emaFrameMs ? 0.20 : 0.07;
    this.instantFrameMs = frameDeltaMs;
    this.emaFrameMs = this.emaFrameMs * (1 - alpha) + frameDeltaMs * alpha;

    const dropLimit = spec.frameBudgetMs * SCALER_HYSTERESIS.dropBudgetRatio;
    const climbLimit = spec.frameBudgetMs * SCALER_HYSTERESIS.climbBudgetRatio;

    if (this.emaFrameMs > dropLimit) {
      this.overBudgetFrames++;
      this.underBudgetFrames = 0;
      if (this.overBudgetFrames >= SCALER_HYSTERESIS.dropConsecutiveFrames) {
        this.overBudgetFrames = 0;
        this.lastDropTime = now;
        if (this.dynamicScaleCSS > spec.minScaleCSS + 0.01) {
          this.dynamicScaleCSS = Math.max(spec.minScaleCSS, this.dynamicScaleCSS - SCALER_HYSTERESIS.dropStepCSS);
          this.refinementIndex = 0;
        } else if (this.store.state.qualityMode === 'auto' && this.autoTier > 0) {
          this.floorFrames += SCALER_HYSTERESIS.dropConsecutiveFrames;
          if (this.floorFrames >= SCALER_HYSTERESIS.tierDemoteAtFloorFrames) {
            this.floorFrames = 0;
            this.autoTier = (this.autoTier - 1) as TierId;
            this.requestTierSwitch(this.autoTier);
          }
        }
      }
    } else if (this.emaFrameMs < climbLimit && now - this.lastDropTime > SCALER_HYSTERESIS.postDropCooldownMs) {
      this.underBudgetFrames++;
      this.overBudgetFrames = 0;
      this.floorFrames = 0;
      if (this.underBudgetFrames >= SCALER_HYSTERESIS.climbConsecutiveFrames) {
        this.underBudgetFrames = 0;
        if (this.dynamicScaleCSS < spec.interactScaleCSS - 0.01) {
          this.dynamicScaleCSS = Math.min(spec.maxScaleCSS, this.dynamicScaleCSS + SCALER_HYSTERESIS.climbStepCSS);
          this.refinementIndex = 0;
        } else if (
          this.store.state.qualityMode === 'auto' &&
          this.autoTier < SCALER_HYSTERESIS.maxAutoTier &&
          this.emaFrameMs < spec.frameBudgetMs * 0.52
        ) {
          this.ceilFrames += SCALER_HYSTERESIS.climbConsecutiveFrames;
          if (this.ceilFrames >= SCALER_HYSTERESIS.tierPromoteAtCeilFrames) {
            this.ceilFrames = 0;
            this.autoTier = (this.autoTier + 1) as TierId;
            this.requestTierSwitch(this.autoTier);
          }
        }
      }
    } else {
      this.overBudgetFrames = Math.max(0, this.overBudgetFrames - 1);
      this.underBudgetFrames = Math.max(0, this.underBudgetFrames - 1);
    }
  }

  private tick = (now: number): void => {
    this.rafId = null;
    if (this.contextLostNow || !this.gl || !this.caps || document.hidden) return;

    const spec = TIER_SPECS[this.activeTier];

    // Enforce 30 fps thermal cap on Baseline (Redmi Pad 2)
    if (spec.targetFps === 30 && this.lastRenderTimestamp > 0) {
      const sinceLastRender = now - this.lastRenderTimestamp;
      if (sinceLastRender < 31.2) {
        this.rafId = requestAnimationFrame(this.tick);
        return;
      }
    }

    const rawDt = this.lastFrameTimestamp > 0 ? (now - this.lastFrameTimestamp) / 1000 : 1 / spec.targetFps;
    const frameDeltaMs = this.lastRenderTimestamp > 0 ? now - this.lastRenderTimestamp : spec.frameBudgetMs * 0.8;
    this.lastFrameTimestamp = now;
    this.lastRenderTimestamp = now;

    const simChanged = this.store.stepSimulation(rawDt, this.activeTier);
    const isDynamic = this.isInteracting || simChanged || this.store.isSceneAnimating();

    if (isDynamic) {
      this.refinementIndex = 0;
      if (frameDeltaMs < 250) {
        this.updateDynamicScaler(frameDeltaMs, spec, now);
      }
    }

    this.renderViewportFrame(isDynamic, now);

    // Sleep completely once static progressive subpixel refinement has converged
    if (!isDynamic) {
      this.refinementIndex++;
      if (this.refinementIndex >= spec.refinementFrames) {
        this.isSleeping = true;
        this.lastFrameTimestamp = 0;
        this.lastRenderTimestamp = 0;
        this.emitTelemetry();
        return;
      }
    }

    this.rafId = requestAnimationFrame(this.tick);
  };

  private renderViewportFrame(isDynamic: boolean, now: number): void {
    const gl = this.gl!;
    const caps = this.caps!;
    const bundle = this.bundles.get(this.activeTier);
    if (!bundle) return;

    const spec = TIER_SPECS[this.activeTier];
    const cssW = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const cssH = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2.0);

    // Match display canvas backing buffer to full native DPR (up to 2.0) for crisp composite output
    const outW = Math.max(1, Math.round(cssW * dpr));
    const outH = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== outW || this.canvas.height !== outH) {
      this.canvas.width = outW;
      this.canvas.height = outH;
      this.refinementIndex = 0;
    }

    const { scaleCSS, width: rtW, height: rtH, juliaPenalty } = this.computeTargetScaleCSS(spec, cssW, cssH, isDynamic);

    const prevW = this.sceneFboA?.width ?? 0;
    const prevH = this.sceneFboA?.height ?? 0;
    if (prevW !== rtW || prevH !== rtH) {
      this.refinementIndex = 0;
    }

    this.sceneFboA = this.createOrResizeFBO(this.sceneFboA, rtW, rtH, caps.useHDRHalfFloat);
    this.sceneFboB = this.createOrResizeFBO(this.sceneFboB, rtW, rtH, caps.useHDRHalfFloat);

    const writeFbo = this.pingPongIndex === 0 ? this.sceneFboA : this.sceneFboB;
    const readFbo = this.pingPongIndex === 0 ? this.sceneFboB : this.sceneFboA;

    const jitter: [number, number] =
      !isDynamic && this.refinementIndex > 0 ? halton2D(this.refinementIndex + 1) : [0, 0];
    const accumMix = !isDynamic && this.refinementIndex > 0 ? 1.0 / (this.refinementIndex + 1) : 0.0;

    this.drawRaymarchPass(
      gl,
      bundle,
      writeFbo,
      rtW,
      rtH,
      [0, 0],
      [1, 1],
      [rtW, rtH],
      jitter,
      accumMix,
      readFbo.tex
    );
    this.pingPongIndex = 1 - this.pingPongIndex;

    const bloomTex = this.runBloomChain(gl, bundle, writeFbo.tex, rtW, rtH, spec.bloomChainDepth, caps.useHDRHalfFloat);

    // Composite directly to screen framebuffer (CAS sharpening + radial CA + Bloom + ACES + Dither)
    const sharpenStrength = Math.max(0, Math.min(1, (0.95 - scaleCSS) / 0.65));
    this.drawCompositePass(gl, bundle, null, outW, outH, writeFbo.tex, bloomTex, rtW, rtH, spec.bloomStrength, sharpenStrength);

    // Periodically sample CPU step probe & emit HUD telemetry (~4 Hz)
    if (now - this.lastProbeTime > 240) {
      this.lastProbeTime = now;
      if (this.store.state.devOverlayOpen) {
        const st = this.store.state;
        const cam = computeCameraBasis(st.camYaw, st.camPitch, st.camDist);
        const stepRelax = st.weights[1] > 0.03 ? spec.stepRelaxJulia : spec.stepRelaxBase;
        const boundRadius = st.projMode === 0 ? 2.25 : 3.75;
        const probe = probeRaymarchSteps({
          cam,
          aspect: rtW / Math.max(1, rtH),
          rot4D: this.rotMatrix,
          wSlice: st.wSlice,
          projMode: st.projMode,
          boundRadius,
          maxSteps: spec.maxSteps,
          stepRelax,
          weights: st.weights,
          hollow: st.hollow,
          juliaC: st.juliaC,
          juliaIter: spec.juliaIter,
        });
        this.probedAvgSteps = probe.avgSteps;
        this.probedMaxSteps = probe.maxSteps;
      }
      this.emitTelemetry(scaleCSS, rtW, rtH, cssW, cssH, juliaPenalty);
    }
  }

  private drawRaymarchPass(
    gl: WebGL2RenderingContext,
    bundle: TierShaderBundle,
    targetFbo: FBOAttachment,
    vpW: number,
    vpH: number,
    tileOffset: [number, number],
    tileScale: [number, number],
    fullRes: [number, number],
    jitter: [number, number],
    accumMix: number,
    prevAccumTex: WebGLTexture | null
  ): void {
    const st = this.store.state;
    const spec = TIER_SPECS[bundle.tier];
    const u = bundle.raymarch.uniforms;

    buildSO4Matrix(st.rot4D, this.rotMatrix);
    const cam = computeCameraBasis(st.camYaw, st.camPitch, st.camDist);
    const stepRelax = st.weights[1] > 0.03 ? spec.stepRelaxJulia : spec.stepRelaxBase;
    const boundRadius = st.projMode === 0 ? 2.25 : 3.75;

    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
    gl.viewport(0, 0, vpW, vpH);
    gl.useProgram(bundle.raymarch.program);
    gl.bindVertexArray(this.vao);

    gl.uniformMatrix4fv(u.u_rot4D, false, this.rotMatrix);
    gl.uniform1f(u.u_wSlice, st.wSlice);
    gl.uniform1i(u.u_projMode, st.projMode);
    gl.uniform3f(u.u_weights, st.weights[0], st.weights[1], st.weights[2]);
    gl.uniform1f(u.u_viscosity, st.viscosity);
    gl.uniform1f(u.u_hollow, st.hollow);
    gl.uniform4f(u.u_juliaC, st.juliaC[0], st.juliaC[1], st.juliaC[2], st.juliaC[3]);

    gl.uniform1f(u.u_glassMix, st.glassMix);
    gl.uniform1f(u.u_filmThickness, st.filmThickness);
    gl.uniform1f(u.u_wIridescence, st.wIridescence);
    gl.uniform1f(u.u_volDensity, st.volDensity);
    gl.uniform1f(u.u_time, this.store.elapsed);

    gl.uniform2f(u.u_resolution, vpW, vpH);
    gl.uniform2f(u.u_fullRes, fullRes[0], fullRes[1]);
    gl.uniform2f(u.u_tileOffset, tileOffset[0], tileOffset[1]);
    gl.uniform2f(u.u_tileScale, tileScale[0], tileScale[1]);
    gl.uniform2f(u.u_jitter, jitter[0], jitter[1]);
    gl.uniform1f(u.u_stepRelax, stepRelax);
    gl.uniform1f(u.u_boundRadius, boundRadius);

    gl.uniform3f(u.u_camPos, cam.pos[0], cam.pos[1], cam.pos[2]);
    gl.uniform3f(u.u_camRight, cam.right[0], cam.right[1], cam.right[2]);
    gl.uniform3f(u.u_camUp, cam.up[0], cam.up[1], cam.up[2]);
    gl.uniform3f(u.u_camForward, cam.forward[0], cam.forward[1], cam.forward[2]);
    gl.uniform1f(u.u_fovTan, cam.fovTan);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, prevAccumTex);
    gl.uniform1i(u.u_prevAccum, 0);
    gl.uniform1f(u.u_accumMix, prevAccumTex ? accumMix : 0.0);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private runBloomChain(
    gl: WebGL2RenderingContext,
    bundle: TierShaderBundle,
    sourceTex: WebGLTexture,
    srcW: number,
    srcH: number,
    depth: number,
    hdr: boolean
  ): WebGLTexture {
    const u = bundle.bloom.uniforms;
    gl.useProgram(bundle.bloom.program);
    gl.bindVertexArray(this.vao);
    gl.uniform1f(u.u_threshold, 0.88);
    gl.uniform1i(u.u_tex, 0);
    gl.activeTexture(gl.TEXTURE0);

    if (depth <= 1) {
      // Baseline Tier 0: Quarter-res bright extract + single separable tent blur
      const qW = Math.max(32, Math.round(srcW * 0.25));
      const qH = Math.max(32, Math.round(srcH * 0.25));
      this.bloomDownFbos[0] = this.createOrResizeFBO(this.bloomDownFbos[0] ?? null, qW, qH, hdr);
      this.bloomUpFbos[0] = this.createOrResizeFBO(this.bloomUpFbos[0] ?? null, qW, qH, hdr);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomDownFbos[0].fbo);
      gl.viewport(0, 0, qW, qH);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex);
      gl.uniform2f(u.u_texelSize, 1 / srcW, 1 / srcH);
      gl.uniform1i(u.u_stage, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomUpFbos[0].fbo);
      gl.viewport(0, 0, qW, qH);
      gl.bindTexture(gl.TEXTURE_2D, this.bloomDownFbos[0].tex);
      gl.uniform2f(u.u_texelSize, 1 / qW, 1 / qH);
      gl.uniform1i(u.u_stage, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      return this.bloomUpFbos[0].tex;
    }

    // Balanced / High / Ultra: Multi-level Dual-Kawase pyramid
    let curTex = sourceTex;
    let curW = srcW;
    let curH = srcH;

    for (let i = 0; i < depth; i++) {
      const nextW = Math.max(16, Math.round(curW * 0.5));
      const nextH = Math.max(16, Math.round(curH * 0.5));
      this.bloomDownFbos[i] = this.createOrResizeFBO(this.bloomDownFbos[i] ?? null, nextW, nextH, hdr);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomDownFbos[i].fbo);
      gl.viewport(0, 0, nextW, nextH);
      gl.bindTexture(gl.TEXTURE_2D, curTex);
      gl.uniform2f(u.u_texelSize, 1 / curW, 1 / curH);
      gl.uniform1i(u.u_stage, i === 0 ? 0 : 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      curTex = this.bloomDownFbos[i].tex;
      curW = nextW;
      curH = nextH;
    }

    for (let i = depth - 2; i >= 0; i--) {
      const upW = this.bloomDownFbos[i].width;
      const upH = this.bloomDownFbos[i].height;
      this.bloomUpFbos[i] = this.createOrResizeFBO(this.bloomUpFbos[i] ?? null, upW, upH, hdr);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomUpFbos[i].fbo);
      gl.viewport(0, 0, upW, upH);
      gl.bindTexture(gl.TEXTURE_2D, curTex);
      gl.uniform2f(u.u_texelSize, 1 / curW, 1 / curH);
      gl.uniform1i(u.u_stage, 2);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      curTex = this.bloomUpFbos[i].tex;
      curW = upW;
      curH = upH;
    }

    return curTex;
  }

  private drawCompositePass(
    gl: WebGL2RenderingContext,
    bundle: TierShaderBundle,
    targetFbo: WebGLFramebuffer | null,
    outW: number,
    outH: number,
    sceneTex: WebGLTexture,
    bloomTex: WebGLTexture,
    sceneW: number,
    sceneH: number,
    bloomStrength: number,
    sharpenStrength: number
  ): void {
    const u = bundle.composite.uniforms;
    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo);
    gl.viewport(0, 0, outW, outH);
    gl.useProgram(bundle.composite.program);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneTex);
    gl.uniform1i(u.u_sceneTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloomTex);
    gl.uniform1i(u.u_bloomTex, 1);

    gl.uniform2f(u.u_sceneTexel, 1 / sceneW, 1 / sceneH);
    gl.uniform1f(u.u_bloomStrength, bloomStrength);
    gl.uniform1f(u.u_sharpenStrength, sharpenStrength);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /**
   * Renders a high-resolution image in safe 512x512 GPU tiles (yielding between tiles)
   * so Mali-G57 watchdog resets and memory spikes never occur during PNG export.
   */
  public async renderTiledSnapshotToCanvas(
    fullWidth: number,
    fullHeight: number,
    tileSize = 512,
    onProgress?: (done: number, total: number) => void
  ): Promise<HTMLCanvasElement> {
    if (!this.gl || !this.caps || this.contextLostNow) {
      throw new Error('WebGL2 context unavailable for snapshot');
    }
    const gl = this.gl;
    const bundle = this.bundles.get(this.activeTier);
    if (!bundle) throw new Error('Shader bundle not ready');

    const outCanvas = document.createElement('canvas');
    outCanvas.width = fullWidth;
    outCanvas.height = fullHeight;
    const ctx2d = outCanvas.getContext('2d');
    if (!ctx2d) throw new Error('2D canvas unavailable');

    const cols = Math.ceil(fullWidth / tileSize);
    const rows = Math.ceil(fullHeight / tileSize);
    const totalTiles = cols * rows;
    let completed = 0;

    for (let ry = 0; ry < rows; ry++) {
      for (let cx = 0; cx < cols; cx++) {
        const x0 = cx * tileSize;
        const y0 = ry * tileSize; // WebGL bottom-origin tile
        const tw = Math.min(tileSize, fullWidth - x0);
        const th = Math.min(tileSize, fullHeight - y0);

        this.captureSceneFbo = this.createOrResizeFBO(this.captureSceneFbo, tw, th, this.caps.useHDRHalfFloat);
        this.captureBloomFbo = this.createOrResizeFBO(
          this.captureBloomFbo,
          Math.max(16, Math.round(tw * 0.5)),
          Math.max(16, Math.round(th * 0.5)),
          this.caps.useHDRHalfFloat
        );
        this.captureOutFbo = this.createOrResizeFBO(this.captureOutFbo, tw, th, false);

        this.drawRaymarchPass(
          gl,
          bundle,
          this.captureSceneFbo,
          tw,
          th,
          [x0 / fullWidth, y0 / fullHeight],
          [tw / fullWidth, th / fullHeight],
          [fullWidth, fullHeight],
          [0, 0],
          0,
          null
        );

        // Lightweight tile bloom extract
        const bu = bundle.bloom.uniforms;
        gl.useProgram(bundle.bloom.program);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.captureBloomFbo.fbo);
        gl.viewport(0, 0, this.captureBloomFbo.width, this.captureBloomFbo.height);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.captureSceneFbo.tex);
        gl.uniform1i(bu.u_tex, 0);
        gl.uniform2f(bu.u_texelSize, 1 / tw, 1 / th);
        gl.uniform1i(bu.u_stage, 0);
        gl.uniform1f(bu.u_threshold, 0.9);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        this.drawCompositePass(
          gl,
          bundle,
          this.captureOutFbo.fbo,
          tw,
          th,
          this.captureSceneFbo.tex,
          this.captureBloomFbo.tex,
          tw,
          th,
          TIER_SPECS[this.activeTier].bloomStrength * 0.85,
          0.15
        );

        const pixels = new Uint8Array(tw * th * 4);
        gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

        // Flip vertical WebGL row order into 2D canvas top-down coordinates
        const imgData = ctx2d.createImageData(tw, th);
        const rowBytes = tw * 4;
        for (let row = 0; row < th; row++) {
          const srcOffset = (th - 1 - row) * rowBytes;
          const dstOffset = row * rowBytes;
          imgData.data.set(pixels.subarray(srcOffset, srcOffset + rowBytes), dstOffset);
        }
        const canvasY = fullHeight - y0 - th;
        ctx2d.putImageData(imgData, x0, canvasY);

        completed++;
        onProgress?.(completed, totalTiles);
        // Yield every tile so Mali GPU watchdog & browser UI stay responsive
        await new Promise((r) => requestAnimationFrame(() => r(null)));
      }
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.wake();
    return outCanvas;
  }

  /**
   * Renders a frame at a fixed resolution onto a dedicated capture 2D canvas for MediaRecorder,
   * decoupling video stream dimensions from live adaptive scaling.
   */
  public renderFixedFrameTo2DCanvas(ctx2d: CanvasRenderingContext2D, width: number, height: number): void {
    if (!this.gl || !this.caps || this.contextLostNow) return;
    const gl = this.gl;
    const bundle = this.bundles.get(this.activeTier);
    if (!bundle) return;

    // Internal render scale inside fixed video frame respects Baseline efficiency
    const internalScale = this.activeTier === 0 ? 0.62 : 0.85;
    const rtW = Math.max(160, Math.round(width * internalScale));
    const rtH = Math.max(160, Math.round(height * internalScale));

    this.captureSceneFbo = this.createOrResizeFBO(this.captureSceneFbo, rtW, rtH, this.caps.useHDRHalfFloat);
    const bloomTex = (() => {
      this.drawRaymarchPass(
        gl,
        bundle,
        this.captureSceneFbo!,
        rtW,
        rtH,
        [0, 0],
        [1, 1],
        [rtW, rtH],
        [0, 0],
        0,
        null
      );
      return this.runBloomChain(
        gl,
        bundle,
        this.captureSceneFbo!.tex,
        rtW,
        rtH,
        TIER_SPECS[this.activeTier].bloomChainDepth,
        this.caps.useHDRHalfFloat
      );
    })();

    this.captureOutFbo = this.createOrResizeFBO(this.captureOutFbo, width, height, false);
    this.drawCompositePass(
      gl,
      bundle,
      this.captureOutFbo.fbo,
      width,
      height,
      this.captureSceneFbo.tex,
      bloomTex,
      rtW,
      rtH,
      TIER_SPECS[this.activeTier].bloomStrength,
      0.45
    );

    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const imgData = ctx2d.createImageData(width, height);
    const rowBytes = width * 4;
    for (let row = 0; row < height; row++) {
      imgData.data.set(pixels.subarray((height - 1 - row) * rowBytes, (height - row) * rowBytes), row * rowBytes);
    }
    ctx2d.putImageData(imgData, 0, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /**
   * Automated on-device benchmark suite for tuning / verifying FPS, frame time, and scales
   * across key scenes and tiers directly on Redmi Pad 2 or desktop.
   */
  public async runBenchmarkSuite(tiersToTest: TierId[] = [0, 1, 2]): Promise<BenchmarkRow[]> {
    if (!this.gl || !this.caps || this.contextLostNow) return [];
    const gl = this.gl;
    const savedState = structuredClone(this.store.state);
    const results: BenchmarkRow[] = [];

    const testScenes: Array<{
      name: string;
      weights: [number, number, number];
      glassMix: number;
      projMode: 0 | 1;
    }> = [
      { name: 'Tesseract (Mercury)', weights: [1, 0, 0], glassMix: 0.0, projMode: 1 },
      { name: 'Clifford Torus (Mercury)', weights: [0, 0, 1], glassMix: 0.0, projMode: 0 },
      { name: 'Clifford (Dichroic Glass)', weights: [0, 0, 1], glassMix: 0.85, projMode: 1 },
      { name: 'Quaternion Julia', weights: [0, 1, 0], glassMix: 0.1, projMode: 0 },
    ];

    const cssW = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const cssH = Math.max(1, this.canvas.clientHeight || window.innerHeight);

    for (const tier of tiersToTest) {
      if (!this.bundles.has(tier)) {
        const b = await compileTierBundleAsync(gl, tier, this.caps.useHDRHalfFloat, this.caps.hasParallelCompile);
        this.bundles.set(tier, b);
      }
      const bundle = this.bundles.get(tier)!;
      const spec = TIER_SPECS[tier];

      for (const sc of testScenes) {
        this.store.state.weights = [...sc.weights];
        this.store.state.glassMix = sc.glassMix;
        this.store.state.projMode = sc.projMode;
        this.dynamicScaleCSS = spec.interactScaleCSS;

        const { scaleCSS, width: rtW, height: rtH } = this.computeTargetScaleCSS(spec, cssW, cssH, true);
        const fbo = this.createOrResizeFBO(null, rtW, rtH, this.caps.useHDRHalfFloat);

        // Warmup + GPU pipeline fence
        const syncPx = new Uint8Array(4);
        this.drawRaymarchPass(gl, bundle, fbo, rtW, rtH, [0, 0], [1, 1], [rtW, rtH], [0, 0], 0, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, syncPx);

        const SAMPLES = 4;
        const t0 = performance.now();
        for (let i = 0; i < SAMPLES; i++) {
          this.store.state.rot4D.xw += 0.03;
          this.drawRaymarchPass(gl, bundle, fbo, rtW, rtH, [0, 0], [1, 1], [rtW, rtH], [0, 0], 0, null);
          const bTex = this.runBloomChain(gl, bundle, fbo.tex, rtW, rtH, spec.bloomChainDepth, this.caps.useHDRHalfFloat);
          this.drawCompositePass(gl, bundle, null, this.canvas.width, this.canvas.height, fbo.tex, bTex, rtW, rtH, spec.bloomStrength, 0.5);
        }
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, syncPx);
        const avgMs = (performance.now() - t0) / SAMPLES;
        const rawFps = 1000 / Math.max(avgMs, 0.2);
        const cappedFps = Math.min(spec.targetFps, rawFps);

        const cam = computeCameraBasis(this.store.state.camYaw, this.store.state.camPitch, this.store.state.camDist);
        const stepRelax = sc.weights[1] > 0.03 ? spec.stepRelaxJulia : spec.stepRelaxBase;
        const probe = probeRaymarchSteps({
          cam,
          aspect: rtW / Math.max(1, rtH),
          rot4D: this.rotMatrix,
          wSlice: this.store.state.wSlice,
          projMode: sc.projMode,
          boundRadius: sc.projMode === 0 ? 2.25 : 3.75,
          maxSteps: spec.maxSteps,
          stepRelax,
          weights: sc.weights,
          hollow: this.store.state.hollow,
          juliaC: this.store.state.juliaC,
          juliaIter: spec.juliaIter,
        });

        this.deleteFBO(fbo);
        results.push({
          tier,
          tierName: spec.shortName,
          scene: sc.name,
          avgFps: Number(cappedFps.toFixed(1)),
          avgFrameMs: Number(avgMs.toFixed(2)),
          renderScaleCSS: scaleCSS,
          internalRes: `${rtW}x${rtH}`,
          avgSteps: probe.avgSteps,
          maxSteps: probe.maxSteps,
        });

        await new Promise((r) => requestAnimationFrame(() => r(null)));
      }
    }

    this.store.state = savedState;
    this.store.notify();
    this.invalidateAccumulation();
    return results;
  }

  private createOrResizeFBO(
    existing: FBOAttachment | null,
    width: number,
    height: number,
    hdrHalfFloat: boolean
  ): FBOAttachment {
    const gl = this.gl!;
    if (existing && existing.width === width && existing.height === height) {
      return existing;
    }
    if (existing) {
      this.deleteFBO(existing);
    }

    const tex = gl.createTexture()!;
    const fbo = gl.createFramebuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (hdrHalfFloat) {
      const filter = this.caps?.hasFloatLinear ? gl.LINEAR : gl.NEAREST;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    return { fbo, tex, width, height };
  }

  private deleteFBO(att: FBOAttachment): void {
    if (!this.gl) return;
    this.gl.deleteFramebuffer(att.fbo);
    this.gl.deleteTexture(att.tex);
  }

  public getTelemetrySnapshot(): PerfTelemetry {
    const spec = TIER_SPECS[this.activeTier];
    const cssW = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const cssH = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const rtW = this.sceneFboA?.width ?? Math.round(cssW * this.dynamicScaleCSS);
    const rtH = this.sceneFboA?.height ?? Math.round(cssH * this.dynamicScaleCSS);
    const juliaPenalty = this.store.state.weights[1] > 0.03;
    const rawEmaFps = 1000 / Math.max(this.emaFrameMs, 1);
    const rawInstFps = 1000 / Math.max(this.instantFrameMs, 1);

    return {
      fpsInstant: Number(Math.min(spec.targetFps, rawInstFps).toFixed(1)),
      fpsEma: Number(Math.min(spec.targetFps, rawEmaFps).toFixed(1)),
      frameMsInstant: Number(this.instantFrameMs.toFixed(2)),
      frameMsEma: Number(this.emaFrameMs.toFixed(2)),
      activeTier: this.activeTier,
      tierLabel: spec.label,
      autoTier: this.autoTier,
      compilingTier: this.compilingTierId,
      renderScaleCSS: Number((rtW / Math.max(1, cssW)).toFixed(2)),
      internalWidth: rtW,
      internalHeight: rtH,
      cssWidth: cssW,
      cssHeight: cssH,
      dpr: Number((window.devicePixelRatio || 1).toFixed(2)),
      isSleeping: this.isSleeping,
      refinementProgress: `${Math.min(this.refinementIndex, spec.refinementFrames)}/${spec.refinementFrames}`,
      avgSteps: this.probedAvgSteps,
      maxSteps: this.probedMaxSteps,
      stepCap: spec.maxSteps,
      stepRelax: juliaPenalty ? spec.stepRelaxJulia : spec.stepRelaxBase,
      contextLossCount: this.contextLossCount,
      contextLostNow: this.contextLostNow,
      juliaPenaltyActive: juliaPenalty,
      caps: this.caps,
    };
  }

  private emitTelemetry(
    scaleCSS?: number,
    rtW?: number,
    rtH?: number,
    cssW?: number,
    cssH?: number,
    juliaPenalty?: boolean
  ): void {
    if (this.onTelemetryListeners.size === 0) return;
    const snap = this.getTelemetrySnapshot();
    if (scaleCSS !== undefined) snap.renderScaleCSS = scaleCSS;
    if (rtW !== undefined) snap.internalWidth = rtW;
    if (rtH !== undefined) snap.internalHeight = rtH;
    if (cssW !== undefined) snap.cssWidth = cssW;
    if (cssH !== undefined) snap.cssHeight = cssH;
    if (juliaPenalty !== undefined) snap.juliaPenaltyActive = juliaPenalty;
    for (const fn of this.onTelemetryListeners) fn(snap);
  }
}
