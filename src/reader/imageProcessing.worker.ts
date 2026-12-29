import { DISPLAY_FILTER_WIDTH, bsplineWeights, lanczosCropWeights } from './displaySamplingKernel';
import { processPixels } from './imageProcessing';

type ProcessingRequest = {
  id: number;
  bitmap?: ImageBitmap;
  url?: string;
  width?: number;
  height?: number;
  cropX?: number;
  cropY?: number;
  cropWidth?: number;
  cropHeight?: number;
  denoise: number;
  sharpen: number;
  returnBlob?: boolean;
  cache?: boolean;
  cacheKey?: string;
};

const MAX_LANCZOS_TAPS = 384;
const MAX_GPU_SOURCE_EDGE = 8192;

const surface = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : null;
const gl = surface ? surface.getContext('webgl2', {
  alpha: true,
  premultipliedAlpha: true,
  antialias: false,
  depth: false,
  stencil: false,
  preserveDrawingBuffer: false,
}) : null;

type Pipeline = {
  lanczosProgram: WebGLProgram;
  lanczosUniforms: {
    image: WebGLUniformLocation | null;
    weights: WebGLUniformLocation | null;
    srcSize: WebGLUniformLocation | null;
    horizontal: WebGLUniformLocation | null;
  };
  gaussBlurProgram: WebGLProgram;
  gaussBlurUniforms: {
    image: WebGLUniformLocation | null;
    size: WebGLUniformLocation | null;
    horizontal: WebGLUniformLocation | null;
    radius: WebGLUniformLocation | null;
    invTwoSigmaSq: WebGLUniformLocation | null;
    premul: WebGLUniformLocation | null;
  };
  tensorInitProgram: WebGLProgram;
  tensorInitUniforms: {
    sharp: WebGLUniformLocation | null;
    size: WebGLUniformLocation | null;
  };
  toneMaskProgram: WebGLProgram;
  toneMaskUniforms: {
    sharp: WebGLUniformLocation | null;
    smoothTex: WebGLUniformLocation | null;
    guide: WebGLUniformLocation | null;
    joint: WebGLUniformLocation | null;
    tensor: WebGLUniformLocation | null;
    size: WebGLUniformLocation | null;
    aaStrength: WebGLUniformLocation | null;
  };
  jointBilateralProgram: WebGLProgram;
  jointBilateralUniforms: {
    image: WebGLUniformLocation | null;
    guide: WebGLUniformLocation | null;
    size: WebGLUniformLocation | null;
    radius: WebGLUniformLocation | null;
    stride: WebGLUniformLocation | null;
    invTwoSigmaSq: WebGLUniformLocation | null;
    spatialInvTwoSq: WebGLUniformLocation | null;
    barrierThresh: WebGLUniformLocation | null;
    barrierSlope: WebGLUniformLocation | null;
    blend: WebGLUniformLocation | null;
  };
  composeProgram: WebGLProgram;
  composeUniforms: {
    sharp: WebGLUniformLocation | null;
    smoothTex: WebGLUniformLocation | null;
    joint: WebGLUniformLocation | null;
    mask: WebGLUniformLocation | null;
    size: WebGLUniformLocation | null;
    deepStrength: WebGLUniformLocation | null;
    flipY: WebGLUniformLocation | null;
  };
  unsharpProgram: WebGLProgram;
  unsharpUniforms: {
    image: WebGLUniformLocation | null;
    mask: WebGLUniformLocation | null;
    useMask: WebGLUniformLocation | null;
    size: WebGLUniformLocation | null;
    sharp: WebGLUniformLocation | null;
    threshold: WebGLUniformLocation | null;
  };
  fbo: WebGLFramebuffer;
};

let pipeline: Pipeline | null = null;
let maxTextureSize = 0;
let fboVerified = false;

const GPU_SRC_CACHE_TTL_MS = 20_000;
const MAX_CACHED_SRC_PIXELS = 16_000_000;
const MAX_WEIGHT_CACHE = 12;
const MAX_SCRATCH_TEXTURES = 8;
const MAX_SCRATCH_PIXELS = 24_000_000;
type PooledScratch = { tex: WebGLTexture; pixels: number };
let cachedSrcTex: { url: string; tex: WebGLTexture; width: number; height: number; timer: number } | null = null;
const weightCache = new Map<string, WebGLTexture>();
const scratchPool = new Map<string, PooledScratch[]>();
let scratchCount = 0;
let scratchPixels = 0;
let scratchIdleTimer = 0;
type UsedScratch = { key: string; tex: WebGLTexture; pixels: number };

function clearCachedSrcTex() {
  if (!cachedSrcTex) return;
  const entry = cachedSrcTex;
  cachedSrcTex = null;
  if (entry.timer && typeof clearTimeout === 'function') clearTimeout(entry.timer);
  if (gl && !gl.isContextLost()) {
    try { gl.deleteTexture(entry.tex); } catch {}
  }
}

function clearScratchAndWeights() {
  if (scratchIdleTimer && typeof clearTimeout === 'function') {
    clearTimeout(scratchIdleTimer);
    scratchIdleTimer = 0;
  }
  const lost = !gl || gl.isContextLost();
  for (const tex of weightCache.values()) {
    if (!lost) try { gl!.deleteTexture(tex); } catch {}
  }
  weightCache.clear();
  for (const list of scratchPool.values()) {
    for (const entry of list) {
      if (!lost) try { gl!.deleteTexture(entry.tex); } catch {}
    }
  }
  scratchPool.clear();
  scratchCount = 0;
  scratchPixels = 0;
}

function touchGpuScratchTtl() {
  if (scratchIdleTimer && typeof clearTimeout === 'function') clearTimeout(scratchIdleTimer);
  if (typeof setTimeout === 'function') {
    scratchIdleTimer = setTimeout(() => {
      scratchIdleTimer = 0;
      clearCachedSrcTex();
      clearScratchAndWeights();
    }, GPU_SRC_CACHE_TTL_MS) as unknown as number;
  } else {
    scratchIdleTimer = 0;
  }
}

function acquireScratchTexture(width: number, height: number, usedScratch: UsedScratch[]): WebGLTexture | null {
  const key = `${width}x${height}`;
  const pixels = width * height;
  const bucket = scratchPool.get(key);
  let tex: WebGLTexture | null = null;
  if (bucket && bucket.length > 0) {
    const entry = bucket.pop()!;
    tex = entry.tex;
    scratchCount--;
    scratchPixels -= entry.pixels;
    if (bucket.length === 0) scratchPool.delete(key);
  } else {
    tex = createNearestTexture(gl!.RGBA8, width, height, gl!.RGBA, gl!.UNSIGNED_BYTE, null);
  }
  if (tex) usedScratch.push({ key, tex, pixels });
  return tex;
}

