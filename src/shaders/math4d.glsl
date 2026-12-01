// ============================================================================
// 4D Euclidean Hyperplane & Inverse Stereographic S3 Embedding Math
// Precomputed SO(4) rotation matrix u_rot4D avoids per-step trig on Mali GPUs.
// ============================================================================

uniform mat4 u_rot4D;
uniform float u_wSlice;
uniform int u_projMode; // 0 = Exact 3D Hyperplane Slice, 1 = Inverse Stereographic S3

const float STEREO_SCALE_3D = 0.72;
const float STEREO_RADIUS_4D = 1.32;

// Maps a 3D ray point p3 into rotated 4D space (x, y, z, w).
vec4 map3DTo4D(vec3 p3) {
    if (u_projMode == 0) {
        return u_rot4D * vec4(p3, u_wSlice);
    } else {
        vec3 q = p3 / STEREO_SCALE_3D;
        float r2 = dot(q, q);
        float invDenom = 1.0 / (r2 + 1.0);
        vec4 s3 = vec4(2.0 * q * invDenom, (r2 - 1.0) * invDenom) * STEREO_RADIUS_4D;
        s3.w += u_wSlice * 0.38;
        return u_rot4D * s3;
    }
}

// Converts a 4D SDF distance bound d4 into a conservative, non-overshooting 3D step.
// In Stereographic S3 mode, uses the rationalized exact chordal-to-Euclidean bound
// instead of the unbounded local Jacobian (r^2 + 1)/2, preventing inversion tearing.
float conservativeStep3D(vec3 p3, float d4) {
    float ad = abs(d4);
    if (u_projMode == 0) {
        return ad;
    }
    vec3 q = p3 / STEREO_SCALE_3D;
    float r2 = dot(q, q);
    float r = sqrt(r2);
    float s = sqrt(r2 + 1.0);
    float dUnit = ad / STEREO_RADIUS_4D;
    float alpha = min(0.5 * dUnit * s, 0.90);
    float deltaQ = (0.5 * dUnit * s * (r2 + 1.0)) / (sqrt(max(r2 + 1.0 - alpha * alpha, 0.05)) + alpha * r);
    return min(STEREO_SCALE_3D * deltaQ, 0.85);
}

// Ray-sphere intersection for bounding-volume early-out
bool intersectBoundingSphere(vec3 ro, vec3 rd, float radius, out float tNear, out float tFar) {
    float b = dot(ro, rd);
    float c = dot(ro, ro) - radius * radius;
    float disc = b * b - c;
    if (disc < 0.0) {
        tNear = 0.0;
        tFar = -1.0;
        return false;
    }
    float h = sqrt(disc);
    tNear = max(0.0, -b - h);
    tFar = -b + h;
    return tFar > 0.0;
}
