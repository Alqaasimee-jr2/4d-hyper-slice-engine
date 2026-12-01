// ============================================================================
// High-Definition Optical Material Model:
// - Crisp Architectural Studio Softbox & Chrome Horizon HDRI (high-contrast reflections)
// - Dual-Lobe GGX Microfacet Specular + Airy Thin-Film Spectral Interference
// - Localized Volumetric Caustic Aura (zero milky contrast washout)
// ============================================================================

uniform float u_glassMix;       // 0.0 = Liquid Mercury, 1.0 = Dichroic Dispersion Glass
uniform float u_filmThickness;  // Base thin-film nm scale (e.g. 380nm - 720nm)
uniform float u_wIridescence;   // Strength of 4th-dimension w-coupling into thin-film phase
uniform float u_volDensity;     // Volumetric scattering / SDF aura intensity
uniform float u_time;

const float PI = 3.14159265359;

// Airy thin-film interference reflectance (RGB wavelengths: 650nm, 532nm, 460nm)
vec3 evalThinFilmIridescence(float cosTheta, float wCoord, float wSlope) {
    const float nFilm = 1.50;
    float sinTheta2 = max(0.0, 1.0 - cosTheta * cosTheta) / (nFilm * nFilm);
    float cosThetaT = sqrt(max(0.05, 1.0 - sinTheta2));

    float dNm = u_filmThickness * (1.0 + u_wIridescence * (0.58 * wCoord + 0.38 * wSlope));
    float opd = 2.0 * nFilm * dNm * cosThetaT;

    vec3 invLambda = vec3(1.0 / 650.0, 1.0 / 532.0, 1.0 / 460.0);
    vec3 phase = 2.0 * PI * opd * invLambda + vec3(0.0, 0.18, 0.36);
    vec3 spectral = 0.5 + 0.5 * cos(phase);

    // Preserve bright chrome core while saturating grazing interference fringes
    float fringeWeight = clamp(u_wIridescence * 0.78 + 0.22 * (1.0 - cosTheta), 0.0, 1.0);
    return mix(vec3(0.92, 0.95, 0.99), spectral * vec3(1.18, 1.08, 1.02), fringeWeight);
}

// Crisp Rectangular Softbox Panel helper for razor-sharp specular curvature lines
float softboxPanel(vec3 dir, vec3 centerDir, vec3 axisU, float halfW, float halfH, float edgeFeather) {
    vec3 fwd = normalize(centerDir);
    float facing = dot(dir, fwd);
    if (facing <= 0.0) return 0.0;
    vec3 right = normalize(cross(fwd, axisU));
    vec3 up = cross(right, fwd);
    vec2 uv = vec2(dot(dir, right), dot(dir, up)) / max(facing, 0.15);
    vec2 box = abs(uv) - vec2(halfW, halfH);
    float d = max(box.x, box.y);
    return (1.0 - smoothstep(-edgeFeather, edgeFeather, d)) * smoothstep(0.0, 0.35, facing);
}

// High-Contrast Optical Studio HDRI:
// Clean obsidian backdrop for maximum silhouette definition, paired with crisp
// geometric studio softboxes & automotive horizon bands for surface reflections.
vec3 sampleStudioBackdrop(vec3 rd) {
    vec3 dir = normalize(rd);
    float radial = clamp(1.0 - length(dir.xy) * 0.55, 0.0, 1.0);
    vec3 deepObsidian = mix(vec3(0.005, 0.007, 0.011), vec3(0.016, 0.022, 0.032), radial * radial);
    return deepObsidian;
}

vec3 sampleStudioHDRI(vec3 rd) {
    vec3 dir = normalize(rd);

    // Rich dark studio floor vs upper dome separation (automotive chrome horizon line!)
    float horizon = smoothstep(-0.04, 0.03, dir.y);
    vec3 dome = mix(vec3(0.015, 0.020, 0.028), vec3(0.065, 0.085, 0.115), horizon);

    // Sharp specular horizon strip that traces 4D Gaussian curvature cleanly
    float horizonLine = exp(-abs(dir.y - 0.02) * 42.0) * (0.55 + 0.45 * smoothstep(-0.6, 0.8, dir.x));
    dome += vec3(0.95, 1.02, 1.12) * horizonLine * 1.35;

    // Key Rectangular Studio Softbox (upper right-front, warm tungsten-white)
    float keyPanel = softboxPanel(dir, vec3(0.55, 0.72, 0.42), vec3(0.0, 1.0, 0.0), 0.36, 0.18, 0.035);
    dome += vec3(1.35, 1.24, 1.10) * keyPanel * 3.6;

    // Rim Strip Lightbox (left-back, crisp ice-cyan)
    float rimPanel = softboxPanel(dir, vec3(-0.78, 0.30, -0.55), vec3(0.0, 1.0, 0.0), 0.14, 0.52, 0.030);
    dome += vec3(0.52, 0.96, 1.25) * rimPanel * 3.2;

    // Overhead Specular Hair-Light Bar (reveals top bevels & Villarceau ribs)
    float topBar = softboxPanel(dir, vec3(-0.10, 0.96, 0.25), vec3(1.0, 0.0, 0.0), 0.55, 0.09, 0.025);
    dome += vec3(1.10, 1.15, 1.22) * topBar * 2.5;

    // Subtle warm copper floor bounce
    float underBounce = pow(max(dot(dir, normalize(vec3(0.20, -0.88, 0.42))), 0.0), 6.0);
    dome += vec3(0.82, 0.48, 0.26) * underBounce * 0.38;

    return dome;
}

// Trowbridge-Reitz GGX normal distribution function for razor-sharp microfacet highlights
float distributionGGX(float NdotH, float roughness) {
    float a = roughness * roughness;
    float a2 = a * a;
    float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
    return a2 / max(PI * denom * denom, 1e-5);
}

// Henyey-Greenstein anisotropic phase function
float phaseHG(float cosTheta, float g) {
    float g2 = g * g;
    float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 0.02);
    return (1.0 - g2) / (4.0 * PI * pow(denom, 1.5));
}

// Interleaved gradient noise for jittered volumetric & subpixel sampling
float interleavedGradientNoise(vec2 pixelCoord, float frameSalt) {
    vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
    return fract(magic.z * fract(dot(pixelCoord + frameSalt * vec2(17.0, 31.0), magic.xy)));
}