function releaseScratchTextures(usedScratch: UsedScratch[], succeeded: boolean, preferredKeys: Set<string>) {
  const lost = !gl || gl.isContextLost();
  if (lost || !succeeded) {
    if (!lost) {
      for (const item of usedScratch) {
        try { gl!.deleteTexture(item.tex); } catch {}
      }
    }
    return;
  }
  const preferred: UsedScratch[] = [];
  const other: UsedScratch[] = [];
  for (const item of usedScratch) {
    if (preferredKeys.has(item.key)) preferred.push(item);
    else other.push(item);
  }
  for (const item of [...preferred, ...other]) {
    if (item.pixels > MAX_SCRATCH_PIXELS) {
      try { gl!.deleteTexture(item.tex); } catch {}
      continue;
    }
    let reject = false;
    while (scratchCount >= MAX_SCRATCH_TEXTURES || scratchPixels + item.pixels > MAX_SCRATCH_PIXELS) {
      if (!preferredKeys.has(item.key)) {
        reject = true;
        break;
      }
      let evicted = false;
      for (const [k, list] of scratchPool) {
        if (preferredKeys.has(k) || list.length === 0) continue;
        const stale = list.pop()!;
        scratchCount--;
        scratchPixels -= stale.pixels;
        if (list.length === 0) scratchPool.delete(k);
        try { gl!.deleteTexture(stale.tex); } catch {}
        evicted = true;
        break;
      }
      if (!evicted) {
        reject = true;
        break;
      }
    }
    if (reject) {
      try { gl!.deleteTexture(item.tex); } catch {}
      continue;
    }
    let bucket = scratchPool.get(item.key);
    if (!bucket) {
      bucket = [];
      scratchPool.set(item.key, bucket);
    }
    bucket.push({ tex: item.tex, pixels: item.pixels });
    scratchCount++;
    scratchPixels += item.pixels;
  }
  touchGpuScratchTtl();
}

function touchCachedSrcTex(entry: { url: string; tex: WebGLTexture; width: number; height: number; timer: number }) {
  if (entry.timer && typeof clearTimeout === 'function') clearTimeout(entry.timer);
  if (typeof setTimeout === 'function') {
    entry.timer = setTimeout(() => {
      if (cachedSrcTex === entry) clearCachedSrcTex();
    }, GPU_SRC_CACHE_TTL_MS) as unknown as number;
  } else {
    entry.timer = 0;
  }
}

function resetPipeline() {
  clearCachedSrcTex();
  clearScratchAndWeights();
  fboVerified = false;
  pipeline = null;
}

function compileShader(type: number, source: string) {
  const shader = gl!.createShader(type)!;
  gl!.shaderSource(shader, source);
  gl!.compileShader(shader);
  if (!gl!.getShaderParameter(shader, gl!.COMPILE_STATUS)) {
    const info = gl!.getShaderInfoLog(shader) || '';
    gl!.deleteShader(shader);
    throw Error(`Image processing shader failed: ${info}`);
  }
  return shader;
}

function linkProgram(vertex: WebGLShader, fragmentSource: string) {
  const fragment = compileShader(gl!.FRAGMENT_SHADER, fragmentSource);
  const created = gl!.createProgram()!;
  gl!.attachShader(created, vertex);
  gl!.attachShader(created, fragment);
  gl!.linkProgram(created);
  gl!.deleteShader(fragment);
  if (!gl!.getProgramParameter(created, gl!.LINK_STATUS)) {
    const info = gl!.getProgramInfoLog(created) || '';
    gl!.deleteProgram(created);
    throw Error(`Image processing program link failed: ${info}`);
  }
  return created;
}

