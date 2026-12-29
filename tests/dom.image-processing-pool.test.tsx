import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_ADJUSTMENTS } from '../electron/shared/readerPreferences';

class MockWorker {
  static instances: MockWorker[] = [];
  posted: Array<any> = [];
  onmessage: ((event: { data: any }) => void) | null = null;
  onerror: ((event: any) => void) | null = null;
  terminated = false;
  constructor() {
    MockWorker.instances.push(this);
  }
  postMessage(message: any) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  reply(data: any) {
    this.onmessage?.({ data });
  }
}

const makeBitmap = (width = 400, height = 600) => ({
  width,
  height,
  close: vi.fn(),
}) as unknown as ImageBitmap;

beforeEach(() => {
  MockWorker.instances.length = 0;
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('Worker', MockWorker);
  Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, value: 8 });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0, top: 0, right: 400, bottom: 600, x: 0, y: 0, width: 400, height: 600, toJSON() {},
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('runs desktop image processing in parallel, prioritizes urgent tasks, and closes cancelled bitmaps', async () => {
  const { queueImageProcessing } = await import('../src/reader/processingClient');
  const results: string[] = [];
  const cancelA = queueImageProcessing(null, 50, 80, r => results.push(r.bitmap ? 'a' : 'a-empty'), { url: 'omicomic-image://page/a', urgent: true, rank: 0 });
  const cancelB = queueImageProcessing(null, 50, 80, r => results.push(r.bitmap ? 'b' : 'b-empty'), { url: 'omicomic-image://page/b', urgent: true, rank: 0 });
  const cancelC = queueImageProcessing(null, 50, 80, r => results.push(r.bitmap ? 'c' : 'c-empty'), { url: 'omicomic-image://page/c', urgent: true, rank: 0 });
  const cancelD = queueImageProcessing(null, 50, 80, r => results.push(r.bitmap ? 'd' : 'd-empty'), { url: 'omicomic-image://page/d', urgent: true, rank: 0 });
  const cancelLow = queueImageProcessing(null, 50, 80, r => results.push(r.bitmap ? 'low' : 'low-empty'), { url: 'omicomic-image://page/low', urgent: false, rank: 5 });
  const cancelHigh = queueImageProcessing(null, 50, 80, r => results.push(r.bitmap ? 'high' : 'high-empty'), { url: 'omicomic-image://page/high', urgent: false, rank: 2 });
  const cancelPromoted = queueImageProcessing(null, 50, 80, r => results.push(r.bitmap ? 'promoted' : 'promoted-empty'), { url: 'omicomic-image://page/promoted', urgent: false, rank: 10 });

  expect(MockWorker.instances).toHaveLength(4);
  expect(MockWorker.instances.map(w => w.posted[0].url)).toEqual([
    'omicomic-image://page/a',
    'omicomic-image://page/b',
    'omicomic-image://page/c',
    'omicomic-image://page/d',
  ]);

  // Promote a queued offscreen job ahead of the other waiting jobs.
  cancelPromoted.prioritize?.(true, 0);

  // Cancel active job A and verify worker gets { cancel: id } and late bitmap is closed.
  const idA = MockWorker.instances[0].posted[0].id;
  cancelA();
  expect(MockWorker.instances[0].posted.at(-1)).toEqual({ cancel: idA });
  const lateA = makeBitmap();
  MockWorker.instances[0].reply({ id: idA, bitmap: lateA });
  expect(lateA.close).toHaveBeenCalledOnce();
  expect(MockWorker.instances[0].posted.filter(m => m.url).at(-1)?.url).toBe('omicomic-image://page/promoted');

  // Finishing job B pulls rank 2 ('high') before rank 5 ('low').
  const idB = MockWorker.instances[1].posted[0].id;
  MockWorker.instances[1].reply({ id: idB, bitmap: makeBitmap() });
  expect(MockWorker.instances[1].posted.filter(m => m.url).at(-1)?.url).toBe('omicomic-image://page/high');

  expect(results).toEqual(['b']);
  cancelB(); cancelC(); cancelD(); cancelLow(); cancelHigh(); cancelPromoted();
});

