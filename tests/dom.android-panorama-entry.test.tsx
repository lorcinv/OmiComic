import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ReaderPage from '../src/pages/ReaderPage';
import { installMock } from './mock';

const androidCallMock = vi.hoisted(() => vi.fn(async (method: string, _args?: unknown): Promise<unknown> => {
  if (method === 'readerPanoramaPreview') return { width: 400, height: 800 };
  return true;
}));
const androidNotifyMock = vi.hoisted(() => vi.fn());
const prepareMock = vi.hoisted(() => vi.fn());

vi.mock('../src/android/bridge', () => ({
  androidCall: (method: string, args?: unknown) => androidCallMock(method, args),
  androidNotify: (method: string, args?: unknown) => androidNotifyMock(method, args),
  hasAndroidRenderer: () => true,
}));
vi.mock('../src/android/readerRequests', () => ({
  prepareNativeReaderPage: (args: () => unknown, signal?: AbortSignal) => prepareMock(args(), signal),
  readerRequestCancelled: (reason: unknown) => typeof reason === 'object' && reason !== null && 'name' in reason && (reason as { name: string }).name === 'AbortError',
}));

const frame = () => act(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));

let clientW = 0;
let clientH = 0;
let resizeCallbacks: Array<() => void> = [];
let gatherCalls: Array<{ index: number; keyframes: Keyframe[]; duration: number | string | undefined }> = [];
const originalAnimate = HTMLElement.prototype.animate;

beforeEach(() => {
  installMock({ count: 12 });
  document.documentElement.dataset.platform = 'android';
  clientW = 400;
  clientH = 800;
  resizeCallbacks = [];
  gatherCalls = [];
  androidCallMock.mockClear();
  androidNotifyMock.mockClear();
  prepareMock.mockReset();

  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: () => void) { resizeCallbacks.push(cb); }
    observe() {}
    unobserve() {}
    disconnect() {}
  });

  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width'),
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  vi.stubGlobal('devicePixelRatio', 2);
  vi.stubGlobal('innerWidth', 400);
  vi.stubGlobal('innerHeight', 800);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('reader-stage') ? clientW : 400;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('reader-stage') ? clientH : 800;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('reader-stage')) return new DOMRect(0, 0, clientW, clientH);
    const pageIdx = this.dataset.readerPageIndex;
    if (pageIdx !== undefined) {
      const idx = Number(pageIdx);
      return new DOMRect((idx - 4) * 320 + 40, 0, 320, 800);
    }
    return new DOMRect(0, 0, 400, 800);
  });
  HTMLElement.prototype.animate = function (this: HTMLElement, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) {
    const frames = Array.isArray(keyframes) ? keyframes : [];
    const duration = typeof options === 'number' ? options : options?.duration;
    if (this.matches('.reader-page-frame') && this.closest('[data-panorama-entry-phase]')) {
      gatherCalls.push({ index: Number(this.dataset.readerPageIndex), keyframes: frames, duration });
    }
    const animation = {
      finished: new Promise<Animation>(() => {}),
      cancel: vi.fn(),
      finish: vi.fn(),
      pause: vi.fn(),
      play: vi.fn(),
      playState: 'running',
    } as unknown as Animation;
    return animation;
  };
  vi.spyOn(HTMLElement.prototype, 'scrollTo').mockImplementation(() => {});
  const style = document.createElement('style');
  style.id = 'android-panorama-entry-style';
  style.textContent = '.reader-stage { padding: 0px; }';
  document.head.appendChild(style);
});

