// ============================================================================
// Pass 1: High-Definition 4D SDF Raymarcher + Cavity AO + GGX Thin-Film Optics
// ============================================================================

in vec2 v_uv;
layout(location = 0) out vec4 fragColor;

uniform vec2 u_resolution;
uniform vec2 u_fullRes;
uniform vec2 u_tileOffset;
uniform vec2 u_tileScale;
uniform vec2 u_jitter;
uniform float u_stepRelax;
uniform float u_boundRadius;

uniform vec3 u_camPos;
uniform vec3 u_camRight;
uniform vec3 u_camUp;
uniform vec3 u_camForward;
uniform float u_fovTan;

uniform sampler2D u_prevAccum;
uniform float u_accumMix;

float mapScene3D(vec3 p3, out vec4 p4Out) {
    p4Out = map3DTo4D(p3);
    return evalHyperMorph4D(p4Out);
}

// High-precision 4-tap tetrahedral normal + zero-extra-tap Eikonal w-slope (Tiers 0-1)
vec3 calcNormalAndWSlope(vec3 p3, vec4 p4Hit, float dCenter, out float wSlope) {
    const float h = 0.00085;
    const vec2 k = vec2(1.0, -1.0);
    vec4 dummy;
    float f0 = mapScene3D(p3 + k.xyy * h, dummy);
    float f1 = mapScene3D(p3 + k.yyx * h, dummy);
    float f2 = mapScene3D(p3 + k.yxy * h, dummy);
    float f3 = mapScene3D(p3 + k.xxx * h, dummy);

    vec3 grad3 = (k.xyy * f0 + k.yyx * f1 + k.yxy * f2 + k.xxx * f3) / (4.0 * h);
    float grad3Len = length(grad3);
    vec3 n3 = (grad3Len > 1e-6) ? (grad3 / grad3Len) : vec3(0.0, 1.0, 0.0);

#if QUALITY_TIER <= 1
    float clampedLen = clamp(grad3Len, 0.0, 1.0);
    float wSign = (p4Hit.w >= 0.0) ? 1.0 : -1.0;
    wSlope = sqrt(max(0.0, 1.0 - clampedLen * clampedLen)) * wSign;
#else
    float dW = evalHyperMorph4D(p4Hit + u_rot4D[3] * h);
    wSlope = clamp((dW - dCenter) / h, -1.0, 1.0);
#endif

    return n3;
}

// 3-tap 4D SDF Cavity Ambient Occlusion (runs ONLY once on surface hits; gives deep sculptural relief!)
float calcSculpturalAO(vec3 pHit, vec3 n) {
    vec4 dummy;
    float occ = 0.0;
    float d1 = mapScene3D(pHit + n * 0.035, dummy);
    float d2 = mapScene3D(pHit + n * 0.095, dummy);
#if QUALITY_TIER >= 1
    float d3 = mapScene3D(pHit + n * 0.200, dummy);
    occ = (0.035 - d1) * 4.5 + (0.095 - d2) * 2.2 + (0.200 - d3) * 1.1;
#else
    occ = (0.035 - d1) * 5.0 + (0.095 - d2) * 2.5;
#endif
    return clamp(1.0 - occ * 1.65, 0.12, 1.0);
}

// Trace internal glass thickness along refracted direction
vec3 traceGlassExit(vec3 pStart, vec3 rDir, vec3 nStart, out float thickness, out vec3 nExit) {
    float t = 0.025;
    vec3 p = pStart + rDir * t;
    vec4 p4;
#if QUALITY_TIER == 0
    const int EXIT_STEPS = 4;
#elif QUALITY_TIER == 1
    const int EXIT_STEPS = 6;
#else
    const int EXIT_STEPS = 10;
#endif
    for (int i = 0; i < EXIT_STEPS; i++) {
        float d = mapScene3D(p, p4);
        float stepD = max(abs(d) * 0.75, 0.04);
        t += stepD;
        p = pStart + rDir * t;
        if (d > 0.012 || t > 1.5) break;
    }
    thickness = clamp(t, 0.025, 1.5);
    float dummyW;
#if QUALITY_TIER == 0
    nExit = normalize(p);
#else
    nExit = calcNormalAndWSlope(p, p4, 0.0, dummyW);
#endif
    return p;
}