it('renders transferred ImageBitmap onto canvas.reader-processed-image and removes it when disabled', async () => {
  const { default: ReaderImageEffects } = await import('../src/components/ReaderImageEffects');
  const ready = vi.fn();
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
    clearRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D);

  const IntersectionMock = class {
    cb: (entries: Array<{ isIntersecting: boolean }>) => void;
    constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) { this.cb = cb; }
    observe() { this.cb([{ isIntersecting: true }]); }
    disconnect() {}
    unobserve() {}
  };
  const ResizeMock = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  vi.stubGlobal('IntersectionObserver', IntersectionMock);
  vi.stubGlobal('ResizeObserver', ResizeMock);
  vi.stubGlobal('createImageBitmap', vi.fn(async () => makeBitmap()));

  const activeSettings = { ...DEFAULT_ADJUSTMENTS, enabled: true, denoise: 50, sharpen: 80 };
  const view2 = render(
    <ReaderImageEffects
      sourceKey="bmp-direct"
      gammaId="gamma"
      settings={activeSettings}
      directUrl="omicomic-image://page/direct-test"
      placeholder={<span className="reader-image" />}
      sourceWidth={2000}
      sourceHeight={3000}
      onReadinessChange={ready}
    >
      <img src="omicomic-image://page/direct-test" />
    </ReaderImageEffects>,
  );

  await act(async () => {
    vi.advanceTimersByTime(0);
  });

  const targetWorker = MockWorker.instances.find(w => w.posted.some(m => m.url === 'omicomic-image://page/direct-test'));
  expect(targetWorker).toBeTruthy();
  const posted = targetWorker!.posted.find(m => m.url === 'omicomic-image://page/direct-test')!;

  const bitmap = makeBitmap(600, 900);
  await act(async () => {
    targetWorker!.reply({ id: posted.id, bitmap, width: 600, height: 900 });
  });

  const canvas = view2.container.querySelector('canvas.reader-processed-image') as HTMLCanvasElement | null;
  expect(canvas).not.toBeNull();
  expect(canvas?.width).toBe(600);
  expect(canvas?.height).toBe(900);
  expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0);
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(view2.container.firstElementChild?.getAttribute('data-processing')).toBe('ready');
  expect(ready).toHaveBeenLastCalledWith(true);

  view2.rerender(
    <ReaderImageEffects
      sourceKey="bmp-direct"
      gammaId="gamma"
      settings={DEFAULT_ADJUSTMENTS}
      directUrl="omicomic-image://page/direct-test"
      placeholder={<span className="reader-image" />}
      sourceWidth={2000}
      sourceHeight={3000}
      onReadinessChange={ready}
    >
      <img src="omicomic-image://page/direct-test" />
    </ReaderImageEffects>,
  );
  expect(view2.container.querySelector('.reader-processed-image')).toBeNull();
  view2.unmount();
});

it('skips alignDisplayRaster during panorama jump phases and respects custom samplingWeights filterWidth', async () => {
  const { alignDisplayRaster } = await import('../src/reader/displayGeometry');
  const { samplingWeights, samplingRadius } = await import('../src/reader/displaySamplingKernel');

  const stage = document.createElement('div');
  stage.className = 'reader-stage';
  stage.dataset.panoramaJumpPhase = 'arriving';
  const host = document.createElement('div');
  host.className = 'reader-effects has-processed-image';
  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 600;
  canvas.style.transform = 'scale(1)';
  host.appendChild(canvas);
  stage.appendChild(host);
  document.body.appendChild(stage);
  try {
    alignDisplayRaster(canvas, host);
    expect(canvas.style.transform).toBe('scale(1)');
    delete stage.dataset.panoramaJumpPhase;
    alignDisplayRaster(canvas, host);
    expect(canvas.style.transform).not.toBe('scale(1)');
  } finally {
    stage.remove();
  }

  expect(samplingRadius(0.25, 0.7)).toBeGreaterThan(samplingRadius(0.25, 0.9));
  const defaultRows = samplingWeights(1000, 250, 0, 1);
  const softRows = samplingWeights(1000, 250, 0, 1, 0.7);
  expect(softRows[0].weights.length).toBeGreaterThan(defaultRows[0].weights.length);
  const sum = Array.from(softRows[0].weights).reduce((acc, value) => acc + value, 0);
  expect(sum).toBeCloseTo(1, 6);
});

