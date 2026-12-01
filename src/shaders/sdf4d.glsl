// ============================================================================
// High-Definition Sculptural 4D Signed Distance Fields & Barycentric Morphing
// - Precision C1 smooth-beveled struts eliminate C0 crease aliasing
// - Machined Villarceau channels & vertex nodes give crisp geometric definition
// ============================================================================

uniform vec3 u_weights;      // (w_Tesseract, w_Julia, w_Clifford), normalized sum = 1
uniform float u_viscosity;   // Smooth-min mercury meniscus radius k
uniform float u_hollow;      // Continuous solid (0.0) <-> sculptural hollow frame (1.0)
uniform vec4 u_juliaC;       // 4D Quaternion Julia constant C

// Polynomial smooth-min (zero SFU exp/log cost on Baseline & Balanced tiers)
float sminPoly(float a, float b, float k) {
    if (k <= 0.0005) return min(a, b);
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}

float smaxPoly(float a, float b, float k) {
    return -sminPoly(-a, -b, k);
}

// Overflow-free log-sum-exp smooth-min for High & Ultra tiers
float sminExpStable(float a, float b, float k) {
    if (k <= 0.0005) return min(a, b);
    float kScaled = k * 0.30;
    float m = min(a, b);
    float diff = abs(a - b);
    return m - kScaled * log(1.0 + exp(-diff / max(kScaled, 1e-4)));
}

float sminMercury(float a, float b, float k) {
#if QUALITY_TIER <= 1
    return sminPoly(a, b, k);
#else
    return sminExpStable(a, b, k);
#endif
}

// Smooth C1 descending sort of vec4 components (prevents sharp C0 crease aliasing where |x|==|y|)
vec4 sort4SmoothDesc(vec4 v) {
    const float kSort = 0.028;
    vec2 hi1 = vec2(smaxPoly(v.x, v.z, kSort), smaxPoly(v.y, v.w, kSort));
    vec2 lo1 = vec2(sminPoly(v.x, v.z, kSort), sminPoly(v.y, v.w, kSort));
    float top = smaxPoly(hi1.x, hi1.y, kSort);
    float bot = sminPoly(lo1.x, lo1.y, kSort);
    float midA = sminPoly(hi1.x, hi1.y, kSort);
    float midB = smaxPoly(lo1.x, lo1.y, kSort);
    return vec4(top, smaxPoly(midA, midB, kSort), sminPoly(midA, midB, kSort), bot);
}

// 1. Precision-Beveled Hollow Strut-Frame 4D Tesseract
float sdTesseract4D(vec4 p, float hollow) {
    const float b = 0.88;
    vec4 a = abs(p);
    vec4 q = a - b;
    // Crisp machined 4D hyperbox with beveled chamfers
    float dSolid = length(max(q, 0.0)) + min(max(max(q.x, q.y), max(q.z, q.w)), 0.0) - 0.032;

    if (hollow <= 0.005) {
        return dSolid;
    }

    // Smooth-sorted B4 Weyl-chamber 2-skeleton (24 square face frames) + 1-skeleton edge ribs
    vec4 s = sort4SmoothDesc(a);
    vec4 d2Vec = vec4(
        s.x - b,
        s.y - b,
        max(s.z - b, 0.0),
        max(s.w - b, 0.0)
    );
    float strutRadius = mix(0.145, 0.072, hollow);
    float dFrame2 = length(d2Vec) - strutRadius;

    // Precision 4D corner vertex spheres (16 vertices at (+/-b)^4) for architectural definition
    float dVertices = length(a - vec4(b)) - strutRadius * 1.32;
    float dFrame = sminPoly(dFrame2, dVertices, 0.045);

    // Faceted inner 4D 16-cell / hyper-octahedral core suspended inside the Tesseract
    float dCore = (a.x + a.y + a.z + a.w) * 0.52 - 0.28;
    float dCoreBevel = smaxPoly(dCore, length(p) - 0.38, 0.03);
    float dSculpt = sminPoly(dFrame, dCoreBevel, 0.09);

    return mix(dSolid, dSculpt, hollow);
}

