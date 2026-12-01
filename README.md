<div align="center">

<img src="public/favicon.svg" width="76" height="76" alt="4D Hyper-Slice Emblem" />

# 4D Hyper-Slice Morph Engine

**Higher-Dimensional Signed Distance Field Raymarching in Real-Time WebGL2 & GLSL**

[![Live Studio](https://img.shields.io/badge/LIVE_STUDIO-tessaract--delta.vercel.app-56c8de?style=for-the-badge&logo=vercel&logoColor=07090d)](https://tessaract-delta.vercel.app/)
[![WebGL2](https://img.shields.io/badge/WebGL2-GLSL_ES_3.00-e8a856?style=for-the-badge)](https://tessaract-delta.vercel.app/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Vite-3178c6?style=for-the-badge&logo=typescript&logoColor=white)](./src)
[![License: MIT](https://img.shields.io/badge/License-MIT-edf2f7?style=for-the-badge)](./LICENSE)

<p align="center">
  <strong>Zero polygons. Zero meshes.</strong> Every pixel evaluates exact 4-dimensional geometry $(x, y, z, w)$ across all six rotation planes of $SO(4)$—turning solid liquid-mercury and dichroic-glass sculptures completely inside-out in mid-air, splitting them into floating islands, and fusing them back together seamlessly.
</p>

<h3>
  <a href="https://tessaract-delta.vercel.app/">Launch Live Studio ↗</a>
  &nbsp;·&nbsp;
  <a href="#the-4d-mathematics">4D Math</a>
  &nbsp;·&nbsp;
  <a href="#optical--material-pipeline">Optical Pipeline</a>
  &nbsp;·&nbsp;
  <a href="#multi-touch--desktop-controls">Controls</a>
  &nbsp;·&nbsp;
  <a href="#quick-start--builds">Run Locally</a>
</h3>

<br />

<a href="https://tessaract-delta.vercel.app/">
  <img src="docs/media/hyper-slice-loop.gif" width="100%" alt="4D Hyper-Slice Seamless Topological Inversion Loop" />
</a>

</div>

---

## Visual Gallery

| Stereographic $S^3$ Tesseract Inversion | Dichroic Clifford Villarceau Shells | Barycentric Liquid-Mercury Islands |
| :---: | :---: | :---: |
| <img src="docs/media/zen-tesseract.png" alt="4D Tesseract Stereographic Inversion" /> | <img src="docs/media/zen-clifford.png" alt="Dichroic Clifford Torus" /> | <img src="docs/media/zen-islands.png" alt="4D Hyperplane Liquid Mercury Islands" /> |
| *24-face $B_4$ Weyl-chamber 2-skeleton inverting through infinity on $S^3$* | *4-band helical Villarceau channels in refractive Cauchy dispersion glass* | *Hyperplane cross-section splitting & bridging via viscous `smin` fillets* |

<div align="center">
  <img src="docs/media/studio-hero.png" width="100%" alt="4D Hyper-Slice Studio Interface" />
  <sub><em>Interactive Studio HUD with 2D Barycentric Triangle Morph Pad, 6-plane SO(4) controls, live telemetry, and 1-click tiled PNG / WebM loop export.</em></sub>
</div>

---

## Highlights

- **Exact 4D Geometry & Dual Viewing Modes**: Switch live between **3D Hyperplane Cross-Sections** ($w = w_{\text{slice}}$) and **Inverse Stereographic $S^3$ Projection** with a cancellation-free chordal Lipschitz bound that prevents raymarch tearing as shapes invert through infinity.
- **Three Sculptural 4D Distance Fields**:
  1. **Hollow Strut-Frame Tesseract** — Smooth-sorted $B_4$ Weyl-chamber 2-skeleton with beveled corner vertices and a suspended 16-cell hyper-core.
  2. **4D Quaternion Julia Fractal** — Iterates $\mathbf{q}_{n+1} = \mathbf{q}_n^2 + \mathbf{c}(t)$ in $\mathbb{H}$ with analytical Hubbard-Douady distance estimation.
  3. **Fluted Clifford Torus** — Concentric shells in $\mathbb{R}^4$ carved with trig-free algebraic Villarceau channels.
- **Barycentric 3-Way Morphing & Liquid Mercury Meniscus**: Mix all three shapes simultaneously on an equilateral touch pad with early-out weight culling ($w_i \le 0.005$ costs zero GPU ALU) and smooth-minimum (`smin`) viscous bridges.
- **Physical Thin-Film & Dichroic Glass Optics**: Airy spectral thin-film interference coupled directly to the hidden $w$-coordinate, dual-lobe GGX microfacet speculars, 4D SDF cavity ambient occlusion, and 3-channel Cauchy refractive dispersion.
- **Tablet-First Multi-Touch & Hardware Tier Scaling**: Engineered baseline-first for mobile/tablet GPUs (such as Mali-G57 MC2 on 2560×1600 panels) up to 1440p+ desktop GPUs, complete with CSS-pixel dominant-gesture locking, async `KHR_parallel_shader_compile`, Halton progressive AA, and render-on-demand idle sleep.

---

## Architecture & Rendering Pipeline

```mermaid
flowchart LR
    Touch["Multi-Touch Lock + Barycentric Pad"] --> State["Reactive 4D State & Cinema Tour"]
    State --> SO4["CPU SO(4) 6-Plane Matrix Builder"]
    SO4 --> Pass1["Pass 1: 4D SDF Raymarch + Cavity AO + Volumetrics"]
    Pass1 --> Accum["Halton (2,3) Static AA Ping-Pong FBO"]
    Accum --> Pass2["Pass 2: Multi-Tier HDR Dual-Kawase Bloom"]
    Accum --> Pass3["Pass 3: CAS Sharpen + ACES Filmic + Sub-LSB Dither"]
    Pass2 --> Pass3
```

---

## The 4D Mathematics

### 1. $SO(4)$ Rotations & 3D-to-4D Ray Embedding
Six independent Givens rotations ($XW, YW, ZW, XY, XZ, YZ$) are composed once per frame on the CPU into an orthogonal matrix $\mathbf{R}_4 \in SO(4)$ ([`Math4D.ts`](./src/engine/Math4D.ts)). Each 3D ray sample $\mathbf{p}_3 \in \mathbb{R}^3$ embeds into $\mathbb{R}^4$ via ([`math4d.glsl`](./src/shaders/math4d.glsl)):

- **Hyperplane Cross-Section Mode**:
  $$\mathbf{p}_4 = \mathbf{R}_4 \begin{bmatrix} \mathbf{p}_3 \\ w_{\text{slice}} \end{bmatrix}$$
- **Inverse Stereographic $S^3$ Mode** (decoupling 3D display scale $S_{3D} = 0.72$ from 4D sphere radius $R_{4D} = 1.32$):
  $$\mathbf{q} = \frac{\mathbf{p}_3}{S_{3D}}, \qquad \mathbf{p}_4 = \mathbf{R}_4 \left( R_{4D} \frac{2\mathbf{q}}{\|\mathbf{q}\|^2 + 1}, \; R_{4D} \frac{\|\mathbf{q}\|^2 - 1}{\|\mathbf{q}\|^2 + 1} + 0.38\, w_{\text{slice}} \right)$$
  Instead of using the unbounded local Jacobian $\frac{1}{2}(\|\mathbf{q}\|^2 + 1)$—which overshoots across the origin near the inversion pole—sphere-tracing uses the rationalized exact chordal bound:
  $$\Delta t_3 = S_{3D} \frac{\frac{1}{2} \tilde{d} (r^2 + 1)^{3/2}}{\sqrt{r^2 + 1 - \alpha^2} + \alpha r}, \qquad \tilde{d} = \frac{|d_4|}{R_{4D}}, \quad \alpha = \min\!\left(\tfrac{1}{2}\tilde{d}\sqrt{r^2 + 1}, \; 0.90\right)$$

### 2. Zero-Extra-Tap 4D Eikonal $w$-Gradient
Computing a 3D surface normal uses a 4-tap tetrahedral stencil $\mathbf{g}_3 \approx \nabla_{\mathbf{p}_3} f$. Because $\mathbf{R}_4 \in SO(4)$ preserves the 4D Euclidean norm $\|\nabla_4 f\|^2 = \|\nabla_{\mathbf{p}_3} f\|^2 + (\partial_w f)^2 \approx 1$, Baseline and Balanced tiers recover the steepness along the hidden 4th dimension directly from the unnormalized 3D gradient magnitude at **zero extra SDF evaluations** ([`raymarch.frag.glsl`](./src/shaders/raymarch.frag.glsl)):

$$\left|\frac{\partial f}{\partial w}\right| \approx \sqrt{\max\!\left(0, \; 1 - \|\mathbf{g}_3\|^2\right)}$$

---

## Optical & Material Pipeline

- **Thin-Film Iridescent Liquid Mercury**: Evaluates optical path difference $\delta = 2 n_{\text{film}} d_{\text{nm}}(w, \partial_w f) \cos\theta_t$ across RGB spectral bands ($650\,\text{nm}, 532\,\text{nm}, 460\,\text{nm}$), shifting interference colors dynamically as geometry rotates through $w$ ([`optics.glsl`](./src/shaders/optics.glsl)).
- **Studio Softbox Rig & Cavity AO**: Procedural rectangular softboxes + an automotive chrome horizon reflection band paired with 3-tap 4D cavity ambient occlusion carve crisp sculptural relief.
- **Chromatic Dispersion Crystal Glass**: Continuous **Liquid Mercury $\leftrightarrow$ Dichroic Glass** blending with Beer-Lambert internal absorption and 3-channel Cauchy Snell refraction ($n_R = 1.46, n_G = 1.52, n_B = 1.59$).

---

## Multi-Touch & Desktop Controls

| Input / Gesture | Action |
| :--- | :--- |
| **1-Finger Drag / Left Mouse** | 3D Camera Orbit with inertial damping *(toggle **1F: 4D Sculpt** for direct $XW / YW$ sculpting)* |
| **2-Finger Pinch / Scroll Wheel** | Smooth Camera Zoom *(dominant-gesture locked on touchscreens)* |
| **2-Finger Twist** | Rotate hidden $ZW$ hyperspace plane *(dominant-gesture locked)* |
| **2-Finger Pan / Right-Drag / `Shift`+Drag** | Horizontal: $XW$ rotation · Vertical: Scrub $w$-slice hyperplane offset |
| **Double-Tap Canvas / `Z` Key** | Toggle **Zen Fullscreen** (hides all HUD chrome) |
| **`Space` Key** | Pause / Resume 4D simulation |
| **`Perf` Button / `Shift+D` / 5-Tap Title** | Open **Developer Performance Profiler** (FPS, CSS scale, step probe, Context Loss test & Suite Benchmark) |

---

## Hardware Quality Tier Ladder

All shaders compile asynchronously via `KHR_parallel_shader_compile` using per-tier `#define` specialization so inactive features incur zero hot-loop branching:

| Mode | Tier | Max Steps | Julia Iter | Glass Model | Volumetrics | Bloom | CSS Scale Band | Target FPS |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- | :---: | :---: |
| **Eco · Base** | `0` Baseline | `56` | `6` `[EXP]` | Single probe + Fresnel tint | In-march SDF aura | Quarter-res 1-pass | `0.42x – 0.90x` (`720p` rest) | `30 fps` |
| **Balanced** | `1` Balanced | `76` | `8` | Single ray + RGB exit offset | `4` jittered HG taps | 2-level Dual-Kawase | `0.60x – 1.15x` (`720p–900p`) | `60 fps` |
| **High** | `2` High | `96` | `9` | 3-channel Cauchy (`1.46–1.59`) | `8` jittered HG taps | 3-level Dual-Kawase | `0.80x – 1.35x` (`1080p HD`) | `60 fps` |
| **Ultra** | `3` Ultra | `128` | `11` | Cauchy 3-ch + internal TIR bounce | `14` jittered HG taps | 4-level Dual-Kawase | `1.00x – 1.65x` (`1440p+`) | `60 fps` |
| **Auto** | `0 ↔ 2` Governor | Adaptive | Adaptive | Per active tier | Per active tier | Per active tier | Asymmetric hysteresis | Adaptive |

---

## Quick Start & Builds

```bash
# Clone the repository
git clone https://github.com/Alqaasimee-jr2/4d-hyper-slice-engine.git
cd 4d-hyper-slice-engine

# Install dependencies & launch local dev studio
npm install
npm run dev

# Build modular production bundle -> dist/
npm run build

# Build zero-dependency portable single-file HTML (offline tablet ready) -> dist-single/index.html
npm run build:single
```

### Project Structure

```text
src/
├── shaders/
│   ├── math4d.glsl          # SO(4) embedding, rationalized S3 chordal bound & sphere culling
│   ├── sdf4d.glsl           # Smooth-beveled Tesseract, Quaternion Julia, Villarceau Clifford & smin
│   ├── optics.glsl          # Airy thin-film interference, studio softboxes & GGX distribution
│   ├── raymarch.frag.glsl   # Primary 4D march, Eikonal w-slope, cavity AO, glass & volumetrics
│   ├── bloom.frag.glsl      # Multi-tier Dual-Kawase / separable HDR bloom
│   └── composite.frag.glsl  # Contrast-Adaptive Sharpening (CAS), ACES Filmic & dithering
├── engine/
│   ├── Math4D.ts            # CPU SO(4) matrix builder, Halton sequence & live ray-step probe
│   ├── QualityTiers.ts      # Tier definitions, CSS-pixel scale bounds & hysteresis constants
│   ├── Capabilities.ts      # WebGL2 extension verification, RGBA16F check & GPU classification
│   ├── ShaderCompiler.ts    # Non-blocking KHR_parallel_shader_compile tier compiler
│   ├── Renderer.ts          # Multi-pass WebGL2 pipeline, context-loss recovery & benchmark suite
│   ├── Capture.ts           # Tiled 512px PNG exporter & fixed-canvas WebM loop recorder
│   ├── Presets.ts           # Curated 4D sculptural presets
│   └── State.ts             # Reactive store & Auto-Cinema choreography
└── controls/
    ├── GestureController.ts # Multi-touch dominant-gesture lock & inertial camera/4D sculpt
    ├── TriangleMorphPad.ts  # 2D equilateral barycentric touch mixer
    └── StudioHUD.ts         # Responsive landscape/portrait glassmorphic HUD & Dev Profiler
```

---

## License

Released under the [MIT License](./LICENSE).
