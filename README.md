<div align="center">

<img src="public/favicon.svg" width="72" height="72" alt="4D Hyper-Slice Engine Emblem" />

# 4D Hyper-Slice Morph Engine

**Real-Time Higher-Dimensional Raymarching, Spectral Thin-Film Optics & Adaptive GPU Scaling**

[![Live Application](https://img.shields.io/badge/Live_Studio-tessaract--delta.vercel.app-0f172a?style=flat-square&logo=vercel&logoColor=56c8de&labelColor=090d14&color=164e63)](https://tessaract-delta.vercel.app/)
[![Graphics API](https://img.shields.io/badge/API-WebGL_2.0_%C2%B7_GLSL_ES_3.00-090d14?style=flat-square&color=1e293b)](./src/shaders)
[![Language](https://img.shields.io/badge/Stack-TypeScript_%C2%B7_Vite-090d14?style=flat-square&logo=typescript&logoColor=56c8de&color=1e293b)](./src/engine)
[![Portable Bundle](https://img.shields.io/badge/Single--File_Build-37_KB_gzip-090d14?style=flat-square&color=1e293b)](#local-development--build-targets)
[![License](https://img.shields.io/badge/License-MIT-090d14?style=flat-square&color=1e293b)](./LICENSE)

<p align="center">
  <a href="https://tessaract-delta.vercel.app/"><strong>Launch Live Interactive Studio ↗</strong></a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#engineering-case-studies">Engineering Deep Dive</a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#mathematical-formulation">4D Mathematics</a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#rendering-framegraph">Framegraph</a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#hardware-tier-architecture">GPU Scaling</a>
</p>

<br />

<a href="https://tessaract-delta.vercel.app/">
  <img src="docs/media/hyper-slice-loop.gif" width="100%" alt="Real-time 4D topological inversion and barycentric liquid-mercury morphing in WebGL2" />
</a>

<sub><em>Real-time capture from the WebGL2 viewport — zero polygon meshes, zero pre-baked textures, zero external runtime dependencies.</em></sub>

</div>

---

## Overview

Traditional 3D morphing interpolates polygon vertices of fixed genus, breaking down whenever topology splits or inverts. **4D Hyper-Slice Morph Engine** eliminates triangle meshes entirely: every screen pixel sphere-traces exact and Lipschitz-bounded **4-dimensional Signed Distance Fields** $(x, y, z, w)$ transformed across all six rotation planes of $SO(4)$.

As the engine rotates shapes through the hidden fourth dimension or projects them from the 3-sphere $S^3 \subset \mathbb{R}^4$, solid liquid-mercury and refractive crystal sculptures turn completely inside-out in mid-air, bifurcate into disconnected islands, and fuse back together via smooth-minimum (`smin`) surface tension—shaded with spectral Airy thin-film interference coupled directly to the 4th spatial coordinate $w$.

Beyond visual synthesis, the engine is designed as a **cross-tier real-time graphics system**: scaling cleanly from bandwidth-constrained mobile tile GPUs (`Mali-G57 MC2` driving a `2560 × 1600` tablet display at a thermally locked `30 fps`) up to `1440p+` `60 fps` desktop GPUs via asynchronous shader specialization and hysteresis-governed resolution scaling.

---

## Topological & Optical Showcase

| Stereographic $S^3$ Tesseract Inversion | Dichroic Clifford Villarceau Shells | Barycentric Liquid-Mercury Bifurcation |
| :---: | :---: | :---: |
| <img src="docs/media/zen-tesseract.png" alt="Stereographic S3 Tesseract Inversion" /> | <img src="docs/media/zen-clifford.png" alt="Dichroic Clifford Torus Villarceau Channels" /> | <img src="docs/media/zen-islands.png" alt="4D Hyperplane Cross-Section Islands" /> |
| **2-Skeleton Hypercube on $S^3$** — Inner cubic cell passing continuously through outer toroidal struts. | **3-Channel Cauchy Crystal** — Helical Villarceau channels under refractive RGB dispersion ($n \in [1.46, 1.59]$). | **Hyperplane Slice ($w = +0.32$)** — Cross-section islands bridged by viscous `smin` fillets & cavity AO. |

<br />

<div align="center">
  <img src="docs/media/studio-hero.png" width="100%" alt="4D Hyper-Slice Interactive Studio HUD" />
  <p><sub><em>Interactive Studio interface featuring the equilateral 2D Barycentric Morph Pad, 6-plane SO(4) controls, live telemetry readout, and tiled high-resolution export.</em></sub></p>
</div>

---

## Engineering Case Studies

### 1. Tearing-Free Stereographic $S^3$ Raymarching Near Infinity
Mapping $\mathbf{p}_3 \in \mathbb{R}^3$ onto the 3-sphere $S^3 \subset \mathbb{R}^4$ via inverse stereographic projection introduces a conformal metric factor that grows quadratically with distance from the origin: $J(\mathbf{p}_3) = \frac{1}{2}(\|\mathbf{p}_3\|^2 + 1)$. Multiplying a 4D SDF bound $d_4$ by the local Jacobian causes severe ray overshoot and tearing artifacts whenever an outer ray steps inward toward the origin across a steep metric gradient.

- **Solution ([`math4d.glsl`](./src/shaders/math4d.glsl))**: We derived the exact chordal-to-Euclidean worst-case step bound along an inward radial trajectory and rationalized the numerator to cancel $(1 - \alpha^2)$ analytically, eliminating both division singularities and IEEE-754 catastrophic subtraction at large $\|\mathbf{p}_3\|$:
  $$\Delta t_3 = S_{3D} \frac{\frac{1}{2}\tilde{d}(r^2 + 1)^{3/2}}{\sqrt{r^2 + 1 - \alpha^2} + \alpha r}, \qquad \tilde{d} = \frac{|d_4|}{R_{4D}}, \quad \alpha = \min\!\left(\tfrac{1}{2}\tilde{d}\sqrt{r^2 + 1}, \; 0.90\right)$$
- **Geometric Framing**: Every point on the 24 square 2-faces of $[-b, b]^4$ satisfies $\|\mathbf{p}_4\| \ge \sqrt{2}\,b$, meaning a unit $S^3$ misses the outer struts completely if $b \approx 0.9$. Decoupling the 4D intersection sphere radius ($R_{4D} = 1.32$) from the 3D camera display scale ($S_{3D} = 0.72$) slices cleanly through both the Tesseract ($[1.24, 1.76]$) and Clifford Torus ($[0.86, 1.46]$) without camera near-plane clipping.

### 2. Branchless $B_4$ Weyl-Chamber Tesseract & Trig-Free Villarceau Harmonics
Evaluating exact Euclidean distance to the 24 square 2-faces of a 4D Tesseract naively requires 24 plane-clipped rectangle queries per march step, while carving helical Villarceau channels into a 4D Clifford Torus naively invokes two `atan(y, x)` transcendental calls per step—stalling Special Function Units (SFUs) on mobile GPUs.

- **Hyperoctahedral Symmetry Reduction ([`sdf4d.glsl`](./src/shaders/sdf4d.glsl))**: Exploiting the $2^4 \times 4! = 384$-element symmetry group $B_4$, we fold $\mathbf{p} \mapsto |\mathbf{p}|$ into the positive orthant and apply a 5-comparator $C^1$ smooth-sorting network (`sort4SmoothDesc`) to map $|\mathbf{p}|$ into the fundamental Weyl chamber $s_0 \ge s_1 \ge s_2 \ge s_3 \ge 0$. Distance to all 24 faces collapses to a single `vec4` norm while smooth comparators prevent $C^0$ normal crease aliasing along $|p_i| = |p_j|$.
- **Algebraic Chebyshev Harmonics**: On the Clifford Torus, unit circlephasors $\mathbf{u} = \mathbf{p}_{xy}/\|\mathbf{p}_{xy}\|$ and $\mathbf{v} = \mathbf{p}_{zw}/\|\mathbf{p}_{zw}\|$ evaluate $\cos(4(\theta - \phi))$ via pure complex-square multiplication (`8` FMAs, zero `atan`/`cos` calls).

### 3. Zero-Extra-Tap 4D Eikonal $w$-Slope Reconstruction
Driving thin-film optical interference from how steeply the 4D manifold slopes into the hidden $w$-axis requires knowing $|\partial f / \partial w|$ at the hit point, which normally adds a 5th SDF evaluation on top of the 4-tap tetrahedral 3D normal stencil.

- **Solution ([`raymarch.frag.glsl`](./src/shaders/raymarch.frag.glsl))**: Because $\mathbf{R}_4 \in SO(4)$ is orthogonal, the 4D Eikonal identity $\|\nabla_4 f\|^2 = \|\nabla_{\mathbf{p}_3} f\|^2 + (\partial_w f)^2 \approx 1$ holds across the slice hyperplane. Before normalizing the 4-tap tetrahedral gradient $\mathbf{g}_3$, its raw Euclidean norm $\|\mathbf{g}_3\|$ already encodes $\cos\theta_{4D}$, allowing Baseline and Balanced tiers to reconstruct $|\partial_w f| = \sqrt{\max(0, 1 - \|\mathbf{g}_3\|^2)}$ with **zero extra SDF evaluations** (while High and Ultra evaluate the exact 5th directional tap).

### 4. Asynchronous Shader Specialization & SPIR-V AST Bloat Control
Mobile WebGL2 drivers suffer severe main-thread stalls when compiling monolithic uber-shaders or unrolling nested raymarch loops during SPIR-V translation.

- **Compile-Time Tier Variants ([`ShaderCompiler.ts`](./src/engine/ShaderCompiler.ts))**: Each quality tier compiles dedicated `#define` constants (`QUALITY_TIER`, `MAX_STEPS`, `JULIA_ITER`, `VOL_SAMPLES`, `GLASS_MODE`, `LDR_FALLBACK`) non-blockingly across animation frames via `KHR_parallel_shader_compile`. Only the startup tier compiles on boot (`~10–30 ms`); other tiers compile lazily in the background only if selected.
- **Cauchy Dispersion IR Sharing**: Rather than unrolling three full internal SDF exit marches inside a channel-indexed loop (which inflates SPIR-V AST size by $3\times$ and stalls driver link times), High and Ultra tiers trace a shared central optical path and sample differential R/B field gradients at exit to perturb Cauchy Snell normals—cutting shader compile latency by $>3\times$.
- **Resilience ([`Capabilities.ts`](./src/engine/Capabilities.ts), [`Renderer.ts`](./src/engine/Renderer.ts))**: Verifies `RGBA16F` framebuffer completeness at runtime with automatic fallback to reversible Reinhard-encoded `RGBA8` buffers, and handles `webglcontextlost` / `webglcontextrestored` by rebuilding all GPU resources asynchronously without losing user session state.

### 5. Multi-Touch Scan Synchronization & Tiled Watchdog-Safe Export
On real capacitive tablets, two-finger gestures fire sequential DOM `pointermove` events (Finger 1 updates microseconds before Finger 2 within the same scan frame). Locking onto a dominant gesture on the first pointer event misclassifies parallel two-finger pans as chord twists.

- **Dual-Pointer Scan Gate ([`GestureController.ts`](./src/controls/GestureController.ts))**: Converts pinch delta, twist arc-length ($\Delta\theta \cdot d_0 / 2$), and centroid pan into uniform CSS-pixel units and waits until both pointers report scan movement (`minFingerMove >= 5 px`) before engaging an exclusive lock (`PINCH ZOOM`, `ZW TWIST`, or `XW / W-SLICE`), achieving zero cross-axis drift.
- **Tiled Offscreen Capture ([`Capture.ts`](./src/engine/Capture.ts))**: High-resolution PNG snapshots (`1920×1200` & `1080×1920` 9:16 vertical) render in `512×512` sub-frustum tiles with per-tile `requestAnimationFrame` yields so mobile GPU watchdogs never reset the context, while WebM video recording renders to an isolated fixed-resolution canvas so live adaptive scaling never alters stream dimensions.

---

## Mathematical Formulation

| Component | Formulation |
| :--- | :--- |
| **$SO(4)$ Generator Composition** | $\mathbf{R}_4 = \mathbf{R}_{YZ}\mathbf{R}_{XZ}\mathbf{R}_{XY}\mathbf{R}_{ZW}\mathbf{R}_{YW}\mathbf{R}_{XW} \in SO(4)$, precomputed on CPU once per frame (`16` floats) |
| **Quaternion Julia Estimator** | $\mathbf{q}_{n+1} = \left(q_x^2 - \|\mathbf{q}_{yzw}\|^2, \; 2 q_x \mathbf{q}_{yzw}\right) + \mathbf{c}(t)$, scalar running derivative $\|q'_{n+1}\|^2 = 4\|\mathbf{q}_n\|^2 \|q'_n\|^2$, $d = \frac{\|\mathbf{q}\|}{2\|\mathbf{q}'\|}\ln\|\mathbf{q}\|$ |
| **Barycentric Early-Out Morph** | Primitives with barycentric weight $w_i \le 0.005$ skip evaluation completely; active shapes blend via $C^1$ emergence offset + polynomial/stabilized-exponential `smin` |
| **Airy Thin-Film Reflectance** | $\delta = 2 n_{\text{film}} d_{\text{nm}}(w, \partial_w f)\cos\theta_t$, spectral interference $I(\lambda) = \frac{1}{2} + \frac{1}{2}\cos(2\pi \delta / \lambda + \phi_0)$ for $\lambda \in \{650, 532, 460\}\,\text{nm}$ |

---

## Rendering Framegraph

```mermaid
flowchart LR
    Input["Pointer / Multi-Touch + Studio State"] --> Uniforms["SO(4) Matrix & Camera Basis"]
    Uniforms --> SphereCull["Ray-Sphere Bounding Early-Out (~58% Sky Skip)"]
    SphereCull --> Pass1["Pass 1: 4D Sphere-Trace + 3-Tap Cavity AO + GGX / Cauchy Optics"]
    Pass1 --> Accum["Static Halton (2,3) Subpixel AA Accumulation (RGBA16F / RGBA8)"]
    Accum --> Sleep{"Converged & Idle?"}
    Sleep -- "Yes" --> Halt["Suspend rAF Loop (0% GPU Draw)"]
    Sleep -- "No" --> Pass2["Pass 2: Multi-Tier Dual-Kawase HDR Bloom"]
    Pass2 --> Pass3["Pass 3: 5-Tap CAS Upscale + ACES Filmic + Blue-Noise Dither"]
```

---

## Hardware Tier Architecture

Designed baseline-first around the **Xiaomi Redmi Pad 2** (`MediaTek Helio G100-Ultra` / `Mali-G57 MC2`, `2560 × 1600` physical display) and scaling up to discrete desktop GPUs. Asymmetric EMA hysteresis drops CSS render scale rapidly (`8` frames over `112%` frame budget) and climbs conservatively (`75` frames below `66%` budget after a `2.6 s` cooldown, creating a `46%` oscillation-free deadband):

| Mode | Hardware Tier | Max Steps | Julia Iter | Dielectric Glass | Volumetrics | Bloom Pyramid | CSS Render Scale Band | FPS Target |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- | :---: | :---: |
| **Eco · Base** | `0` Baseline | `56` | `6` *(0.76× scale)* | Single probe + Fresnel tint | In-march SDF aura (0 extra taps) | Quarter-res 1-pass | `0.42x – 0.90x` (`720p` rest) | `30 fps` cap |
| **Balanced** | `1` Balanced | `76` | `8` | Single ray + RGB exit offset | `4` jittered HG samples | 2-level Dual-Kawase | `0.60x – 1.15x` (`720p–900p`) | `60 fps` |
| **High** | `2` High | `96` | `9` | 3-channel Cauchy (`1.46–1.59`) | `8` jittered HG samples | 3-level Dual-Kawase | `0.80x – 1.35x` (`1080p HD`) | `60 fps` |
| **Ultra** | `3` Ultra | `128` | `11` | Cauchy 3-ch + internal TIR bounce | `14` jittered HG samples | 4-level Dual-Kawase | `1.00x – 1.65x` (`1440p+`) | `60 fps` |
| **Auto** | `0 ↔ 2` Governor | Adaptive | Adaptive | Per active tier | Per active tier | Per active tier | Dynamic hysteresis | Adaptive |

> **Built-in GPU Profiler**: Click **`Perf`** (or press `Shift + D` / tap the top-left header `5×`) to open the live telemetry overlay, inspect active WebGL2 extensions and raymarch step counts, simulate `WEBGL_lose_context` recovery, or run the `gl.readPixels`-fenced **Multi-Scene Benchmark Suite**.

---

## Interactive Controls

| Input / Shortcut | Function |
| :--- | :--- |
| **1-Finger Drag / Left-Drag** | 3D Camera Orbit with inertial coasting *(toggle **1F: 4D Sculpt** in top bar for direct $XW / YW$ rotation)* |
| **2-Finger Pinch / Mouse Wheel** | Camera Zoom *(dominant-gesture locked on touchscreens)* |
| **2-Finger Twist** | Rotate hidden $ZW$ hyperspace plane *(dominant-gesture locked)* |
| **2-Finger Pan / Right-Drag / `Shift`+Drag** | Horizontal: $XW$ plane rotation · Vertical: Scrub hyperplane offset $w_{\text{slice}}$ |
| **Double-Tap Viewport / `Z`** | Toggle **Zen Fullscreen** (hides all UI chrome) |
| **`Space`** | Pause / Resume simulation & trigger progressive Halton supersampling |
| **`Shift + D`** | Toggle Developer Performance & Hardware Telemetry Overlay |

---

## Local Development & Build Targets

Requires **Node.js 20+** and any modern browser with **WebGL 2.0**.

```bash
# 1. Clone & install dependencies (zero runtime npm dependencies; Vite + TypeScript dev toolchain only)
git clone https://github.com/Alqaasimee-jr2/4d-hyper-slice-engine.git
cd 4d-hyper-slice-engine
npm install

# 2. Start local HMR development server
npm run dev

# 3. Build modular production web app -> dist/
npm run build

# 4. Build zero-dependency portable single-file HTML -> dist-single/index.html (122 KB / 37 KB gzip)
npm run build:single
```

### Codebase Organization

```text
src/
├── shaders/
│   ├── fullscreen.vert.glsl # Oversized fullscreen triangle (eliminates quad diagonal tile-GPU seam)
│   ├── math4d.glsl          # SO(4) embedding, cancellation-free S³ chordal bound & sphere culling
│   ├── sdf4d.glsl           # Smooth-sorted B4 Tesseract, Quaternion Julia, Villarceau Clifford & smin
│   ├── optics.glsl          # Spectral Airy thin-film, studio softbox rig & GGX microfacet NDF
│   ├── raymarch.frag.glsl   # Primary 4D sphere tracer, Eikonal w-slope, cavity AO & Cauchy glass
│   ├── bloom.frag.glsl      # Multi-tier Dual-Kawase / separable HDR bloom pyramid
│   └── composite.frag.glsl  # 5-tap Contrast-Adaptive Sharpening (CAS), ACES Filmic & dithering
├── engine/
│   ├── Math4D.ts            # CPU SO(4) Givens composer, Halton (2,3) sequence & 7×7 ray-step probe
│   ├── QualityTiers.ts      # Tier definitions, CSS-pixel scale bounds & asymmetric hysteresis
│   ├── Capabilities.ts      # RGBA16F completeness check, extension probing & GPU heuristics
│   ├── ShaderCompiler.ts    # Non-blocking KHR_parallel_shader_compile variant builder
│   ├── Renderer.ts          # Multi-pass WebGL2 orchestrator, context-loss recovery & benchmark runner
│   ├── Capture.ts           # Watchdog-safe 512×512 tiled PNG & fixed-canvas WebM loop recorder
│   ├── Presets.ts           # Curated 4D sculptural & optical presets
│   └── State.ts             # Reactive store, 2π-periodic loop phase & Auto-Cinema choreography
└── controls/
    ├── GestureController.ts # Scan-synced dominant-gesture lock & inertial touch/mouse controller
    ├── TriangleMorphPad.ts  # Equilateral 2D barycentric touch pad with edge early-out snapping
    └── StudioHUD.ts         # Responsive landscape drawer / portrait bottom-sheet & Dev Profiler
```

---

## License

Distributed under the [MIT License](./LICENSE).
