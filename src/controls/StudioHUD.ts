// ============================================================================
// Tablet-First Glassmorphic Studio HUD & Developer Performance Overlay
// - >=44 CSS px touch targets throughout
// - Safe-area inset support for landscape (side drawer) & portrait (bottom sheet)
// - Live 4D SO(4) / w-slice math readout + dominant-gesture lock badge
// - Hidden/toggleable Developer Performance Overlay with Suite Benchmark & Context Loss test
// ============================================================================

import { CaptureController, type ExportAspect } from '../engine/Capture';
import { SCENE_PRESETS } from '../engine/Presets';
import { TIER_SPECS, type QualityMode } from '../engine/QualityTiers';
import type { BenchmarkRow, HyperSliceRenderer, PerfTelemetry } from '../engine/Renderer';
import type { StateStore } from '../engine/State';
import type { GestureLockState } from './GestureController';
import { TriangleMorphPad } from './TriangleMorphPad';

type DrawerTab = 'morph' | 'space4d' | 'optics';

export class StudioHUD {
  private root: HTMLElement;
  private store: StateStore;
  private renderer: HyperSliceRenderer;
  private capture: CaptureController;
  private morphPad!: TriangleMorphPad;

  private drawerCollapsed = false;
  private activeTab: DrawerTab = 'morph';
  private exportAspect: ExportAspect = 'viewport';
  private loopCapture = true;
  private devTapCounter = 0;
  private lastDevTapMs = 0;

  // Cached DOM references for fast zero-thrash telemetry updates
  private statusBannerEl!: HTMLElement;
  private gestureBadgeEl!: HTMLElement;
  private mathReadoutEl!: HTMLElement;
  private tierChipEl!: HTMLElement;
  private devPanelEl!: HTMLElement;
  private devStatsBodyEl!: HTMLElement;
  private benchResultEl!: HTMLElement;
  private juliaExpNoticeEl!: HTMLElement;
  private captureProgressEl!: HTMLElement;
  private recordBtnEl!: HTMLButtonElement;

  private sliders = new Map<string, { input: HTMLInputElement; valEl: HTMLElement; fmt: (v: number) => string }>();

  constructor(
    root: HTMLElement,
    store: StateStore,
    renderer: HyperSliceRenderer,
    capture: CaptureController
  ) {
    this.root = root;
    this.store = store;
    this.renderer = renderer;
    this.capture = capture;

    this.buildDOM();
    this.bindKeyboardShortcuts();
    this.store.subscribe(() => this.syncFromState());
    this.renderer.onTelemetry((t) => this.updateTelemetryUI(t));
    this.syncFromState();
  }

  public setStatusMessage(msg: string | null): void {
    if (!this.statusBannerEl) return;
    if (msg) {
      this.statusBannerEl.textContent = msg;
      this.statusBannerEl.hidden = false;
    } else {
      this.statusBannerEl.hidden = true;
    }
  }

  public setGestureLockBadge(lock: GestureLockState): void {
    if (!this.gestureBadgeEl) return;
    if (lock === 'none' || lock === 'pending') {
      this.gestureBadgeEl.hidden = true;
      return;
    }
    const labels: Record<Exclude<GestureLockState, 'none' | 'pending'>, string> = {
      pinch: 'LOCK · PINCH ZOOM',
      twist: 'LOCK · ZW TWIST',
      pan: 'LOCK · XW / W-SLICE',
    };
    this.gestureBadgeEl.textContent = labels[lock];
    this.gestureBadgeEl.hidden = false;
  }

