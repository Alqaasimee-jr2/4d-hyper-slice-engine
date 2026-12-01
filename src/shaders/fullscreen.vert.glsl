#version 300 es
precision highp float;
precision highp int;

out vec2 v_uv;

void main() {
    // Fullscreen oversized triangle (zero internal diagonal seam on mobile tile GPUs)
    vec2 pos = vec2(
        (gl_VertexID == 1) ? 3.0 : -1.0,
        (gl_VertexID == 2) ? 3.0 : -1.0
    );
    v_uv = 0.5 * pos + 0.5;
    gl_Position = vec4(pos, 0.0, 1.0);
}