it('builds non-negative normalized bsplineWeights and accurate lanczosCropWeights for sub-crops', async () => {
  const { bsplineWeights, lanczosCropWeights } = await import('../src/reader/displaySamplingKernel');

  const bs = bsplineWeights(1200, 300, 12.5, 600, 0.85);
  expect(bs).toHaveLength(300);
  for (const row of [bs[0], bs[150], bs[299]]) {
    let total = 0;
    for (const w of row.weights) {
      expect(w).toBeGreaterThanOrEqual(0);
      total += w;
    }
    expect(total).toBeCloseTo(1, 6);
  }
  const midWeightedCenter = Array.from(bs[150].weights).reduce((acc, w, idx) => acc + w * (bs[150].first + idx), 0);
  expect(midWeightedCenter).toBeCloseTo(12.5 + 150.5 * 2 - 0.5, 0);

  const lc = lanczosCropWeights(1200, 300, 12.5, 600, 0.9);
  expect(lc).toHaveLength(300);
  const lcSum = Array.from(lc[150].weights).reduce((acc, w) => acc + w, 0);
  expect(lcSum).toBeCloseTo(1, 6);
  const lcCenter = Array.from(lc[150].weights).reduce((acc, w, idx) => acc + w * (lc[150].first + idx), 0);
  expect(lcCenter).toBeCloseTo(12.5 + 150.5 * 2 - 0.5, 0);
});

it('retains the visible processed canvas across resize and denoise updates without flashing pending status', async () => {
  const { default: ReaderImageEffects } = await import('../src/components/ReaderImageEffects');
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
    clearRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D);

  const resizeCbs: Array<(entries: Array<{ contentRect: DOMRectReadOnly }>) => void> = [];
  let rect = { left: 0, top: 0, right: 400, bottom: 600, x: 0, y: 0, width: 400, height: 600, toJSON() {} };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => rect as DOMRect);

  vi.stubGlobal('IntersectionObserver', class {
    constructor(private cb: (entries: Array<{ isIntersecting: boolean }>) => void) {}
    observe() { this.cb([{ isIntersecting: true }]); }
    disconnect() {}
    unobserve() {}
  });
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: (entries: Array<{ contentRect: DOMRectReadOnly }>) => void) { resizeCbs.push(cb); }
    observe() {}
    disconnect() {}
    unobserve() {}
  });
  vi.stubGlobal('createImageBitmap', vi.fn(async () => makeBitmap()));

  const renderEffects = (denoise: number) => (
    <ReaderImageEffects
      sourceKey="retain-resize"
      gammaId="gamma"
      settings={{ ...DEFAULT_ADJUSTMENTS, enabled: true, denoise, sharpen: 0 }}
      directUrl="omicomic-image://page/retain-resize"
      placeholder={<span className="reader-image" />}
      sourceWidth={2000}
      sourceHeight={3000}
    >
      <img src="omicomic-image://page/retain-resize" />
    </ReaderImageEffects>
  );

  const view = render(renderEffects(25));
  await act(async () => { vi.advanceTimersByTime(0); });
  const w1 = MockWorker.instances.find(w => w.posted.some(m => m.url === 'omicomic-image://page/retain-resize' && typeof m.denoise === 'number'))!;
  const p1 = w1.posted.find(m => m.url === 'omicomic-image://page/retain-resize' && typeof m.denoise === 'number')!;
  await act(async () => { w1.reply({ id: p1.id, bitmap: makeBitmap(400, 600), width: 400, height: 600 }); });

  const root = view.container.firstElementChild as HTMLElement;
  const canvas = view.container.querySelector('canvas.reader-processed-image') as HTMLCanvasElement;
  expect(canvas).not.toBeNull();
  expect(root.classList.contains('has-processed-image')).toBe(true);
  expect(root.classList.contains('is-display-pending')).toBe(false);
  expect(root.getAttribute('data-processing')).toBe('ready');

  // Resize window larger: canvas stays mounted/visible, no status badge flash, data-processing transitions pending -> ready.
  rect = { left: 0, top: 0, right: 800, bottom: 1200, x: 0, y: 0, width: 800, height: 1200, toJSON() {} };
  await act(async () => {
    for (const cb of resizeCbs) cb([{ contentRect: rect as unknown as DOMRectReadOnly }]);
  });
  await act(async () => { vi.advanceTimersByTime(0); });
  expect(view.container.querySelector('canvas.reader-processed-image')).toBe(canvas);
  expect(canvas.style.visibility).not.toBe('hidden');
  expect(root.classList.contains('has-processed-image')).toBe(true);
  expect(root.classList.contains('is-display-pending')).toBe(false);
  expect(view.container.querySelector('.reader-processing-status')).toBeNull();
  expect(root.getAttribute('data-processing')).toBe('pending');

  const p2 = w1.posted.filter(m => m.url === 'omicomic-image://page/retain-resize' && typeof m.denoise === 'number').at(-1)!;
  expect(p2.id).not.toBe(p1.id);
  await act(async () => { w1.reply({ id: p2.id, bitmap: makeBitmap(800, 1200), width: 800, height: 1200 }); });
  expect(root.getAttribute('data-processing')).toBe('ready');
  expect(canvas.width).toBe(800);
  expect(canvas.height).toBe(1200);

  // Adjust denoise slider: canvas stays mounted/visible, no status badge flash, data-processing switches pending -> ready.
  view.rerender(renderEffects(50));
  await act(async () => { vi.advanceTimersByTime(32); });
  expect(view.container.querySelector('canvas.reader-processed-image')).toBe(canvas);
  expect(canvas.style.visibility).not.toBe('hidden');
  expect(root.classList.contains('has-processed-image')).toBe(true);
  expect(root.classList.contains('is-display-pending')).toBe(false);
  expect(view.container.querySelector('.reader-processing-status')).toBeNull();
  expect(root.getAttribute('data-processing')).toBe('pending');

  const p3 = w1.posted.filter(m => m.url === 'omicomic-image://page/retain-resize' && typeof m.denoise === 'number').at(-1)!;
  expect(p3.id).not.toBe(p2.id);
  await act(async () => { w1.reply({ id: p3.id, bitmap: makeBitmap(800, 1200), width: 800, height: 1200 }); });
  expect(root.getAttribute('data-processing')).toBe('ready');
  view.unmount();
});