  private buildDOM(): void {
    this.root.innerHTML = `
      <header id="hud-topbar" class="hud-topbar" role="banner">
        <div class="brand-cluster" id="brand-telemetry-trigger" title="Tap 5x or press Shift+D for Dev Telemetry">
          <h1 class="brand-title">4D HYPER-SLICE</h1>
          <div class="telemetry-row">
            <span id="hud-tier-chip" class="tier-chip">Auto · Baseline</span>
            <span id="hud-math-readout" class="math-readout">w = +0.00 · R⁴ Slice</span>
          </div>
        </div>

        <div class="quick-actions" role="toolbar" aria-label="Viewport Quick Controls">
          <span id="hud-gesture-badge" class="gesture-badge" hidden>LOCK · PINCH</span>
          <button id="btn-touch-mode" type="button" class="pill-btn" aria-label="Switch 1-finger drag mode">
            1F: 3D Orbit
          </button>
          <button id="btn-play-pause" type="button" class="pill-btn" aria-label="Pause or resume 4D motion">
            Pause
          </button>
          <button id="btn-zen-toggle" type="button" class="pill-btn" aria-label="Toggle Zen Fullscreen">
            Zen
          </button>
          <button id="btn-dev-toggle" type="button" class="pill-btn subtle-btn" aria-label="Toggle Developer Performance Overlay">
            Perf
          </button>
          <button id="btn-drawer-toggle" type="button" class="pill-btn accent-btn" aria-label="Collapse or expand Studio Controls">
            Controls
          </button>
        </div>
      </header>

      <div id="hud-status-banner" class="status-banner" role="status" aria-live="polite" hidden></div>

      <button id="btn-zen-exit" type="button" class="zen-exit-pill" hidden aria-label="Exit Zen Fullscreen">
        Exit Zen · Double-Tap
      </button>

      <aside id="studio-drawer" class="studio-drawer" aria-label="4D Studio Control Panel">
        <nav class="drawer-tabs" role="tablist" aria-label="Control Categories">
          <button id="tab-btn-morph" type="button" role="tab" aria-selected="true" class="tab-btn active" data-tab="morph">
            Morph &amp; Shapes
          </button>
          <button id="tab-btn-space4d" type="button" role="tab" aria-selected="false" class="tab-btn" data-tab="space4d">
            4D Slice
          </button>
          <button id="tab-btn-optics" type="button" role="tab" aria-selected="false" class="tab-btn" data-tab="optics">
            Optics &amp; Export
          </button>
        </nav>

        <div class="drawer-scroll">
          <!-- TAB 1: MORPH & SHAPES -->
          <section id="tab-panel-morph" class="tab-panel" role="tabpanel">
            <div class="control-group">
              <div class="group-header">
                <span class="group-label">Curated 4D Presets</span>
                <button id="btn-auto-cinema" type="button" class="mini-toggle active">Auto Cinema</button>
              </div>
              <div id="preset-strip" class="preset-strip"></div>
            </div>

            <div class="control-group">
              <div class="group-header">
                <span class="group-label">Barycentric 3-Way Morph</span>
                <span class="group-hint">Drag inside triangle</span>
              </div>
              <div class="morph-pad-wrap">
                <canvas id="triangle-morph-canvas" class="morph-pad-canvas"></canvas>
              </div>
              <p id="julia-exp-notice" class="exp-notice" hidden>
                Baseline Tier: Quaternion Julia runs 6-iter DE with automatic CSS scale drop to protect 30 fps thermals.
              </p>
            </div>

            <div class="control-group" id="morph-sliders-mount"></div>
          </section>

          <!-- TAB 2: 4D HYPERSPACE & SLICING -->
          <section id="tab-panel-space4d" class="tab-panel" role="tabpanel" hidden>
            <div class="control-group">
              <span class="group-label">4D-to-3D Embedding Mode</span>
              <div class="segmented-row" role="radiogroup" aria-label="4D Projection Mode">
                <button id="btn-proj-slice" type="button" class="seg-btn active">Hyperplane w-Slice</button>
                <button id="btn-proj-stereo" type="button" class="seg-btn">Stereographic S³</button>
              </div>
            </div>

            <div class="control-group" id="wslice-slider-mount"></div>

            <div class="control-group">
              <div class="group-header">
                <span class="group-label">SO(4) Hyperspace Planes</span>
                <button id="btn-zero-4d" type="button" class="mini-toggle">Reset Angles</button>
              </div>
              <div id="so4-sliders-mount"></div>
            </div>

            <div class="gesture-cheat">
              <span><strong>1-Finger:</strong> Orbit / 4D</span>
              <span><strong>Pinch:</strong> Zoom</span>
              <span><strong>Twist:</strong> ZW Plane</span>
              <span><strong>2F Pan:</strong> XW &amp; w-Slice</span>
            </div>
          </section>

          <!-- TAB 3: OPTICS, QUALITY TIER & CAPTURE -->
          <section id="tab-panel-optics" class="tab-panel" role="tabpanel" hidden>
            <div class="control-group">
              <span class="group-label">Hardware Quality Tier</span>
              <div class="tier-selector-grid" role="radiogroup" aria-label="Hardware Quality Tier">
                <button id="btn-q-auto" type="button" class="seg-btn" data-q="auto">Auto</button>
                <button id="btn-q-eco" type="button" class="seg-btn" data-q="eco">Eco · Base</button>
                <button id="btn-q-balanced" type="button" class="seg-btn" data-q="balanced">Balanced</button>
                <button id="btn-q-high" type="button" class="seg-btn" data-q="high">High</button>
                <button id="btn-q-ultra" type="button" class="seg-btn" data-q="ultra">Ultra</button>
              </div>
            </div>

            <div class="control-group" id="optics-sliders-mount"></div>

            <div class="control-group">
              <span class="group-label">Tiled PNG &amp; Fixed-Canvas Video</span>
              <div class="segmented-row">
                <button id="btn-aspect-vp" type="button" class="seg-btn active">Viewport Aspect</button>
                <button id="btn-aspect-916" type="button" class="seg-btn">9:16 Vertical</button>
              </div>
              <div class="segmented-row" style="margin-top:8px">
                <button id="btn-loop-mode" type="button" class="seg-btn active">6s Seamless Loop</button>
                <button id="btn-free-rec-mode" type="button" class="seg-btn">Manual Start/Stop</button>
              </div>
              <div class="capture-actions">
                <button id="btn-capture-png" type="button" class="action-btn">PNG Snapshot</button>
                <button id="btn-capture-webm" type="button" class="action-btn primary-action">Record WebM</button>
              </div>
              <div id="capture-progress" class="capture-status" hidden></div>
            </div>
          </section>
        </div>
      </aside>

      <!-- DEVELOPER PERFORMANCE TELEMETRY OVERLAY -->
      <section id="dev-perf-overlay" class="dev-overlay" aria-label="Developer Performance Telemetry" hidden>
        <div class="dev-header">
          <strong>DEV TELEMETRY · REDMI PAD 2 PROFILER</strong>
          <button id="btn-dev-close" type="button" class="dev-close-btn" aria-label="Close Developer Overlay">×</button>
        </div>
        <pre id="dev-stats-body" class="dev-stats-pre">Initializing GPU telemetry…</pre>
        <div class="dev-btn-row">
          <button id="btn-test-ctx-loss" type="button" class="dev-action-btn">Simulate Context Loss</button>
          <button id="btn-run-benchmark" type="button" class="dev-action-btn">Run Suite Benchmark</button>
        </div>
        <pre id="dev-bench-output" class="dev-bench-pre" hidden></pre>
      </section>
    `;

    this.statusBannerEl = this.root.querySelector('#hud-status-banner')!;
    this.gestureBadgeEl = this.root.querySelector('#hud-gesture-badge')!;
    this.mathReadoutEl = this.root.querySelector('#hud-math-readout')!;
    this.tierChipEl = this.root.querySelector('#hud-tier-chip')!;
    this.devPanelEl = this.root.querySelector('#dev-perf-overlay')!;
    this.devStatsBodyEl = this.root.querySelector('#dev-stats-body')!;
    this.benchResultEl = this.root.querySelector('#dev-bench-output')!;
    this.juliaExpNoticeEl = this.root.querySelector('#julia-exp-notice')!;
    this.captureProgressEl = this.root.querySelector('#capture-progress')!;
    this.recordBtnEl = this.root.querySelector('#btn-capture-webm')!;

    // Populate Preset pills
    const presetStrip = this.root.querySelector('#preset-strip')!;
    for (const preset of SCENE_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `preset-btn-${preset.id}`;
      btn.className = 'preset-pill';
      btn.dataset.presetId = preset.id;
      btn.textContent = preset.name;
      btn.title = preset.subtitle;
      btn.addEventListener('click', () => {
        this.store.applyPreset(preset);
        this.renderer.invalidateAccumulation();
      });
      presetStrip.appendChild(btn);
    }

    // Instantiate 2D Barycentric Triangle Morph Pad
    const padCanvas = this.root.querySelector<HTMLCanvasElement>('#triangle-morph-canvas')!;
    this.morphPad = new TriangleMorphPad(padCanvas, this.store, this.renderer);

    // Build Touch-Friendly Sliders (>=44px height)
    const morphMount = this.root.querySelector<HTMLElement>('#morph-sliders-mount')!;
    this.mountSlider(morphMount, 'viscosity', 'Mercury Viscosity (smin)', 0.0, 0.55, 0.01, this.store.state.viscosity, (v) => v.toFixed(2), (v) => {
      this.store.update({ viscosity: v });
    });
    this.mountSlider(morphMount, 'hollow', 'Hollow Frame ↔ Solid', 0.0, 1.0, 0.01, this.store.state.hollow, (v) => `${Math.round(v * 100)}%`, (v) => {
      this.store.update({ hollow: v });
    });

    const wMount = this.root.querySelector<HTMLElement>('#wslice-slider-mount')!;
    this.mountSlider(wMount, 'wSlice', 'Hyperplane w-Offset', -1.2, 1.2, 0.01, this.store.state.wSlice, (v) => (v >= 0 ? `+${v.toFixed(2)}` : v.toFixed(2)), (v) => {
      this.store.update({ autoCinema: false, wSlice: v });
    });

    const so4Mount = this.root.querySelector<HTMLElement>('#so4-sliders-mount')!;
    const planeLabels: Array<[keyof typeof this.store.state.rot4D, string]> = [
      ['xw', 'XW Hidden Rotation'],
      ['yw', 'YW Hidden Rotation'],
      ['zw', 'ZW Hidden Rotation'],
      ['xy', 'XY Spatial Plane'],
      ['xz', 'XZ Spatial Plane'],
      ['yz', 'YZ Spatial Plane'],
    ];
    for (const [plane, label] of planeLabels) {
      this.mountSlider(
        so4Mount,
        `rot-${plane}`,
        label,
        0,
        Number((Math.PI * 2).toFixed(2)),
        0.02,
        this.store.state.rot4D[plane],
        (v) => `${Math.round((v * 180) / Math.PI)}°`,
        (v) => {
          this.store.state.rot4D[plane] = v;
          this.store.notify();
          this.renderer.invalidateAccumulation();
        }
      );
    }

    this.mountSlider(
      so4Mount,
      'spin-rate',
      '4D Auto-Rotation Speed',
      0,
      1.2,
      0.02,
      0.34,
      (v) => `${v.toFixed(2)}×`,
      (v) => {
        this.store.state.spinSpeeds = {
          xw: v,
          yw: v * 0.62,
          zw: v * 0.80,
          xy: v * 0.22,
          xz: 0,
          yz: 0,
        };
        this.store.notify();
        this.renderer.invalidateAccumulation();
      }
    );

    const opticsMount = this.root.querySelector<HTMLElement>('#optics-sliders-mount')!;
    this.mountSlider(opticsMount, 'glassMix', 'Liquid Mercury ↔ Dichroic Glass', 0, 1, 0.01, this.store.state.glassMix, (v) => `${Math.round(v * 100)}% Glass`, (v) => {
      this.store.update({ autoCinema: false, glassMix: v });
    });
    this.mountSlider(opticsMount, 'filmThickness', 'Thin-Film Interference', 280, 760, 5, this.store.state.filmThickness, (v) => `${Math.round(v)} nm`, (v) => {
      this.store.update({ filmThickness: v });
    });
    this.mountSlider(opticsMount, 'wIridescence', 'w-Axis Spectral Coupling', 0, 1.2, 0.02, this.store.state.wIridescence, (v) => v.toFixed(2), (v) => {
      this.store.update({ wIridescence: v });
    });
    this.mountSlider(opticsMount, 'volDensity', 'Volumetric Scattering Aura', 0, 1.0, 0.02, this.store.state.volDensity, (v) => `${Math.round(v * 100)}%`, (v) => {
      this.store.update({ volDensity: v });
    });

    this.bindButtonEvents();
  }

