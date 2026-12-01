// ============================================================================
// WebGL2 Hardware Capability Inspection, HDR Fallback Check & Tier Calibration
// ============================================================================

import type { TierId } from './QualityTiers';

export interface GPUCapabilities {
  vendor: string;
  renderer: string;
  hasColorBufferFloat: boolean;
  hasColorBufferHalfFloat: boolean;
  hasFloatLinear: boolean;
  hasParallelCompile: boolean;
  hasLoseContext: boolean;
  useHDRHalfFloat: boolean; // true = RGBA16F, false = RGBA8 Reinhard fallback
  activeFallbacks: string[];
  heuristicTier: TierId;
  heuristicReason: string;
}

export function detectGPUCapabilities(gl: WebGL2RenderingContext): GPUCapabilities {
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const vendor = dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || 'Unknown') : String(gl.getParameter(gl.VENDOR) || 'Unknown');
  const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || 'Unknown') : String(gl.getParameter(gl.RENDERER) || 'Unknown');

  const extFloat = gl.getExtension('EXT_color_buffer_float');
  const extHalfFloat = gl.getExtension('EXT_color_buffer_half_float');
  const extLinear = gl.getExtension('OES_texture_float_linear');
  const extParallel = gl.getExtension('KHR_parallel_shader_compile');
  const extLose = gl.getExtension('WEBGL_lose_context');

  // Verify real RGBA16F framebuffer completeness + linear filtering on this driver
  let canRenderHalfFloat = false;
  if (extFloat || extHalfFloat) {
    const testTex = gl.createTexture();
    const testFbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, testTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 16, 16, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, testFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, testTex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    const err = gl.getError();
    canRenderHalfFloat = status === gl.FRAMEBUFFER_COMPLETE && err === gl.NO_ERROR;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.deleteFramebuffer(testFbo);
    gl.deleteTexture(testTex);
  }

  const activeFallbacks: string[] = [];
  if (!canRenderHalfFloat) {
    activeFallbacks.push('RGBA8-Reinhard-HDR');
  }
  if (!extParallel) {
    activeFallbacks.push('Sync-Shader-Link');
  }

  // Classify renderer string conservatively (uncertain or Mali-G57 -> Baseline Tier 0)
  const rLower = renderer.toLowerCase();
  let heuristicTier: TierId = 0;
  let heuristicReason = 'Conservative default (unrecognized GPU -> Baseline)';

  if (
    rLower.includes('mali-g57') ||
    rLower.includes('mali-g52') ||
    rLower.includes('mali-g68') ||
    rLower.includes('helio') ||
    rLower.includes('powervr') ||
    rLower.includes('adreno (tm) 61') ||
    rLower.includes('adreno (tm) 62') ||
    rLower.includes('swiftshader') ||
    rLower.includes('llvmpipe') ||
    rLower.includes('basic render')
  ) {
    heuristicTier = 0;
    heuristicReason = rLower.includes('mali-g57')
      ? 'Matched Redmi Pad 2 target GPU (Mali-G57)'
      : 'Matched entry/mobile/software GPU -> Baseline';
  } else if (
    rLower.includes('nvidia') ||
    rLower.includes('geforce') ||
    rLower.includes('rtx') ||
    rLower.includes('radeon') ||
    rLower.includes('apple m') ||
    rLower.includes('arc(tm)')
  ) {
    heuristicTier = 2;
    heuristicReason = 'Desktop / Apple M-series GPU -> High (1080p)';
  } else if (
    rLower.includes('apple gpu') ||
    rLower.includes('intel') ||
    rLower.includes('iris') ||
    rLower.includes('uhd graphics') ||
    rLower.includes('adreno (tm) 7') ||
    rLower.includes('adreno (tm) 65') ||
    rLower.includes('adreno (tm) 66') ||
    rLower.includes('mali-g7') ||
    rLower.includes('immortalis') ||
    rLower.includes('amd')
  ) {
    heuristicTier = 1;
    heuristicReason = 'Mid-to-high integrated/mobile GPU -> Balanced (720p-900p)';
  }

  const caps: GPUCapabilities = {
    vendor,
    renderer,
    hasColorBufferFloat: Boolean(extFloat),
    hasColorBufferHalfFloat: Boolean(extHalfFloat),
    hasFloatLinear: Boolean(extLinear),
    hasParallelCompile: Boolean(extParallel),
    hasLoseContext: Boolean(extLose),
    useHDRHalfFloat: canRenderHalfFloat,
    activeFallbacks,
    heuristicTier,
    heuristicReason,
  };

  console.info('[4D Hyper-Slice Engine] Hardware Telemetry:', {
    vendor: caps.vendor,
    renderer: caps.renderer,
    screenCss: `${window.innerWidth}x${window.innerHeight}`,
    dpr: window.devicePixelRatio,
    physicalApprox: `${Math.round(window.innerWidth * window.devicePixelRatio)}x${Math.round(window.innerHeight * window.devicePixelRatio)}`,
    rgba16f: caps.useHDRHalfFloat,
    parallelCompile: caps.hasParallelCompile,
    heuristicTier: caps.heuristicTier,
    reason: caps.heuristicReason,
  });

  return caps;
}