it('reuses the warm worker lane matching lastUrl for repeated image processing URLs', async () => {
  const { queueImageProcessing } = await import('../src/reader/processingClient');
  const cancelA = queueImageProcessing(null, 20, 0, () => {}, { url: 'omicomic-image://page/warm-a', urgent: true, rank: 0 });
  const cancelB = queueImageProcessing(null, 20, 0, () => {}, { url: 'omicomic-image://page/warm-b', urgent: true, rank: 0 });
  expect(MockWorker.instances).toHaveLength(2);
  const [workerA, workerB] = MockWorker.instances;
  workerA.reply({ id: workerA.posted[0].id, bitmap: makeBitmap() });
  workerB.reply({ id: workerB.posted[0].id, bitmap: makeBitmap() });

  // Repeat warm-b: must route to workerB even though workerA is earlier in the pool.
  const cancelB2 = queueImageProcessing(null, 40, 0, () => {}, { url: 'omicomic-image://page/warm-b', urgent: true, rank: 0 });
  expect(workerB.posted.filter(m => m.url).map(m => m.url)).toEqual([
    'omicomic-image://page/warm-b',
    'omicomic-image://page/warm-b',
  ]);
  expect(workerA.posted.filter(m => m.url)).toHaveLength(1);
  workerB.reply({ id: workerB.posted.at(-1).id, bitmap: makeBitmap() });

  cancelA(); cancelB(); cancelB2();
});

