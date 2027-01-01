import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { desktopViewportRaster, viewportContains, viewportRaster } from '../reader/viewportRaster';
import { afterDisplaySamplingMotion, displaySamplingMoving, queueDisplayRasterCommit } from '../reader/displaySampling';
import { queueImageProcessing } from '../reader/processingClient';

type SpreadOffsets = { valid: boolean; x: number; y: number; scale: string };
function parsePx(value: string): number {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}
function readSpreadOffsets(spread: HTMLElement | null): SpreadOffsets {
  if (!spread) return { valid: false, x: 0, y: 0, scale: '' };
  if (spread.style.transform && spread.style.transform !== 'none') return { valid: false, x: 0, y: 0, scale: '' };
  if (spread.style.rotate && spread.style.rotate !== 'none' && !/^0(?:deg|rad|turn)?$/i.test(spread.style.rotate.trim())) return { valid: false, x: 0, y: 0, scale: '' };
  const rawPan = spread.classList.contains('is-panorama-strip') ? spread.style.getPropertyValue('--reader-panorama-translate').trim() : '';
  const pan = rawPan ? parsePx(rawPan) : 0;
  const vertical = spread.classList.contains('is-vertical-strip');
  const rawTranslate = spread.style.translate.trim();
  let tx = 0, ty = 0;
  if (rawTranslate && rawTranslate !== 'none') {
    const parts = rawTranslate.split(/\s+/);
    if (parts.some(p => !/^-?\d*\.?\d+(?:e[-+]?\d+)?px$/i.test(p))) return { valid: false, x: 0, y: 0, scale: '' };
    tx = parsePx(parts[0] || '0');
    ty = parts.length > 1 ? parsePx(parts[1] || '0') : 0;
  }
  return {
    valid: true,
    x: (vertical ? 0 : pan) + tx,
    y: (vertical ? pan : 0) + ty,
    scale: spread.style.scale || '',
  };
}

