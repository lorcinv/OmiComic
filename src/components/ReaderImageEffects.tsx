import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ImageAdjustments } from '../../electron/shared/readerPreferences';
import { queueImageProcessing, processingPreviewSize, processingPreviewEdge, processingPreviewPixels } from '../reader/processingClient';
import useReaderDisplaySampling from '../hooks/useReaderDisplaySampling';
import { alignDisplayRaster } from '../reader/displayGeometry';
import useReaderViewportRaster from '../hooks/useReaderViewportRaster';
import { preferDesktopViewportDisplay } from '../reader/desktopDisplayPolicy';
import { isAndroid } from '../platform';

// The viewport and the page handoff observe the same load event. Submit a
// single decode for that element, without retaining the image after unmount.
const decoding = new WeakMap<HTMLImageElement, Promise<void>>();
export function decodeReaderImage(image: HTMLImageElement) {
  let pending = decoding.get(image);
  if (!pending) {
    pending = image.decode().finally(() => decoding.delete(image));
    decoding.set(image, pending);
  }
  return pending;
}

export function imageFilter(settings: ImageAdjustments, gammaId: string): string {
  if (!settings.enabled || settings.gamma === 1 && settings.brightness === 100 && settings.contrast === 100 && settings.warmth === 0 && !settings.grayscale && !settings.invert) return 'none';
  return `${settings.gamma !== 1 ? `url("#${gammaId}") ` : ''}brightness(${settings.brightness / 100}) contrast(${settings.contrast / 100}) sepia(${settings.warmth * .0035}) grayscale(${settings.grayscale ? 1 : 0}) invert(${settings.invert ? 1 : 0})`;
}
export function GammaFilter({ id, gamma }: { id: string; gamma: number }) {
  return <svg width="0" height="0" aria-hidden="true" className="reader-filter-definitions"><defs><filter id={id} colorInterpolationFilters="sRGB"><feComponentTransfer>
    <feFuncR type="gamma" amplitude="1" exponent={1 / gamma} offset="0" />
    <feFuncG type="gamma" amplitude="1" exponent={1 / gamma} offset="0" />
    <feFuncB type="gamma" amplitude="1" exponent={1 / gamma} offset="0" />
  </feComponentTransfer></filter></defs></svg>;
}
export default function ReaderImageEffects({ panoramaPixels, children, directUrl, placeholder, serialSampling, allowOffscreenMotion = false, samplingRank, requireOriginal = false, deferOffscreenOriginal = false, allowProgressiveOriginal = false, rotated = false, settings, gammaId, sourceKey, alignmentKey = '', layoutKey = '', processable = true, sampleable = true, onRasterBytes, onPrepared, onReadinessChange, sourceWidth, sourceHeight, sourceBytes, nativeZoom = false, viewportActive = true, samplingPriority, deferSampling = false, parallelDecode = false }: { panoramaPixels?: {url:string;decoded:boolean}; children: ReactNode; directUrl?: string; placeholder?: ReactNode; serialSampling?: boolean; allowOffscreenMotion?: boolean; samplingRank?: number; requireOriginal?: boolean; deferOffscreenOriginal?: boolean; allowProgressiveOriginal?: boolean; rotated?: boolean; settings: ImageAdjustments; gammaId: string; sourceKey: string; alignmentKey?: string; layoutKey?: string; processable?: boolean; sampleable?: boolean; onRasterBytes?: (bytes: number) => void; onPrepared?: () => void; onReadinessChange?: (ready:boolean) => void; sourceWidth?: number; sourceHeight?: number; sourceBytes?: number; nativeZoom?: boolean; viewportActive?: boolean; samplingPriority?: boolean; deferSampling?: boolean; parallelDecode?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false), [sizeKey, setSizeKey] = useState('');
  const [processed, setProcessed] = useState<{ url: string; key: string; source: string } | null>(null), [status, setStatus] = useState('');
  const processedOwner = useRef<{ url: string; key: string; source: string } | null>(null);
  const [decodedProcessed, setDecodedProcessed] = useState<string | null>(null);
  const effectiveSampleable = sampleable && !rotated;
  const desktopImage = !isAndroid() && effectiveSampleable && processable;
  const [width = 0, height = 0] = sizeKey.split(':').map(Number);
  const needsViewport = desktopImage && (nativeZoom || width * height > processingPreviewPixels || Math.max(width, height) > processingPreviewEdge || preferDesktopViewportDisplay(sourceWidth, sourceHeight));
  // Use the visible source region when a complete preview would undersample it.
  const processing = !deferSampling && !needsViewport && settings.enabled && processable && (settings.denoise > 0 || settings.sharpen > 0);
  const processingKey = JSON.stringify([sourceKey, sizeKey, settings.denoise, settings.sharpen]);
  const processedUrl = processed?.source === sourceKey ? processed.url : null;
  useLayoutEffect(() => {
    const element = host.current;
    if (!element || !processable || (!desktopImage && !processing)) return;
    const measure = () => {
      const box = element.getBoundingClientRect(), density = window.devicePixelRatio || 1;
      const scale = Number(element.closest<HTMLElement>('.reader-page-spread')?.style.scale) || 1;
      const cssW = element.offsetWidth || box.width / scale;
      const cssH = element.offsetHeight || box.height / scale;
      const w = Math.min(sourceWidth || Infinity, Math.round(cssW * density));
      const h = Math.min(sourceHeight || Infinity, Math.round(cssH * density));
      setSizeKey(`${w}:${h}`);
    };
    const resize = new ResizeObserver(measure);
    resize.observe(element); window.addEventListener('resize', measure); measure();
    return () => { resize.disconnect(); window.removeEventListener('resize', measure); };
  }, [desktopImage, processable, processing, sourceWidth, sourceHeight, layoutKey]);
  useEffect(() => {
    const element = host.current;
    if (!element || !processing) return;
    const observer = new IntersectionObserver(entries => setVisible(entries[0]?.isIntersecting ?? false), { root: element.closest('.reader-stage'), rootMargin: '400%', threshold: 0 });
    observer.observe(element);
    return () => { observer.disconnect(); setVisible(false); };
  }, [processing]);
  const previousProcessing = useRef({ source: '', parameters: '' });
  useEffect(() => () => {
    const owned = processedOwner.current;
    if (owned?.source === sourceKey) { URL.revokeObjectURL(owned.url); processedOwner.current = null; }
  }, [sourceKey]);
  useEffect(() => {
    setStatus('');
    if (!processing || !visible || !width || !height) return;
    if (processedOwner.current?.key === processingKey) return;
    const parameters = JSON.stringify([settings.denoise, settings.sharpen]);
    const adjusting = previousProcessing.current.source === sourceKey && previousProcessing.current.parameters !== parameters;
    previousProcessing.current = { source: sourceKey, parameters };
    let cancelled = false, dispose = () => {};
    const delay = window.setTimeout(() => {
      setStatus('正在处理画面…');
      dispose = queueImageProcessing(async () => {
        const image = host.current?.querySelector('.reader-effects-original img,.reader-effects-original canvas') as HTMLImageElement | HTMLCanvasElement | null;
        if (!image) throw new Error('No raster source');
        if (image instanceof HTMLImageElement) await decodeReaderImage(image);
        if (cancelled) throw new Error('Cancelled');
        const width = image instanceof HTMLImageElement ? image.naturalWidth : image.width;
        const height = image instanceof HTMLImageElement ? image.naturalHeight : image.height;
        const box = image.getBoundingClientRect();
        const target = processingPreviewSize(width, height, box.width, box.height, window.devicePixelRatio || 1);
        return createImageBitmap(image, { resizeWidth: target.width, resizeHeight: target.height, resizeQuality: 'high' });
      }, settings.denoise, settings.sharpen, result => {
        if (cancelled) return;
        if (result.blob) {
          const url = URL.createObjectURL(result.blob);
          if (processedOwner.current) URL.revokeObjectURL(processedOwner.current.url);
          processedOwner.current = { url, key: processingKey, source: sourceKey };
          setProcessed({ url, key: processingKey, source: sourceKey }); setStatus('');
        }
        else setStatus(result.error ?? '');
      });
    }, adjusting ? 100 : 0);
    return () => { cancelled = true; clearTimeout(delay); dispose(); };
  }, [processingKey, processing, visible]);
  const displayProcessed = !nativeZoom && processing && processedUrl && processedUrl === decodedProcessed;
  // Both surfaces can coexist during zoom. Keep accounting with the source
  // owner, including its final release when another book reuses this element.
  const allocations=useMemo(()=>{let sampled=0,viewport=0;const owner=onRasterBytes;return {
    sampled:(bytes:number)=>{sampled=bytes;owner?.(sampled+viewport);},
    viewport:(bytes:number)=>{viewport=bytes;owner?.(sampled+viewport);},
  };},[sourceKey]);
  // The effect worker already prepares a display-sized image, as in 1.1.38.
  // Resampling it again costs a second job and softens the same pixels twice.
  // Fit-size antialiasing stays off-thread. Its readiness lets the reader
  // retain the previous spread until the incoming display surface is ready.
  // Every enlargement uses the source viewport immediately.
  const direct = desktopImage && placeholder ? directUrl : undefined;
  // The direct fit cache always contains unprocessed pixels. CSS filters are
  // applied outside this canvas, and adjusted pixels have their own processingKey.
  const sampled = useReaderDisplaySampling(host, sourceKey, !deferSampling && effectiveSampleable && processable && (!processing || !!direct),
    false, allocations.sampled, { width: sourceWidth, height: sourceHeight, encodedBytes: sourceBytes, parallelDecode, directUrl: direct, serialSampling, allowOffscreenMotion, priorityRank: samplingRank,
      wideParallel: !isAndroid() && !serialSampling,
      effectsKey: direct && settings.enabled ? `${settings.denoise}:${settings.sharpen}` : '0:0' },
    layoutKey, samplingPriority, !isAndroid(), needsViewport || processing);
  const fitPrepared = processing ? Boolean(displayProcessed || status && status !== '正在处理画面…') : sampled.prepared;
  const retainViewport = useRef(false);
  if (needsViewport) retainViewport.current = true;
  else if (fitPrepared) retainViewport.current = false;
  const viewportEnabled = viewportActive && !deferSampling && desktopImage && (needsViewport || retainViewport.current);
  // A newly mounted JPEG may be complete while its asynchronous decode is
  // still pending. Keep the fitted pixels and draw only the latest zoom.
  const [decodedOriginal, setDecodedOriginal] = useState('');
  const waitForOriginal = Boolean(direct && decodedOriginal !== direct);
  // Keep the fitted surface's existing identity across a mode switch.
  // The sampling hook already checks currentSrc and the physical target.
  const viewportSource = sourceKey;
  const viewport = useReaderViewportRaster(host,viewportSource,viewportEnabled && !waitForOriginal,allocations.viewport,settings.enabled?settings.denoise:0,settings.enabled?settings.sharpen:0,alignmentKey,Boolean(panoramaPixels));
  // The fitted canvas remains visible until the original viewport takes over.
  const showFit = sampled.ready || Boolean(sampled.retained && (needsViewport ? !viewport.ready : processing ? !fitPrepared : Boolean(direct && waitForOriginal)));
  const lazyOriginal = Boolean(direct && deferOffscreenOriginal && (needsViewport || retainViewport.current) && !processing && !requireOriginal && !sampled.needOriginal);
  const [nearViewport, setNearViewport] = useState(false);
  useEffect(() => {
    if (!lazyOriginal) { setNearViewport(false); return; }
    const element = host.current;
    if (!element || typeof IntersectionObserver !== 'function') { setNearViewport(true); return; }
    const observer = new IntersectionObserver(entries => {
      setNearViewport(entries[entries.length - 1]?.isIntersecting ?? false);
    }, { root: element.closest('.reader-stage'), rootMargin: '80%', threshold: 0 });
    observer.observe(element);
    return () => { observer.disconnect(); setNearViewport(false); };
  }, [lazyOriginal, sourceKey]);
  const usePlaceholder = Boolean(
    direct && (
      deferSampling
      || (!processing && !requireOriginal && !sampled.needOriginal
        && (!(needsViewport || retainViewport.current) || !viewportActive && !samplingPriority || lazyOriginal && !nearViewport))
    )
  );
  useLayoutEffect(() => {
    const image = host.current?.querySelector<HTMLImageElement>('.reader-effects-original img');
    if (!direct || usePlaceholder || !image) { setDecodedOriginal(''); return; }
    let disposed = false;
    const loaded = async () => {
      try { await decodeReaderImage(image); } catch { if (!image.complete || !image.naturalWidth) return; }
      if (!disposed && image.isConnected && (image.src === direct || image.currentSrc === direct || image.getAttribute('src') === direct)) setDecodedOriginal(direct);
    };
    // A switch from effects to zoom can reuse an already-loaded element.
    if (image.complete && image.naturalWidth) void loaded();
    else image.addEventListener('load', loaded);
    return () => { disposed = true; image.removeEventListener('load', loaded); };
  }, [direct, usePlaceholder]);
  const finalPrepared = deferSampling ? false : processing ? fitPrepared : needsViewport ? !viewportActive || viewport.ready
    : !effectiveSampleable ? true : sampled.prepared && !(sampled.needOriginal && waitForOriginal);
  const displayPending = !isAndroid() && processable ? !finalPrepared : sampled.pending;
  // The existing image load callback owns decode. Only a native-size or
  // enlarged original can satisfy first-pixel quality without a sampled layer.
  const originalDrawable = Boolean(panoramaPixels?.url && panoramaPixels.decoded && desktopImage
    && !(settings.enabled && (settings.denoise>0 || settings.sharpen>0))
    && sourceWidth && sourceHeight && (width>=sourceWidth || height>=sourceHeight));
  const hidePending = displayPending && !(originalDrawable && !showFit && !displayProcessed)
    && !(allowProgressiveOriginal && !direct && !processing && !needsViewport && !showFit && !displayProcessed);
  const prepared = useRef(onPrepared); prepared.current = onPrepared;
  const readiness = useRef(onReadinessChange); readiness.current = onReadinessChange;
  useLayoutEffect(() => {
    const canvas = sampled.canvas.current, element = host.current;
    if (!showFit || !canvas || !element) return;
    const align = (event?: Event) => {
      if ((event as CustomEvent<{ displayAligned?: boolean }> | undefined)?.detail?.displayAligned) return;
      alignDisplayRaster(canvas, element);
      element.querySelectorAll<HTMLCanvasElement>('.reader-quality-transition').forEach(overlay => alignDisplayRaster(overlay, element));
    };
    const spread = element.closest('.reader-page-spread');
    spread?.addEventListener('omi-reader-aligned', align); align();
    return () => spread?.removeEventListener('omi-reader-aligned', align);
  }, [showFit, sampled.revision, sourceKey, alignmentKey]);
  useLayoutEffect(() => { readiness.current?.(finalPrepared); if (finalPrepared) prepared.current?.(); return () => readiness.current?.(false); }, [sourceKey, finalPrepared]);
  return <div ref={host} className={`reader-effects ${displayProcessed ? 'has-processed-image' : ''} ${showFit ? 'has-display-raster' : ''} ${hidePending ? 'is-display-pending' : ''}`} style={{ filter: imageFilter(settings, gammaId) }} data-display-sampling={displayPending ? 'pending' : sampled.ready ? 'ready' : 'original'} data-processing={status === '正在处理画面…' ? 'pending' : status ? 'error' : displayProcessed ? 'ready' : 'original'}>
    <div className="reader-effects-original">{usePlaceholder ? placeholder : children}</div>
    {processedUrl && <img className="reader-processed-image" src={processedUrl} style={displayProcessed ? undefined : {visibility:'hidden'}} alt="" aria-hidden="true" draggable={false} onLoad={async event => { const img=event.currentTarget,url=processedUrl;try{await img.decode();}catch{return;}if(img.isConnected)setDecodedProcessed(url); }} />}
    {effectiveSampleable && processable && <canvas ref={sampled.canvas} width={0} height={0} className="reader-display-raster" aria-hidden="true" />}
    {viewportEnabled && <canvas ref={viewport.canvas} width={0} height={0} className="reader-viewport-raster" aria-hidden="true" />}
    {status && <span className="reader-processing-status" role={status.includes('失败') || status.includes('无法') || status.includes('超时') ? 'alert' : 'status'}>{status}</span>}
  </div>;
}