it('coalesces mid-flight resize updates without cancelling the active job and dispatches one follow-up for the latest size', async () => {
  const { default: ReaderImageEffects } = await import('../src/components/ReaderImageEffects');
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
    clearRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D);

  const resizeCbs: Array<(entries: Array<{ contentRect: DOMRectReadOnly }>) => void> = [];
  let rect = { left: 0, top: 0, right: 400, bottom: 600, x: 0, y: 0, width: 400, height: 600, toJSON() {} };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => rect as DOMRect);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private cb: (entries: Array<{ isIntersecting: boolean }>) => void) {}
    observe() { this.cb([{ isIntersecting: true }]); }
    disconnect() {}
    unobserve() {}
  });
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: (entries: Array<{ contentRect: DOMRectReadOnly }>) => void) { resizeCbs.push(cb); }
    observe() {}
    disconnect() {}
    unobserve() {}
  });
  vi.stubGlobal('createImageBitmap', vi.fn(async () => makeBitmap()));

  const view = render(
    <ReaderImageEffects
      sourceKey="coalesce-resize"
      gammaId="gamma"
      settings={{ ...DEFAULT_ADJUSTMENTS, enabled: true, denoise: 30, sharpen: 0 }}
      directUrl="omicomic-image://page/coalesce-resize"
      placeholder={<span className="reader-image" />}
      sourceWidth={2000}
      sourceHeight={3000}
    >
      <img src="omicomic-image://page/coalesce-resize" />
    </ReaderImageEffects>,
  );
  const w1 = MockWorker.instances.find(w => w.posted.some(m => m.url === 'omicomic-image://page/coalesce-resize' && typeof m.denoise === 'number'))!;
  const initialJob = w1.posted.find(m => m.url === 'omicomic-image://page/coalesce-resize' && typeof m.denoise === 'number')!;
  await act(async () => { w1.reply({ id: initialJob.id, bitmap: makeBitmap(400, 600), width: 400, height: 600 }); });

  // Trigger three rapid resizes while job #2 is still in flight.
  rect = { left: 0, top: 0, right: 500, bottom: 750, x: 0, y: 0, width: 500, height: 750, toJSON() {} };
  await act(async () => { for (const cb of resizeCbs) cb([{ contentRect: rect as unknown as DOMRectReadOnly }]); });
  const job2 = w1.posted.filter(m => m.url === 'omicomic-image://page/coalesce-resize' && typeof m.denoise === 'number').at(-1)!;
  expect(job2.width).toBe(500);

  rect = { left: 0, top: 0, right: 620, bottom: 930, x: 0, y: 0, width: 620, height: 930, toJSON() {} };
  await act(async () => { for (const cb of resizeCbs) cb([{ contentRect: rect as unknown as DOMRectReadOnly }]); });
  rect = { left: 0, top: 0, right: 800, bottom: 1200, x: 0, y: 0, width: 800, height: 1200, toJSON() {} };
  await act(async () => { for (const cb of resizeCbs) cb([{ contentRect: rect as unknown as DOMRectReadOnly }]); });

  // Active job #2 must NOT have been cancelled.
  expect(w1.posted.filter(m => m.cancel === job2.id)).toHaveLength(0);
  expect(w1.posted.filter(m => m.url === 'omicomic-image://page/coalesce-resize' && typeof m.denoise === 'number')).toHaveLength(2);

  // Completing job #2 paints it immediately and dispatches a single follow-up for 800x1200.
  await act(async () => { w1.reply({ id: job2.id, bitmap: makeBitmap(500, 750), width: 500, height: 750 }); });
  const jobs = w1.posted.filter(m => m.url === 'omicomic-image://page/coalesce-resize' && typeof m.denoise === 'number');
  expect(jobs).toHaveLength(3);
  expect(jobs[2].width).toBe(800);
  expect(jobs[2].height).toBe(1200);
  await act(async () => { w1.reply({ id: jobs[2].id, bitmap: makeBitmap(800, 1200), width: 800, height: 1200 }); });
  expect(view.container.firstElementChild?.getAttribute('data-processing')).toBe('ready');
  view.unmount();
});

it('reuses cachedKey GPU fast-path to skip prepare and falls back transparently on cacheMiss', async () => {
  const { queueImageProcessing } = await import('../src/reader/processingClient');
  const prepare = vi.fn(async () => makeBitmap(2000, 3000));
  const results: string[] = [];

  const cancel1 = queueImageProcessing(prepare, 30, 0, r => results.push(r.bitmap ? 'r1' : 'e1'), {
    urgent: true,
    rank: 0,
    targetWidth: 600,
    targetHeight: 900,
    cacheKey: 'page-key-1',
  });
  await Promise.resolve();
  expect(prepare).toHaveBeenCalledTimes(1);
  const w = MockWorker.instances[0];
  expect(w.posted[0]).toMatchObject({ cacheKey: 'page-key-1', width: 600, height: 900, denoise: 30, sharpen: 0 });
  w.reply({ id: w.posted[0].id, bitmap: makeBitmap(600, 900), cachedKey: 'page-key-1' });
  expect(results).toEqual(['r1']);

  // Second request with the same cacheKey must skip prepare and hit cache-only fast-path on the warm worker.
  const cancel2 = queueImageProcessing(prepare, 30, 0, r => results.push(r.bitmap ? 'r2' : 'e2'), {
    urgent: true,
    rank: 0,
    targetWidth: 1000,
    targetHeight: 1500,
    cacheKey: 'page-key-1',
  });
  expect(prepare).toHaveBeenCalledTimes(1);
  const msg2 = w.posted.at(-1)!;
  expect(msg2.bitmap).toBeUndefined();
  expect(msg2.url).toBeUndefined();
  expect(msg2).toMatchObject({ cacheKey: 'page-key-1', width: 1000, height: 1500, denoise: 30, sharpen: 0 });

  // Simulate cache eviction (cacheMiss): must transparently run prepare() and finish without error.
  w.reply({ id: msg2.id, cacheMiss: true });
  await Promise.resolve();
  await Promise.resolve();
  expect(prepare).toHaveBeenCalledTimes(2);
  const fallbackMsg = w.posted.at(-1)!;
  expect(fallbackMsg.bitmap).toBeTruthy();
  expect(fallbackMsg.cacheKey).toBe('page-key-1');
  w.reply({ id: fallbackMsg.id, bitmap: makeBitmap(1000, 1500), cachedKey: 'page-key-1' });
  expect(results).toEqual(['r1', 'r2']);

  cancel1(); cancel2();
});