afterEach(() => {
  cleanup();
  HTMLElement.prototype.animate = originalAnimate;
  document.getElementById('android-panorama-entry-style')?.remove();
  delete document.documentElement.dataset.platform;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function createPanoramaBook() {
  const book = await window.omicomic.getResourcePages({ path: '/comics/Book', type: 'folder' });
  const settings = await window.omicomic.updateSettings({
    readerPageMode: 'single',
    readerDefaultFitMode: 'fit-window',
    readerDefaultFlow: 'horizontal',
    readerDefaultPanorama: true,
    readerDefaultImmersive: false,
    readerPreloadPages: 2,
    readerMemoryCacheSizeMb: 100,
    mobileReaderAutoHide: false,
  });
  if (!book.ok || !settings.ok) throw new Error('fixture failed');
  book.data.pages.forEach(p => { p.name = p.sourcePath = `page${p.index}.jpg`; });
  const progress = {
    resourceKey: book.data.resourceKey,
    sourcePath: book.data.sourcePath,
    sourceType: 'folder' as const,
    title: 'Book',
    currentPageIndex: 4,
    totalPages: book.data.total,
    percent: 40,
    completed: false,
    updatedAt: Date.now(),
    readerViewState: {
      fitMode: 'fit-window' as const,
      pageMode: 'single' as const,
      pageDirection: 'left-to-right' as const,
      flow: 'horizontal' as const,
      panorama: true,
      immersive: false,
    },
  };
  return {
    ...book.data,
    readerInit: { settings: settings.data, progress },
  };
}

describe('Android panorama entry startup and gather animation', () => {
  it('defers readerPanoramaPreview until entry completes and starts scale-in gather once viewport settles', async () => {
    const resource = await createPanoramaBook();
    // Start with a stale/unmeasured viewport while entryPending is true.
    clientW = 0;
    clientH = 0;
    window.omicomic.setFullscreen = vi.fn(async () => new Promise<never>(() => {}));
    prepareMock.mockImplementation(async (input: { sourcePath: string }) => ({
      native: true,
      url: `https://omi.local/media/${input.sourcePath}`,
      width: 320,
      height: 800,
      decodedBytes: 1024 * 1024,
    }));

    const ready = vi.fn();
    const view = render(
      <ReaderPage
        resource={resource}
        initialPageIndex={4}
        isActive
        interactive
        entryPending
        recordProgress={false}
        onReady={ready}
        onBack={vi.fn()}
        onSwitchResource={vi.fn()}
        onBookmarksChanged={vi.fn()}
        onProgressSaved={vi.fn()}
      />,
    );

    // Non-immersive Android initialization must not wait for unresolved setFullscreen(false).
    await waitFor(() => expect(ready).toHaveBeenCalled());
    // Must not spawn readerPanoramaPreview while entryPending is active.
    expect(androidCallMock.mock.calls.filter(([method]) => method === 'readerPanoramaPreview')).toHaveLength(0);

    // Transition out of entryPending while 可用区域 is still stale (0x0) first.
    view.rerender(
      <ReaderPage
        resource={resource}
        initialPageIndex={4}
        isActive
        interactive
        entryPending={false}
        recordProgress
        onReady={ready}
        onBack={vi.fn()}
        onSwitchResource={vi.fn()}
        onBookmarksChanged={vi.fn()}
        onProgressSaved={vi.fn()}
      />,
    );
    await frame();
    expect(gatherCalls).toHaveLength(0);

    // Now the stage layout settles to 400x800; gather must NOT have been killed prematurely.
    clientW = 400;
    clientH = 800;
    act(() => {
      for (const cb of resizeCallbacks) cb();
    });
    await frame();

    await waitFor(() => expect(gatherCalls.length).toBeGreaterThanOrEqual(2));
    expect(gatherCalls.map(c => c.index).sort((a, b) => a - b)).toEqual([3, 5]);
    for (const call of gatherCalls) {
      expect(call.duration).toBe(240);
      expect(call.keyframes[0]?.opacity).toBe(0.84);
      expect(String(call.keyframes[0]?.transform)).toContain('scale(0.97)');
    }
    const left = gatherCalls.find(c => c.index === 3)!;
    const right = gatherCalls.find(c => c.index === 5)!;
    expect(String(left.keyframes[0]?.transform)).toMatch(/translate3d\(-[0-9.]+px/);
    expect(String(right.keyframes[0]?.transform)).toMatch(/translate3d\([0-9.]+px/);

    // Once entry finishes and 已呈现资源Key is set, panorama preview probes may start.
    await waitFor(() => expect(androidCallMock.mock.calls.some(([method]) => method === 'readerPanoramaPreview')).toBe(true));
  });
});
