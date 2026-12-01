# 4D Hyper-Slice Morph Engine

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAlqaasimee-jr2%2F4d-hyper-slice-engine&project-name=4d-hyper-slice-engine)

Real-time higher-dimensional Signed Distance Field (SDF) raymarching studio in WebGL2 / GLSL. Morphs a sculptural **Hollow Strut-Frame Tesseract**, **4D Quaternion Julia Fractal**, and **Thick-Shell Clifford Torus** across all 6 rotation planes of $SO(4)$ ($XW, YW, ZW, XY, XZ, YZ$) with both **Exact 3D Hyperplane Slicing** and **Inverse Stereographic $S^3$ Projection**.

## Hardware Quality Tier Ladder & Redmi Pad 2 Baseline

Designed baseline-first for the **Xiaomi Redmi Pad 2** (`MediaTek Helio G100-Ultra` / `Mali-G57 MC2`, `2560 × 1600` panel) while scaling cleanly to desktop GPUs:

| Selector Mode | Hardware Tier | Max Steps | Julia Iter | Glass Dispersion | Volumetrics | Bloom | CSS Scale Band | FPS Cap |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Eco · Base** | `0` Baseline | `56` | `6` (`[EXP]` + `0.76x` scale drop) | Single probe + Fresnel tint | In-march SDF aura (0 extra taps) | Quarter-res 1-pass | `0.42x – 0.90x` (`720p` rest) | `30 fps` |
| **Balanced** | `1` Balanced | `76` | `8` | Single ray + directional RGB offset | `4` jittered HG samples | Short Dual-Kawase | `0.60x – 1.15x` (`720p–900p`) | `60 fps` |
| **High** | `2` High | `96` | `9` | Full 3-channel Cauchy (`1.46/1.52/1.59`) | `8` jittered HG samples | 3-level Dual-Kawase | `0.80x – 1.35x` (`1080p HD`) | `60 fps` |
| **Ultra** | `3` Ultra | `128` | `11` | Cauchy 3-ch + internal TIR bounce | `14` jittered HG samples | 4-level Dual-Kawase | `1.00x – 1.65x` (`1440p+`) | `60 fps` |
| **Auto** | `0 ↔ 2` Governor | Adaptive | Adaptive | Per active tier | Per active tier | Per active tier | Hysteresis band | Adaptive |

## Build & Run

```bash
# Start interactive development server
npm run dev

# Build modular production bundle (dist/)
npm run build

# Build zero-dependency portable single-file HTML for offline tablet use (dist-single/index.html)
npm run build:single
```

## Multi-Touch & Desktop Controls

- **1-Finger Drag**: 3D Camera Orbit (or toggle **1F: 4D Sculpt** in the top bar for direct $XW / YW$ hyperspace sculpting).
- **2-Finger Pinch (Dominant-Gesture Locked)**: Camera Zoom.
- **2-Finger Twist (Dominant-Gesture Locked)**: $ZW$ Hyperspace Rotation.
- **2-Finger Pan (Dominant-Gesture Locked)**: Horizontal $XW$ Rotation + Vertical $w$-Slice Scrub.
- **Double-Tap Canvas / `Z` Key**: Zen Fullscreen Toggle.
- **5-Tap Top-Left Title / `Perf` Button / `Shift+D`**: Toggle Developer Performance Overlay (includes Context Loss Simulator & Automated Multi-Tier Suite Benchmark).
