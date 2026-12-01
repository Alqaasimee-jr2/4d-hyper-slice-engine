// ============================================================================
// 4D SO(4) Rotation Algebra, Camera Basis, and Live March-Step Probe
// ============================================================================

export interface Rot4DAngles {
  xw: number;
  yw: number;
  zw: number;
  xy: number;
  xz: number;
  yz: number;
}

// Plane indices for the 6 generators of SO(4): (axisA, axisB)
const SO4_PLANES: ReadonlyArray<readonly [number, number, keyof Rot4DAngles]> = [
  [0, 3, 'xw'],
  [1, 3, 'yw'],
  [2, 3, 'zw'],
  [0, 1, 'xy'],
  [0, 2, 'xz'],
  [1, 2, 'yz'],
];

/**
 * Composes all 6 SO(4) Givens rotations into a column-major 4x4 Float32Array for GLSL `mat4`.
 */
export function buildSO4Matrix(angles: Rot4DAngles, out = new Float32Array(16)): Float32Array {
  // Start with 4x4 identity (row-major working array m[row * 4 + col])
  const m = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ];

  for (const [a, b, key] of SO4_PLANES) {
    const theta = angles[key];
    if (Math.abs(theta) < 1e-7) continue;
    const c = Math.cos(theta);
    const s = Math.sin(theta);

    // Left-multiply Givens rotation in plane (a, b)
    for (let col = 0; col < 4; col++) {
      const ma = m[a * 4 + col];
      const mb = m[b * 4 + col];
      m[a * 4 + col] = c * ma - s * mb;
      m[b * 4 + col] = s * ma + c * mb;
    }
  }

  // Transpose row-major -> WebGL column-major
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      out[c * 4 + r] = m[r * 4 + c];
    }
  }
  return out;
}

export interface CameraBasis {
  pos: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  forward: [number, number, number];
  fovTan: number;
}

export function computeCameraBasis(yaw: number, pitch: number, distance: number, fovDeg = 46): CameraBasis {
  const clampedPitch = Math.max(-1.48, Math.min(1.48, pitch));
  const cosP = Math.cos(clampedPitch);
  const sinP = Math.sin(clampedPitch);
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);

  const px = distance * cosP * sinY;
  const py = distance * sinP;
  const pz = distance * cosP * cosY;

  // Forward points from camera position toward origin (0,0,0)
  const fx = -px / distance;
  const fy = -py / distance;
  const fz = -pz / distance;

  // Right = normalize(cross(forward, worldUp))
  let rx = fz;
  let ry = 0;
  let rz = -fx;
  const rLen = Math.hypot(rx, rz) || 1;
  rx /= rLen;
  rz /= rLen;

  // Up = cross(right, forward)
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  return {
    pos: [px, py, pz],
    right: [rx, ry, rz],
    up: [ux, uy, uz],
    forward: [fx, fy, fz],
    fovTan: Math.tan((fovDeg * Math.PI) / 360),
  };
}

// Halton low-discrepancy sequence in [-0.5, 0.5] for progressive subpixel anti-aliasing
export function halton2D(index: number): [number, number] {
  const halton = (idx: number, base: number): number => {
    let f = 1;
    let r = 0;
    let i = idx;
    while (i > 0) {
      f /= base;
      r += f * (i % base);
      i = Math.floor(i / base);
    }
    return r;
  };
  return [halton(index, 2) - 0.5, halton(index, 3) - 0.5];
}

// ============================================================================
// Lightweight CPU Ray-Step Probe (for Developer Performance Overlay telemetry)
// Evaluates a coarse 7x7 screen grid (<0.08ms when Dev Overlay is open) to
// measure real Avg & Max march steps without MRT bandwidth cost on Mali GPUs.
// ============================================================================

function mulMat4Vec4ColMajor(m: Float32Array, x: number, y: number, z: number, w: number): [number, number, number, number] {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12] * w,
    m[1] * x + m[5] * y + m[9] * z + m[13] * w,
    m[2] * x + m[6] * y + m[10] * z + m[14] * w,
    m[3] * x + m[7] * y + m[11] * z + m[15] * w,
  ];
}

function evalApproxSDF4D(
  p: [number, number, number, number],
  weights: [number, number, number],
  hollow: number,
  juliaC: [number, number, number, number],
  juliaIter: number
): number {
  let d = 0;
  let wSum = 0;

  if (weights[0] > 0.005) {
    const ax = Math.abs(p[0]);
    const ay = Math.abs(p[1]);
    const az = Math.abs(p[2]);
    const aw = Math.abs(p[3]);
    const arr = [ax, ay, az, aw].sort((a, b) => b - a);
    const b = 0.9;
    const dSolid =
      Math.hypot(Math.max(ax - b, 0), Math.max(ay - b, 0), Math.max(az - b, 0), Math.max(aw - b, 0)) +
      Math.min(Math.max(ax - b, ay - b, az - b, aw - b), 0) -
      0.04;
    const dFrame =
      Math.hypot(arr[0] - b, arr[1] - b, Math.max(arr[2] - b, 0), Math.max(arr[3] - b, 0)) -
      (0.18 * (1 - hollow) + 0.105 * hollow);
    const dT = dSolid * (1 - hollow) + dFrame * hollow;
    d += weights[0] * dT;
    wSum += weights[0];
  }

  if (weights[1] > 0.005) {
    let zx = p[0] * 0.92;
    let zy = p[1] * 0.92;
    let zz = p[2] * 0.92;
    let zw = p[3] * 0.92;
    let mdz2 = 1.0;
    let m2 = zx * zx + zy * zy + zz * zz + zw * zw;
    for (let i = 0; i < juliaIter; i++) {
      if (m2 > 16.0) break;
      mdz2 *= 4.0 * Math.max(m2, 1e-4);
      const v2 = zy * zy + zz * zz + zw * zw;
      const nx = zx * zx - v2 + juliaC[0];
      zy = 2 * zx * zy + juliaC[1];
      zz = 2 * zx * zz + juliaC[2];
      zw = 2 * zx * zw + juliaC[3];
      zx = nx;
      m2 = zx * zx + zy * zy + zz * zz + zw * zw;
    }
    const r = Math.sqrt(Math.max(m2, 1e-6));
    const dr = Math.sqrt(Math.max(mdz2, 1e-6));
    const dJ = (0.5 * r * Math.log(Math.max(r, 1.0001)) / dr - 0.018) / 0.92;
    d += weights[1] * dJ;
    wSum += weights[1];
  }

  if (weights[2] > 0.005) {
    const rXY = Math.hypot(p[0], p[1]) - 0.88;
    const rZW = Math.hypot(p[2], p[3]) - 0.62;
    const dSolid = Math.hypot(rXY, rZW) - 0.29;
    const shellThick = 0.11 * (1 - hollow) + 0.055 * hollow;
    const dShell = Math.abs(dSolid + 0.07) - shellThick;
    const dC = dSolid * (1 - hollow) + dShell * hollow;
    d += weights[2] * dC;
    wSum += weights[2];
  }

  return wSum > 0 ? d / wSum : 10;
}