function getPipeline(): Pipeline {
  if (pipeline) return pipeline;
  const vertex = compileShader(gl!.VERTEX_SHADER, `#version 300 es
  void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  }`);
  const programs: WebGLProgram[] = [];
  let fbo: WebGLFramebuffer | null = null;
  try {
    const trackProgram = (prog: WebGLProgram) => {
      programs.push(prog);
      return prog;
    };

    const lanczosProgram = trackProgram(linkProgram(vertex, `#version 300 es
    precision highp float;
    precision highp int;
    uniform sampler2D uImage;
    uniform sampler2D uWeights;
    uniform ivec2 uSrcSize;
    uniform int uHorizontal;
    out vec4 outColor;
    void main() {
      // Intermediate FBO pass keeps row 0 at the image top (no Y-flip).
      ivec2 outCoord = ivec2(int(gl_FragCoord.x), int(gl_FragCoord.y));
      int outPos = uHorizontal == 1 ? outCoord.x : outCoord.y;
      int first = int(texelFetch(uWeights, ivec2(0, outPos), 0).r + 0.5);
      int count = int(texelFetch(uWeights, ivec2(1, outPos), 0).r + 0.5);
      vec4 sum = vec4(0.0);
      for (int k = 0; k < ${MAX_LANCZOS_TAPS}; k++) {
        if (k >= count) break;
        float w = texelFetch(uWeights, ivec2(2 + k, outPos), 0).r;
        ivec2 sampleCoord = uHorizontal == 1
          ? ivec2(clamp(first + k, 0, uSrcSize.x - 1), clamp(outCoord.y, 0, uSrcSize.y - 1))
          : ivec2(clamp(outCoord.x, 0, uSrcSize.x - 1), clamp(first + k, 0, uSrcSize.y - 1));
        sum += texelFetch(uImage, sampleCoord, 0) * w;
      }
      float a = clamp(sum.a, 0.0, 1.0);
      outColor = vec4(clamp(sum.rgb, 0.0, a), a);
    }`));

    const gaussBlurProgram = trackProgram(linkProgram(vertex, `#version 300 es
    precision highp float;
    precision highp int;
    uniform sampler2D uImage;
    uniform ivec2 uSize;
    uniform int uHorizontal;
    uniform int uRadius;
    uniform float uInvTwoSigmaSq;
    uniform int uPremul;
    out vec4 outColor;
    void main() {
      ivec2 coord = ivec2(int(gl_FragCoord.x), int(gl_FragCoord.y));
      vec4 sum = vec4(0.0);
      float total = 0.0;
      for (int k = -11; k <= 11; k++) {
        if (abs(k) > uRadius) continue;
        float w = exp(-float(k * k) * uInvTwoSigmaSq);
        ivec2 sampleCoord = uHorizontal == 1
          ? ivec2(clamp(coord.x + k, 0, uSize.x - 1), coord.y)
          : ivec2(coord.x, clamp(coord.y + k, 0, uSize.y - 1));
        sum += texelFetch(uImage, sampleCoord, 0) * w;
        total += w;
      }
      vec4 result = sum / total;
      if (uPremul == 1) {
        float a = clamp(result.a, 0.0, 1.0);
        outColor = vec4(clamp(result.rgb, 0.0, a), a);
      } else {
        outColor = clamp(result, 0.0, 1.0);
      }
    }`));

    const tensorInitProgram = trackProgram(linkProgram(vertex, `#version 300 es
    precision highp float;
    precision highp int;
    uniform sampler2D uSharp;
    uniform ivec2 uSize;
    out vec4 outColor;
    vec3 toStraight01(vec4 t) {
      return t.a > 0.0 ? clamp(t.rgb / t.a, 0.0, 1.0) : vec3(0.0);
    }
    float luma01(vec3 c) {
      return dot(c, vec3(0.299, 0.587, 0.114));
    }
    float sampleSharpLuma(ivec2 c) {
      return luma01(toStraight01(texelFetch(uSharp, clamp(c, ivec2(0), uSize - 1), 0)));
    }
    void main() {
      ivec2 coord = ivec2(int(gl_FragCoord.x), int(gl_FragCoord.y));
      float s00 = sampleSharpLuma(coord + ivec2(-1, -1));
      float s10 = sampleSharpLuma(coord + ivec2( 0, -1));
      float s20 = sampleSharpLuma(coord + ivec2( 1, -1));
      float s01 = sampleSharpLuma(coord + ivec2(-1,  0));
      float s21 = sampleSharpLuma(coord + ivec2( 1,  0));
      float s02 = sampleSharpLuma(coord + ivec2(-1,  1));
      float s12 = sampleSharpLuma(coord + ivec2( 0,  1));
      float s22 = sampleSharpLuma(coord + ivec2( 1,  1));
      float gxS = (s20 + 2.0 * s21 + s22 - s00 - 2.0 * s01 - s02) * 0.125;
      float gyS = (s02 + 2.0 * s12 + s22 - s00 - 2.0 * s10 - s20) * 0.125;

      outColor = vec4(
        clamp(gxS * gxS * 8.0, 0.0, 1.0),
        clamp(gyS * gyS * 8.0, 0.0, 1.0),
        clamp(gxS * gyS * 4.0 + 0.5, 0.0, 1.0),
        1.0
      );
    }`));

    const toneMaskProgram = trackProgram(linkProgram(vertex, `#version 300 es
    precision highp float;
    precision highp int;
    uniform sampler2D uSharp;
    uniform sampler2D uSmooth;
    uniform sampler2D uGuide;
    uniform sampler2D uJoint;
    uniform sampler2D uTensor;
    uniform ivec2 uSize;
    uniform float uAaStrength;
    out vec4 outColor;
    vec3 toStraight255(vec4 t) {
      return t.a > 0.0 ? clamp(t.rgb / t.a, 0.0, 1.0) * 255.0 : vec3(0.0);
    }
    float luma255(vec3 c) {
      return dot(c, vec3(0.299, 0.587, 0.114));
    }
    void main() {
      ivec2 coord = ivec2(int(gl_FragCoord.x), int(gl_FragCoord.y));
      ivec2 maxCoord = uSize - 1;
      vec3 gMin = vec3(255.0);
      vec3 gMax = vec3(0.0);
      vec3 sMin3 = vec3(255.0);
      vec3 sMax3 = vec3(0.0);
      float lMin5 = 255.0;
      float lMax5 = 0.0;
      for (int dy = -2; dy <= 2; dy++) {
        for (int dx = -2; dx <= 2; dx++) {
          ivec2 sc = clamp(coord + ivec2(dx, dy), ivec2(0), maxCoord);
          vec3 g = toStraight255(texelFetch(uGuide, sc, 0));
          gMin = min(gMin, g);
          gMax = max(gMax, g);
          vec3 s = toStraight255(texelFetch(uSharp, sc, 0));
          float sl = luma255(s);
          lMin5 = min(lMin5, sl);
          lMax5 = max(lMax5, sl);
          if (abs(dx) <= 1 && abs(dy) <= 1) {
            sMin3 = min(sMin3, s);
            sMax3 = max(sMax3, s);
          }
        }
      }
      vec3 gSpan = gMax - gMin;
      float grng5 = max(gSpan.r, max(gSpan.g, gSpan.b));
      vec3 sSpan3 = sMax3 - sMin3;
      float rng3 = max(sSpan3.r, max(sSpan3.g, sSpan3.b));

      vec3 cS = toStraight255(texelFetch(uSharp, coord, 0));
      vec3 cL = toStraight255(texelFetch(uSmooth, coord, 0));
      vec3 cJ0 = toStraight255(texelFetch(uGuide, coord, 0));
      vec3 cJ2 = toStraight255(texelFetch(uJoint, coord, 0));
      float lumaS = luma255(cS);
      float lumaL = luma255(cL);
      float lumaJ0 = luma255(cJ0);
      vec3 dSJVec = abs(cS - cJ2);
      float devSJ = max(dSJVec.r, max(dSJVec.g, dSJVec.b));
      float localContrast = max(rng3, devSJ * 1.4);

      float upPeak = max(0.0, lMax5 - lumaJ0);
      float dnPeak = max(0.0, lumaJ0 - lMin5);
      float peakSym = min(upPeak, dnPeak) / (max(upPeak, dnPeak) + 2.0);
      float oneSidedPeak = clamp((0.40 - peakSym) / 0.22, 0.0, 1.0);
      float notSymTone = clamp((0.58 - peakSym) / 0.24, 0.0, 1.0);

      vec4 t = texelFetch(uTensor, coord, 0);
      float jxx = t.r / 8.0;
      float jyy = t.g / 8.0;
      float jxy = (t.b - 0.5) / 4.0;
      float tr = jxx + jyy;
      float dd = sqrt(max(0.0, (jxx - jyy) * (jxx - jyy) + 4.0 * jxy * jxy));
      float coh = dd / (tr + 0.00046);

      float macroStrict = clamp((grng5 - 16.0) / 13.0, 0.0, 1.0);
      float macroAsym = clamp((grng5 - 7.5) / 10.5, 0.0, 1.0) * notSymTone;
      float sharpFeat = clamp((localContrast - 22.0) / 25.0, 0.0, 1.0);
      float structProtect = max(macroStrict, macroAsym) * sharpFeat;

      float oneSidedInk = oneSidedPeak
        * clamp((devSJ - 28.0) / 36.0, 0.0, 1.0)
        * clamp((grng5 - 3.5) / 5.5, 0.0, 1.0);

      float thinDark = clamp((95.0 - lumaS) / 45.0, 0.0, 1.0)
        * clamp((lumaJ0 - lumaL - 18.0) / 16.0, 0.0, 1.0);
      float thinWhite = clamp((lumaS - 180.0) / 45.0, 0.0, 1.0)
        * clamp((lumaL - lumaJ0 - 18.0) / 16.0, 0.0, 1.0);
      float thinLineProtect = max(thinDark, thinWhite) * clamp((coh - 0.35) / 0.25, 0.0, 1.0);

      float hatchProtect = clamp((coh - 0.50) / 0.25, 0.0, 1.0)
        * notSymTone
        * clamp((grng5 - 5.5) / 8.5, 0.0, 1.0)
        * clamp((localContrast - 16.0) / 20.0, 0.0, 1.0);

      // Directional light-stroke guard (protects cheek blush / thin anti-aliased strokes without blocking isotropic dots).
      float blushGuard = oneSidedPeak
        * clamp((coh - 0.42) / 0.24, 0.0, 1.0)
        * clamp((lumaJ0 - lumaS - 12.0) / 20.0, 0.0, 1.0);

      float protect = clamp(max(max(structProtect, oneSidedInk), max(max(thinLineProtect, hatchProtect), blushGuard)), 0.0, 1.0);
      outColor = vec4((1.0 - protect) * uAaStrength, 0.0, 0.0, 1.0);
    }`));

    const jointBilateralProgram = trackProgram(linkProgram(vertex, `#version 300 es
    precision highp float;
    precision highp int;
    uniform sampler2D uImage;
    uniform sampler2D uGuide;
    uniform ivec2 uSize;
    uniform int uRadius;
    uniform int uStride;
    uniform float uInvTwoSigmaSq;
    uniform float uSpatialInvTwoSq;
    uniform float uBarrierThresh;
    uniform float uBarrierSlope;
    uniform float uBlend;
    out vec4 outColor;
    vec3 toStraight255(vec4 t) {
      return t.a > 0.0 ? clamp(t.rgb / t.a, 0.0, 1.0) * 255.0 : vec3(0.0);
    }
    void main() {
      ivec2 coord = ivec2(int(gl_FragCoord.x), int(gl_FragCoord.y));
      vec4 centerTex = texelFetch(uImage, coord, 0);
      if (uRadius <= 0 || uBlend <= 0.0) {
        outColor = centerTex;
        return;
      }
      vec3 centerImg = toStraight255(centerTex);
      vec3 centerGuide = toStraight255(texelFetch(uGuide, coord, 0));
      vec3 sum = vec3(0.0);
      float weight = 0.0;
      for (int dy = -3; dy <= 3; dy++) {
        if (abs(dy) > uRadius) continue;
        for (int dx = -3; dx <= 3; dx++) {
          if (abs(dx) > uRadius) continue;
          ivec2 sampleCoord = clamp(coord + ivec2(dx, dy) * uStride, ivec2(0), uSize - 1);
          vec3 px = toStraight255(texelFetch(uImage, sampleCoord, 0));
          vec3 gx = toStraight255(texelFetch(uGuide, sampleCoord, 0));
          int odx = dx * uStride;
          int ody = dy * uStride;
          float spatial = exp(-float(odx * odx + ody * ody) * uSpatialInvTwoSq);
          vec3 diffG = abs(gx - centerGuide);
          float dg = max(diffG.r, max(diffG.g, diffG.b));
          vec3 diffI = abs(px - centerImg);
          float di = max(diffI.r, max(diffI.g, diffI.b));
          float d = max(dg, uBarrierSlope * max(0.0, di - uBarrierThresh));
          float w = spatial * exp(-(d * d) * uInvTwoSigmaSq);
          sum += px * w;
          weight += w;
        }
      }
      vec3 filtered = sum / weight;
      vec3 base = mix(centerImg, filtered, uBlend);
      vec3 rgb = clamp(base, 0.0, 255.0) / 255.0;
      outColor = vec4(rgb * centerTex.a, centerTex.a);
    }`));

    const composeProgram = trackProgram(linkProgram(vertex, `#version 300 es
    precision highp float;
    precision highp int;
    uniform sampler2D uSharp;
    uniform sampler2D uSmooth;
    uniform sampler2D uJoint;
    uniform sampler2D uMask;
    uniform ivec2 uSize;
    uniform float uDeepStrength;
    uniform int uFlipY;
    out vec4 outColor;
    vec3 toStraight01(vec4 t) {
      return t.a > 0.0 ? clamp(t.rgb / t.a, 0.0, 1.0) : vec3(0.0);
    }
    void main() {
      ivec2 coord = uFlipY == 1
        ? ivec2(int(gl_FragCoord.x), uSize.y - 1 - int(gl_FragCoord.y))
        : ivec2(int(gl_FragCoord.x), int(gl_FragCoord.y));
      vec4 centerTex = texelFetch(uSharp, coord, 0);
      vec3 centerS = toStraight01(centerTex);
      float toneBlend = texelFetch(uMask, coord, 0).r;
      vec3 smoothL = toStraight01(texelFetch(uSmooth, coord, 0));
      vec3 jointJ = toStraight01(texelFetch(uJoint, coord, 0));
      vec3 toneStream = mix(smoothL, jointJ, uDeepStrength);
      vec3 rgb = clamp(mix(centerS, toneStream, toneBlend), 0.0, 1.0);
      outColor = vec4(rgb * centerTex.a, centerTex.a);
    }`));

    const unsharpProgram = trackProgram(linkProgram(vertex, `#version 300 es
    precision highp float;
    precision highp int;
    uniform sampler2D uImage;
    uniform sampler2D uMask;
    uniform int uUseMask;
    uniform ivec2 uSize;
    uniform float uSharp;
    uniform float uThreshold;
    out vec4 outColor;
    vec3 toStraight255(vec4 t) {
      return t.a > 0.0 ? clamp(t.rgb / t.a, 0.0, 1.0) * 255.0 : vec3(0.0);
    }
    void main() {
      // WebGL2 ignores UNPACK_FLIP_Y_WEBGL for ImageBitmap uploads, so invert Y only in the final pass.
      ivec2 coord = ivec2(int(gl_FragCoord.x), uSize.y - 1 - int(gl_FragCoord.y));
      vec4 centerTex = texelFetch(uImage, coord, 0);
      vec3 base = toStraight255(centerTex);
      if (uSharp <= 0.0) {
        outColor = centerTex;
        return;
      }
      vec3 blur = vec3(0.0);
      float blurW = 0.0;
      for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
          ivec2 sampleCoord = clamp(coord + ivec2(dx, dy), ivec2(0), uSize - 1);
          vec3 px = toStraight255(texelFetch(uImage, sampleCoord, 0));
          float spatial = (dx == 0 && dy == 0) ? 4.0 : ((dx == 0 || dy == 0) ? 2.0 : 1.0);
          blur += px * spatial;
          blurW += spatial;
        }
      }
      vec3 detail = base - blur / blurW;
      float atten = uUseMask == 1 ? (1.0 - texelFetch(uMask, coord, 0).r) : 1.0;
      vec3 boost = vec3(
        abs(detail.r) < uThreshold ? 0.0 : clamp(detail.r, -24.0, 24.0) * uSharp,
        abs(detail.g) < uThreshold ? 0.0 : clamp(detail.g, -24.0, 24.0) * uSharp,
        abs(detail.b) < uThreshold ? 0.0 : clamp(detail.b, -24.0, 24.0) * uSharp
      ) * atten;
      vec3 rgb = clamp(base + boost, 0.0, 255.0) / 255.0;
      outColor = vec4(rgb * centerTex.a, centerTex.a);
    }`));

    fbo = gl!.createFramebuffer();
    if (!fbo) throw Error('Image processing framebuffer failed');
    pipeline = {
      lanczosProgram,
      lanczosUniforms: {
        image: gl!.getUniformLocation(lanczosProgram, 'uImage'),
        weights: gl!.getUniformLocation(lanczosProgram, 'uWeights'),
        srcSize: gl!.getUniformLocation(lanczosProgram, 'uSrcSize'),
        horizontal: gl!.getUniformLocation(lanczosProgram, 'uHorizontal'),
      },
      gaussBlurProgram,
      gaussBlurUniforms: {
        image: gl!.getUniformLocation(gaussBlurProgram, 'uImage'),
        size: gl!.getUniformLocation(gaussBlurProgram, 'uSize'),
        horizontal: gl!.getUniformLocation(gaussBlurProgram, 'uHorizontal'),
        radius: gl!.getUniformLocation(gaussBlurProgram, 'uRadius'),
        invTwoSigmaSq: gl!.getUniformLocation(gaussBlurProgram, 'uInvTwoSigmaSq'),
        premul: gl!.getUniformLocation(gaussBlurProgram, 'uPremul'),
      },
      tensorInitProgram,
      tensorInitUniforms: {
        sharp: gl!.getUniformLocation(tensorInitProgram, 'uSharp'),
        size: gl!.getUniformLocation(tensorInitProgram, 'uSize'),
      },
      toneMaskProgram,
      toneMaskUniforms: {
        sharp: gl!.getUniformLocation(toneMaskProgram, 'uSharp'),
        smoothTex: gl!.getUniformLocation(toneMaskProgram, 'uSmooth'),
        guide: gl!.getUniformLocation(toneMaskProgram, 'uGuide'),
        joint: gl!.getUniformLocation(toneMaskProgram, 'uJoint'),
        tensor: gl!.getUniformLocation(toneMaskProgram, 'uTensor'),
        size: gl!.getUniformLocation(toneMaskProgram, 'uSize'),
        aaStrength: gl!.getUniformLocation(toneMaskProgram, 'uAaStrength'),
      },
      jointBilateralProgram,
      jointBilateralUniforms: {
        image: gl!.getUniformLocation(jointBilateralProgram, 'uImage'),
        guide: gl!.getUniformLocation(jointBilateralProgram, 'uGuide'),
        size: gl!.getUniformLocation(jointBilateralProgram, 'uSize'),
        radius: gl!.getUniformLocation(jointBilateralProgram, 'uRadius'),
        stride: gl!.getUniformLocation(jointBilateralProgram, 'uStride'),
        invTwoSigmaSq: gl!.getUniformLocation(jointBilateralProgram, 'uInvTwoSigmaSq'),
        spatialInvTwoSq: gl!.getUniformLocation(jointBilateralProgram, 'uSpatialInvTwoSq'),
        barrierThresh: gl!.getUniformLocation(jointBilateralProgram, 'uBarrierThresh'),
        barrierSlope: gl!.getUniformLocation(jointBilateralProgram, 'uBarrierSlope'),
        blend: gl!.getUniformLocation(jointBilateralProgram, 'uBlend'),
      },
      composeProgram,
      composeUniforms: {
        sharp: gl!.getUniformLocation(composeProgram, 'uSharp'),
        smoothTex: gl!.getUniformLocation(composeProgram, 'uSmooth'),
        joint: gl!.getUniformLocation(composeProgram, 'uJoint'),
        mask: gl!.getUniformLocation(composeProgram, 'uMask'),
        size: gl!.getUniformLocation(composeProgram, 'uSize'),
        deepStrength: gl!.getUniformLocation(composeProgram, 'uDeepStrength'),
        flipY: gl!.getUniformLocation(composeProgram, 'uFlipY'),
      },
      unsharpProgram,
      unsharpUniforms: {
        image: gl!.getUniformLocation(unsharpProgram, 'uImage'),
        mask: gl!.getUniformLocation(unsharpProgram, 'uMask'),
        useMask: gl!.getUniformLocation(unsharpProgram, 'uUseMask'),
        size: gl!.getUniformLocation(unsharpProgram, 'uSize'),
        sharp: gl!.getUniformLocation(unsharpProgram, 'uSharp'),
        threshold: gl!.getUniformLocation(unsharpProgram, 'uThreshold'),
      },
      fbo,
    };
    maxTextureSize = gl!.getParameter(gl!.MAX_TEXTURE_SIZE) || 0;
    return pipeline;
  } catch (error) {
    for (const prog of programs) gl!.deleteProgram(prog);
    if (fbo) gl!.deleteFramebuffer(fbo);
    throw error;
  } finally {
    gl!.deleteShader(vertex);
  }
}