  private mountSlider(
    container: HTMLElement,
    key: string,
    label: string,
    min: number,
    max: number,
    step: number,
    initial: number,
    fmt: (v: number) => string,
    onChange: (v: number) => void
  ): void {
    const row = document.createElement('div');
    row.className = 'slider-row';
    const valId = `val-${key}`;
    const inputId = `slider-${key}`;
    row.innerHTML = `
      <div class="slider-label-line">
        <label for="${inputId}">${label}</label>
        <span id="${valId}" class="slider-val">${fmt(initial)}</span>
      </div>
      <input id="${inputId}" type="range" class="touch-slider" min="${min}" max="${max}" step="${step}" value="${initial}" />
    `;
    const input = row.querySelector<HTMLInputElement>('input')!;
    const valEl = row.querySelector<HTMLElement>(`#${valId}`)!;

    input.addEventListener('pointerdown', () => this.renderer.setInteracting(true));
    const release = () => this.renderer.setInteracting(false);
    input.addEventListener('pointerup', release);
    input.addEventListener('pointercancel', release);

    input.addEventListener('input', () => {
      const num = parseFloat(input.value);
      valEl.textContent = fmt(num);
      onChange(num);
      this.renderer.invalidateAccumulation();
    });

    container.appendChild(row);
    this.sliders.set(key, { input, valEl, fmt });
  }

