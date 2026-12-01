// ============================================================================
// Pass 2: Multi-Tier HDR Bloom Shader
// Supports Threshold + Downsample (Dual-Kawase / Separable Blur) + Upsample
// ============================================================================

in vec2 v_uv;
layout(location = 0) out vec4 fragColor;

uniform sampler2D u_tex;
uniform vec2 u_texelSize;
uniform int u_stage;        // 0 = Bright-pass downsample, 1 = Kawase/Separable blur-down, 2 = Kawase upsample
uniform float u_threshold;

vec3 decodeInput(vec3 raw) {
#if LDR_FALLBACK == 1
    // Decode reversible Reinhard compression c = e / (1 - e)
    return raw / max(vec3(1.0) - min(raw, vec3(0.94)), vec3(0.06));
#else
    return raw;
#endif
}

vec3 encodeOutput(vec3 hdr) {
#if LDR_FALLBACK == 1
    return hdr / (1.0 + hdr);
#else
    return hdr;
#endif
}

vec3 extractBright(vec3 c) {
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float soft = clamp((lum - u_threshold + 0.35) / 0.70, 0.0, 1.0);
    float contrib = max(lum - u_threshold, 0.0) + soft * soft * 0.25;
    return c * (contrib / max(lum, 1e-4));
}

void main() {
    vec2 ts = u_texelSize;
    vec3 res = vec3(0.0);

    if (u_stage == 0) {
        // 5-tap Dual-Kawase downsample + HDR threshold
        vec3 c0 = decodeInput(texture(u_tex, v_uv).rgb);
        vec3 c1 = decodeInput(texture(u_tex, v_uv + vec2(-1.0, -1.0) * ts).rgb);
        vec3 c2 = decodeInput(texture(u_tex, v_uv + vec2( 1.0, -1.0) * ts).rgb);
        vec3 c3 = decodeInput(texture(u_tex, v_uv + vec2(-1.0,  1.0) * ts).rgb);
        vec3 c4 = decodeInput(texture(u_tex, v_uv + vec2( 1.0,  1.0) * ts).rgb);
        res = extractBright(c0) * 0.5 + (extractBright(c1) + extractBright(c2) + extractBright(c3) + extractBright(c4)) * 0.125;
    } else if (u_stage == 1) {
#if QUALITY_TIER == 0
        // Baseline (Redmi Pad 2): Quarter-res single separable/tent blur pass
        vec3 c0 = decodeInput(texture(u_tex, v_uv).rgb) * 0.36;
        vec3 c1 = decodeInput(texture(u_tex, v_uv + vec2(1.5, 0.5) * ts).rgb) * 0.16;
        vec3 c2 = decodeInput(texture(u_tex, v_uv - vec2(1.5, 0.5) * ts).rgb) * 0.16;
        vec3 c3 = decodeInput(texture(u_tex, v_uv + vec2(-0.5, 1.5) * ts).rgb) * 0.16;
        vec3 c4 = decodeInput(texture(u_tex, v_uv - vec2(-0.5, 1.5) * ts).rgb) * 0.16;
        res = c0 + c1 + c2 + c3 + c4;
#else
        // Dual-Kawase downsample step
        vec3 c0 = decodeInput(texture(u_tex, v_uv).rgb) * 0.5;
        vec3 c1 = decodeInput(texture(u_tex, v_uv + vec2(-1.0, -1.0) * ts).rgb) * 0.125;
        vec3 c2 = decodeInput(texture(u_tex, v_uv + vec2( 1.0, -1.0) * ts).rgb) * 0.125;
        vec3 c3 = decodeInput(texture(u_tex, v_uv + vec2(-1.0,  1.0) * ts).rgb) * 0.125;
        vec3 c4 = decodeInput(texture(u_tex, v_uv + vec2( 1.0,  1.0) * ts).rgb) * 0.125;
        res = c0 + c1 + c2 + c3 + c4;
#endif
    } else {
        // 8-tap Dual-Kawase tent upsample
        res += decodeInput(texture(u_tex, v_uv + vec2(-2.0,  0.0) * ts).rgb) * (1.0 / 12.0);
        res += decodeInput(texture(u_tex, v_uv + vec2( 2.0,  0.0) * ts).rgb) * (1.0 / 12.0);
        res += decodeInput(texture(u_tex, v_uv + vec2( 0.0, -2.0) * ts).rgb) * (1.0 / 12.0);
        res += decodeInput(texture(u_tex, v_uv + vec2( 0.0,  2.0) * ts).rgb) * (1.0 / 12.0);
        res += decodeInput(texture(u_tex, v_uv + vec2(-1.0, -1.0) * ts).rgb) * (2.0 / 12.0);
        res += decodeInput(texture(u_tex, v_uv + vec2( 1.0, -1.0) * ts).rgb) * (2.0 / 12.0);
        res += decodeInput(texture(u_tex, v_uv + vec2(-1.0,  1.0) * ts).rgb) * (2.0 / 12.0);
        res += decodeInput(texture(u_tex, v_uv + vec2( 1.0,  1.0) * ts).rgb) * (2.0 / 12.0);
    }

    fragColor = vec4(encodeOutput(res), 1.0);
}