function createNearestTexture(internalFormat: number, width: number, height: number, format: number, type: number, data: ArrayBufferView | null): WebGLTexture | null {
  const tex = gl!.createTexture();
  if (!tex) return null;
  gl!.bindTexture(gl!.TEXTURE_2D, tex);
  gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.NEAREST);
  gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.NEAREST);
  gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
  gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
  gl!.texImage2D(gl!.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, data);
  gl!.bindTexture(gl!.TEXTURE_2D, null);
  return tex;
}

function createWeightTexture(
  source: number,
  target: number,
  cropOffset: number,
  cropSpan: number,
  filterWidth: number,
  useBspline: boolean,
): WebGLTexture | null {
  const key = `${useBspline ? 'b' : 'l'}:${source}:${target}:${Math.round(cropOffset * 1000)}:${Math.round(cropSpan * 1000)}:${Math.round(filterWidth * 10000)}`;
  const cached = weightCache.get(key);
  if (cached) {
    weightCache.delete(key);
    weightCache.set(key, cached);
    return cached;
  }
  const rows = useBspline
    ? bsplineWeights(source, target, cropOffset, cropSpan, filterWidth)
    : lanczosCropWeights(source, target, cropOffset, cropSpan, filterWidth);
  let maxTaps = 0;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].weights.length > maxTaps) maxTaps = rows[i].weights.length;
  }
  if (maxTaps <= 0 || maxTaps > MAX_LANCZOS_TAPS) return null;
  const stride = maxTaps + 2;
  if (stride > maxTextureSize || target > maxTextureSize) return null;
  const data = new Float32Array(stride * target);
  for (let y = 0; y < target; y++) {
    const row = rows[y];
    const base = y * stride;
    data[base] = row.first;
    data[base + 1] = row.weights.length;
    for (let k = 0; k < row.weights.length; k++) data[base + 2 + k] = row.weights[k];
  }
  const tex = createNearestTexture(gl!.R32F, stride, target, gl!.RED, gl!.FLOAT, data);
  if (tex) {
    weightCache.set(key, tex);
    while (weightCache.size > MAX_WEIGHT_CACHE) {
      const oldestKey = weightCache.keys().next().value!;
      const oldestTex = weightCache.get(oldestKey)!;
      weightCache.delete(oldestKey);
      try { gl!.deleteTexture(oldestTex); } catch {}
    }
  }
  return tex;
}

