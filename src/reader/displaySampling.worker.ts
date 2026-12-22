import { DISPLAY_TILE_LIMIT, samplingCrop, samplingTileSize, samplingWeights } from './displaySamplingKernel';
import { preferNativeImageDisplay } from './largeImagePolicy';
import { preferDesktopViewportDisplay } from './desktopDisplayPolicy';

// CPU and GPU share the scale-aware Lanczos weights. Compute each tap once,
// rather than evaluating trigonometry again for every source pixel/channel.
// Crop without resizing. Each bounded tile filters at the final output scale,
// preventing an earlier generic resize from baking moire into the result.
const surface = new OffscreenCanvas(1, 1);
const gl = surface.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
type Uniforms = {
  image: WebGLUniformLocation | null;
  weights: WebGLUniformLocation | null;
  sourceOrigin: WebGLUniformLocation | null;
  sourceSize: WebGLUniformLocation | null;
  outputSize: WebGLUniformLocation | null;
  vertical: WebGLUniformLocation | null;
};
let program: WebGLProgram | null = null;
let uniforms: Uniforms | null = null;
let reusableFbo: WebGLFramebuffer | null = null;
let fboVerified = false;
const GPU_SRC_CACHE_TTL_MS = 20_000;
const MAX_CACHED_SRC_PIXELS = 16_000_000;
let cachedGpuTex: { url: string; tex: WebGLTexture; width: number; height: number; fullRes: boolean; timer: number } | null = null;

function clearCachedGpuTex() {
  if (!cachedGpuTex) return;
  const entry = cachedGpuTex;
  cachedGpuTex = null;
  if (entry.timer && typeof clearTimeout === 'function') clearTimeout(entry.timer);
  if (gl && !gl.isContextLost()) {
    try { gl.deleteTexture(entry.tex); } catch {}
  }
}

