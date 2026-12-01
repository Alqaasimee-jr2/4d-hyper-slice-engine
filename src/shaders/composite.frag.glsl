// ============================================================================
// Pass 3: Crisp Single-Pass Composite Shader
// - Edge-aware Contrast-Adaptive Sharpening (CAS) without silhouette fringing
// - HDR Bloom Composite + ACES Filmic Tone Mapping + Sub-LSB Dither
// ============================================================================

in vec2 v_uv;
layout(location = 0) out vec4 fragColor;

uniform sampler2D u_sceneTex;
uniform sampler2D u_bloomTex;
uniform vec2 u_sceneTexel;
uniform float u_bloomStrength;
uniform float u_sharpenStrength;

vec3 decodeHDR(vec3 raw) {
#if LDR_FALLBACK == 1
    return raw / max(vec3(1.0) - min(raw, vec3(0.94)), vec3(0.06));
#else
    return raw;
#endif
}

vec3 acesFilmic(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
    vec2 uv = v_uv;
    vec2 ts = u_sceneTexel;

    // 5-tap cross fetch for clean Contrast-Adaptive Sharpening (CAS)
    vec3 c = decodeHDR(texture(u_sceneTex, uv).rgb);
    vec3 n = decodeHDR(texture(u_sceneTex, uv + vec2(0.0,  ts.y)).rgb);
    vec3 s = decodeHDR(texture(u_sceneTex, uv + vec2(0.0, -ts.y)).rgb);
    vec3 e = decodeHDR(texture(u_sceneTex, uv + vec2( ts.x, 0.0)).rgb);
    vec3 w = decodeHDR(texture(u_sceneTex, uv + vec2(-ts.x, 0.0)).rgb);

    vec3 minRGB = min(c, min(min(n, s), min(e, w)));
    vec3 maxRGB = max(c, max(max(n, s), max(e, w)));
    vec3 amp = clamp(min(minRGB, 2.0 - min(maxRGB, vec3(1.99))) / max(maxRGB, vec3(1e-4)), 0.0, 1.0);
    vec3 weight = -sqrt(amp) * mix(0.06, 0.15, clamp(u_sharpenStrength, 0.0, 1.0));
    vec3 sharpened = max((c + (n + s + e + w) * weight) / (1.0 + 4.0 * weight), vec3(0.0));

    vec3 bloom = decodeHDR(texture(u_bloomTex, uv).rgb);
    vec3 hdr = sharpened + bloom * u_bloomStrength;

    // Subtle studio edge vignette
    vec2 fromCenter = uv - 0.5;
    hdr *= (1.0 - 0.22 * dot(fromCenter, fromCenter));

    vec3 ldr = acesFilmic(hdr * 1.04);
    vec3 srgb = pow(ldr, vec3(1.0 / 2.2));

    float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
    srgb += dither / 255.0;

    fragColor = vec4(clamp(srgb, 0.0, 1.0), 1.0);
}
