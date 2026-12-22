import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { afterDisplaySamplingMotion, displaySamplingMoving, displaySamplingSize, queueDisplayRasterCommit, queueDisplaySampling } from '../reader/displaySampling';
import { alignDisplayRaster, alignDisplayRasterLayout } from '../reader/displayGeometry';
import { displayRasterTransition } from '../reader/displayRasterTransition';
import { preferNativeImageDisplay } from '../reader/largeImagePolicy';
import { preferDesktopViewportDisplay } from '../reader/desktopDisplayPolicy';

// A pinch/Control-wheel zoom changes the spread's scale, not layout. Drag
// frames rewrite the same style attribute every frame, so all pages share one
// observer per spread and only a scale change reaches them.
type ZoomWatch = { scale: string; listeners: Set<() => void>; observer: MutationObserver };
const zoomWatches = new WeakMap<HTMLElement, ZoomWatch>();
function watchZoom(spread: HTMLElement, listener: () => void) {
  let watch = zoomWatches.get(spread);
  if (!watch) {
    const created: ZoomWatch = { scale: spread.style.scale, listeners: new Set(), observer: new MutationObserver(() => {
      if (spread.style.scale === created.scale) return;
      created.scale = spread.style.scale;
      for (const run of [...created.listeners]) run();
    }) };
    created.observer.observe(spread,{ attributes:true,attributeFilter:['style'] });
    zoomWatches.set(spread,watch = created);
  }
  const current = watch;
  current.listeners.add(listener);
  return () => { if (!current.listeners.delete(listener) || current.listeners.size) return; current.observer.disconnect(); zoomWatches.delete(spread); };
}