function attachFboTexture(fbo: WebGLFramebuffer, tex: WebGLTexture): boolean {
  gl!.bindFramebuffer(gl!.FRAMEBUFFER, fbo);
  gl!.framebufferTexture2D(gl!.FRAMEBUFFER, gl!.COLOR_ATTACHMENT0, gl!.TEXTURE_2D, tex, 0);
  if (!fboVerified) {
    if (gl!.checkFramebufferStatus(gl!.FRAMEBUFFER) !== gl!.FRAMEBUFFER_COMPLETE) return false;
    fboVerified = true;
  }
  return true;
}

function bindTextureUnit(unit: number, tex: WebGLTexture, uniform: WebGLUniformLocation | null) {
  gl!.activeTexture(gl!.TEXTURE0 + unit);
  gl!.bindTexture(gl!.TEXTURE_2D, tex);
  gl!.uniform1i(uniform, unit);
}

function runSeparableResample(
  pipe: Pipeline,
  srcTex: WebGLTexture,
  srcW: number,
  srcH: number,
  outW: number,
  outH: number,
  offX: number,
  offY: number,
  spanX: number,
  spanY: number,
  fw: number,
  useBspline: boolean,
  usedScratch: UsedScratch[],
): WebGLTexture | null {
  const needH = outW !== srcW || Math.abs(spanX - srcW) > 0.01 || offX > 0.001;
  const needV = outH !== srcH || Math.abs(spanY - srcH) > 0.01 || offY > 0.001;
  if (!needH && !needV) return srcTex;
  let workingTex = srcTex;
  let workingW = srcW;
  let workingH = srcH;
  if (needH) {
    const wTex = createWeightTexture(srcW, outW, offX, spanX, fw, useBspline);
    const hTex = acquireScratchTexture(outW, workingH, usedScratch);
    if (!wTex || !hTex || !attachFboTexture(pipe.fbo, hTex)) return null;
    gl!.viewport(0, 0, outW, workingH);
    gl!.useProgram(pipe.lanczosProgram);
    bindTextureUnit(0, workingTex, pipe.lanczosUniforms.image);
    bindTextureUnit(1, wTex, pipe.lanczosUniforms.weights);
    gl!.uniform2i(pipe.lanczosUniforms.srcSize, workingW, workingH);
    gl!.uniform1i(pipe.lanczosUniforms.horizontal, 1);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    workingTex = hTex;
    workingW = outW;
  }
  if (needV) {
    const wTex = createWeightTexture(srcH, outH, offY, spanY, fw, useBspline);
    const vTex = acquireScratchTexture(workingW, outH, usedScratch);
    if (!wTex || !vTex || !attachFboTexture(pipe.fbo, vTex)) return null;
    gl!.viewport(0, 0, workingW, outH);
    gl!.useProgram(pipe.lanczosProgram);
    bindTextureUnit(0, workingTex, pipe.lanczosUniforms.image);
    bindTextureUnit(1, wTex, pipe.lanczosUniforms.weights);
    gl!.uniform2i(pipe.lanczosUniforms.srcSize, workingW, workingH);
    gl!.uniform1i(pipe.lanczosUniforms.horizontal, 0);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    workingTex = vTex;
    workingH = outH;
  }
  return workingTex;
}