vec3 shadeSurface(vec3 pHit, vec3 rd, vec4 p4Hit, float dHit) {
    float wSlope = 0.0;
    vec3 n = calcNormalAndWSlope(pHit, p4Hit, dHit, wSlope);
    float ao = calcSculpturalAO(pHit, n);

    vec3 v = -rd;
    float NdotV = clamp(dot(n, v), 0.002, 1.0);

    // Schlick Fresnel
    float fresnelMetal = 0.86 + 0.14 * pow(1.0 - NdotV, 5.0);
    float fresnelGlass = 0.045 + 0.955 * pow(1.0 - NdotV, 5.0);

    // Thin-film spectral interference coupled to view angle + hidden w-coordinate
    vec3 thinFilm = evalThinFilmIridescence(NdotV, p4Hit.w, wSlope);

    // Crisp Studio Softbox Reflections
    vec3 reflDir = reflect(rd, n);
    vec3 envRefl = sampleStudioHDRI(reflDir);

    // Dual-Lobe GGX Microfacet Specular (razor-sharp coat + broad iridescent metallic lobe)
    vec3 keyDir = normalize(vec3(0.55, 0.72, 0.42));
    vec3 rimDir = normalize(vec3(-0.78, 0.30, -0.55));
    vec3 hKey = normalize(keyDir + v);
    vec3 hRim = normalize(rimDir + v);

    float NdotLKey = max(dot(n, keyDir), 0.0);
    float NdotLRim = max(dot(n, rimDir), 0.0);
    float NdotHKey = max(dot(n, hKey), 0.0);
    float NdotHRim = max(dot(n, hRim), 0.0);

    float ggxCoatKey = min(distributionGGX(NdotHKey, 0.042), 28.0) * NdotLKey;
    float ggxSheenKey = distributionGGX(NdotHKey, 0.17) * NdotLKey;
    float ggxCoatRim = min(distributionGGX(NdotHRim, 0.055), 22.0) * NdotLRim;

    // 1. High-Contrast Sculptural Liquid Mercury
    vec3 diffuseCrevice = vec3(0.035, 0.045, 0.062) * (0.35 + 0.65 * NdotLKey) * thinFilm;
    vec3 mercuryCol = diffuseCrevice * ao
                    + envRefl * thinFilm * fresnelMetal * mix(0.28, 1.0, ao)
                    + vec3(1.15, 1.05, 0.94) * (ggxCoatKey * 0.22 + ggxSheenKey * 0.55 * thinFilm) * ao
                    + vec3(0.48, 0.92, 1.18) * (ggxCoatRim * 0.20) * ao;

    // Crisp grazing silhouette rim accent where geometry slices steeply into 4th dimension w
    float wRim = pow(1.0 - NdotV, 3.2) * (0.35 + 0.65 * abs(wSlope));
    mercuryCol += thinFilm * wRim * 0.42 * ao;

    if (u_glassMix <= 0.005) {
        return mercuryCol;
    }

    // 2. Chromatic Dispersion Dichroic Crystal Glass
    vec3 glassCol = vec3(0.0);
    const float iorG = 1.52;
    vec3 refrGDir = refract(rd, n, 1.0 / iorG);
    if (dot(refrGDir, refrGDir) < 1e-4) {
        refrGDir = reflDir;
    }

#if GLASS_MODE == 0
    float thick = 0.0;
    vec3 nExit;
    traceGlassExit(pHit - n * 0.012, refrGDir, n, thick, nExit);
    vec3 exitDir = refract(refrGDir, -nExit, iorG);
    if (dot(exitDir, exitDir) < 1e-4) exitDir = reflect(refrGDir, -nExit);
    vec3 envTrans = sampleStudioHDRI(exitDir);
    vec3 dispTint = mix(vec3(1.12, 0.96, 0.84), vec3(0.74, 0.98, 1.24), pow(1.0 - NdotV, 1.5));
    vec3 absorb = exp(-vec3(0.45, 0.18, 0.09) * thick * 1.5);
    glassCol = envTrans * dispTint * absorb * (1.0 - fresnelGlass) + envRefl * thinFilm * (fresnelGlass + 0.10);
#elif GLASS_MODE == 1
    float thick = 0.0;
    vec3 nExit;
    traceGlassExit(pHit - n * 0.012, refrGDir, n, thick, nExit);
    vec3 exitG = refract(refrGDir, -nExit, iorG);
    if (dot(exitG, exitG) < 1e-4) exitG = reflect(refrGDir, -nExit);
    vec3 tangent = normalize(cross(nExit, vec3(0.31, 0.89, 0.33)));
    float spread = 0.065 * (1.0 + thick);
    vec3 colR = sampleStudioHDRI(normalize(exitG - tangent * spread));
    vec3 colG = sampleStudioHDRI(exitG);
    vec3 colB = sampleStudioHDRI(normalize(exitG + tangent * spread));
    vec3 absorb = exp(-vec3(0.42, 0.16, 0.08) * thick * 1.45);
    glassCol = vec3(colR.r, colG.g, colB.b) * absorb * (1.0 - fresnelGlass)
             + envRefl * thinFilm * (fresnelGlass + 0.14);
#else
    vec3 rInR = refract(rd, n, 1.0 / 1.46);
    vec3 rInG = refrGDir;
    vec3 rInB = refract(rd, n, 1.0 / 1.59);
    if (dot(rInR, rInR) < 1e-4) rInR = reflDir;
    if (dot(rInB, rInB) < 1e-4) rInB = reflDir;

    float avgThick = 0.0;
    vec3 nExitG;
    vec3 pStart = pHit - n * 0.012;
    vec3 pExitG = traceGlassExit(pStart, rInG, n, avgThick, nExitG);

    vec4 dummyP4;
    float dDiffR = mapScene3D(pStart + rInR * avgThick, dummyP4);
    float dDiffB = mapScene3D(pStart + rInB * avgThick, dummyP4);
    vec3 dispAxis = normalize(rInB - rInR + vec3(1e-4));
    vec3 nExitR = normalize(nExitG + dispAxis * clamp(dDiffR * 1.9, -0.30, 0.30));
    vec3 nExitB = normalize(nExitG - dispAxis * clamp(dDiffB * 1.9, -0.30, 0.30));

    vec3 rOutR = refract(rInR, -nExitR, 1.46);
    vec3 rOutG = refract(rInG, -nExitG, 1.52);
    vec3 rOutB = refract(rInB, -nExitB, 1.59);
    if (dot(rOutR, rOutR) < 1e-4) rOutR = reflect(rInR, -nExitR);
    if (dot(rOutG, rOutG) < 1e-4) rOutG = reflect(rInG, -nExitG);
    if (dot(rOutB, rOutB) < 1e-4) rOutB = reflect(rInB, -nExitB);

#if GLASS_MODE >= 3
    vec3 rBounceIn = reflect(rInG, -nExitG);
    float thick2 = 0.0;
    vec3 nExit2;
    traceGlassExit(pExitG + nExitG * 0.012, rBounceIn, -nExitG, thick2, nExit2);
    vec3 rBounceOut = refract(rBounceIn, -nExit2, 1.52);
    if (dot(rBounceOut, rBounceOut) < 1e-4) rBounceOut = reflect(rBounceIn, -nExit2);
    vec3 bounceEnv = sampleStudioHDRI(rBounceOut) * exp(-vec3(0.40, 0.15, 0.08) * (avgThick + thick2));
#endif

    vec3 transRGB = vec3(
        sampleStudioHDRI(rOutR).r,
        sampleStudioHDRI(rOutG).g,
        sampleStudioHDRI(rOutB).b
    );
    vec3 absorb = exp(-vec3(0.40, 0.15, 0.08) * avgThick * 1.45);
    glassCol = transRGB * absorb * (1.0 - fresnelGlass) * mix(0.45, 1.0, ao)
             + envRefl * thinFilm * (fresnelGlass + 0.16);
#if GLASS_MODE >= 3
    glassCol += bounceEnv * 0.26;
#endif
#endif

    glassCol += vec3(1.2, 1.1, 0.98) * (ggxCoatKey * 0.30) + vec3(0.55, 0.95, 1.2) * (ggxCoatRim * 0.24);
    return mix(mercuryCol, glassCol, u_glassMix);
}