export default function useReaderDisplaySampling(host: RefObject<HTMLDivElement>, sourceKey: string, enabled: boolean, processed: boolean, onBytes?: (bytes: number) => void, originalSize?: { width?: number; height?: number; encodedBytes?: number; parallelDecode?: boolean; directUrl?: string; serialSampling?: boolean; effectsKey?: string; allowOffscreenMotion?: boolean; priorityRank?: number; wideParallel?: boolean }, layoutKey = '', priority?: boolean, allowOriginal = false, suspended = false) {
  const canvas = useRef<HTMLCanvasElement>(null), notify = useRef(onBytes);
  const layoutChanged = useRef(() => {});
  const zoomChanged = useRef(() => {}), zoomed = useRef(suspended); zoomed.current = suspended;
  const priorityChanged = useRef(() => {}), requestedPriority = useRef(priority); requestedPriority.current = priority;
  const allowMotionChanged = useRef(() => {}), allowOffscreenMotionRef = useRef(Boolean(originalSize?.allowOffscreenMotion));
  allowOffscreenMotionRef.current = Boolean(originalSize?.allowOffscreenMotion);
  const rankChanged = useRef(() => {}), priorityRankRef = useRef(originalSize?.priorityRank ?? 0);
  priorityRankRef.current = originalSize?.priorityRank ?? 0;
  notify.current = onBytes;
  const [presentation, setPresentation] = useState({ source: '', status: 'pending', rendered: '' });
  const originalWidth = originalSize?.width || 0, originalHeight = originalSize?.height || 0;
  const encodedBytes = originalSize?.encodedBytes || 0;
  const effects = useRef(originalSize?.effectsKey);
  effects.current = originalSize?.effectsKey;
  const [imageBacked, setImageBacked] = useState<string>();
  const directUrl = imageBacked === sourceKey ? undefined : originalSize?.directUrl, serial = originalSize?.serialSampling;
  const allowOffscreenMotion = Boolean(originalSize?.allowOffscreenMotion);
  const wideParallel = Boolean(originalSize?.wideParallel);
  const priorityRank = originalSize?.priorityRank ?? 0;
  // A page becoming foreground changes scheduling, never its completed pixels.
  const nativeDisplay = !processed && (allowOriginal ? preferDesktopViewportDisplay(originalWidth, originalHeight) : preferNativeImageDisplay(originalWidth, originalHeight, encodedBytes));
  useLayoutEffect(() => {
    const element = host.current, surface = canvas.current;
    if (!enabled || nativeDisplay || !element || !surface || typeof createImageBitmap !== 'function' || typeof Worker === 'undefined') return;
    const reportBytes = notify.current, root = element.closest<HTMLElement>('.reader-stage');
    let visible = false, observed = false, urgent = true, disposed = false, preserve = false, presented = false, inFlight = false, queuedResample = false, syncPainted = false, timer = 0, stop: (() => void) & { prioritize?: (value: boolean) => void; setRank?: (rank: number) => void; setAllowOffscreenMotion?: (value: boolean) => void } = () => {}, wait = () => {}, bytesWait = () => {}, key = '', renderedKey = '', failedKey = '', sourceUrl = '', sourceElement: HTMLImageElement | HTMLCanvasElement | null = null;
    let box: { width: number; height: number } | null = null;
    let alignWait = () => {};
    const spread = element.closest<HTMLElement>('.reader-page-spread');
    const direct = directUrl ? { url: directUrl, width: originalWidth, height: originalHeight } : null;
    let rasterBytes = 0, transitionBytes = 0, endTransition = () => {};
    const report = (bytes: number) => { rasterBytes = bytes; bytesWait(); bytesWait = afterDisplaySamplingMotion(() => { if (!disposed) reportBytes?.(rasterBytes + transitionBytes); }); };
    const transition = () => {
      if (allowOriginal) return;
      endTransition();
      if (!presented) return;
      const previous = renderedKey && surface.width ? surface : sourceElement;
      if (previous) endTransition = displayRasterTransition(element, previous, bytes => { transitionBytes = bytes; report(rasterBytes); });
    };
    const present = (status: string) => { presented = status === 'ready' || status === 'original'; const rendered = status === 'ready' ? key : ''; setPresentation(old => old.source === sourceKey && old.status === status && old.rendered === rendered ? old : { source: sourceKey, status, rendered }); };
    // Hide a retired surface in the React commit before releasing its pixels.
    // Clearing it here can expose a blank canvas while its ready class is live.
    const clear = (status = 'pending') => { clearTimeout(timer); stop(); inFlight = false; queuedResample = false; syncPainted = false; alignWait(); alignWait = () => {}; key = ''; renderedKey = ''; report(0); present(status); };
    const layoutBox = () => {
      if (element.offsetWidth > 0 && element.offsetHeight > 0) return { width: element.offsetWidth, height: element.offsetHeight };
      const rect = element.getBoundingClientRect();
      const s = Number(spread?.style.scale) || 1;
      return { width: rect.width / s, height: rect.height / s };
    };
    const inlineBox = () => {
      const child = element.querySelector<HTMLElement>('.reader-effects-original > .reader-image');
      const w = child ? Number.parseFloat(child.style.width) : 0;
      const h = child ? Number.parseFloat(child.style.height) : 0;
      return w > 0 && h > 0 ? { width: w, height: h } : null;
    };
    const sample = () => {
      wait();
      if (disposed) return;
      if (!visible) {
        if (!observed) return;
        if (displaySamplingMoving()) { clearTimeout(timer); stop(); inFlight = false; queuedResample = false; key = ''; wait = afterDisplaySamplingMotion(sample); return; }
        clear(); return;
      }
      const source = direct ?? element.querySelector<HTMLImageElement | HTMLCanvasElement>(processed ? '.reader-processed-image' : '.reader-effects-original img,.reader-effects-original canvas');
      if (!source) return;
      if (!('url' in source)) {
        const url = source instanceof HTMLImageElement ? source.currentSrc || source.src : sourceKey;
        if (source !== sourceElement || url !== sourceUrl) { clear(); sourceElement = source; sourceUrl = url; }
      }
      const scale = Number(spread?.style.scale) || 1;
      if (allowOriginal && (zoomed.current || scale > 1.001)) {
        // Zoom owns a separate source-pixel viewport. Retain the completed fit
        // surface, so restoring its geometry is an atomic switch, not a decode.
        clearTimeout(timer); stop(); inFlight = false; queuedResample = false; key = ''; present('suspended'); return;
      }
      // Keep the current pixels throughout zoom restore/settle, including when
      // crossing the original-size cutoff. Prepare one final sample at rest.
      // Incoming pages keep their original pixels until the gesture settles.
      if (!allowOriginal && renderedKey && displaySamplingMoving()) {
        clearTimeout(timer); stop(); inFlight = false; queuedResample = false; key = ''; wait = afterDisplaySamplingMotion(sample); return;
      }
      // Lazy images can stay undecoded until they enter the viewport. Use the
      // already-authorized header dimensions to prepare them in the worker.
      const width = source instanceof HTMLImageElement ? source.naturalWidth || (!processed ? originalWidth : 0) : source.width;
      const height = source instanceof HTMLImageElement ? source.naturalHeight || (!processed ? originalHeight : 0) : source.height;
      // Header dimensions may be absent (for example a JPEG with a large EXIF
      // block). Apply the same bound when the browser supplies its dimensions.
      if (!processed && (allowOriginal ? preferDesktopViewportDisplay(width,height) : preferNativeImageDisplay(width, height, encodedBytes))) { clear('original'); return; }
      // ResizeObserver supplies layout dimensions without a forced layout in
      // the pointer loop. Zoom is a separate transform on the spread.
      if (!box || box.width <= 0 || box.height <= 0) {
        if (displaySamplingMoving()) {
          box = inlineBox();
          if (!box) { wait = afterDisplaySamplingMotion(sample); return; }
        } else {
          box = layoutBox();
        }
      }
      if (box.width <= 0 || box.height <= 0) return;
      const target = displaySamplingSize(width,height,box.width * scale,box.height * scale,window.devicePixelRatio || 1);
      if (!width || !height) return;
      if (!target) {
        if (allowOriginal && direct && (renderedKey || (surface.width > 0 && surface.height > 0))) {
          clearTimeout(timer); stop(); inFlight = false; queuedResample = false; key = ''; present('suspended'); return;
        }
        if (renderedKey) transition(); clear('original'); return;
      }
      const nextKey = JSON.stringify([sourceKey, directUrl || sourceUrl, target.width, target.height, window.devicePixelRatio || 1, processed, effects.current]);
      if (failedKey === nextKey) return;
      if (key === nextKey) return;
      if (renderedKey === nextKey && surface.width === target.width && surface.height === target.height) { queuedResample = false; key = nextKey; alignDisplayRaster(surface,element); present('ready'); return; }
      if (renderedKey && displaySamplingMoving()) {
        clearTimeout(timer); stop(); inFlight = false; queuedResample = false; key = ''; wait = afterDisplaySamplingMotion(sample); return;
      }
      if (allowOriginal && presented && !displaySamplingMoving() && (surface.width !== target.width || surface.height !== target.height)
        && !('url' in source)
        && (source instanceof HTMLImageElement ? (source.complete && source.naturalWidth > 0) : (source.width > 0 && source.height > 0))) {
        try {
          surface.width = target.width;
          surface.height = target.height;
          const context = surface.getContext('2d');
          if (context) {
            context.imageSmoothingEnabled = true;
            context.imageSmoothingQuality = 'high';
            context.drawImage(source, 0, 0, target.width, target.height);
          }
          alignDisplayRaster(surface, element);
          report(target.width * target.height * 4);
          syncPainted = true;
        } catch {}
      }
      if (presented && allowOriginal && inFlight && !displaySamplingMoving()) {
        queuedResample = true;
        return;
      }
      clearTimeout(timer); stop(); inFlight = false; queuedResample = false; key = nextKey; if (!preserve && !presented && (!surface.width || !surface.height)) present('pending');
      const delay = !presented || allowOriginal ? 0 : 16;
      const applyBitmap = (bitmap: ImageBitmap) => {
        if (disposed || !visible || key !== nextKey) { bitmap.close(); return; }
        if (renderedKey && displaySamplingMoving()) { bitmap.close(); key = ''; wait = afterDisplaySamplingMotion(sample); return; }
        if (!allowOriginal) transition(); surface.width = target.width; surface.height = target.height;
        // Own a copy: a transferred WebGL image can disappear when its worker
        // exits, despite bitmaprenderer and the DOM still reporting ready.
        const context = surface.getContext('2d');
        try { if (!context) throw Error('Display surface unavailable'); context.drawImage(bitmap,0,0); }
        catch { failedKey = nextKey; clear('original'); return; }
        finally { bitmap.close(); }
        // Size, pixel copy and the physical-pixel mapping change together;
        // there must be no frame using a new bitmap with the old mapping.
        syncPainted = false;
        renderedKey = nextKey;
        if (displaySamplingMoving() && box && box.width > 0 && box.height > 0) {
          alignDisplayRasterLayout(surface, box.width, box.height, window.devicePixelRatio || 1, Number(spread?.style.scale) || 1);
          alignWait();
          alignWait = afterDisplaySamplingMotion(() => {
            alignWait = () => {};
            if (!disposed && renderedKey === nextKey && surface.width && surface.height) {
              alignDisplayRaster(surface, element);
            }
          });
        } else {
          alignWait(); alignWait = () => {}; alignDisplayRaster(surface,element);
        }
        report(target.width*target.height*4); present('ready');
      };
      // Coalesce window/zoom changes. Drag translations never enter this path.
      const dispatch = () => {
        timer = 0;
        if (disposed || !visible || key !== nextKey) return;
        inFlight = true;
        stop = queueDisplaySampling(source,target.width,target.height,bitmap => {
          if (queuedResample && syncPainted && allowOriginal && presented && !displaySamplingMoving()) {
            bitmap.close();
            inFlight = false;
            queuedResample = false;
            sample();
            return;
          }
          if (presented && !displaySamplingMoving() && urgent) {
            inFlight = false;
            applyBitmap(bitmap);
            if (queuedResample && !disposed && visible) {
              queuedResample = false;
              sample();
            }
            return;
          }
          const removeCommit = queueDisplayRasterCommit(() => {
            inFlight = false;
            applyBitmap(bitmap);
            if (queuedResample && !disposed && visible) {
              queuedResample = false;
              sample();
            }
          }, urgent);
          // A stale queued commit must not cost the release target another
          // display frame or hold its bitmap until the next paint.
          const cancelCommit = () => { if (removeCommit()) { inFlight = false; bitmap.close(); } };
          stop = Object.assign(cancelCommit, {
            prioritize(value: boolean) { removeCommit.prioritize?.(value); },
          });
        },urgent,useImage => {
          inFlight = false;
          if (disposed || key !== nextKey) return;
          queuedResample = false;
          if (direct && useImage) { setImageBacked(sourceKey); clear(); return; }
          failedKey = nextKey; clear('original');
        },allowOriginal, allowOriginal || originalSize?.parallelDecode ? width * height : 0, serial, allowOffscreenMotionRef.current, priorityRankRef.current, wideParallel, width, height);
      };
      if (delay === 0) dispatch();
      else timer = window.setTimeout(dispatch, delay);
    };
    const resize = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect;
      if (rect) box = { width: rect.width, height: rect.height };
      if (presented && surface.width && surface.height && !displaySamplingMoving()) alignDisplayRaster(surface, element);
      sample();
    });
    layoutChanged.current = () => {
      if (displaySamplingMoving()) {
        box = inlineBox() ?? box;
        sample();
        return;
      }
      box = layoutBox(); sample();
    };
    zoomChanged.current = sample;
    const sourceChanges = new MutationObserver(records => { if (records.some(record => record.target !== surface && !(record.target instanceof Element && record.target.closest('.reader-quality-transition')))) sample(); });
    sourceChanges.observe(element,{ childList:true,subtree:true,attributes:true,attributeFilter:['src','width','height'] });
    let unwatchZoom = () => {};
    // Prepare several viewports ahead and let URL jobs continue off-thread as
    // new pages approach during a long drag. Screen pages retain priority.
    const intersection = new IntersectionObserver(entries => {
      observed = true;
      visible = entries[0]?.isIntersecting ?? false;
      const rect = entries[0]?.boundingClientRect;
      if ((!box || box.width <= 0 || box.height <= 0) && rect?.width && rect.height) box = layoutBox();
      unwatchZoom(); unwatchZoom = visible && spread ? watchZoom(spread,() => { preserve = true; try { sample(); } finally { preserve = false; } }) : () => {};
      sample();
    }, { root, rootMargin: allowOriginal ? '800%' : '400%', threshold: 0 });
    let onScreenVisible = requestedPriority.current !== undefined ? true : (!allowOffscreenMotionRef.current || priorityRankRef.current === 0);
    priorityChanged.current = () => { urgent = requestedPriority.current ?? onScreenVisible; stop.prioritize?.(urgent); };
    allowMotionChanged.current = () => { stop.setAllowOffscreenMotion?.(allowOffscreenMotionRef.current); };
    rankChanged.current = () => { stop.setRank?.(priorityRankRef.current); };
    priorityChanged.current();
    const onScreen = new IntersectionObserver(entries => { onScreenVisible = entries[0]?.isIntersecting ?? false; priorityChanged.current(); }, { root, threshold: 0 });
    intersection.observe(element); onScreen.observe(element); resize.observe(element); element.addEventListener('load',sample,true); window.addEventListener('resize',sample);
    return () => { disposed=true;endTransition();priorityChanged.current=()=>{};allowMotionChanged.current=()=>{};rankChanged.current=()=>{};layoutChanged.current=()=>{};zoomChanged.current=()=>{};clearTimeout(timer);wait();bytesWait();alignWait();alignWait=()=>{};stop();inFlight=false;queuedResample=false;intersection.disconnect();onScreen.disconnect();resize.disconnect();sourceChanges.disconnect();unwatchZoom();element.removeEventListener('load',sample,true);window.removeEventListener('resize',sample);surface.width=surface.height=0;reportBytes?.(0); };
  },[sourceKey,enabled,processed,host,originalWidth,originalHeight,encodedBytes,nativeDisplay,allowOriginal,directUrl,serial,wideParallel]);
  useLayoutEffect(() => {
    if (presentation.source === sourceKey && presentation.status !== 'ready' && presentation.status !== 'suspended') {
      const surface = canvas.current;
      if (surface && (surface.width || surface.height)) surface.width = surface.height = 0;
    }
  }, [presentation,sourceKey]);
  useLayoutEffect(() => { if (layoutKey) layoutChanged.current(); }, [layoutKey, originalSize?.effectsKey]);
  useLayoutEffect(() => zoomChanged.current(), [suspended]);
  useLayoutEffect(() => priorityChanged.current(), [priority]);
  useLayoutEffect(() => allowMotionChanged.current(), [allowOffscreenMotion]);
  useLayoutEffect(() => rankChanged.current(), [priorityRank]);
  const supported = typeof createImageBitmap === 'function' && typeof Worker !== 'undefined';
  const preparing = enabled && !nativeDisplay && supported && (presentation.source !== sourceKey || presentation.status === 'pending' || presentation.status === 'suspended' && !suspended);
  const retained = enabled && !nativeDisplay && presentation.source === sourceKey && !!canvas.current?.width && !!canvas.current?.height;
  return { canvas, revision: presentation.rendered, ready: retained && !suspended && presentation.status === 'ready',
    retained: retained && (presentation.status === 'ready' || presentation.status === 'suspended'),
    needOriginal: !enabled || nativeDisplay || !supported || imageBacked === sourceKey || presentation.source === sourceKey && (presentation.status === 'original' || (presentation.status === 'suspended' && !suspended)),
    pending: preparing, prepared: !preparing };
}
