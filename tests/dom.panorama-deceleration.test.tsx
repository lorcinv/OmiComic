import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ReaderPage from '../src/pages/ReaderPage';
import { installMock } from './mock';

let simTime = 1000;
let nextRaf = 1;
const rafQueue = new Map<number, FrameRequestCallback>();

function stepFrames(count = 1, dt = 16.667) {
  for (let i = 0; i < count; i++) {
    simTime += dt;
    const batch = [...rafQueue.values()];
    rafQueue.clear();
    act(() => {
      for (const cb of batch) cb(simTime);
    });
  }
}

function readTranslate(strip: HTMLElement): number {
  const raw = strip.style.getPropertyValue('--reader-panorama-translate');
  const val = Number.parseFloat(raw);
  return Number.isFinite(val) ? val : 0;
}

beforeEach(() => {
  simTime = 1000;
  nextRaf = 1;
  rafQueue.clear();
  installMock({ count: 60 });
  const style = document.createElement('style');
  style.id = 'panorama-decel-style';
  style.textContent = '.reader-stage { padding: 0px; }';
  document.head.appendChild(style);
  vi.spyOn(performance, 'now').mockImplementation(() => simTime);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = nextRaf++;
    rafQueue.set(id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    rafQueue.delete(id);
  });
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (entries: Array<{ isIntersecting: boolean }>) => void) {}
    observe() { this.callback([{ isIntersecting: true }]); }
    unobserve() {}
    disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 700));
  Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', { configurable: true, value: () => true });
});

afterEach(() => {
  cleanup();
  document.getElementById('panorama-decel-style')?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openDesktopPanorama() {
  const settings = await window.omicomic.updateSettings({
    readerPageMode: 'single',
    readerDefaultFitMode: 'fit-window',
    readerDefaultPanorama: true,
    readerDefaultFlow: 'horizontal',
    doublePageDirection: 'left-to-right',
    readerPreloadPages: 4,
    readerMemoryCacheSizeMb: 512,
    desktopReaderAutoHide: false,
  });
  const book = await window.omicomic.getResourcePages({ path: '/comics/Book', type: 'folder' });
  if (!settings.ok || !book.ok) throw Error('fixture');
  window.omicomic.getPageImage = vi.fn(async (input: any) => ({
    ok: true as const,
    data: { url: `omicomic-image://page/${input.sourcePath}`, width: 600, height: 900, animated: false },
  }));
  const resource = { ...book.data, readerInit: { settings: settings.data, progress: null } };
  render(
    <ReaderPage
      resource={resource as any}
      initialPageIndex={20}
      isActive
      onBack={vi.fn()}
      onSwitchResource={vi.fn()}
      onProgressSaved={vi.fn()}
      onBookmarksChanged={vi.fn()}
    />
  );
  await waitFor(() => expect(document.querySelector('.reader-stage.is-panorama .is-panorama-strip')).toBeTruthy());
  stepFrames(3);
  const stage = document.querySelector<HTMLElement>('.reader-stage.is-panorama')!;
  const strip = document.querySelector<HTMLElement>('.is-panorama-strip')!;
  return { stage, strip };
}

it('glides notched mouse wheel ticks smoothly across frames and reverses immediately', async () => {
  const { stage, strip } = await openDesktopPanorama();
  const start = readTranslate(strip);

  fireEvent.wheel(stage, { deltaY: 100, deltaMode: 0 });
  stepFrames(1);
  const afterFrame1 = readTranslate(strip);
  const step1 = afterFrame1 - start;
  expect(step1).toBeLessThan(-5);
  expect(step1).toBeGreaterThan(-60);

  stepFrames(2);
  const afterFrame3 = readTranslate(strip);
  expect(afterFrame3).toBeLessThan(afterFrame1);
  expect(afterFrame3 - start).toBeGreaterThan(-100);

  // Opposite wheel input resets residual and reverses direction immediately.
  fireEvent.wheel(stage, { deltaY: -100, deltaMode: 0 });
  stepFrames(1);
  const afterReverse = readTranslate(strip);
  expect(afterReverse).toBeGreaterThan(afterFrame3);

  stepFrames(60);
  const settled = readTranslate(strip);
  expect(Math.abs(settled - afterReverse)).toBeGreaterThan(40);
});

it('glides fast drag release smoothly down to a gentle stop without abrupt mid-speed halt', async () => {
  const { stage, strip } = await openDesktopPanorama();
  const start = readTranslate(strip);

  const sendPointer = (type: string, clientX: number, timeStamp: number) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 350, button: 0 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    Object.defineProperty(event, 'isPrimary', { value: true });
    Object.defineProperty(event, 'pointerType', { value: 'mouse' });
    Object.defineProperty(event, 'timeStamp', { value: timeStamp });
    fireEvent(stage, event);
  };

  sendPointer('pointerdown', 600, simTime);
  for (let i = 1; i <= 5; i++) {
    simTime += 12;
    sendPointer('pointermove', 600 - i * 20, simTime);
    stepFrames(1, 0.5);
  }
  simTime += 8;
  sendPointer('pointerup', 488, simTime);

  const deltas: number[] = [];
  let prev = readTranslate(strip);
  expect(prev).toBeLessThan(start - 50);

  for (let i = 0; i < 200; i++) {
    stepFrames(1, 16.667);
    const cur = readTranslate(strip);
    const delta = cur - prev;
    if (deltas.length > 10 && delta > 500) break;
    if (Math.abs(delta) > 1e-4) deltas.push(Math.abs(delta));
    prev = cur;
    if (rafQueue.size === 0 && i > 10) break;
  }

  expect(deltas.length).toBeGreaterThan(30);
  // Early frames move rapidly, final frames ease gently below 1 px/frame (no brick-wall stop).
  expect(deltas[0]).toBeGreaterThan(10);
  expect(deltas.at(-1)!).toBeLessThan(1.0);
  for (let i = 1; i < deltas.length; i++) {
    expect(deltas[i]).toBeLessThanOrEqual(deltas[i - 1] + 0.05);
  }
});