/** Keep a bounded source-pixel viewport and publish each filtered crop atomically. */
export default function useReaderViewportRaster(host: RefObject<HTMLDivElement>, sourceKey: string, enabled: boolean, onBytes?: (bytes: number) => void, denoise = 0, sharpen = 0, alignmentKey = '', verifyCoverage = false) {
  const canvas = useRef<HTMLCanvasElement>(null), notify = useRef(onBytes);
  notify.current = onBytes;
  const refresh = useRef(() => {});
  const syncRefresh = useRef(() => {});
  const lastRefresh = useRef({ denoise, sharpen, alignmentKey });
  const effects = useRef({ denoise, sharpen });
  effects.current = { denoise, sharpen };
  const verifyCoverageRef = useRef(verifyCoverage);
  verifyCoverageRef.current = verifyCoverage;
  const [preparedKey, setPreparedKey] = useState('');
  const expectedKey = JSON.stringify([sourceKey, denoise, sharpen]);

  useLayoutEffect(() => {
    const element = host.current, surface = canvas.current;
    const stage = element?.closest<HTMLElement>('.reader-stage');
    if (!enabled || !element || !surface || !stage) { setPreparedKey(''); return; }
    const page = element.closest('[data-reader-page-index]');
    const hidden = () => page?.getAttribute('aria-hidden') === 'true' && page?.getAttribute('data-reader-viewport-target') !== 'true';
    lastRefresh.current = { denoise, sharpen, alignmentKey };
    const reportBytes = notify.current;
    let frame = 0, bytes = 0, disposed = false, intersecting = true, revision = 0, regionKey = '', mapping = '';
    let cached: ReturnType<typeof viewportRaster> = null;
    let inFlight: { region: NonNullable<ReturnType<typeof viewportRaster>>; mapping: string; effectKey: string } | null = null;
    let cachedOrigin: { box: DOMRect; clip: DOMRect; offsets: SpreadOffsets; zoom: string | undefined; dpr: number; effectKey: string } | null = null;
    let pendingCommit: (() => boolean) | null = null;
    let stop = () => {};
    let motionDraft = false;
    let restUpgrade = () => {};
    const spread = element.closest<HTMLElement>('.reader-page-spread');
    const report = (value: number) => { if (bytes !== value) { bytes = value; reportBytes?.(value); } };
    const cancelPendingCommit = () => { pendingCommit?.(); pendingCommit = null; };
    const cancelProcessing = () => { inFlight = null; revision++; cancelPendingCommit(); stop(); stop = () => {}; restUpgrade(); restUpgrade = () => {}; };
    const reset = () => {
      cancelProcessing();
      delete element.dataset.viewportReady;
      cached = null; inFlight = null; cachedOrigin = null; regionKey = ''; mapping = ''; motionDraft = false;
      setPreparedKey('');
    };
    const draw = (immediate = false) => {
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
      if (disposed || !intersecting || hidden()) return;
      const image = element.querySelector<HTMLImageElement>('.reader-effects-original img');
      if (!image?.complete || !image.naturalWidth) return;
      const { denoise, sharpen } = effects.current;
      const effectKey = JSON.stringify([sourceKey, denoise, sharpen]);
      const dpr = window.devicePixelRatio || 1;
      const zoom = stage.dataset.readerZoom;
      const upgradeDraft = motionDraft && !displaySamplingMoving();
      if (upgradeDraft) regionKey = '';
      if (cached && cachedOrigin && surface.dataset.effectKey === effectKey && cachedOrigin.effectKey === effectKey && cachedOrigin.zoom === zoom && cachedOrigin.dpr === dpr) {
        const nowOffsets = readSpreadOffsets(spread);
        if (nowOffsets.valid && cachedOrigin.offsets.valid && nowOffsets.scale === cachedOrigin.offsets.scale) {
          const dx = nowOffsets.x - cachedOrigin.offsets.x;
          const dy = nowOffsets.y - cachedOrigin.offsets.y;
          const b = cachedOrigin.box;
          const shiftedBox = { left: b.left + dx, top: b.top + dy, right: b.right + dx, bottom: b.bottom + dy, width: b.width, height: b.height };
          const predictedVisible = viewportRaster(shiftedBox, cachedOrigin.clip, image.naturalWidth, image.naturalHeight, dpr, 0);
          if (predictedVisible && viewportContains(cached, predictedVisible) && !upgradeDraft) {
            if (verifyCoverageRef.current && element.dataset.viewportReady !== 'true') {
              element.dataset.viewportReady = 'true';
              setPreparedKey(effectKey);
            }
            return;
          }
        }
      }
      const box = image.getBoundingClientRect(), rect = element.getBoundingClientRect();
      const clip = stage.getBoundingClientRect();
      const region = desktopViewportRaster(box, clip, image.naturalWidth, image.naturalHeight, dpr);
      if (!region) { cancelProcessing(); regionKey = ''; return; }
      const baseW = image.offsetWidth || Number.parseFloat(getComputedStyle(image).width) || box.width;
      const baseH = image.offsetHeight || Number.parseFloat(getComputedStyle(image).height) || box.height;
      const scaleX = box.width / baseW;
      const scaleY = box.height / baseH;
      const nextMapping = JSON.stringify([zoom, baseW, baseH, scaleX, scaleY, dpr, (box.left - rect.left) / scaleX, (box.top - rect.top) / scaleY]);
      const visible = viewportRaster(box, clip, image.naturalWidth, image.naturalHeight, dpr, 0);
      if (cached && visible && mapping === nextMapping && surface.dataset.effectKey === effectKey && viewportContains(cached, visible) && !upgradeDraft) {
        cachedOrigin = { box, clip, offsets: readSpreadOffsets(spread), zoom, dpr, effectKey };
        if (verifyCoverageRef.current && element.dataset.viewportReady !== 'true') {
          element.dataset.viewportReady = 'true';
          setPreparedKey(effectKey);
        }
        return;
      }
      // A filtered crop can still draw its overlap. Never promote an
      // unfiltered substitute for a page that requires processing.
      if (verifyCoverageRef.current && cached && (denoise || sharpen)) {
        setPreparedKey('');
      }
      const fastMotion = !immediate && !denoise && !sharpen && displaySamplingMoving();
      const key = JSON.stringify([region.x, region.y, region.sourceWidth, region.sourceHeight, region.pixelsWide, region.pixelsHigh, nextMapping, effectKey, fastMotion]);
      if (key === regionKey) return;
      if ((denoise || sharpen) && inFlight && visible && inFlight.effectKey === effectKey && inFlight.mapping === nextMapping && viewportContains(inFlight.region, visible)) {
        return;
      }
      cancelProcessing();
      regionKey = key;
      const expected = revision;
      const current = () => !disposed && intersecting && !hidden() && revision === expected
        && regionKey === key && stage.dataset.readerZoom === zoom;
      const stillVisible = () => viewportRaster(image.getBoundingClientRect(), stage.getBoundingClientRect(),
        image.naturalWidth, image.naturalHeight, dpr, 0) !== null;
      const paintSource = (context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, lowQuality = false) => {
        context.imageSmoothingEnabled = true; context.imageSmoothingQuality = lowQuality ? 'low' : 'high';
        context.drawImage(image, region.x, region.y, region.sourceWidth, region.sourceHeight, 0, 0, region.pixelsWide, region.pixelsHigh);
      };
      const commit = (bitmap?: ImageBitmap, draft = false) => {
        inFlight = null;
        try {
          if (!current() || (bitmap && !stillVisible())) return;
          if (verifyCoverageRef.current && bitmap) {
            const currentBox=image.getBoundingClientRect();
            const visibleNow=viewportRaster(currentBox,stage.getBoundingClientRect(),image.naturalWidth,image.naturalHeight,dpr,0);
            if(!visibleNow || !viewportContains(region,visibleNow) || currentBox.width!==box.width || currentBox.height!==box.height
                || effects.current.denoise!==denoise || effects.current.sharpen!==sharpen){
              regionKey='';schedule();return;
            }
          }
          if (surface.width !== region.pixelsWide) surface.width = region.pixelsWide;
          if (surface.height !== region.pixelsHigh) surface.height = region.pixelsHigh;
          const context = surface.getContext('2d');
          if (!context) throw Error('No viewport surface');
          context.clearRect(0, 0, surface.width, surface.height);
          if (bitmap) context.drawImage(bitmap, 0, 0);
          else paintSource(context, draft);
          surface.style.left = `${(region.left - rect.left) / scaleX}px`;
          surface.style.top = `${(region.top - rect.top) / scaleY}px`;
          surface.style.width = `${region.width / scaleX}px`;
          surface.style.height = `${region.height / scaleY}px`;
          surface.dataset.sourceWidth = String(image.naturalWidth);
          surface.dataset.sourceHeight = String(image.naturalHeight);
          surface.dataset.drawnAt = String(performance.now());
          surface.dataset.zoom = stage.dataset.readerZoom || '1';
          surface.dataset.processing = bitmap ? 'ready' : 'original';
          surface.dataset.effectKey = effectKey;
          cached = region; mapping = nextMapping;
          cachedOrigin = { box, clip, offsets: readSpreadOffsets(spread), zoom, dpr, effectKey };
          element.dataset.viewportReady = 'true';
          report(surface.width * surface.height * 4);
          setPreparedKey(effectKey);
          motionDraft = !bitmap && draft;
          if (motionDraft) {
            restUpgrade();
            restUpgrade = afterDisplaySamplingMotion(() => {
              restUpgrade = () => {};
              // Keep the draft flag until draw bypasses both coverage caches.
              if (!disposed && motionDraft) { regionKey = ''; draw(true); }
            });
          } else if (!bitmap) {
            restUpgrade(); restUpgrade = () => {};
          }
        } catch { reset(); surface.width = surface.height = 0; report(0); }
        finally { bitmap?.close(); }
      };
      if (!denoise && !sharpen) {
        commit(undefined, fastMotion);
        return;
      }
      surface.dataset.processing = 'pending';
      inFlight = { region, mapping: nextMapping, effectKey };
      const sx = Math.max(0, Math.floor(region.x));
      const sy = Math.max(0, Math.floor(region.y));
      const sw = Math.max(1, Math.min(image.naturalWidth - sx, Math.ceil(region.x + region.sourceWidth) - sx));
      const sh = Math.max(1, Math.min(image.naturalHeight - sy, Math.ceil(region.y + region.sourceHeight) - sy));
      const useGpuCrop = typeof createImageBitmap === 'function' && sw <= 8192 && sh <= 8192;
      stop = queueImageProcessing(async () => {
        if (!current() || !stillVisible()) throw Error('Cancelled');
        if (useGpuCrop) {
          return createImageBitmap(image, sx, sy, sw, sh, { premultiplyAlpha: 'premultiply' });
        }
        const input = new OffscreenCanvas(region.pixelsWide, region.pixelsHigh);
        const context = input.getContext('2d');
        if (!context) throw Error('No viewport processing surface');
        paintSource(context);
        const bitmap = input.transferToImageBitmap();
        input.width = input.height = 1;
        return bitmap;
      }, denoise, sharpen, result => {
        if (!current()) { result.bitmap?.close(); return; }
        if (result.bitmap) {
          const bitmap = result.bitmap;
          const removeCommit = queueDisplayRasterCommit(() => { pendingCommit = null; commit(bitmap); });
          pendingCommit = () => {
            if (!removeCommit()) return false;
            bitmap.close();
            return true;
          };
          return;
        }
        if (!result.blob) { surface.dataset.processing = 'error'; return; }
        void createImageBitmap(result.blob).then(bitmap => {
          if (!current()) { bitmap.close(); return; }
          const removeCommit = queueDisplayRasterCommit(() => { pendingCommit = null; commit(bitmap); });
          pendingCommit = () => {
            if (!removeCommit()) return false;
            bitmap.close();
            return true;
          };
        }).catch(() => { if (current()) surface.dataset.processing = 'error'; });
      }, useGpuCrop
        ? {
          urgent: true,
          rank: 0,
          targetWidth: region.pixelsWide,
          targetHeight: region.pixelsHigh,
          cropX: region.x - sx,
          cropY: region.y - sy,
          cropWidth: region.sourceWidth,
          cropHeight: region.sourceHeight,
        }
        : { urgent: true, rank: 0 });
    };
    const schedule = () => { if (!disposed && intersecting && !hidden() && !frame) frame = requestAnimationFrame(() => draw()); };
    const invalidate = () => { cancelProcessing(); cachedOrigin = null; regionKey = ''; };
    const invalidateOrigin = () => { cachedOrigin = null; schedule(); };
    const onAligned = () => {
      cachedOrigin = null;
      if (!effects.current.denoise && !effects.current.sharpen) {
        draw(!displaySamplingMoving());
        return;
      }
      if (cached && surface.width && surface.height) {
        const image = element.querySelector<HTMLImageElement>('.reader-effects-original img');
        if (image && image.naturalWidth && image.naturalHeight) {
          const box = image.getBoundingClientRect(), rect = element.getBoundingClientRect();
          const baseW = image.offsetWidth || Number.parseFloat(getComputedStyle(image).width) || box.width;
          const baseH = image.offsetHeight || Number.parseFloat(getComputedStyle(image).height) || box.height;
          const scaleX = box.width / baseW;
          const scaleY = box.height / baseH;
          if (Number.isFinite(scaleX) && scaleX > 0 && Number.isFinite(scaleY) && scaleY > 0) {
            const left = box.left + (cached.x / image.naturalWidth) * box.width;
            const top = box.top + (cached.y / image.naturalHeight) * box.height;
            const width = (cached.sourceWidth / image.naturalWidth) * box.width;
            const height = (cached.sourceHeight / image.naturalHeight) * box.height;
            surface.style.left = `${(left - rect.left) / scaleX}px`;
            surface.style.top = `${(top - rect.top) / scaleY}px`;
            surface.style.width = `${width / scaleX}px`;
            surface.style.height = `${height / scaleY}px`;
          }
        }
      }
      schedule();
    };
    refresh.current = () => { invalidate(); schedule(); };
    syncRefresh.current = () => { invalidate(); schedule(); };
    const transformKey = () => spread ? [spread.style.scale, spread.style.translate, spread.style.rotate, spread.style.transform, spread.style.getPropertyValue('--reader-panorama-translate')].join('|') : '';
    let lastTransform = transformKey();
    const changes = new MutationObserver(records => {
      if (hidden()) { invalidate(); return; }
      if (!intersecting) return;
      const nextTransform = transformKey();
      if (records.every(record => record.target === spread) && nextTransform === lastTransform) return;
      lastTransform = nextTransform; schedule();
    });
    if (spread) changes.observe(spread, { attributes: true, attributeFilter: ['style'] });
    if (page) changes.observe(page, { attributes: true, attributeFilter: ['style', 'aria-hidden', 'data-reader-viewport-target'] });
    const resize = new ResizeObserver(invalidateOrigin);
    resize.observe(element); resize.observe(stage);
    const visible = new IntersectionObserver(entries => {
      intersecting = entries[entries.length - 1]?.isIntersecting ?? false;
      if (intersecting) schedule(); else invalidate();
    }, { root: stage });
    visible.observe(element);
    element.addEventListener('load', schedule, true);
    spread?.addEventListener('omi-reader-aligned', onAligned);
    window.addEventListener('resize', invalidateOrigin);
    draw();
    return () => {
      disposed = true; refresh.current = () => {}; syncRefresh.current = () => {};
      cancelAnimationFrame(frame); cancelProcessing();
      changes.disconnect(); resize.disconnect(); visible.disconnect();
      element.removeEventListener('load', schedule, true);
      spread?.removeEventListener('omi-reader-aligned', onAligned);
      window.removeEventListener('resize', invalidateOrigin);
      delete element.dataset.viewportReady;
      surface.width = surface.height = 0; report(0);
    };
  }, [host, sourceKey, enabled]);
  useLayoutEffect(() => {
    const previous = lastRefresh.current;
    lastRefresh.current = { denoise, sharpen, alignmentKey };
    if (previous.denoise !== denoise || previous.sharpen !== sharpen) refresh.current();
    else if (previous.alignmentKey !== alignmentKey) syncRefresh.current();
  }, [denoise, sharpen, alignmentKey]);
  return { canvas, ready: enabled && preparedKey === expectedKey };
}