// 2. 4D Quaternion Julia Fractal: q_{n+1} = q_n^2 + c in H
float sdJulia4D(vec4 p, vec4 c, float hollow) {
    vec4 z = p * 0.94;
    float mdz2 = 1.0;
    float m2 = dot(z, z);

    for (int i = 0; i < JULIA_ITER; i++) {
        if (m2 > 16.0) break;
        mdz2 *= 4.0 * max(m2, 1e-4);
        vec3 v = z.yzw;
        z = vec4(z.x * z.x - dot(v, v), 2.0 * z.x * v) + c;
        m2 = dot(z, z);
    }

    float r = sqrt(max(m2, 1e-6));
    float dr = sqrt(max(mdz2, 1e-6));
    float d = (0.5 * r * log(max(r, 1.0001)) / dr - 0.012) / 0.94;

    if (hollow > 0.02) {
        float dShell = abs(d + 0.038) - mix(0.048, 0.024, hollow);
        d = mix(d, dShell, hollow * 0.55);
    }
    return d;
}

// 3. Sculpted Clifford Torus in R^4 with Crisp Villarceau Channels
float sdClifford4D(vec4 p, float hollow) {
    float rXY = length(p.xy);
    float rZW = length(p.zw);
    vec2 tor = vec2(rXY - 0.94, rZW - 0.68);
    float dSolid = length(tor) - 0.30;

    if (hollow <= 0.005) {
        return dSolid;
    }

    // Concentric double-walled shell spanning 4D norm [0.86, 1.46]
    float shellThick = mix(0.11, 0.058, hollow);
    float dShell = abs(dSolid + 0.05) - shellThick;

    // Trig-free 4-fold Villarceau architectural fluting Re((u^2)*conj(v^2))
    vec2 u = p.xy / max(rXY, 1e-4);
    vec2 v = p.zw / max(rZW, 1e-4);
    vec2 u2 = vec2(u.x * u.x - u.y * u.y, 2.0 * u.x * u.y);
    vec2 v2 = vec2(v.x * v.x - v.y * v.y, 2.0 * v.x * v.y);
    vec2 w2 = vec2(u2.x * v2.x + u2.y * v2.y, u2.y * v2.x - u2.x * v2.y);
    float groove4 = w2.x * w2.x - w2.y * w2.y; // cos(4*(theta - phi))

    float dFluted = dShell + 0.032 * hollow * groove4;
    return mix(dSolid, dFluted, hollow);
}

// Master 4D SDF evaluator with morph-weight early-outs (w_i <= 0.005 costs ZERO)
float evalHyperMorph4D(vec4 p4) {
    const float EPS_W = 0.005;
    bvec3 shapeMask = greaterThan(u_weights, vec3(EPS_W));

    vec3 wClean = max(u_weights - EPS_W, 0.0);
    float wSum = wClean.x + wClean.y + wClean.z;
    wClean = (wSum > 1e-5) ? (wClean / wSum) : vec3(1.0, 0.0, 0.0);

    float dLinear = 0.0;
    float dMeniscus = 1e5;
    int shapeCount = 0;

    if (shapeMask.x) {
        float dT = sdTesseract4D(p4, u_hollow);
        dLinear += wClean.x * dT;
        float emergeT = (1.0 - smoothstep(0.0, 0.45, wClean.x)) * 1.65;
        dMeniscus = dT + emergeT;
        shapeCount++;
    }

    if (shapeMask.y) {
        float dJ = sdJulia4D(p4, u_juliaC, u_hollow);
        dLinear += wClean.y * dJ;
        float emergeJ = (1.0 - smoothstep(0.0, 0.45, wClean.y)) * 1.65;
        dMeniscus = (shapeCount == 0) ? (dJ + emergeJ) : sminMercury(dMeniscus, dJ + emergeJ, u_viscosity);
        shapeCount++;
    }

    if (shapeMask.z) {
        float dC = sdClifford4D(p4, u_hollow);
        dLinear += wClean.z * dC;
        float emergeC = (1.0 - smoothstep(0.0, 0.45, wClean.z)) * 1.65;
        dMeniscus = (shapeCount == 0) ? (dC + emergeC) : sminMercury(dMeniscus, dC + emergeC, u_viscosity);
        shapeCount++;
    }

    if (shapeCount <= 1) {
        return dLinear;
    }

    float multiFactor = clamp(1.0 - max(max(wClean.x, wClean.y), wClean.z), 0.0, 0.66) * 1.5;
    float viscBlend = clamp(u_viscosity * 1.55, 0.0, 0.82) * multiFactor;
    return mix(dLinear, dMeniscus, viscBlend);
}
