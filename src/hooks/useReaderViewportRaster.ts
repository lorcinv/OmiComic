import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { desktopViewportRaster, viewportContains, viewportRaster } from '../reader/viewportRaster';
import { queueDisplayRasterCommit } from '../reader/displaySampling';
import { queueImageProcessing } from '../reader/processingClient';

/** Keep a bounded source-pixel viewport and publish each filtered crop atomically. */
export default function useReaderViewportRaster(host: RefObject<HTMLDivElement>, sourceKey: string, enabled: boolean, onBytes?: (bytes: number) => void, denoise = 0, sharpen = 0, alignmentKey = '') {
  const canvas = useRef<HTMLCanvasElement>(null), notify = useRef(onBytes);
  notify.current = onBytes;
  const refresh = useRef(() => {});
  const lastRefresh = useRef({ denoise, sharpen, alignmentKey });
  const effects = useRef({ denoise, sharpen });
  effects.current = { denoise, sharpen };
  const [preparedKey, setPreparedKey] = useState('');
  const expectedKey = JSON.stringify([sourceKey, denoise, sharpen]);

  useLayoutEffect(() => {
    const element = host.current, surface = canvas.current;
    const stage = element?.closest<HTMLElement>('.reader-stage');
    if (!enabled || !element || !surface || !stage) { setPreparedKey(''); return; }
    const page = element.closest('[data-reader-page-index]');
    const hidden = () => page?.getAttribute('aria-hidden') === 'true';
    lastRefresh.current = { denoise, sharpen, alignmentKey };
    const reportBytes = notify.current;
    let frame = 0, bytes = 0, disposed = false, intersecting = true, revision = 0, regionKey = '', mapping = '';
    let cached: ReturnType<typeof viewportRaster> = null;
    let stop = () => {};
    const report = (value: number) => { if (bytes !== value) { bytes = value; reportBytes?.(value); } };
    const cancelProcessing = () => { revision++; stop(); stop = () => {}; };
    const reset = () => {
      cancelProcessing();
      delete element.dataset.viewportReady;
      cached = null; regionKey = ''; mapping = '';
      setPreparedKey('');
    };
    const draw = () => {
      frame = 0;
      if (disposed || !intersecting || hidden()) return;
      const image = element.querySelector<HTMLImageElement>('.reader-effects-original img');
      if (!image?.complete || !image.naturalWidth) return;
      const box = image.getBoundingClientRect(), rect = element.getBoundingClientRect();
      const clip = stage.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      const region = desktopViewportRaster(box, clip, image.naturalWidth, image.naturalHeight, dpr);
      if (!region) { cancelProcessing(); regionKey = ''; return; }
      const layout = getComputedStyle(image);
      const scaleX = box.width / (Number.parseFloat(layout.width) || image.offsetWidth || box.width);
      const scaleY = box.height / (Number.parseFloat(layout.height) || image.offsetHeight || box.height);
      const zoom = stage.dataset.readerZoom;
      const nextMapping = JSON.stringify([zoom, layout.width, layout.height, scaleX, scaleY, dpr, (box.left - rect.left) / scaleX, (box.top - rect.top) / scaleY]);
      const { denoise, sharpen } = effects.current;
      const effectKey = JSON.stringify([sourceKey, denoise, sharpen]);
      const visible = viewportRaster(box, clip, image.naturalWidth, image.naturalHeight, dpr, 0);
      if (cached && visible && mapping === nextMapping && surface.dataset.effectKey === effectKey && viewportContains(cached, visible)) return;
      const key = JSON.stringify([region.x, region.y, region.sourceWidth, region.sourceHeight, region.pixelsWide, region.pixelsHigh, nextMapping, effectKey]);
      if (key === regionKey) return;
      cancelProcessing();
      regionKey = key;
      const expected = revision;
      const current = () => !disposed && intersecting && !hidden() && revision === expected
        && regionKey === key && stage.dataset.readerZoom === zoom;
      const stillVisible = () => viewportRaster(image.getBoundingClientRect(), stage.getBoundingClientRect(),
        image.naturalWidth, image.naturalHeight, dpr, 0) !== null;
      const paintSource = (context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) => {
        context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
        context.drawImage(image, region.x, region.y, region.sourceWidth, region.sourceHeight, 0, 0, region.pixelsWide, region.pixelsHigh);
      };
      const commit = (bitmap?: ImageBitmap) => {
        try {
          if (!current() || (bitmap && !stillVisible())) return;
          if (surface.width !== region.pixelsWide) surface.width = region.pixelsWide;
          if (surface.height !== region.pixelsHigh) surface.height = region.pixelsHigh;
          const context = surface.getContext('2d');
          if (!context) throw Error('No viewport surface');
          context.clearRect(0, 0, surface.width, surface.height);
          if (bitmap) context.drawImage(bitmap, 0, 0);
          else paintSource(context);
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
          element.dataset.viewportReady = 'true';
          report(surface.width * surface.height * 4);
          setPreparedKey(effectKey);
        } catch { reset(); surface.width = surface.height = 0; report(0); }
        finally { bitmap?.close(); }
      };
      if (!denoise && !sharpen) { commit(); return; }
      surface.dataset.processing = 'pending';
      stop = queueImageProcessing(async () => {
        if (!current() || !stillVisible()) throw Error('Cancelled');
        const input = new OffscreenCanvas(region.pixelsWide, region.pixelsHigh);
        const context = input.getContext('2d');
        if (!context) throw Error('No viewport processing surface');
        paintSource(context);
        const bitmap = input.transferToImageBitmap();
        input.width = input.height = 1;
        return bitmap;
      }, denoise, sharpen, result => {
        if (!current()) return;
        if (!result.blob) { surface.dataset.processing = 'error'; return; }
        void createImageBitmap(result.blob).then(bitmap => {
          queueDisplayRasterCommit(() => commit(bitmap));
        }).catch(() => { if (current()) surface.dataset.processing = 'error'; });
      });
    };
    const schedule = () => { if (!disposed && intersecting && !hidden() && !frame) frame = requestAnimationFrame(draw); };
    const invalidate = () => { cancelProcessing(); regionKey = ''; };
    refresh.current = () => { invalidate(); schedule(); };
    const spread = element.closest<HTMLElement>('.reader-page-spread');
    const transformKey = () => spread ? [spread.style.scale, spread.style.translate, spread.style.transform, spread.style.getPropertyValue('--reader-panorama-translate')].join('|') : '';
    let lastTransform = transformKey();
    const changes = new MutationObserver(records => {
      if (hidden()) { invalidate(); return; }
      if (!intersecting) return;
      const nextTransform = transformKey();
      if (records.every(record => record.target === spread) && nextTransform === lastTransform) return;
      lastTransform = nextTransform; schedule();
    });
    if (spread) changes.observe(spread, { attributes: true, attributeFilter: ['style'] });
    if (page) changes.observe(page, { attributes: true, attributeFilter: ['style', 'aria-hidden'] });
    const resize = new ResizeObserver(schedule);
    resize.observe(element); resize.observe(stage);
    const visible = new IntersectionObserver(entries => {
      intersecting = entries[entries.length - 1]?.isIntersecting ?? false;
      if (intersecting) schedule(); else invalidate();
    }, { root: stage });
    visible.observe(element);
    element.addEventListener('load', schedule, true);
    spread?.addEventListener('omi-reader-aligned', schedule);
    window.addEventListener('resize', schedule);
    draw();
    return () => {
      disposed = true; refresh.current = () => {};
      cancelAnimationFrame(frame); cancelProcessing();
      changes.disconnect(); resize.disconnect(); visible.disconnect();
      element.removeEventListener('load', schedule, true);
      spread?.removeEventListener('omi-reader-aligned', schedule);
      window.removeEventListener('resize', schedule);
      delete element.dataset.viewportReady;
      surface.width = surface.height = 0; report(0);
    };
  }, [host, sourceKey, enabled]);
  useLayoutEffect(() => {
    const previous = lastRefresh.current;
    lastRefresh.current = { denoise, sharpen, alignmentKey };
    if (previous.denoise !== denoise || previous.sharpen !== sharpen || previous.alignmentKey !== alignmentKey) refresh.current();
  }, [denoise, sharpen, alignmentKey]);
  return { canvas, ready: enabled && preparedKey === expectedKey };
}