function touchCachedGpuTex(entry: { url: string; tex: WebGLTexture; width: number; height: number; fullRes: boolean; timer: number }) {
  if (entry.timer && typeof clearTimeout === 'function') clearTimeout(entry.timer);
  if (typeof setTimeout === 'function') {
    entry.timer = setTimeout(() => {
      if (cachedGpuTex === entry) clearCachedGpuTex();
    }, GPU_SRC_CACHE_TTL_MS) as unknown as number;
  } else {
    entry.timer = 0;
  }
}
function shader(type: number, source: string) {
  const result = gl!.createShader(type)!;
  gl!.shaderSource(result, source); gl!.compileShader(result);
  if (!gl!.getShaderParameter(result, gl!.COMPILE_STATUS)) throw Error('Display sampling shader failed');
  return result;
}
function pipeline() {
  if (program && uniforms) return { program, uniforms };
  const vertex = shader(gl!.VERTEX_SHADER, `#version 300 es
  void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.0-1.0,0.0,1.0);}`);
  const fragment = shader(gl!.FRAGMENT_SHADER, `#version 300 es
  precision highp float; precision highp int;
  uniform sampler2D image, weights;
  uniform vec2 sourceSize, outputSize, sourceOrigin;
  uniform int vertical;
  out vec4 color;
  void main(){
    int position=vertical==1?int(outputSize.y-gl_FragCoord.y):int(gl_FragCoord.x);
    vec2 span=texelFetch(weights,ivec2(0,position),0).rg;
    int origin=vertical==1?int(sourceOrigin.y):int(sourceOrigin.x);
    vec4 sum=vec4(0.0);
    for(int i=0;i<int(span.y);i++){
      int index=int(span.x)+i-origin;
      float w=texelFetch(weights,ivec2(i+1,position),0).r;
      ivec2 p=vertical==1?ivec2(int(gl_FragCoord.x),clamp(index,0,int(sourceSize.y)-1)):ivec2(clamp(index,0,int(sourceSize.x)-1),int(gl_FragCoord.y));
      sum+=texelFetch(image,p,0)*w;
    }
    color=sum;color.a=clamp(color.a,0.0,1.0);color.rgb=clamp(color.rgb,vec3(0.0),vec3(color.a));
  }`);
  const created = gl!.createProgram()!;
  gl!.attachShader(created, vertex); gl!.attachShader(created, fragment); gl!.linkProgram(created);
  gl!.deleteShader(vertex); gl!.deleteShader(fragment);
  if (!gl!.getProgramParameter(created, gl!.LINK_STATUS)) { gl!.deleteProgram(created); throw Error('Display sampling program failed'); }
  program = created;
  uniforms = {
    image: gl!.getUniformLocation(created, 'image'),
    weights: gl!.getUniformLocation(created, 'weights'),
    sourceOrigin: gl!.getUniformLocation(created, 'sourceOrigin'),
    sourceSize: gl!.getUniformLocation(created, 'sourceSize'),
    outputSize: gl!.getUniformLocation(created, 'outputSize'),
    vertical: gl!.getUniformLocation(created, 'vertical'),
  };
  return { program, uniforms };
}
function texture(width: number, height: number, image?: ImageBitmap) {
  const t = gl!.createTexture()!;
  gl!.bindTexture(gl!.TEXTURE_2D, t);
  gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.NEAREST);
  gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.NEAREST);
  gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
  gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
  try {
    if (image) gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, image);
    else gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, width, height, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, null);
  } catch (error) { gl!.deleteTexture(t); throw error; }
  return t;
}
function weightTexture(source: number, target: number, start: number, count: number) {
  const rows = samplingWeights(source, target, start, count);
  let maxWeights = 0;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].weights.length > maxWeights) maxWeights = rows[i].weights.length;
  }
  const width = maxWeights + 1;
  const data = new Float32Array(width * count * 2);
  for (let y = 0; y < count; y++) {
    const row = rows[y], at = y * width * 2;
    data[at] = row.first; data[at + 1] = row.weights.length;
    for (let i = 0; i < row.weights.length; i++) data[at + (i + 1) * 2] = row.weights[i];
  }
  const result = gl!.createTexture()!;
  gl!.activeTexture(gl!.TEXTURE1); gl!.bindTexture(gl!.TEXTURE_2D, result);
  gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.NEAREST);
  gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.NEAREST);
  gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
  gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
  try { gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RG32F, width, count, 0, gl!.RG, gl!.FLOAT, data); }
  catch (error) { gl!.deleteTexture(result); throw error; }
  finally { gl!.activeTexture(gl!.TEXTURE0); }
  return result;
}
function runCachedTextureResize(sourceTex: WebGLTexture, srcW: number, srcH: number, width: number, height: number, signal?: AbortSignal): ImageBitmap {
  const { program: p, uniforms: u } = pipeline();
  if (!reusableFbo) { reusableFbo = gl!.createFramebuffer(); fboVerified = false; }
  let horizontal: WebGLTexture | null = null, xs: WebGLTexture | null = null, ys: WebGLTexture | null = null;
  try {
    signal?.throwIfAborted();
    if (surface.width !== width) surface.width = width;
    if (surface.height !== height) surface.height = height;
    horizontal = texture(width, srcH);
    xs = weightTexture(srcW, width, 0, width);
    ys = weightTexture(srcH, height, 0, height);
    gl!.useProgram(p); gl!.activeTexture(gl!.TEXTURE0); gl!.uniform1i(u.image, 0);
    gl!.uniform1i(u.weights, 1);
    gl!.uniform2f(u.sourceOrigin, 0, 0);
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, reusableFbo);
    gl!.framebufferTexture2D(gl!.FRAMEBUFFER, gl!.COLOR_ATTACHMENT0, gl!.TEXTURE_2D, horizontal, 0);
    if (!fboVerified) {
      if (gl!.checkFramebufferStatus(gl!.FRAMEBUFFER) !== gl!.FRAMEBUFFER_COMPLETE) throw Error('Display sampling surface unavailable');
      fboVerified = true;
    }
    gl!.bindTexture(gl!.TEXTURE_2D, sourceTex); gl!.viewport(0, 0, width, srcH);
    gl!.activeTexture(gl!.TEXTURE1); gl!.bindTexture(gl!.TEXTURE_2D, xs); gl!.activeTexture(gl!.TEXTURE0);
    gl!.uniform2f(u.sourceSize, srcW, srcH);
    gl!.uniform2f(u.outputSize, width, srcH); gl!.uniform1i(u.vertical, 0);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null); gl!.bindTexture(gl!.TEXTURE_2D, horizontal); gl!.viewport(0, 0, width, height);
    gl!.activeTexture(gl!.TEXTURE1); gl!.bindTexture(gl!.TEXTURE_2D, ys); gl!.activeTexture(gl!.TEXTURE0);
    gl!.uniform2f(u.sourceSize, width, srcH);
    gl!.uniform2f(u.outputSize, width, height); gl!.uniform1i(u.vertical, 1);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    if (gl!.isContextLost()) throw Error('Display sampling graphics unavailable');
    return surface.transferToImageBitmap();
  } finally {
    gl!.deleteTexture(horizontal); gl!.deleteTexture(xs); gl!.deleteTexture(ys);
    if (gl?.isContextLost()) { clearCachedGpuTex(); program = null; uniforms = null; reusableFbo = null; fboVerified = false; }
  }
}

