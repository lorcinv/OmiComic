import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ImageAdjustments } from '../../electron/shared/readerPreferences';
import { queueImageProcessing, processingPreviewSize, processingPreviewEdge, processingPreviewPixels, type ImageProcessingHandle } from '../reader/processingClient';
import useReaderDisplaySampling from '../hooks/useReaderDisplaySampling';
import { afterDisplaySamplingMotion, displaySamplingMoving, queueDisplayRasterCommit } from '../reader/displaySampling';
import { alignDisplayRaster, alignDisplayRasterLayout } from '../reader/displayGeometry';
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
function readInlineBox(element: HTMLElement): { width: number; height: number } | null {
  const child = element.querySelector<HTMLElement>('.reader-effects-original > .reader-image');
  const w = child ? Number.parseFloat(child.style.width) : 0;
  const h = child ? Number.parseFloat(child.style.height) : 0;
  return w > 0 && h > 0 ? { width: w, height: h } : null;
}

export default function ReaderImageEffects({ panoramaPixels, children, directUrl, placeholder, serialSampling, allowOffscreenMotion = false, samplingRank, requireOriginal = false, deferOffscreenOriginal = false, allowProgressiveOriginal = false, rotated = false, settings, gammaId, sourceKey, alignmentKey = '', layoutKey = '', processable = true, sampleable = true, onRasterBytes, onPrepared, onReadinessChange, sourceWidth, sourceHeight, sourceBytes, nativeZoom = false, viewportActive = true, samplingPriority, deferSampling = false, parallelDecode = false }: { panoramaPixels?: {url:string;decoded:boolean}; children: ReactNode; directUrl?: string; placeholder?: ReactNode; serialSampling?: boolean; allowOffscreenMotion?: boolean; samplingRank?: number; requireOriginal?: boolean; deferOffscreenOriginal?: boolean; allowProgressiveOriginal?: boolean; rotated?: boolean; settings: ImageAdjustments; gammaId: string; sourceKey: string; alignmentKey?: string; layoutKey?: string; processable?: boolean; sampleable?: boolean; onRasterBytes?: (bytes: number) => void; onPrepared?: () => void; onReadinessChange?: (ready:boolean) => void; sourceWidth?: number; sourceHeight?: number; sourceBytes?: number; nativeZoom?: boolean; viewportActive?: boolean; samplingPriority?: boolean; deferSampling?: boolean; parallelDecode?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const sizeBoxRef = useRef<{ width: number; height: number } | null>(null);
  const alignCanvasForState = (canvas: HTMLCanvasElement, element: HTMLElement): (() => void) => {
    if (displaySamplingMoving() && sizeBoxRef.current && sizeBoxRef.current.width > 0 && sizeBoxRef.current.height > 0) {
      const spreadScale = Number(element.closest<HTMLElement>('.reader-page-spread')?.style.scale) || 1;
      alignDisplayRasterLayout(canvas, sizeBoxRef.current.width, sizeBoxRef.current.height, window.devicePixelRatio || 1, spreadScale);
      return afterDisplaySamplingMotion(() => {
        if (canvas.isConnected && canvas.width && canvas.height && host.current === element) {
          alignDisplayRaster(canvas, element);
        }
      });
    }
    alignDisplayRaster(canvas, element);
    return () => {};
  };
  const [visible, setVisible] = useState(false), [sizeKey, setSizeKey] = useState('');
  const [processed, setProcessed] = useState<{ url: string; key: string; source: string } | null>(null), [status, setStatus] = useState('');
  const [processedBitmap, setProcessedBitmap] = useState<{ key: string; source: string } | null>(null);
  const processedCanvas = useRef<HTMLCanvasElement>(null);
  const pendingBitmapRef = useRef<{ bitmap: ImageBitmap; key: string; source: string } | null>(null);
  const processedOwner = useRef<{ url: string; key: string; source: string } | null>(null);
  const processingJob = useRef<ImageProcessingHandle>();
  const effectiveProcessingUrgent = samplingPriority ?? ((samplingRank ?? 0) < 20);
  const processingPriority = useRef({ urgent: effectiveProcessingUrgent, rank: samplingRank ?? 0 });
  processingPriority.current = { urgent: effectiveProcessingUrgent, rank: samplingRank ?? 0 };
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
    let measureWait = () => {};
    let alignWait = () => {};
    const measure = () => {
      measureWait();
      measureWait = () => {};
      if (displaySamplingMoving()) {
        const inline = readInlineBox(element) ?? sizeBoxRef.current;
        if (!inline) {
          measureWait = afterDisplaySamplingMotion(measure);
          return;
        }
        sizeBoxRef.current = inline;
        const density = window.devicePixelRatio || 1;
        const w = Math.min(sourceWidth || Infinity, Math.round(inline.width * density));
        const h = Math.min(sourceHeight || Infinity, Math.round(inline.height * density));
        if (processedCanvas.current && processedCanvas.current.width && processedCanvas.current.height) {
          alignWait();
          alignWait = alignCanvasForState(processedCanvas.current, element);
        }
        setSizeKey(`${w}:${h}`);
        return;
      }
      const box = element.getBoundingClientRect(), density = window.devicePixelRatio || 1;
      const scale = Number(element.closest<HTMLElement>('.reader-page-spread')?.style.scale) || 1;
      const cssW = element.offsetWidth || box.width / scale;
      const cssH = element.offsetHeight || box.height / scale;
      if (cssW > 0 && cssH > 0) sizeBoxRef.current = { width: cssW, height: cssH };
      const w = Math.min(sourceWidth || Infinity, Math.round(cssW * density));
      const h = Math.min(sourceHeight || Infinity, Math.round(cssH * density));
      if (processing && displayedProcessedRef.current && processedCanvas.current && w > 0 && h > 0 && w * h <= processingPreviewPixels && Math.max(w, h) <= processingPreviewEdge) {
        const orig = element.querySelector<HTMLImageElement | HTMLCanvasElement>('.reader-effects-original img,.reader-effects-original canvas');
        const origReady = orig instanceof HTMLImageElement ? (orig.complete && orig.naturalWidth > 0) : Boolean(orig && orig.width > 0 && orig.height > 0);
        const srcW = sourceWidth || (orig instanceof HTMLImageElement ? orig.naturalWidth : orig?.width || 0);
        const srcH = sourceHeight || (orig instanceof HTMLImageElement ? orig.naturalHeight : orig?.height || 0);
        if (srcW > 0 && srcH > 0) {
          const target = processingPreviewSize(srcW, srcH, w, h, 1);
          const canvas = processedCanvas.current;
          if (orig && origReady && (canvas.width !== target.width || canvas.height !== target.height)) {
            try {
              canvas.width = target.width;
              canvas.height = target.height;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(orig, 0, 0, target.width, target.height);
              }
              alignWait();
              alignWait = alignCanvasForState(canvas, element);
              allocations.processed(canvas.width * canvas.height * 4);
              syncPaintedResizeRef.current = true;
            } catch {}
          } else if (canvas.width && canvas.height) {
            alignWait();
            alignWait = alignCanvasForState(canvas, element);
          }
        } else if (processedCanvas.current.width && processedCanvas.current.height) {
          alignWait();
          alignWait = alignCanvasForState(processedCanvas.current, element);
        }
        triggerResizeProcessingRef.current?.(w, h);
      } else if (processedCanvas.current && processedCanvas.current.width && processedCanvas.current.height) {
        alignWait();
        alignWait = alignCanvasForState(processedCanvas.current, element);
      }
      setSizeKey(`${w}:${h}`);
    };
    const resize = new ResizeObserver(measure);
    resize.observe(element); window.addEventListener('resize', measure); measure();
    return () => { measureWait(); alignWait(); resize.disconnect(); window.removeEventListener('resize', measure); };
  }, [desktopImage, processable, processing, sourceWidth, sourceHeight, layoutKey]);
  useEffect(() => {
    const element = host.current;
    if (!element || !processing) { setVisible(false); return; }
    const observer = new IntersectionObserver(entries => setVisible(entries[0]?.isIntersecting ?? false), { root: element.closest('.reader-stage'), rootMargin: panoramaPixels || allowOffscreenMotion ? '150%' : '400%', threshold: 0 });
    observer.observe(element);
    return () => { observer.disconnect(); };
  }, [processing, Boolean(panoramaPixels), allowOffscreenMotion]);
  const previousProcessing = useRef({ source: '', parameters: '' });
  const activeJobRef = useRef<{ sourceKey: string; params: string; key: string; cancel: ImageProcessingHandle } | null>(null);
  const adjustTimerRef = useRef<number | null>(null);
  const latestWantRef = useRef<{ sourceKey: string; params: string; key: string; width: number; height: number; denoise: number; sharpen: number; processing: boolean; visible: boolean } | null>(null);
  const displayedProcessedRef = useRef(false);
  const processedBitmapRef = useRef(processedBitmap);
  processedBitmapRef.current = processedBitmap;
  const triggerResizeProcessingRef = useRef<((w: number, h: number) => void) | null>(null);
  const syncPaintedResizeRef = useRef(false);
  const runtimePropsRef = useRef({ desktopImage, rotated, directUrl, sourceWidth, sourceHeight });
  runtimePropsRef.current = { desktopImage, rotated, directUrl, sourceWidth, sourceHeight };
  const motionStartWaitRef = useRef<() => void>(() => {});
  const pendingCommitRef = useRef<(() => void) | null>(null);
  const inlineAlignWaitRef = useRef<() => void>(() => {});
  // Both surfaces can coexist during zoom. Keep accounting with the source
  // owner, including its final release when another book reuses this element.
  const allocations=useMemo(()=>{let sampled=0,viewport=0,processedBytes=0,processedWait=()=>{};const owner=onRasterBytes;const emit=()=>owner?.(sampled+viewport+processedBytes);return {
    sampled:(bytes:number)=>{sampled=bytes;emit();},
    viewport:(bytes:number)=>{viewport=bytes;emit();},
    processed:(bytes:number)=>{processedBytes=bytes;processedWait();processedWait=afterDisplaySamplingMotion(()=>emit());},
    disposeProcessed:()=>{processedWait();processedWait=()=>{};processedBytes=0;emit();},
  };},[sourceKey]);
  const cancelActiveJob = () => {
    if (adjustTimerRef.current !== null) {
      clearTimeout(adjustTimerRef.current);
      adjustTimerRef.current = null;
    }
    motionStartWaitRef.current();
    motionStartWaitRef.current = () => {};
    pendingCommitRef.current?.();
    pendingCommitRef.current = null;
    inlineAlignWaitRef.current();
    inlineAlignWaitRef.current = () => {};
    const active = activeJobRef.current;
    if (active) {
      activeJobRef.current = null;
      if (processingJob.current === active.cancel) processingJob.current = undefined;
      active.cancel();
    }
  };
  useEffect(() => {
    processingJob.current?.prioritize?.(effectiveProcessingUrgent, samplingRank ?? 0);
  }, [effectiveProcessingUrgent, samplingRank]);
  useEffect(() => () => {
    const owned = processedOwner.current;
    if (owned?.source === sourceKey) { URL.revokeObjectURL(owned.url); processedOwner.current = null; }
    if (pendingBitmapRef.current?.source === sourceKey) {
      pendingBitmapRef.current.bitmap.close();
      pendingBitmapRef.current = null;
    }
    allocations.disposeProcessed();
  }, [sourceKey, allocations]);
  useEffect(() => {
    if (!processing) {
      cancelActiveJob();
      triggerResizeProcessingRef.current = null;
      syncPaintedResizeRef.current = false;
      setStatus('');
      if (pendingBitmapRef.current) {
        pendingBitmapRef.current.bitmap.close();
        pendingBitmapRef.current = null;
      }
      setProcessedBitmap(null);
      allocations.processed(0);
    } else {
      setStatus('');
    }
    return () => cancelActiveJob();
  }, [sourceKey, processing, visible]);
  useEffect(() => {
    const parameters = JSON.stringify([settings.denoise, settings.sharpen]);
    const want = { sourceKey, params: parameters, key: processingKey, width, height, denoise: settings.denoise, sharpen: settings.sharpen, processing, visible };
    latestWantRef.current = want;
    if (adjustTimerRef.current !== null) {
      clearTimeout(adjustTimerRef.current);
      adjustTimerRef.current = null;
    }
    if (!processing || !visible) {
      triggerResizeProcessingRef.current = null;
      return;
    }
    const startJob = (jobWant: NonNullable<typeof latestWantRef.current>) => {
      const rp = runtimePropsRef.current;
      const directProcessingUrl = rp.desktopImage && !rp.rotated && rp.directUrl && rp.sourceWidth && rp.sourceHeight ? rp.directUrl : undefined;
      const gpuFullSource = Boolean(!directProcessingUrl && rp.desktopImage && rp.sourceWidth && rp.sourceHeight && rp.sourceWidth <= 8192 && rp.sourceHeight <= 8192);
      if (!displayedProcessedRef.current) setStatus('正在处理画面…');
      const { urgent, rank } = processingPriority.current;
      const target = (directProcessingUrl || gpuFullSource) ? processingPreviewSize(rp.sourceWidth!, rp.sourceHeight!, jobWant.width, jobWant.height, 1) : undefined;
      const jobRecord: { sourceKey: string; params: string; key: string; cancel: ImageProcessingHandle } = {
        sourceKey: jobWant.sourceKey,
        params: jobWant.params,
        key: jobWant.key,
        cancel: () => {},
      };
      activeJobRef.current = jobRecord;
      const prepare = directProcessingUrl ? null : async () => {
        const image = host.current?.querySelector('.reader-effects-original img,.reader-effects-original canvas') as HTMLImageElement | HTMLCanvasElement | null;
        if (!image) throw new Error('No raster source');
        if (image instanceof HTMLImageElement) await decodeReaderImage(image);
        if (activeJobRef.current?.key !== jobWant.key) throw new Error('Cancelled');
        const imgW = image instanceof HTMLImageElement ? image.naturalWidth : image.width;
        const imgH = image instanceof HTMLImageElement ? image.naturalHeight : image.height;
        if (gpuFullSource && imgW === rp.sourceWidth && imgH === rp.sourceHeight) {
          return createImageBitmap(image, { premultiplyAlpha: 'premultiply' });
        }
        const box = image.getBoundingClientRect();
        const resizeTarget = processingPreviewSize(imgW, imgH, box.width, box.height, window.devicePixelRatio || 1);
        return createImageBitmap(image, { resizeWidth: resizeTarget.width, resizeHeight: resizeTarget.height, resizeQuality: 'high', premultiplyAlpha: 'premultiply' });
      };
      const applyProcessedBitmap = (bitmap: ImageBitmap) => {
        const canvas = processedCanvas.current;
        if (canvas && displayedProcessedRef.current && processedBitmapRef.current?.source === jobWant.sourceKey && !processedOwner.current) {
          pendingBitmapRef.current?.bitmap.close();
          pendingBitmapRef.current = null;
          const next = latestWantRef.current;
          if (syncPaintedResizeRef.current && next && next.processing && next.visible && next.sourceKey === jobWant.sourceKey && next.params === jobWant.params && next.key !== jobWant.key) {
            bitmap.close();
            startJob(next);
            return;
          }
          syncPaintedResizeRef.current = false;
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const ctx = canvas.getContext('2d');
          if (ctx) ctx.drawImage(bitmap, 0, 0);
          bitmap.close();
          if (host.current) {
            inlineAlignWaitRef.current();
            inlineAlignWaitRef.current = alignCanvasForState(canvas, host.current);
          }
          allocations.processed(canvas.width * canvas.height * 4);
          setProcessedBitmap({ key: jobWant.key, source: jobWant.sourceKey });
          setStatus('');
        } else {
          pendingBitmapRef.current?.bitmap.close();
          pendingBitmapRef.current = { bitmap, key: jobWant.key, source: jobWant.sourceKey };
          if (processedOwner.current) { URL.revokeObjectURL(processedOwner.current.url); processedOwner.current = null; }
          setProcessed(null);
          setProcessedBitmap({ key: jobWant.key, source: jobWant.sourceKey });
          setStatus('');
        }
        const next = latestWantRef.current;
        if (next && next.processing && next.visible && next.sourceKey === jobWant.sourceKey && next.params === jobWant.params && next.key !== jobWant.key) {
          startJob(next);
        }
      };
      const dispose = queueImageProcessing(prepare, jobWant.denoise, jobWant.sharpen, result => {
        if (activeJobRef.current?.key !== jobWant.key) { result.bitmap?.close(); return; }
        if (result.bitmap) {
          if (displaySamplingMoving()) {
            const bitmap = result.bitmap;
            const removeCommit = queueDisplayRasterCommit(() => {
              pendingCommitRef.current = null;
              if (activeJobRef.current?.key !== jobWant.key) { bitmap.close(); return; }
              activeJobRef.current = null;
              if (processingJob.current === jobRecord.cancel) processingJob.current = undefined;
              applyProcessedBitmap(bitmap);
            }, processingPriority.current.urgent);
            pendingCommitRef.current = () => {
              if (removeCommit()) {
                if (activeJobRef.current?.key === jobWant.key) {
                  activeJobRef.current = null;
                  if (processingJob.current === jobRecord.cancel) processingJob.current = undefined;
                }
                bitmap.close();
              }
            };
            return;
          }
          activeJobRef.current = null;
          if (processingJob.current === jobRecord.cancel) processingJob.current = undefined;
          applyProcessedBitmap(result.bitmap);
          return;
        }
        activeJobRef.current = null;
        if (processingJob.current === jobRecord.cancel) processingJob.current = undefined;
        let succeeded = false;
        if (result.blob) {
          succeeded = true;
          pendingBitmapRef.current?.bitmap.close();
          pendingBitmapRef.current = null;
          setProcessedBitmap(null);
          allocations.processed(0);
          const url = URL.createObjectURL(result.blob);
          if (processedOwner.current) URL.revokeObjectURL(processedOwner.current.url);
          processedOwner.current = { url, key: jobWant.key, source: jobWant.sourceKey };
          setProcessed({ url, key: jobWant.key, source: jobWant.sourceKey }); setStatus('');
        }
        else setStatus(result.error ?? '');
        if (succeeded) {
          const next = latestWantRef.current;
          if (next && next.processing && next.visible && next.sourceKey === jobWant.sourceKey && next.params === jobWant.params && next.key !== jobWant.key) {
            startJob(next);
          }
        }
      }, directProcessingUrl
        ? { urgent, rank, url: directProcessingUrl, targetWidth: target!.width, targetHeight: target!.height }
        : gpuFullSource
          ? { urgent, rank, targetWidth: target!.width, targetHeight: target!.height, cacheKey: jobWant.sourceKey }
          : { urgent, rank });
      if (activeJobRef.current === jobRecord) {
        jobRecord.cancel = dispose;
        processingJob.current = dispose;
      }
    };
    triggerResizeProcessingRef.current = (nextW: number, nextH: number) => {
      const nextSizeKey = `${nextW}:${nextH}`;
      const nextProcessingKey = JSON.stringify([sourceKey, nextSizeKey, settings.denoise, settings.sharpen]);
      const nextWant = { sourceKey, params: parameters, key: nextProcessingKey, width: nextW, height: nextH, denoise: settings.denoise, sharpen: settings.sharpen, processing, visible };
      latestWantRef.current = nextWant;
      if (activeJobRef.current) return;
      if (processedOwner.current?.key === nextProcessingKey || (processedBitmapRef.current?.source === sourceKey && processedBitmapRef.current.key === nextProcessingKey)) return;
      startJob(nextWant);
    };
    if (!width || !height) return;
    if (processedOwner.current?.key === processingKey || (processedBitmapRef.current?.source === sourceKey && processedBitmapRef.current.key === processingKey)) return;
    if (activeJobRef.current) {
      if (activeJobRef.current.sourceKey === sourceKey && activeJobRef.current.params === parameters) return;
      cancelActiveJob();
    }
    const adjusting = previousProcessing.current.source === sourceKey && previousProcessing.current.parameters !== parameters;
    previousProcessing.current = { source: sourceKey, parameters };
    const hasDirectUrl = Boolean(desktopImage && !rotated && directUrl && sourceWidth && sourceHeight);
    if (!adjusting && allowOffscreenMotion && !hasDirectUrl && displaySamplingMoving()) {
      motionStartWaitRef.current();
      motionStartWaitRef.current = afterDisplaySamplingMotion(() => {
        motionStartWaitRef.current = () => {};
        const latest = latestWantRef.current;
        if (!latest || !latest.processing || !latest.visible || activeJobRef.current) return;
        if (processedOwner.current?.key === latest.key || (processedBitmapRef.current?.source === latest.sourceKey && processedBitmapRef.current.key === latest.key)) return;
        startJob(latest);
      });
      return;
    }
    if (adjusting) {
      adjustTimerRef.current = window.setTimeout(() => {
        adjustTimerRef.current = null;
        startJob(want);
      }, 32);
    } else {
      startJob(want);
    }
  }, [processingKey, processing, visible]);
  useLayoutEffect(() => {
    const pending = pendingBitmapRef.current;
    const canvas = processedCanvas.current;
    if (!processedBitmap || processedBitmap.source !== sourceKey || !pending || pending.key !== processedBitmap.key || !canvas) return;
    pendingBitmapRef.current = null;
    canvas.width = pending.bitmap.width;
    canvas.height = pending.bitmap.height;
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.drawImage(pending.bitmap, 0, 0);
    pending.bitmap.close();
    const alignWait = host.current ? alignCanvasForState(canvas, host.current) : () => {};
    allocations.processed(canvas.width * canvas.height * 4);
    return alignWait;
  }, [processedBitmap, sourceKey, allocations]);
  const exactProcessed = !nativeZoom && processing && ((Boolean(processedUrl) && processed?.key === processingKey && processedUrl === decodedProcessed) || (processedBitmap?.source === sourceKey && processedBitmap.key === processingKey));
  const displayProcessed = !nativeZoom && processing && ((Boolean(processedUrl) && processedUrl === decodedProcessed) || processedBitmap?.source === sourceKey);
  displayedProcessedRef.current = displayProcessed;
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
      || (processing && !requireOriginal && !needsViewport && !sampled.needOriginal && !(status && status !== '正在处理画面…'))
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
  const finalPrepared = deferSampling ? false : processing ? fitPrepared : needsViewport ? (viewportActive && viewport.ready)
    : !effectiveSampleable ? true : sampled.prepared && !(sampled.needOriginal && waitForOriginal);
  const displayPending = !isAndroid() && processable ? !finalPrepared : sampled.pending;
  // The existing image load callback owns decode. Only a native-size or
  // enlarged original can satisfy first-pixel quality without a sampled layer.
  const originalDrawable = Boolean(panoramaPixels?.url && panoramaPixels.decoded && desktopImage
    && !(settings.enabled && (settings.denoise>0 || settings.sharpen>0))
    && sourceWidth && sourceHeight && (width>=sourceWidth || height>=sourceHeight));
  const hidePending = displayPending && !(originalDrawable && !showFit && !displayProcessed)
    && !(allowProgressiveOriginal && !direct && !needsViewport && !showFit && !displayProcessed);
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
  }, [showFit, sampled.revision, sourceKey, alignmentKey, sizeKey]);
  useLayoutEffect(() => {
    const canvas = processedCanvas.current, element = host.current;
    if (!displayProcessed || !canvas || !canvas.width || !canvas.height || !element) return;
    let alignWait = () => {};
    const align = (event?: Event) => {
      if ((event as CustomEvent<{ displayAligned?: boolean }> | undefined)?.detail?.displayAligned) return;
      alignWait();
      alignWait = alignCanvasForState(canvas, element);
    };
    const spread = element.closest('.reader-page-spread');
    spread?.addEventListener('omi-reader-aligned', align); align();
    return () => { alignWait(); spread?.removeEventListener('omi-reader-aligned', align); };
  }, [displayProcessed, processedBitmap, sourceKey, alignmentKey, sizeKey]);
  useLayoutEffect(() => { readiness.current?.(finalPrepared); if (finalPrepared) prepared.current?.(); return () => readiness.current?.(false); }, [sourceKey, finalPrepared]);
  return <div ref={host} className={`reader-effects ${displayProcessed ? 'has-processed-image' : ''} ${showFit ? 'has-display-raster' : ''} ${hidePending ? 'is-display-pending' : ''}`} style={{ filter: imageFilter(settings, gammaId) }} data-display-sampling={displayPending ? 'pending' : sampled.ready ? 'ready' : 'original'} data-processing={status && status !== '正在处理画面…' ? 'error' : exactProcessed ? 'ready' : processing ? 'pending' : 'original'}>
    <div className="reader-effects-original">{usePlaceholder ? placeholder : children}</div>
    {processedUrl && <img className="reader-processed-image" src={processedUrl} style={displayProcessed ? undefined : {visibility:'hidden'}} alt="" aria-hidden="true" draggable={false} onLoad={async event => { const img=event.currentTarget,url=processedUrl;try{await img.decode();}catch{return;}if(img.isConnected)setDecodedProcessed(url); }} />}
    {processing && !processedUrl && processedBitmap?.source === sourceKey && <canvas ref={processedCanvas} className="reader-processed-image" style={displayProcessed ? undefined : {visibility:'hidden'}} aria-hidden="true" />}
    {effectiveSampleable && processable && <canvas ref={sampled.canvas} width={0} height={0} className="reader-display-raster" aria-hidden="true" />}
    {viewportEnabled && <canvas ref={viewport.canvas} width={0} height={0} className="reader-viewport-raster" aria-hidden="true" />}
    {status && <span className="reader-processing-status" role={status.includes('失败') || status.includes('无法') || status.includes('超时') ? 'alert' : 'status'}>{status}</span>}
  </div>;
}