it('throttles GPU processing to one urgent URL lane with cooldown and defers non-URL bitmaps during inertia', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  const { holdDisplayInertia, displaySamplingMoving } = await import('../src/reader/displaySampling');
  const { queueImageProcessing } = await import('../src/reader/processingClient');

  const results: string[] = [];
  const prepare1 = vi.fn(async () => makeBitmap(1200, 1800));
  const prepare2 = vi.fn(async () => makeBitmap(1200, 1800));
  const prepareCancel = vi.fn(async () => makeBitmap(1200, 1800));
  let release = () => {};
  const cancels: Array<() => void> = [];

  try {
    // Dispatch an in-flight non-URL job before inertia starts so its bitmap returns mid-inertia.
    const inflightBitmap = makeBitmap(500, 750);
    const inflightCancelBitmap = makeBitmap(500, 750);
    cancels.push(queueImageProcessing(prepare1, 20, 0, r => { if (r.bitmap) results.push('prep-done'); }, { urgent: true, rank: 0 }));
    cancels.push(queueImageProcessing(prepareCancel, 20, 0, r => { if (r.bitmap) results.push('prep-cancelled'); }, { urgent: true, rank: 0 }));
    await Promise.resolve();
    await Promise.resolve();
    const prepWorker = MockWorker.instances[0];
    const prepMsg = prepWorker.posted[0];
    const prepCancelWorker = MockWorker.instances[1];
    const prepCancelMsg = prepCancelWorker.posted[0];

    // Begin panorama inertia.
    release = holdDisplayInertia();
    expect(displaySamplingMoving()).toBe(true);

    // Non-URL returning mid-inertia must defer delivery until inertia settles.
    prepWorker.reply({ id: prepMsg.id, bitmap: inflightBitmap });
    expect(results).toEqual([]);
    expect(inflightBitmap.close).not.toHaveBeenCalled();

    // A deferred bitmap cancelled before settle must be closed immediately.
    prepCancelWorker.reply({ id: prepCancelMsg.id, bitmap: inflightCancelBitmap });
    expect(inflightCancelBitmap.close).not.toHaveBeenCalled();
    cancels[1]();
    expect(inflightCancelBitmap.close).toHaveBeenCalledOnce();

    // During inertia, non-URL and non-urgent URL jobs wait, and urgent URL jobs run at most 1 at a time with 32ms cooldown.
    cancels.push(queueImageProcessing(prepare2, 20, 0, r => { if (r.bitmap) results.push('prep-queued'); }, { urgent: true, rank: 0 }));
    cancels.push(queueImageProcessing(null, 20, 0, r => { if (r.bitmap) results.push('url-offscreen'); }, { url: 'omicomic-image://page/off', urgent: false, rank: 1 }));
    cancels.push(queueImageProcessing(null, 20, 0, r => { if (r.bitmap) results.push('url-u1'); }, { url: 'omicomic-image://page/u1', urgent: true, rank: 0 }));
    cancels.push(queueImageProcessing(null, 20, 0, r => { if (r.bitmap) results.push('url-u2'); }, { url: 'omicomic-image://page/u2', urgent: true, rank: 0 }));

    // Clear the 32ms cooldown from the two finished pre-inertia jobs so one urgent URL lane can run.
    vi.advanceTimersByTime(31);
    expect(MockWorker.instances.flatMap(w => w.posted).filter(m => m.url)).toHaveLength(0);
    vi.advanceTimersByTime(1);
    const activeUrls = MockWorker.instances.flatMap(w => w.posted).filter(m => m.url);
    expect(activeUrls).toHaveLength(1);
    expect(activeUrls[0].url).toBe('omicomic-image://page/u1');
    expect(prepare2).not.toHaveBeenCalled();

    // Completing u1 starts a 32ms cooldown before u2 can be dispatched.
    const u1Worker = MockWorker.instances.find(w => w.posted.some(m => m.url === 'omicomic-image://page/u1'))!;
    u1Worker.reply({ id: activeUrls[0].id, bitmap: makeBitmap(400, 600) });
    expect(results).toEqual(['url-u1']);
    vi.advanceTimersByTime(31);
    expect(MockWorker.instances.flatMap(w => w.posted).filter(m => m.url === 'omicomic-image://page/u2')).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(MockWorker.instances.flatMap(w => w.posted).filter(m => m.url === 'omicomic-image://page/u2')).toHaveLength(1);

    // Release inertia and wait past REST_MS (160ms): deferred bitmap delivers, queued jobs start.
    release();
    release = () => {};
    vi.advanceTimersByTime(160);
    await Promise.resolve();
    await Promise.resolve();
    expect(displaySamplingMoving()).toBe(false);
    expect(results).toContain('prep-done');
    expect(results).not.toContain('prep-cancelled');
    expect(prepare2).toHaveBeenCalledTimes(1);
    expect(MockWorker.instances.flatMap(w => w.posted).filter(m => m.url === 'omicomic-image://page/off')).toHaveLength(1);
  } finally {
    release();
    for (const c of cancels) c();
    vi.advanceTimersByTime(25_000);
  }
});