  private bindButtonEvents(): void {
    // Drawer tabs
    this.root.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = (btn.dataset.tab as DrawerTab) || 'morph';
        this.syncTabs();
      });
    });

    // Topbar buttons
    this.root.querySelector('#btn-touch-mode')!.addEventListener('click', () => {
      const next = this.store.state.touchDragMode === 'orbit3d' ? 'sculpt4d' : 'orbit3d';
      this.store.update({ touchDragMode: next });
    });

    this.root.querySelector('#btn-play-pause')!.addEventListener('click', () => {
      this.store.update({ paused: !this.store.state.paused });
      this.renderer.invalidateAccumulation();
    });

    this.root.querySelector('#btn-zen-toggle')!.addEventListener('click', () => {
      this.store.update({ zenMode: true });
    });

    this.root.querySelector('#btn-zen-exit')!.addEventListener('click', () => {
      this.store.update({ zenMode: false });
    });

    this.root.querySelector('#btn-drawer-toggle')!.addEventListener('click', () => {
      this.drawerCollapsed = !this.drawerCollapsed;
      this.syncFromState();
    });

    // Dev telemetry toggle (via Perf button OR 5-tap on brand telemetry cluster)
    const toggleDev = () => {
      this.store.update({ devOverlayOpen: !this.store.state.devOverlayOpen });
      this.renderer.invalidateAccumulation();
    };
    this.root.querySelector('#btn-dev-toggle')!.addEventListener('click', toggleDev);
    this.root.querySelector('#btn-dev-close')!.addEventListener('click', () => {
      this.store.update({ devOverlayOpen: false });
    });
    this.root.querySelector('#brand-telemetry-trigger')!.addEventListener('click', () => {
      const now = performance.now();
      if (now - this.lastDevTapMs < 550) {
        this.devTapCounter++;
      } else {
        this.devTapCounter = 1;
      }
      this.lastDevTapMs = now;
      if (this.devTapCounter >= 5) {
        this.devTapCounter = 0;
        toggleDev();
      }
    });

    // Auto Cinema & Projection buttons
    this.root.querySelector('#btn-auto-cinema')!.addEventListener('click', () => {
      this.store.update({ autoCinema: !this.store.state.autoCinema, paused: false });
      this.renderer.invalidateAccumulation();
    });

    this.root.querySelector('#btn-proj-slice')!.addEventListener('click', () => {
      this.store.update({ projMode: 0 });
      this.renderer.invalidateAccumulation();
    });

    this.root.querySelector('#btn-proj-stereo')!.addEventListener('click', () => {
      this.store.update({ projMode: 1 });
      this.renderer.invalidateAccumulation();
    });

    this.root.querySelector('#btn-zero-4d')!.addEventListener('click', () => {
      this.store.update({
        wSlice: 0,
        rot4D: { xw: 0, yw: 0, zw: 0, xy: 0, xz: 0, yz: 0 },
      });
      this.renderer.invalidateAccumulation();
    });

    // Quality Tier selector
    this.root.querySelectorAll<HTMLButtonElement>('[data-q]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.q as QualityMode;
        this.store.update({ qualityMode: mode });
      });
    });

    // Export aspect & loop mode buttons
    const vpBtn = this.root.querySelector('#btn-aspect-vp')!;
    const vertBtn = this.root.querySelector('#btn-aspect-916')!;
    vpBtn.addEventListener('click', () => {
      this.exportAspect = 'viewport';
      vpBtn.classList.add('active');
      vertBtn.classList.remove('active');
    });
    vertBtn.addEventListener('click', () => {
      this.exportAspect = 'vertical_9_16';
      vertBtn.classList.add('active');
      vpBtn.classList.remove('active');
    });

    const loopBtn = this.root.querySelector('#btn-loop-mode')!;
    const freeBtn = this.root.querySelector('#btn-free-rec-mode')!;
    loopBtn.addEventListener('click', () => {
      this.loopCapture = true;
      loopBtn.classList.add('active');
      freeBtn.classList.remove('active');
    });
    freeBtn.addEventListener('click', () => {
      this.loopCapture = false;
      freeBtn.classList.add('active');
      loopBtn.classList.remove('active');
    });

    // Tiled PNG Snapshot
    const pngBtn = this.root.querySelector<HTMLButtonElement>('#btn-capture-png')!;
    pngBtn.addEventListener('click', async () => {
      pngBtn.disabled = true;
      this.captureProgressEl.hidden = false;
      this.captureProgressEl.textContent = 'Rendering 512px GPU tiles (0%)…';
      try {
        await this.capture.captureTiledPNG(this.exportAspect, (pct) => {
          this.captureProgressEl.textContent = `Stitching tiled PNG (${pct}%)…`;
        });
        this.captureProgressEl.textContent = 'Saved crisp PNG snapshot.';
      } catch (err) {
        console.error(err);
        this.captureProgressEl.textContent = 'Snapshot failed — see console.';
      } finally {
        pngBtn.disabled = false;
        setTimeout(() => {
          if (!this.capture.isRecording) this.captureProgressEl.hidden = true;
        }, 2600);
      }
    });

    // Fixed-Resolution WebM Video Capture
    if (!this.capture.videoSupport.supported) {
      this.recordBtnEl.disabled = true;
      this.recordBtnEl.textContent = 'Video Unsupported';
      this.recordBtnEl.title = 'MediaRecorder WebM/MP4 unavailable on this browser; PNG Snapshot remains active.';
    } else {
      this.recordBtnEl.title = `Fixed-canvas export (${this.capture.videoSupport.label})`;
      this.recordBtnEl.addEventListener('click', () => {
        if (this.capture.isRecording) {
          this.capture.stopVideoCapture();
          return;
        }
        this.recordBtnEl.textContent = 'Stop Recording';
        this.recordBtnEl.classList.add('recording');
        this.captureProgressEl.hidden = false;
        this.capture.startFixedVideoCapture({
          aspect: this.exportAspect,
          seamlessLoop: this.loopCapture,
          durationSec: 6,
          onTick: (elapsed, total) => {
            this.captureProgressEl.textContent = total
              ? `Recording ${this.capture.videoSupport.label} loop: ${elapsed.toFixed(1)}s / ${total}s`
              : `Recording ${this.capture.videoSupport.label}: ${elapsed.toFixed(1)}s`;
          },
          onStop: () => {
            this.recordBtnEl.textContent = 'Record WebM';
            this.recordBtnEl.classList.remove('recording');
            this.captureProgressEl.textContent = 'Video saved.';
            setTimeout(() => {
              this.captureProgressEl.hidden = true;
            }, 2600);
          },
        });
      });
    }

    // Dev Overlay Actions: Context Loss Test & Suite Benchmark
    this.root.querySelector('#btn-test-ctx-loss')!.addEventListener('click', () => {
      this.renderer.simulateContextLoss(900);
    });

    const benchBtn = this.root.querySelector<HTMLButtonElement>('#btn-run-benchmark')!;
    benchBtn.addEventListener('click', async () => {
      benchBtn.disabled = true;
      this.benchResultEl.hidden = false;
      this.benchResultEl.textContent = 'Running multi-scene / multi-tier benchmark…';
      try {
        const rows = await this.renderer.runBenchmarkSuite([0, 1, 2]);
        this.benchResultEl.textContent = this.formatBenchmarkTable(rows);
      } catch (err) {
        this.benchResultEl.textContent = `Benchmark error: ${String(err)}`;
      } finally {
        benchBtn.disabled = false;
      }
    });
  }

  private formatBenchmarkTable(rows: BenchmarkRow[]): string {
    const lines = ['Tier     | Scene                     | FPS  | ms    | Scale | Res     | Steps'];
    lines.push('---------+---------------------------+------+-------+-------+---------+---------');
    for (const r of rows) {
      lines.push(
        `${r.tierName.padEnd(8)} | ${r.scene.padEnd(25)} | ${String(r.avgFps).padStart(4)} | ${String(r.avgFrameMs).padStart(5)} | ${r.renderScaleCSS.toFixed(2)}x | ${r.internalRes.padEnd(7)} | ${r.avgSteps}/${r.maxSteps}`
      );
    }
    return lines.join('\n');
  }

  private bindKeyboardShortcuts(): void {
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === ' ') {
        e.preventDefault();
        this.store.update({ paused: !this.store.state.paused });
        this.renderer.invalidateAccumulation();
      } else if (e.key === 'z' || e.key === 'Z') {
        this.store.update({ zenMode: !this.store.state.zenMode });
      } else if ((e.key === 'd' || e.key === 'D') && e.shiftKey) {
        this.store.update({ devOverlayOpen: !this.store.state.devOverlayOpen });
        this.renderer.invalidateAccumulation();
      }
    });
  }

  private syncTabs(): void {
    this.root.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
      const isAct = btn.dataset.tab === this.activeTab;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-selected', String(isAct));
    });
    (['morph', 'space4d', 'optics'] as const).forEach((t) => {
      const panel = this.root.querySelector<HTMLElement>(`#tab-panel-${t}`);
      if (panel) panel.hidden = t !== this.activeTab;
    });
    if (this.activeTab === 'morph') {
      requestAnimationFrame(() => this.morphPad.draw());
    }
  }

  private syncFromState(): void {
    const st = this.store.state;

    const topbar = this.root.querySelector<HTMLElement>('#hud-topbar')!;
    const drawer = this.root.querySelector<HTMLElement>('#studio-drawer')!;
    const zenExit = this.root.querySelector<HTMLElement>('#btn-zen-exit')!;

    topbar.hidden = st.zenMode;
    drawer.hidden = st.zenMode || this.drawerCollapsed;
    zenExit.hidden = !st.zenMode;
    this.devPanelEl.hidden = !st.devOverlayOpen;

    const drawerBtn = this.root.querySelector<HTMLButtonElement>('#btn-drawer-toggle')!;
    drawerBtn.textContent = this.drawerCollapsed ? 'Open Studio' : 'Hide Studio';

    const playBtn = this.root.querySelector<HTMLButtonElement>('#btn-play-pause')!;
    playBtn.textContent = st.paused ? 'Resume' : 'Pause';
    playBtn.classList.toggle('active', st.paused);

    const touchBtn = this.root.querySelector<HTMLButtonElement>('#btn-touch-mode')!;
    touchBtn.textContent = st.touchDragMode === 'orbit3d' ? '1F: 3D Orbit' : '1F: 4D Sculpt';
    touchBtn.classList.toggle('active', st.touchDragMode === 'sculpt4d');

    const cinemaBtn = this.root.querySelector<HTMLButtonElement>('#btn-auto-cinema')!;
    cinemaBtn.classList.toggle('active', st.autoCinema);

    this.root.querySelector('#btn-proj-slice')!.classList.toggle('active', st.projMode === 0);
    this.root.querySelector('#btn-proj-stereo')!.classList.toggle('active', st.projMode === 1);

    this.root.querySelectorAll<HTMLButtonElement>('.preset-pill').forEach((pill) => {
      pill.classList.toggle('active', pill.dataset.presetId === st.activePresetId);
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-q]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.q === st.qualityMode);
    });

    // Update slider readouts without fighting active pointer drag
    this.syncSliderValue('viscosity', st.viscosity);
    this.syncSliderValue('hollow', st.hollow);
    this.syncSliderValue('wSlice', st.wSlice);
    this.syncSliderValue('glassMix', st.glassMix);
    this.syncSliderValue('filmThickness', st.filmThickness);
    this.syncSliderValue('wIridescence', st.wIridescence);
    this.syncSliderValue('volDensity', st.volDensity);
    for (const plane of ['xw', 'yw', 'zw', 'xy', 'xz', 'yz'] as const) {
      this.syncSliderValue(`rot-${plane}`, st.rot4D[plane]);
    }

    const wSign = st.wSlice >= 0 ? '+' : '';
    const modeStr = st.projMode === 0 ? 'R⁴ Hyperplane' : 'S³ Stereographic';
    const xwDeg = Math.round(((st.rot4D.xw % (Math.PI * 2)) * 180) / Math.PI);
    const zwDeg = Math.round(((st.rot4D.zw % (Math.PI * 2)) * 180) / Math.PI);
    this.mathReadoutEl.textContent = `w=${wSign}${st.wSlice.toFixed(2)} · XW ${xwDeg}° ZW ${zwDeg}° · ${modeStr}`;
  }

  private syncSliderValue(key: string, val: number): void {
    const rec = this.sliders.get(key);
    if (!rec) return;
    if (document.activeElement !== rec.input) {
      rec.input.value = String(val);
    }
    rec.valEl.textContent = rec.fmt(val);
  }

  private updateTelemetryUI(t: PerfTelemetry): void {
    const st = this.store.state;
    const modePrefix = st.qualityMode === 'auto' ? `Auto → ${TIER_SPECS[t.activeTier].shortName}` : TIER_SPECS[t.activeTier].shortName;
    const sleepTag = t.isSleeping ? ' · IDLE' : ` · ${Math.round(t.fpsEma)}fps`;
    this.tierChipEl.textContent = `${modePrefix}${sleepTag}`;

    const isBaseline = t.activeTier === 0;
    this.morphPad.setBaselineExperimentalBadge(isBaseline);
    this.juliaExpNoticeEl.hidden = !(isBaseline && st.weights[1] > 0.02);

    if (st.devOverlayOpen) {
      const caps = t.caps;
      const extList = caps
        ? [
            caps.useHDRHalfFloat ? 'RGBA16F' : null,
            caps.hasParallelCompile ? 'KHR_parallel_compile' : null,
            caps.hasFloatLinear ? 'OES_float_linear' : null,
          ]
            .filter(Boolean)
            .join(', ') || 'None'
        : 'Pending';

      const fallbacks = caps && caps.activeFallbacks.length > 0 ? caps.activeFallbacks.join(', ') : 'None (Full Path)';

      this.devStatsBodyEl.textContent = [
        `FPS (EMA / Inst) : ${t.fpsEma.toFixed(1)} / ${t.fpsInstant.toFixed(1)} fps  (${t.isSleeping ? 'SLEEPING - CONVERGED' : 'ACTIVE'})`,
        `Frame Time       : ${t.frameMsEma.toFixed(2)} ms avg  |  ${t.frameMsInstant.toFixed(2)} ms inst`,
        `Quality Tier     : Tier ${t.activeTier} (${t.tierLabel})  [Mode: ${st.qualityMode.toUpperCase()}]`,
        `CSS Render Scale : ${t.renderScaleCSS.toFixed(2)}x CSS  (${t.internalWidth}×${t.internalHeight} px)${t.juliaPenaltyActive ? ' [JULIA SCALE DROP]' : ''}`,
        `Panel Viewport   : ${t.cssWidth}×${t.cssHeight} CSS px  (DPR ${t.dpr} -> ~${Math.round(t.cssWidth * t.dpr)}×${Math.round(t.cssHeight * t.dpr)} phys)`,
        `AA Refinement    : ${t.refinementProgress} Halton samples`,
        `March Steps      : Avg ${t.avgSteps} / Max ${t.maxSteps}  (Cap: ${t.stepCap}, Relax: ${t.stepRelax})`,
        `GPU Vendor       : ${caps?.vendor ?? 'N/A'}`,
        `GPU Renderer     : ${caps?.renderer ?? 'N/A'}`,
        `Extensions       : ${extList}`,
        `Active Fallbacks : ${fallbacks}`,
        `Context Losses   : ${t.contextLossCount}${t.contextLostNow ? ' (RESTORING...)' : ''}`,
      ].join('\n');
    }
  }
}