async function tiledResize(input: ImageBitmap, width: number, height: number, desktop = false, signal?: AbortSignal, cacheUrl?: string, fullRes = false) {
  // Desktop jobs already reserve at most 48 MP across both lanes. A 21 MP page
  // fits one hardware texture, avoiding fourteen overlapping 2048px uploads.
  const limit = Math.min(desktop ? 8192 : DISPLAY_TILE_LIMIT, gl!.getParameter(gl!.MAX_TEXTURE_SIZE));
  const fits = input.width <= limit && input.height <= limit;
  const tileWidth = fits ? width : samplingTileSize(input.width, width, limit, 512), tileHeight = fits ? height : samplingTileSize(input.height, height, limit, 128);
  if (tileWidth < 1 || tileHeight < 1) throw Error('Display sampling kernel exceeds tile');
  const { program: p, uniforms: u } = pipeline();
  if (!reusableFbo) { reusableFbo = gl!.createFramebuffer(); fboVerified = false; }
  const output = fits ? null : new OffscreenCanvas(width, height);
  const context = output ? output.getContext('2d')! : null;
  if (context) context.imageSmoothingEnabled = false;
  try {
    for (let top = 0; top < height; top += tileHeight) for (let left = 0; left < width; left += tileWidth) {
      const w = Math.min(tileWidth, width - left), h = Math.min(tileHeight, height - top);
      const x = samplingCrop(left, w, input.width, width), y = samplingCrop(top, h, input.height, height);
      const crop = x.first === 0 && y.first === 0 && x.length === input.width && y.length === input.height
        ? input : await createImageBitmap(input, x.first, y.first, x.length, y.length, { premultiplyAlpha: 'premultiply' });
      let source: WebGLTexture | null = null, horizontal: WebGLTexture | null = null, xs: WebGLTexture | null = null, ys: WebGLTexture | null = null;
      let keepSource = false;
      try {
        signal?.throwIfAborted();
        if (surface.width !== w) surface.width = w;
        if (surface.height !== h) surface.height = h;
        source = texture(crop.width, crop.height, crop); horizontal = texture(w, crop.height);
        xs = weightTexture(input.width, width, left, w); ys = weightTexture(input.height, height, top, h);
        gl!.useProgram(p); gl!.activeTexture(gl!.TEXTURE0); gl!.uniform1i(u.image, 0);
        gl!.uniform1i(u.weights, 1);
        gl!.uniform2f(u.sourceOrigin, x.first, y.first);
        gl!.bindFramebuffer(gl!.FRAMEBUFFER, reusableFbo);
        gl!.framebufferTexture2D(gl!.FRAMEBUFFER, gl!.COLOR_ATTACHMENT0, gl!.TEXTURE_2D, horizontal, 0);
        if (!fboVerified) {
          if (gl!.checkFramebufferStatus(gl!.FRAMEBUFFER) !== gl!.FRAMEBUFFER_COMPLETE) throw Error('Display sampling surface unavailable');
          fboVerified = true;
        }
        gl!.bindTexture(gl!.TEXTURE_2D, source); gl!.viewport(0, 0, w, crop.height);
        gl!.activeTexture(gl!.TEXTURE1); gl!.bindTexture(gl!.TEXTURE_2D, xs); gl!.activeTexture(gl!.TEXTURE0);
        gl!.uniform2f(u.sourceSize, crop.width, crop.height);
        gl!.uniform2f(u.outputSize, w, crop.height); gl!.uniform1i(u.vertical, 0);
        gl!.drawArrays(gl!.TRIANGLES, 0, 3);
        gl!.bindFramebuffer(gl!.FRAMEBUFFER, null); gl!.bindTexture(gl!.TEXTURE_2D, horizontal); gl!.viewport(0, 0, w, h);
        gl!.activeTexture(gl!.TEXTURE1); gl!.bindTexture(gl!.TEXTURE_2D, ys); gl!.activeTexture(gl!.TEXTURE0);
        gl!.uniform2f(u.sourceSize, w, crop.height);
        gl!.uniform2f(u.outputSize, w, h); gl!.uniform1i(u.vertical, 1);
        gl!.drawArrays(gl!.TRIANGLES, 0, 3);
        if (gl!.isContextLost()) throw Error('Display sampling graphics unavailable');
        if (fits) {
          if (desktop && cacheUrl && input.width * input.height <= MAX_CACHED_SRC_PIXELS) {
            clearCachedGpuTex();
            cachedGpuTex = { url: cacheUrl, tex: source, width: input.width, height: input.height, fullRes, timer: 0 };
            touchCachedGpuTex(cachedGpuTex);
            keepSource = true;
          }
          return surface.transferToImageBitmap();
        }
        const tile = surface.transferToImageBitmap();
        try { context!.drawImage(tile, left, top); } finally { tile.close(); }
      } finally {
        if (crop !== input) crop.close();
        if (!keepSource) gl!.deleteTexture(source);
        gl!.deleteTexture(horizontal); gl!.deleteTexture(xs); gl!.deleteTexture(ys);
      }
    }
    return output!.transferToImageBitmap();
  } finally {
    if (output) output.width = output.height = 1;
    if (gl?.isContextLost()) { clearCachedGpuTex(); program = null; uniforms = null; reusableFbo = null; fboVerified = false; }
  }
}