it('defers non-direct panorama ReaderImageEffects jobs during inertia without forced layout or status flash', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  const { holdDisplayInertia } = await import('../src/reader/displaySampling');
  const { default: ReaderImageEffects } = await import('../src/components/ReaderImageEffects');
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
    clearRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0, top: 0, right: 400, bottom: 600, x: 0, y: 0, width: 400, height: 600, toJSON() {},
  });
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private cb: (entries: Array<{ isIntersecting: boolean }>) => void) {}
    observe() { this.cb([{ isIntersecting: true }]); }
    disconnect() {}
    unobserve() {}
  });
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
    unobserve() {}
  });
  vi.stubGlobal('createImageBitmap', vi.fn(async () => makeBitmap(400, 600)));

  let release = holdDisplayInertia();
  try {
    const view = render(
      <ReaderImageEffects
        sourceKey="pano-defer"
        gammaId="gamma"
        allowOffscreenMotion
        settings={{ ...DEFAULT_ADJUSTMENTS, enabled: true, denoise: 2, sharpen: 0 }}
        sourceWidth={1200}
        sourceHeight={1800}
      >
        <img
          className="reader-image"
          src="omicomic-image://page/pano-defer"
          style={{ width: '400px', height: '600px' }}
        />
      </ReaderImageEffects>,
    );
    const img = view.container.querySelector('img') as HTMLImageElement;
    Object.defineProperty(img, 'complete', { configurable: true, value: true });
    Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 1200 });
    Object.defineProperty(img, 'naturalHeight', { configurable: true, value: 1800 });
    img.decode = vi.fn(async () => {});

    await act(async () => { vi.advanceTimersByTime(0); });
    expect(rectSpy).not.toHaveBeenCalled();
    expect(MockWorker.instances).toHaveLength(0);
    expect(view.container.querySelector('.reader-processing-status')).toBeNull();

    // Once inertia settles, ReaderImageEffects starts the deferred denoise job and commits the processed canvas.
    await act(async () => {
      release();
      release = () => {};
      vi.advanceTimersByTime(160);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    const worker = MockWorker.instances.find(w => w.posted.some(m => m.cacheKey === 'pano-defer' && typeof m.denoise === 'number'));
    expect(worker).toBeTruthy();
    const job = worker!.posted.find(m => m.cacheKey === 'pano-defer' && typeof m.denoise === 'number')!;
    await act(async () => {
      worker!.reply({ id: job.id, bitmap: makeBitmap(400, 600), width: 400, height: 600, cachedKey: 'pano-defer' });
    });
    expect(view.container.firstElementChild?.getAttribute('data-processing')).toBe('ready');
    expect(view.container.querySelector('canvas.reader-processed-image')).not.toBeNull();
    view.unmount();
  } finally {
    release();
    vi.advanceTimersByTime(25_000);
  }
});
