/** Map known layout dimensions without measuring a moving spread. */
export function alignDisplayRasterLayout(canvas: HTMLCanvasElement, width: number, height: number, dpr: number, zoom = 1) {
  if (!canvas.width || !canvas.height || width <= 0 || height <= 0) return;
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  canvas.style.width = `${canvas.width}px`;
  canvas.style.height = `${canvas.height}px`;
  canvas.style.transformOrigin = '0 0';
  canvas.style.transform = `scale(${Math.round(width * safeZoom * safeDpr) / (safeDpr * safeZoom * canvas.width)},${Math.round(height * safeZoom * safeDpr) / (safeDpr * safeZoom * canvas.height)})`;
}

/** Map a prepared bitmap to the layout box. A jump animation can temporarily
 * scale an ancestor; that presentation scale must never become its resting size. */
export function alignDisplayRaster(canvas: HTMLCanvasElement, element: HTMLElement) {
  if (!canvas.width || !canvas.height) return;
  if (element.closest('.reader-stage:is([data-panorama-jump-phase],[data-panorama-entry-phase])')) return;
  const dpr = window.devicePixelRatio || 1;
  const zoom = Number(element.closest<HTMLElement>('.reader-page-spread')?.style.scale) || 1;
  const rect = element.getBoundingClientRect(), layout = getComputedStyle(element);
  const width = Number.parseFloat(layout.width) || rect.width / zoom;
  const height = Number.parseFloat(layout.height) || rect.height / zoom;
  canvas.style.width = `${canvas.width}px`; canvas.style.height = `${canvas.height}px`;
  canvas.style.transformOrigin = '0 0';
  const spread = element.closest('.reader-page-spread');
  const stage = element.closest('.reader-stage');
  const seamlessAdjacentSpread = Boolean(
    (spread?.classList.contains('is-double-page') || spread?.classList.contains('is-panorama-strip'))
    && !stage?.classList.contains('is-rotated'),
  );
  if (seamlessAdjacentSpread) {
    // Snap both outer and shared edges in physical device pixels so adjacent
    // pages meet at the exact same pixel boundary without a 1px seam.
    const leftPx = Math.round(rect.left * dpr);
    const rightPx = Math.round(rect.right * dpr);
    const topPx = Math.round(rect.top * dpr);
    const bottomPx = Math.round(rect.bottom * dpr);
    const targetWidthPx = Math.max(1, rightPx - leftPx);
    const targetHeightPx = Math.max(1, bottomPx - topPx);
    canvas.style.transform = `translate(${(leftPx / dpr - rect.left) / zoom}px,${(topPx / dpr - rect.top) / zoom}px) scale(${targetWidthPx / (dpr * zoom * canvas.width)},${targetHeightPx / (dpr * zoom * canvas.height)})`;
    return;
  }
  canvas.style.transform = `translate(${(Math.round(rect.left * dpr) / dpr - rect.left) / zoom}px,${(Math.round(rect.top * dpr) / dpr - rect.top) / zoom}px) scale(${Math.round(width * zoom * dpr) / (dpr * zoom * canvas.width)},${Math.round(height * zoom * dpr) / (dpr * zoom * canvas.height)})`;
}

/** Batch-align all ready display rasters inside a spread: all DOM reads first,
 * then all style writes, preventing interleaved read/write layout thrashing. */
export function alignSpreadDisplayRasters(spread: HTMLElement) {
  const dpr = window.devicePixelRatio || 1;
  const zoom = Number(spread.style.scale) || 1;
  const stage = spread.closest('.reader-stage');
  if (stage?.hasAttribute('data-panorama-jump-phase') || stage?.hasAttribute('data-panorama-entry-phase')) return;
  const seamlessAdjacentSpread = Boolean(
    (spread.classList.contains('is-double-page') || spread.classList.contains('is-panorama-strip'))
    && !stage?.classList.contains('is-rotated'),
  );
  const items: Array<{ canvas: HTMLCanvasElement; rect: DOMRect; width: number; height: number }> = [];
  spread.querySelectorAll<HTMLElement>('.reader-effects:is(.has-display-raster,.has-processed-image)').forEach(element => {
    const primary = element.querySelector<HTMLCanvasElement>(':scope > .reader-display-raster');
    const processed = element.querySelector<HTMLCanvasElement>(':scope > canvas.reader-processed-image');
    const canvases: HTMLCanvasElement[] = [];
    if (primary && primary.width && primary.height) canvases.push(primary);
    if (processed && processed.width && processed.height) canvases.push(processed);
    element.querySelectorAll<HTMLCanvasElement>('.reader-quality-transition').forEach(overlay => {
      if (overlay.width && overlay.height) canvases.push(overlay);
    });
    if (!canvases.length) return;
    const rect = element.getBoundingClientRect();
    const layout = getComputedStyle(element);
    const width = Number.parseFloat(layout.width) || rect.width / zoom;
    const height = Number.parseFloat(layout.height) || rect.height / zoom;
    for (const canvas of canvases) items.push({ canvas, rect, width, height });
  });
  for (const { canvas, rect, width, height } of items) {
    canvas.style.width = `${canvas.width}px`;
    canvas.style.height = `${canvas.height}px`;
    canvas.style.transformOrigin = '0 0';
    if (seamlessAdjacentSpread) {
      const leftPx = Math.round(rect.left * dpr);
      const rightPx = Math.round(rect.right * dpr);
      const topPx = Math.round(rect.top * dpr);
      const bottomPx = Math.round(rect.bottom * dpr);
      const targetWidthPx = Math.max(1, rightPx - leftPx);
      const targetHeightPx = Math.max(1, bottomPx - topPx);
      canvas.style.transform = `translate(${(leftPx / dpr - rect.left) / zoom}px,${(topPx / dpr - rect.top) / zoom}px) scale(${targetWidthPx / (dpr * zoom * canvas.width)},${targetHeightPx / (dpr * zoom * canvas.height)})`;
    } else {
      canvas.style.transform = `translate(${(Math.round(rect.left * dpr) / dpr - rect.left) / zoom}px,${(Math.round(rect.top * dpr) / dpr - rect.top) / zoom}px) scale(${Math.round(width * zoom * dpr) / (dpr * zoom * canvas.width)},${Math.round(height * zoom * dpr) / (dpr * zoom * canvas.height)})`;
    }
  }
}