function runSeparableGauss(
  pipe: Pipeline,
  inTex: WebGLTexture,
  width: number,
  height: number,
  sigma: number,
  premul: boolean,
  usedScratch: UsedScratch[],
): WebGLTexture | null {
  if (sigma > 4.8) {
    const sigmaSub = sigma / Math.SQRT2;
    const mid = runSeparableGauss(pipe, inTex, width, height, sigmaSub, premul, usedScratch);
    if (!mid) return null;
    return runSeparableGauss(pipe, mid, width, height, sigmaSub, premul, usedScratch);
  }
  const radius = Math.min(11, Math.max(1, Math.ceil(sigma * 2.3)));
  const invTwoSigmaSq = 1 / (2 * sigma * sigma);
  const hTex = acquireScratchTexture(width, height, usedScratch);
  const vTex = acquireScratchTexture(width, height, usedScratch);
  if (!hTex || !vTex) return null;
  gl!.useProgram(pipe.gaussBlurProgram);
  gl!.uniform2i(pipe.gaussBlurUniforms.size, width, height);
  gl!.uniform1i(pipe.gaussBlurUniforms.radius, radius);
  gl!.uniform1f(pipe.gaussBlurUniforms.invTwoSigmaSq, invTwoSigmaSq);
  gl!.uniform1i(pipe.gaussBlurUniforms.premul, premul ? 1 : 0);

  if (!attachFboTexture(pipe.fbo, hTex)) return null;
  gl!.viewport(0, 0, width, height);
  bindTextureUnit(0, inTex, pipe.gaussBlurUniforms.image);
  gl!.uniform1i(pipe.gaussBlurUniforms.horizontal, 1);
  gl!.drawArrays(gl!.TRIANGLES, 0, 3);

  if (!attachFboTexture(pipe.fbo, vTex)) return null;
  gl!.viewport(0, 0, width, height);
  bindTextureUnit(0, hTex, pipe.gaussBlurUniforms.image);
  gl!.uniform1i(pipe.gaussBlurUniforms.horizontal, 0);
  gl!.drawArrays(gl!.TRIANGLES, 0, 3);
  return vTex;
}