void main() {
    vec2 uvFull = u_tileOffset + v_uv * u_tileScale;
    vec2 jitterUV = u_jitter / max(u_fullRes, vec2(1.0));
    vec2 ndc = (uvFull + jitterUV) * 2.0 - 1.0;
    float aspect = u_fullRes.x / max(u_fullRes.y, 1.0);

    vec3 ro = u_camPos;
    vec3 rd = normalize(
        u_camForward
        + ndc.x * aspect * u_fovTan * u_camRight
        + ndc.y * u_fovTan * u_camUp
    );

    // Clean deep-obsidian backdrop so silhouettes pop with razor-sharp contrast
    vec3 bgCol = sampleStudioBackdrop(rd);

    float tNear = 0.0;
    float tFar = 0.0;
    bool hitBounds = intersectBoundingSphere(ro, rd, u_boundRadius, tNear, tFar);

    vec3 col = bgCol;
    float glowIntegral = 0.0;
    float tHit = tFar;
    bool hitSurface = false;
    vec4 p4Hit = vec4(0.0);
    float dHit = 0.0;

    if (hitBounds) {
        float t = tNear;
        for (int i = 0; i < MAX_STEPS; i++) {
            vec3 p3 = ro + rd * t;
            vec4 p4;
            float d4 = mapScene3D(p3, p4);
            float d3 = conservativeStep3D(p3, d4);

            // Sub-pixel cone hit threshold for crisp silhouettes
            float hitEps = max(0.00045, 0.00036 * t);
            if (d4 < hitEps) {
                // Half-step refinement onto exact zero-isosurface
                t += d3 * 0.45 * sign(d4);
                p3 = ro + rd * t;
                dHit = mapScene3D(p3, p4Hit);
                hitSurface = true;
                tHit = t;
                break;
            }

            float stepLen = max(d3 * u_stepRelax, 0.0018);
            // Tightly focused near-surface volumetric caustic aura (never washes out dark sky!)
            glowIntegral += stepLen * exp(-max(d3, 0.0) * 14.5);

            t += stepLen;
            if (t > tFar) break;
        }

        if (hitSurface) {
            vec3 pHit = ro + rd * tHit;
            col = shadeSurface(pHit, rd, p4Hit, dHit);
        }

        // Focused volumetric rim scattering (adds luminous 4D depth without milky contrast loss)
        if (u_volDensity > 0.005) {
            vec3 keyDir = normalize(vec3(0.55, 0.72, 0.42));
            vec3 rimDir = normalize(vec3(-0.78, 0.30, -0.55));
            float hgKey = phaseHG(dot(rd, keyDir), 0.68);
            float hgRim = phaseHG(dot(rd, rimDir), 0.60);
            vec3 auraTint = mix(vec3(0.28, 0.78, 1.02), vec3(1.05, 0.76, 0.42), clamp(hgKey * 1.4, 0.0, 1.0));

            // Suppress aura on solid interior hits so surface blacks/chrome stay crisp; emphasize silhouette halo!
            float haloMask = hitSurface ? 0.32 : 1.0;
            vec3 volScatter = auraTint * glowIntegral * u_volDensity * haloMask * (0.28 + 0.48 * (hgKey + hgRim));

#if VOL_SAMPLES > 0
            float marchSpan = min(max(tHit - tNear, 0.0), 3.2);
            if (marchSpan > 0.02 && !hitSurface) {
                float noise = interleavedGradientNoise(gl_FragCoord.xy, u_time * 60.0);
                float dt = marchSpan / float(VOL_SAMPLES);
                vec3 mediaAccum = vec3(0.0);
                for (int s = 0; s < VOL_SAMPLES; s++) {
                    float ts = tNear + (float(s) + noise) * dt;
                    vec3 ps = ro + rd * ts;
                    vec4 p4s;
                    float ds = abs(mapScene3D(ps, p4s));
                    float density = exp(-ds * 11.0);
                    vec3 irid = evalThinFilmIridescence(0.65, p4s.w, 0.2);
                    mediaAccum += density * dt * irid * (hgKey * vec3(1.05, 0.92, 0.78) + hgRim * vec3(0.42, 0.85, 1.08));
                }
                volScatter += mediaAccum * u_volDensity * 0.95;
            }
#endif
            col += volScatter;
        }
    }

    col = clamp(col, vec3(0.0), vec3(16.0));

#if LDR_FALLBACK == 1
    vec3 encoded = col / (1.0 + col);
    if (u_accumMix > 0.001) {
        vec3 prev = texture(u_prevAccum, v_uv).rgb;
        encoded = mix(prev, encoded, u_accumMix);
    }
    fragColor = vec4(encoded, 1.0);
#else
    if (u_accumMix > 0.001) {
        vec3 prev = texture(u_prevAccum, v_uv).rgb;
        col = mix(prev, col, u_accumMix);
    }
    fragColor = vec4(col, 1.0);
#endif
}
