// ============================================================================
// Asynchronous Tier-Variant GLSL Compiler (KHR_parallel_shader_compile)
// Compiles ONLY the active tier's #define variant at startup; compiles other
// tiers lazily in the background on tier switch without stalling the UI thread.
// ============================================================================

import fullscreenVert from '../shaders/fullscreen.vert.glsl?raw';
import math4dGlsl from '../shaders/math4d.glsl?raw';
import sdf4dGlsl from '../shaders/sdf4d.glsl?raw';
import opticsGlsl from '../shaders/optics.glsl?raw';
import raymarchFrag from '../shaders/raymarch.frag.glsl?raw';
import bloomFrag from '../shaders/bloom.frag.glsl?raw';
import compositeFrag from '../shaders/composite.frag.glsl?raw';

import { TIER_SPECS, type TierId } from './QualityTiers';

const COMPLETION_STATUS_KHR = 0x91b1;

export interface CompiledProgram {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

export interface TierShaderBundle {
  tier: TierId;
  raymarch: CompiledProgram;
  bloom: CompiledProgram;
  composite: CompiledProgram;
  compileMs: number;
}

const RAYMARCH_UNIFORMS = [
  'u_rot4D',
  'u_wSlice',
  'u_projMode',
  'u_weights',
  'u_viscosity',
  'u_hollow',
  'u_juliaC',
  'u_glassMix',
  'u_filmThickness',
  'u_wIridescence',
  'u_volDensity',
  'u_time',
  'u_resolution',
  'u_fullRes',
  'u_tileOffset',
  'u_tileScale',
  'u_jitter',
  'u_stepRelax',
  'u_boundRadius',
  'u_camPos',
  'u_camRight',
  'u_camUp',
  'u_camForward',
  'u_fovTan',
  'u_prevAccum',
  'u_accumMix',
] as const;

const BLOOM_UNIFORMS = ['u_tex', 'u_texelSize', 'u_stage', 'u_threshold'] as const;

const COMPOSITE_UNIFORMS = [
  'u_sceneTex',
  'u_bloomTex',
  'u_sceneTexel',
  'u_bloomStrength',
  'u_sharpenStrength',
] as const;

function buildHeaderDefines(tier: TierId, useHDRHalfFloat: boolean): string {
  const spec = TIER_SPECS[tier];
  return `#version 300 es
precision highp float;
precision highp int;

#define QUALITY_TIER ${tier}
#define MAX_STEPS ${spec.maxSteps}
#define JULIA_ITER ${spec.juliaIter}
#define VOL_SAMPLES ${spec.volSamples}
#define GLASS_MODE ${spec.glassMode}
#define LDR_FALLBACK ${useHDRHalfFloat ? 0 : 1}
`;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function startProgramLink(
  gl: WebGL2RenderingContext,
  vertSrc: string,
  fragSrc: string
): { prog: WebGLProgram; vs: WebGLShader; fs: WebGLShader } {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  const prog = gl.createProgram();
  if (!vs || !fs || !prog) {
    throw new Error('Failed to allocate WebGL2 shader objects');
  }
  gl.shaderSource(vs, vertSrc);
  gl.compileShader(vs);
  gl.shaderSource(fs, fragSrc);
  gl.compileShader(fs);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  return { prog, vs, fs };
}

function finalizeProgram(
  gl: WebGL2RenderingContext,
  handle: { prog: WebGLProgram; vs: WebGLShader; fs: WebGLShader },
  uniformNames: readonly string[],
  label: string
): CompiledProgram {
  const { prog, vs, fs } = handle;
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const pLog = gl.getProgramInfoLog(prog) || '';
    const vLog = gl.getShaderInfoLog(vs) || '';
    const fLog = gl.getShaderInfoLog(fs) || '';
    gl.deleteProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error(`Shader link failed [${label}]: ${pLog}\nVS: ${vLog}\nFS: ${fLog}`);
  }
  gl.detachShader(prog, vs);
  gl.detachShader(prog, fs);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  for (const name of uniformNames) {
    uniforms[name] = gl.getUniformLocation(prog, name);
  }
  return { program: prog, uniforms };
}

export async function compileTierBundleAsync(
  gl: WebGL2RenderingContext,
  tier: TierId,
  useHDRHalfFloat: boolean,
  hasParallelCompile: boolean
): Promise<TierShaderBundle> {
  const t0 = performance.now();
  const header = buildHeaderDefines(tier, useHDRHalfFloat);

  const raySrc = `${header}\n${math4dGlsl}\n${sdf4dGlsl}\n${opticsGlsl}\n${raymarchFrag}`;
  const bloomSrc = `${header}\n${bloomFrag}`;
  const compSrc = `${header}\n${compositeFrag}`;

  // Kick off all three links simultaneously before querying status
  const hRay = startProgramLink(gl, fullscreenVert, raySrc);
  const hBloom = startProgramLink(gl, fullscreenVert, bloomSrc);
  const hComp = startProgramLink(gl, fullscreenVert, compSrc);

  if (hasParallelCompile) {
    // Poll non-blockingly across animation frames until driver signals completion
    let guard = 0;
    while (guard < 300) {
      if (gl.isContextLost()) {
        throw new Error('WebGL context lost during async shader compile');
      }
      const doneRay = Boolean(gl.getProgramParameter(hRay.prog, COMPLETION_STATUS_KHR));
      const doneBloom = Boolean(gl.getProgramParameter(hBloom.prog, COMPLETION_STATUS_KHR));
      const doneComp = Boolean(gl.getProgramParameter(hComp.prog, COMPLETION_STATUS_KHR));
      if (doneRay && doneBloom && doneComp) break;
      guard++;
      await nextFrame();
    }
  } else {
    // Yield one frame so loading indicator paints cleanly before driver link check
    await nextFrame();
  }

  const raymarch = finalizeProgram(gl, hRay, RAYMARCH_UNIFORMS, `raymarch-T${tier}`);
  const bloom = finalizeProgram(gl, hBloom, BLOOM_UNIFORMS, `bloom-T${tier}`);
  const composite = finalizeProgram(gl, hComp, COMPOSITE_UNIFORMS, `composite-T${tier}`);

  return {
    tier,
    raymarch,
    bloom,
    composite,
    compileMs: Number((performance.now() - t0).toFixed(1)),
  };
}

export function disposeTierBundle(gl: WebGL2RenderingContext, bundle: TierShaderBundle): void {
  gl.deleteProgram(bundle.raymarch.program);
  gl.deleteProgram(bundle.bloom.program);
  gl.deleteProgram(bundle.composite.program);
}