export function probeRaymarchSteps(params: {
  cam: CameraBasis;
  aspect: number;
  rot4D: Float32Array;
  wSlice: number;
  projMode: 0 | 1;
  boundRadius: number;
  maxSteps: number;
  stepRelax: number;
  weights: [number, number, number];
  hollow: number;
  juliaC: [number, number, number, number];
  juliaIter: number;
}): { avgSteps: number; maxSteps: number; activeHitRatio: number } {
  const GRID = 7;
  let totalSteps = 0;
  let maxStepsSeen = 0;
  let hits = 0;
  const { cam, aspect, rot4D, wSlice, projMode, boundRadius, maxSteps, stepRelax, weights, hollow, juliaC, juliaIter } = params;

  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      const ndcX = ((gx + 0.5) / GRID) * 2 - 1;
      const ndcY = ((gy + 0.5) / GRID) * 2 - 1;
      let rdx = cam.forward[0] + ndcX * aspect * cam.fovTan * cam.right[0] + ndcY * cam.fovTan * cam.up[0];
      let rdy = cam.forward[1] + ndcX * aspect * cam.fovTan * cam.right[1] + ndcY * cam.fovTan * cam.up[1];
      let rdz = cam.forward[2] + ndcX * aspect * cam.fovTan * cam.right[2] + ndcY * cam.fovTan * cam.up[2];
      const rLen = Math.hypot(rdx, rdy, rdz) || 1;
      rdx /= rLen;
      rdy /= rLen;
      rdz /= rLen;

      const b = cam.pos[0] * rdx + cam.pos[1] * rdy + cam.pos[2] * rdz;
      const c = cam.pos[0] ** 2 + cam.pos[1] ** 2 + cam.pos[2] ** 2 - boundRadius * boundRadius;
      const disc = b * b - c;
      if (disc < 0) continue;
      const h = Math.sqrt(disc);
      const tNear = Math.max(0, -b - h);
      const tFar = -b + h;
      if (tFar <= 0) continue;

      let t = tNear;
      let steps = 0;
      for (let i = 0; i < maxSteps; i++) {
        steps++;
        const px = cam.pos[0] + rdx * t;
        const py = cam.pos[1] + rdy * t;
        const pz = cam.pos[2] + rdz * t;

        let p4: [number, number, number, number];
        if (projMode === 0) {
          p4 = mulMat4Vec4ColMajor(rot4D, px, py, pz, wSlice);
        } else {
          const S3D = 0.72;
          const R4D = 1.32;
          const qx = px / S3D;
          const qy = py / S3D;
          const qz = pz / S3D;
          const r2 = qx * qx + qy * qy + qz * qz;
          const inv = 1 / (r2 + 1);
          p4 = mulMat4Vec4ColMajor(rot4D, 2 * qx * inv * R4D, 2 * qy * inv * R4D, 2 * qz * inv * R4D, ((r2 - 1) * inv * R4D) + wSlice * 0.38);
        }

        const d4 = evalApproxSDF4D(p4, weights, hollow, juliaC, juliaIter);
        if (d4 < Math.max(0.0012, 0.0009 * t)) {
          hits++;
          break;
        }
        let d3 = Math.abs(d4);
        if (projMode === 1) {
          const S3D = 0.72;
          const R4D = 1.32;
          const r2 = (px * px + py * py + pz * pz) / (S3D * S3D);
          const r = Math.sqrt(r2);
          const s = Math.sqrt(r2 + 1);
          const dUnit = d3 / R4D;
          const alpha = Math.min(0.5 * dUnit * s, 0.9);
          d3 = Math.min((S3D * 0.5 * dUnit * s * (r2 + 1)) / (Math.sqrt(Math.max(r2 + 1 - alpha * alpha, 0.05)) + alpha * r), 0.85);
        }
        t += Math.max(d3 * stepRelax, 0.0025);
        if (t > tFar) break;
      }

      totalSteps += steps;
      if (steps > maxStepsSeen) maxStepsSeen = steps;
    }
  }

  const totalRays = GRID * GRID;
  return {
    avgSteps: Number((totalSteps / totalRays).toFixed(1)),
    maxSteps: maxStepsSeen,
    activeHitRatio: Number((hits / totalRays).toFixed(2)),
  };
}