// No-WebGL / very small target fallback: read bounded strips, retaining only
// the filtered rows needed by the current vertical kernel.
function softwareResize(input: ImageBitmap, width: number, height: number) {
  const xs = samplingWeights(input.width, width), ys = samplingWeights(input.height, height);
  const stripHeight = Math.min(64, input.height), strip = new OffscreenCanvas(input.width, stripHeight);
  const read = strip.getContext('2d', { willReadFrequently: true })!;
  const output = new OffscreenCanvas(width, height), context = output.getContext('2d')!;
  const line = context.createImageData(width, 1), rows = new Map<number, Float32Array>();
  let stripTop = -stripHeight, data: Uint8ClampedArray<ArrayBufferLike> = new Uint8ClampedArray();
  try {
    for (let y = 0; y < height; y++) {
      const vertical = ys[y];
      for (const row of rows.keys()) { if (row >= vertical.first) break; rows.delete(row); }
      for (let sy = vertical.first; sy < vertical.first + vertical.weights.length; sy++) {
        if (rows.has(sy)) continue;
        if (sy < stripTop || sy >= stripTop + stripHeight) {
          stripTop = Math.floor(sy / stripHeight) * stripHeight;
          read.clearRect(0, 0, input.width, stripHeight);
          read.drawImage(input, 0, stripTop, input.width, Math.min(stripHeight, input.height - stripTop), 0, 0, input.width, Math.min(stripHeight, input.height - stripTop));
          data = read.getImageData(0, 0, input.width, stripHeight).data;
        }
        const row = new Float32Array(width * 4), offset = (sy - stripTop) * input.width * 4;
        for (let x = 0; x < width; x++) {
          const horizontal = xs[x], at = x * 4;
          for (let i = 0; i < horizontal.weights.length; i++) {
            const source = offset + (horizontal.first + i) * 4, weight = horizontal.weights[i], alpha = data[source + 3] / 255;
            row[at] += data[source] * alpha * weight; row[at + 1] += data[source + 1] * alpha * weight;
            row[at + 2] += data[source + 2] * alpha * weight; row[at + 3] += data[source + 3] * weight;
          }
        }
        rows.set(sy, row);
      }
      for (let x = 0; x < width; x++) {
        let r = 0, g = 0, b = 0, a = 0; const at = x * 4;
        for (let i = 0; i < vertical.weights.length; i++) {
          const row = rows.get(vertical.first + i)!, weight = vertical.weights[i];
          r += row[at] * weight; g += row[at + 1] * weight; b += row[at + 2] * weight; a += row[at + 3] * weight;
        }
        line.data[at] = a > .5 ? r * 255 / a : 0; line.data[at + 1] = a > .5 ? g * 255 / a : 0;
        line.data[at + 2] = a > .5 ? b * 255 / a : 0; line.data[at + 3] = a;
      }
      context.putImageData(line, 0, y);
    }
    return output.transferToImageBitmap();
  } finally { strip.width = strip.height = output.width = output.height = 1; }
}
// Compile while the reader is still fetching the first image's metadata/bytes.
if (gl) { try { pipeline(); } catch { program = null; } }
// Each lane owns just one request. Late cancels cannot accumulate or poison
// the next decode, and fetch can abort before allocating the whole blob.
let active: { id: number; controller: AbortController } | undefined;
type SamplingRequest = { id: number; bitmap?: ImageBitmap; url?: string; width: number; height: number; desktop?: boolean; originalWidth?: number; originalHeight?: number; hintWidth?: number; hintHeight?: number; cache?: boolean };
self.onmessage = async (event: MessageEvent<SamplingRequest | { cancel: number }>) => {
  if ('cancel' in event.data) {
    if (active?.id === event.data.cancel) active.controller.abort();
    return;
  }
  const { id, url, width, height, desktop, originalWidth, originalHeight, hintWidth, hintHeight, cache } = event.data;
  const controller = new AbortController(), { signal } = controller;
  active = { id, controller };
  let input = event.data.bitmap;
  const callerSuppliedBitmap = Boolean(input);
  let sampled: ImageBitmap | undefined;
  try {
    if (originalWidth && (!gl || gl.isContextLost())) throw Error('Use original image');
    const srcW = originalWidth || hintWidth || 0;
    const srcH = originalHeight || hintHeight || 0;
    const prescaleWidth = desktop && srcW && srcH
      && srcW >= width * 3 && srcH >= height * 3
      ? Math.min(srcW, width * 2)
      : 0;
    const canReuseCached = cachedGpuTex && cachedGpuTex.url === url && (
      cachedGpuTex.fullRes
        ? (!originalWidth || (cachedGpuTex.width === originalWidth && cachedGpuTex.height === originalHeight))
        : (width <= cachedGpuTex.width && height <= cachedGpuTex.height)
    );
    if (
      cache !== false && !input && url && desktop && gl && !gl.isContextLost()
      && canReuseCached
      && width >= 1 && height >= 1 && width * height <= 4_000_000
      && !preferDesktopViewportDisplay(originalWidth || hintWidth || cachedGpuTex!.width, originalHeight || hintHeight || cachedGpuTex!.height)
    ) {
      touchCachedGpuTex(cachedGpuTex!);
      try {
        sampled = runCachedTextureResize(cachedGpuTex!.tex, cachedGpuTex!.width, cachedGpuTex!.height, width, height, signal);
        signal.throwIfAborted();
        if (originalWidth && gl.isContextLost()) throw Error('Display context lost');
        self.postMessage({ id, bitmap: sampled, recreate: gl.isContextLost() === true }, { transfer: [sampled] });
        sampled = undefined;
        return;
      } catch (error) {
        if (signal.aborted) throw error;
        clearCachedGpuTex();
      }
    }
    if (!input && url) {
      const response = await fetch(url, { signal }); signal.throwIfAborted();
      if (!response.ok) throw Error('Display source unavailable');
      const blob = await response.blob();
      signal.throwIfAborted();
      if (!desktop && preferNativeImageDisplay(0, 0, blob.size)) throw Error('Use native image display');
      input = prescaleWidth
        ? await createImageBitmap(blob, { resizeWidth: prescaleWidth, resizeQuality: 'high', premultiplyAlpha: 'premultiply' })
        : await createImageBitmap(blob, { premultiplyAlpha: 'premultiply' });
      if (!originalWidth && prescaleWidth && (input.width < width || input.height < height)) {
        input.close();
        input = undefined;
        signal.throwIfAborted();
        input = await createImageBitmap(blob, { premultiplyAlpha: 'premultiply' });
      }
    }
    signal.throwIfAborted();
    if (!input || width < 1 || height < 1 || width * height > 4_000_000) throw Error('Invalid display size');
    if (originalWidth) {
      const expectedHeight = prescaleWidth ? Math.round(prescaleWidth * originalHeight! / originalWidth) : originalHeight!;
      const geometryOk = prescaleWidth
        ? Math.abs(input.width - prescaleWidth) <= 2 && Math.abs(input.height - expectedHeight) <= 3
        : input.width === originalWidth && input.height === originalHeight;
      if (!geometryOk || !gl || gl.isContextLost()) throw Error('Use original image geometry');
    }
    if (desktop ? preferDesktopViewportDisplay(originalWidth || hintWidth || input.width, originalHeight || hintHeight || input.height) : preferNativeImageDisplay(input.width, input.height)) throw Error('Use native image display');
    if (gl && !gl.isContextLost()) {
      const cacheUrl = (cache !== false && desktop && url && !callerSuppliedBitmap) ? url : undefined;
      try { sampled = await tiledResize(input, width, height, desktop, signal, cacheUrl, !prescaleWidth); }
      catch (error) {
        if (originalWidth || signal.aborted) throw error;
        sampled = softwareResize(input, width, height);
      }
    }
    else sampled = softwareResize(input, width, height);
    signal.throwIfAborted();
    if (originalWidth && gl?.isContextLost()) throw Error('Display context lost');
    self.postMessage({ id, bitmap: sampled, recreate: gl?.isContextLost() === true }, { transfer: [sampled] });
    sampled = undefined;
  } catch {
    const lost = gl?.isContextLost() === true;
    // Retry unavailable graphics through the ordinary image-backed path,
    // including its original software Lanczos fallback.
    const useImage = Boolean(originalWidth && !signal.aborted && (!gl || lost || input));
    self.postMessage({ id, error: true, cancelled: signal.aborted, recreate: lost, useImage });
  }
  finally { input?.close(); sampled?.close(); active = undefined; }
};