function gpuProcess(
  input: ImageBitmap | { tex: WebGLTexture; width: number; height: number },
  denoise: number,
  sharpen: number,
  targetW?: number,
  targetH?: number,
  cropX?: number,
  cropY?: number,
  cropWidth?: number,
  cropHeight?: number,
  cacheUrl?: string,
): ImageBitmap | null {
  if (!gl || !surface || gl.isContextLost()) return null;
  const pipe = getPipeline();
  const srcW = input.width;
  const srcH = input.height;
  const outW = targetW && targetH ? targetW : srcW;
  const outH = targetW && targetH ? targetH : srcH;
  if (
    !maxTextureSize
    || srcW > maxTextureSize
    || srcH > maxTextureSize
    || outW > maxTextureSize
    || outH > maxTextureSize
  ) {
    return null;
  }
  const textures: WebGLTexture[] = [];
  const usedScratch: UsedScratch[] = [];
  const track = (tex: WebGLTexture | null) => {
    if (tex) textures.push(tex);
    return tex;
  };
  let storedNewCache = false;
  let succeeded = false;
  try {
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.activeTexture(gl.TEXTURE0);
    let srcTex: WebGLTexture | null;
    if ('tex' in input) {
      srcTex = input.tex;
    } else {
      const shouldCache = Boolean(cacheUrl && cropWidth === undefined && srcW * srcH <= MAX_CACHED_SRC_PIXELS);
      const uploaded = gl.createTexture();
      if (!uploaded) return null;
      gl.bindTexture(gl.TEXTURE_2D, uploaded);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, input);
      if (shouldCache) {
        clearCachedSrcTex();
        cachedSrcTex = { url: cacheUrl!, tex: uploaded, width: srcW, height: srcH, timer: 0 };
        touchCachedSrcTex(cachedSrcTex);
        storedNewCache = true;
      } else {
        track(uploaded);
      }
      srcTex = uploaded;
    }

    const offX = cropX ?? 0;
    const offY = cropY ?? 0;
    const spanX = cropWidth ?? srcW;
    const spanY = cropHeight ?? srcH;
    const needH = outW !== srcW || Math.abs(spanX - srcW) > 0.01 || offX > 0.001;
    const needV = outH !== srcH || Math.abs(spanY - srcH) > 0.01 || offY > 0.001;
    const sharp = (sharpen / 100) * 0.7;

    // Sharp base S (also the entire resample stage when denoise is disabled).
    const sharpTex = runSeparableResample(
      pipe, srcTex, srcW, srcH, outW, outH, offX, offY, spanX, spanY, DISPLAY_FILTER_WIDTH, false, usedScratch,
    );
    if (!sharpTex) return null;

    if (denoise <= 0) {
      if (surface.width !== outW) surface.width = outW;
      if (surface.height !== outH) surface.height = outH;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, outW, outH);
      gl.useProgram(pipe.unsharpProgram);
      bindTextureUnit(0, sharpTex, pipe.unsharpUniforms.image);
      bindTextureUnit(1, sharpTex, pipe.unsharpUniforms.mask);
      gl.uniform1i(pipe.unsharpUniforms.useMask, 0);
      gl.uniform2i(pipe.unsharpUniforms.size, outW, outH);
      gl.uniform1f(pipe.unsharpUniforms.sharp, sharp);
      gl.uniform1f(pipe.unsharpUniforms.threshold, 3.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (gl.isContextLost()) {
        resetPipeline();
        return null;
      }
      succeeded = true;
      return surface.transferToImageBitmap();
    }

    const noise = denoise / 100;
    const ratio = Math.min(outW / spanX, outH / spanY);
    const zscale = Math.min(1.75, Math.max(1.0, ratio));

    // Smooth halftone-suppressing base L.
    const smoothTex = (needH || needV) && ratio < 0.98
      ? runSeparableResample(
        pipe, srcTex, srcW, srcH, outW, outH, offX, offY, spanX, spanY, Math.max(0.52, 0.86 - 0.34 * noise), true, usedScratch,
      )
      : runSeparableGauss(pipe, sharpTex, outW, outH, (0.68 + 0.82 * noise) * zscale, true, usedScratch);
    if (!smoothTex) return null;

    // Scale-removal initial guide J0 (clears 3px and 7-10px H/V moiré waves).
    const guideTex = runSeparableGauss(pipe, smoothTex, outW, outH, (1.8 + 2.0 * noise) * zscale, true, usedScratch);
    if (!guideTex) return null;

    // Rolling Guidance Pass 1 (dilated 7x7, stride 2 -> covers 13x13) with high-contrast ink barrier.
    const sigmaR1 = 10.0 + 18.0 * noise;
    const sigmaS1 = (2.5 + 2.0 * noise) * zscale;
    const jointTex1 = acquireScratchTexture(outW, outH, usedScratch);
    if (!jointTex1 || !attachFboTexture(pipe.fbo, jointTex1)) return null;
    gl.viewport(0, 0, outW, outH);
    gl.useProgram(pipe.jointBilateralProgram);
    bindTextureUnit(0, smoothTex, pipe.jointBilateralUniforms.image);
    bindTextureUnit(1, guideTex, pipe.jointBilateralUniforms.guide);
    gl.uniform2i(pipe.jointBilateralUniforms.size, outW, outH);
    gl.uniform1i(pipe.jointBilateralUniforms.radius, 3);
    gl.uniform1i(pipe.jointBilateralUniforms.stride, 2);
    gl.uniform1f(pipe.jointBilateralUniforms.invTwoSigmaSq, 1 / (2 * sigmaR1 * sigmaR1));
    gl.uniform1f(pipe.jointBilateralUniforms.spatialInvTwoSq, 1 / (2 * sigmaS1 * sigmaS1));
    gl.uniform1f(pipe.jointBilateralUniforms.barrierThresh, 86.0);
    gl.uniform1f(pipe.jointBilateralUniforms.barrierSlope, 0.62);
    gl.uniform1f(pipe.jointBilateralUniforms.blend, 1.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Rolling Guidance Pass 2 (dense 7x7, stride 1) guided by J1 to sharpen recovered macro edges.
    const sigmaR2 = 8.0 + 14.0 * noise;
    const sigmaS2 = (1.7 + 1.1 * noise) * zscale;
    const jointTex2 = acquireScratchTexture(outW, outH, usedScratch);
    if (!jointTex2 || !attachFboTexture(pipe.fbo, jointTex2)) return null;
    gl.viewport(0, 0, outW, outH);
    gl.useProgram(pipe.jointBilateralProgram);
    bindTextureUnit(0, jointTex1, pipe.jointBilateralUniforms.image);
    bindTextureUnit(1, jointTex1, pipe.jointBilateralUniforms.guide);
    gl.uniform2i(pipe.jointBilateralUniforms.size, outW, outH);
    gl.uniform1i(pipe.jointBilateralUniforms.radius, 3);
    gl.uniform1i(pipe.jointBilateralUniforms.stride, 1);
    gl.uniform1f(pipe.jointBilateralUniforms.invTwoSigmaSq, 1 / (2 * sigmaR2 * sigmaR2));
    gl.uniform1f(pipe.jointBilateralUniforms.spatialInvTwoSq, 1 / (2 * sigmaS2 * sigmaS2));
    gl.uniform1f(pipe.jointBilateralUniforms.barrierThresh, 86.0);
    gl.uniform1f(pipe.jointBilateralUniforms.barrierSlope, 0.52);
    gl.uniform1f(pipe.jointBilateralUniforms.blend, 1.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Structure tensor on sharp base S (RGBA8).
    const tensorRawTex = acquireScratchTexture(outW, outH, usedScratch);
    if (!tensorRawTex || !attachFboTexture(pipe.fbo, tensorRawTex)) return null;
    gl.viewport(0, 0, outW, outH);
    gl.useProgram(pipe.tensorInitProgram);
    bindTextureUnit(0, sharpTex, pipe.tensorInitUniforms.sharp);
    gl.uniform2i(pipe.tensorInitUniforms.size, outW, outH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const tensorTex = runSeparableGauss(pipe, tensorRawTex, outW, outH, 1.4, false, usedScratch);
    if (!tensorTex) return null;

    // Single-pass Peak-Asymmetry + Macro-Range + Smooth-Valley tone blend mask (.r channel).
    const maskTex = acquireScratchTexture(outW, outH, usedScratch);
    if (!maskTex || !attachFboTexture(pipe.fbo, maskTex)) return null;
    gl.viewport(0, 0, outW, outH);
    gl.useProgram(pipe.toneMaskProgram);
    bindTextureUnit(0, sharpTex, pipe.toneMaskUniforms.sharp);
    bindTextureUnit(1, smoothTex, pipe.toneMaskUniforms.smoothTex);
    bindTextureUnit(2, guideTex, pipe.toneMaskUniforms.guide);
    bindTextureUnit(3, jointTex2, pipe.toneMaskUniforms.joint);
    bindTextureUnit(4, tensorTex, pipe.toneMaskUniforms.tensor);
    gl.uniform2i(pipe.toneMaskUniforms.size, outW, outH);
    gl.uniform1f(pipe.toneMaskUniforms.aaStrength, Math.min(1, Math.pow(noise, 0.8) * 1.35));
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const deepStrength = noise;

    if (sharpen <= 0) {
      if (surface.width !== outW) surface.width = outW;
      if (surface.height !== outH) surface.height = outH;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, outW, outH);
      gl.useProgram(pipe.composeProgram);
      bindTextureUnit(0, sharpTex, pipe.composeUniforms.sharp);
      bindTextureUnit(1, smoothTex, pipe.composeUniforms.smoothTex);
      bindTextureUnit(2, jointTex2, pipe.composeUniforms.joint);
      bindTextureUnit(3, maskTex, pipe.composeUniforms.mask);
      gl.uniform2i(pipe.composeUniforms.size, outW, outH);
      gl.uniform1f(pipe.composeUniforms.deepStrength, deepStrength);
      gl.uniform1i(pipe.composeUniforms.flipY, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else {
      const composedTex = acquireScratchTexture(outW, outH, usedScratch);
      if (!composedTex || !attachFboTexture(pipe.fbo, composedTex)) return null;
      gl.viewport(0, 0, outW, outH);
      gl.useProgram(pipe.composeProgram);
      bindTextureUnit(0, sharpTex, pipe.composeUniforms.sharp);
      bindTextureUnit(1, smoothTex, pipe.composeUniforms.smoothTex);
      bindTextureUnit(2, jointTex2, pipe.composeUniforms.joint);
      bindTextureUnit(3, maskTex, pipe.composeUniforms.mask);
      gl.uniform2i(pipe.composeUniforms.size, outW, outH);
      gl.uniform1f(pipe.composeUniforms.deepStrength, deepStrength);
      gl.uniform1i(pipe.composeUniforms.flipY, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (surface.width !== outW) surface.width = outW;
      if (surface.height !== outH) surface.height = outH;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, outW, outH);
      gl.useProgram(pipe.unsharpProgram);
      bindTextureUnit(0, composedTex, pipe.unsharpUniforms.image);
      bindTextureUnit(1, maskTex, pipe.unsharpUniforms.mask);
      gl.uniform1i(pipe.unsharpUniforms.useMask, 1);
      gl.uniform2i(pipe.unsharpUniforms.size, outW, outH);
      gl.uniform1f(pipe.unsharpUniforms.sharp, sharp);
      gl.uniform1f(pipe.unsharpUniforms.threshold, 3.0 + noise * 5.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    if (gl.isContextLost()) {
      resetPipeline();
      return null;
    }
    succeeded = true;
    return surface.transferToImageBitmap();
  } catch {
    if (gl.isContextLost()) resetPipeline();
    return null;
  } finally {
    if (storedNewCache && !succeeded) clearCachedSrcTex();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (let unit = 4; unit >= 0; unit--) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    for (const tex of textures) gl.deleteTexture(tex);
    releaseScratchTextures(usedScratch, succeeded, new Set([`${outW}x${outH}`, `${outW}x${srcH}`]));
  }
}

function cpuProcessCanvas(input: ImageBitmap, denoise: number, sharpen: number): OffscreenCanvas {
  const canvas = new OffscreenCanvas(input.width, input.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(input, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const processed = processPixels(pixels.data, canvas.width, canvas.height, denoise, sharpen);
  pixels.data.set(processed);
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

if (gl) {
  try { getPipeline(); } catch { resetPipeline(); }
}

let active: { id: number; controller: AbortController } | undefined;

self.onmessage = async (event: MessageEvent<ProcessingRequest | { cancel: number }>) => {
  if ('cancel' in event.data) {
    if (active?.id === event.data.cancel) active.controller.abort();
    return;
  }
  const { id, url, width, height, cropX, cropY, cropWidth, cropHeight, denoise, sharpen, returnBlob, cache, cacheKey } = event.data;
  const controller = new AbortController();
  const { signal } = controller;
  active = { id, controller };
  let input = event.data.bitmap;
  let output: ImageBitmap | undefined;
  try {
    const canGpuResize = !returnBlob && Boolean(gl && !gl.isContextLost() && width && height);
    if (!input && !url && cacheKey) {
      if (cache !== false && canGpuResize && cropWidth === undefined && cachedSrcTex && cachedSrcTex.url === cacheKey && gl && !gl.isContextLost()) {
        touchCachedSrcTex(cachedSrcTex);
        const cachedResult = gpuProcess(cachedSrcTex, denoise, sharpen, width, height, cropX, cropY, cropWidth, cropHeight);
        if (cachedResult) {
          output = cachedResult;
          const outW = output.width;
          const outH = output.height;
          signal.throwIfAborted();
          self.postMessage({ id, bitmap: output, width: outW, height: outH, cachedKey: cacheKey, recreate: gl?.isContextLost() === true }, { transfer: [output] });
          output = undefined;
          return;
        }
        clearCachedSrcTex();
      }
      self.postMessage({ id, cacheMiss: true, recreate: gl?.isContextLost() === true });
      return;
    }
    if (cache !== false && !input && url && canGpuResize && cropWidth === undefined && cachedSrcTex && cachedSrcTex.url === url && gl && !gl.isContextLost()) {
      touchCachedSrcTex(cachedSrcTex);
      const cachedResult = gpuProcess(cachedSrcTex, denoise, sharpen, width, height, cropX, cropY, cropWidth, cropHeight);
      if (cachedResult) {
        output = cachedResult;
        const outW = output.width;
        const outH = output.height;
        signal.throwIfAborted();
        self.postMessage({ id, bitmap: output, width: outW, height: outH, cachedKey: url, recreate: gl?.isContextLost() === true }, { transfer: [output] });
        output = undefined;
        return;
      }
      clearCachedSrcTex();
    }
    let cacheUrl: string | undefined;
    if (!input && url) {
      const response = await fetch(url, { signal });
      signal.throwIfAborted();
      if (!response.ok) throw Error('Processing source unavailable');
      const blob = await response.blob();
      signal.throwIfAborted();
      if (canGpuResize && width && height) {
        input = await createImageBitmap(blob, { premultiplyAlpha: 'premultiply' });
        if (
          !maxTextureSize
          || input.width > maxTextureSize
          || input.height > maxTextureSize
          || input.width > MAX_GPU_SOURCE_EDGE
          || input.height > MAX_GPU_SOURCE_EDGE
        ) {
          input.close();
          input = await createImageBitmap(blob, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high', premultiplyAlpha: 'premultiply' });
        } else if (cache !== false && cropWidth === undefined) {
          cacheUrl = url;
        }
      } else {
        input = width && height
          ? await createImageBitmap(blob, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high', premultiplyAlpha: 'premultiply' })
          : await createImageBitmap(blob, { premultiplyAlpha: 'premultiply' });
      }
    }
    signal.throwIfAborted();
    if (!input) throw Error('Missing processing input');
    let outW = width && height ? width : input.width;
    let outH = width && height ? height : input.height;
    if (returnBlob) {
      const canvas = cpuProcessCanvas(input, denoise, sharpen);
      outW = input.width;
      outH = input.height;
      input.close();
      input = undefined;
      const result = await canvas.convertToBlob({ type: 'image/png' });
      canvas.width = canvas.height = 1;
      signal.throwIfAborted();
      self.postMessage({ id, blob: result, width: outW, height: outH });
      return;
    }
    if (!cacheUrl && cache !== false && cacheKey && canGpuResize && cropWidth === undefined) {
      cacheUrl = cacheKey;
    }
    const gpuResult = gpuProcess(input, denoise, sharpen, width, height, cropX, cropY, cropWidth, cropHeight, cacheUrl);
    if (gpuResult) {
      output = gpuResult;
      outW = output.width;
      outH = output.height;
    } else {
      let cpuInput = input;
      let tempResized: ImageBitmap | undefined;
      if (width && height && (cropWidth !== undefined && cropHeight !== undefined)) {
        const cropCanvas = new OffscreenCanvas(width, height);
        const cropCtx = cropCanvas.getContext('2d')!;
        cropCtx.imageSmoothingEnabled = true;
        cropCtx.imageSmoothingQuality = 'high';
        cropCtx.drawImage(input, cropX ?? 0, cropY ?? 0, cropWidth, cropHeight, 0, 0, width, height);
        tempResized = cropCanvas.transferToImageBitmap();
        cropCanvas.width = cropCanvas.height = 1;
        cpuInput = tempResized;
      } else if (width && height && (input.width !== width || input.height !== height)) {
        tempResized = await createImageBitmap(input, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high', premultiplyAlpha: 'premultiply' });
        cpuInput = tempResized;
      }
      const canvas = cpuProcessCanvas(cpuInput, denoise, sharpen);
      outW = cpuInput.width;
      outH = cpuInput.height;
      tempResized?.close();
      output = canvas.transferToImageBitmap();
      canvas.width = canvas.height = 1;
    }
    input.close();
    input = undefined;
    signal.throwIfAborted();
    self.postMessage({
      id,
      bitmap: output,
      width: outW,
      height: outH,
      recreate: gl?.isContextLost() === true,
      ...(cacheUrl && cachedSrcTex?.url === cacheUrl ? { cachedKey: cacheUrl } : {}),
    }, { transfer: [output] });
    output = undefined;
  } catch (error) {
    const lost = gl?.isContextLost() === true;
    if (lost) resetPipeline();
    if (signal.aborted) {
      self.postMessage({ id, cancelled: true, recreate: lost });
    } else {
      self.postMessage({ id, error: String(error), recreate: lost });
    }
  } finally {
    input?.close();
    output?.close();
    if (active?.id === id) active = undefined;
  }
};
