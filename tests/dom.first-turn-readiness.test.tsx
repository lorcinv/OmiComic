import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useRef } from 'react';
import ReaderImageEffects from '../src/components/ReaderImageEffects';
import useReaderViewportRaster from '../src/hooks/useReaderViewportRaster';
import ReaderPage from '../src/pages/ReaderPage';
import { DEFAULT_ADJUSTMENTS } from '../electron/shared/readerPreferences';
import { installMock } from './mock';

const state = vi.hoisted(() => ({ sampled: false, viewport: false }));
const notify = vi.hoisted(() => vi.fn());
const prepare = vi.hoisted(() => vi.fn());
vi.mock('../src/hooks/useReaderDisplaySampling', () => ({
  default: (_host: unknown, _key: string, enabled: boolean) => ({
    canvas: { current: null },
    ready: enabled && state.sampled,
    prepared: !enabled || state.sampled,
    pending: enabled && !state.sampled,
    revision: '',
  }),
}));
vi.mock('../src/android/readerRequests', () => ({
  prepareNativeReaderPage: (args: () => unknown) => prepare(args()),
  readerRequestCancelled: () => false,
}));
vi.mock('../src/android/bridge', () => ({
  androidCall: vi.fn(async () => true),
  androidNotify: notify,
  hasAndroidRenderer: () => true,
}));

beforeEach(() => {
  state.sampled = false;
  state.viewport = false;
  notify.mockClear();
  prepare.mockClear();
  const style = document.createElement('style');
  style.id = 'first-turn-readiness-style';
  style.textContent = '.reader-stage { padding: 0px; }';
  document.head.appendChild(style);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (entries: Array<{ isIntersecting: boolean }>) => void) {}
    observe() { this.callback([{ isIntersecting: true }]); }
    unobserve() {}
    disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0, top: 0, right: 400, bottom: 600, x: 0, y: 0, width: 400, height: 600, toJSON() {},
  } as DOMRect);
});

afterEach(() => {
  delete document.documentElement.dataset.platform;
  document.getElementById('first-turn-readiness-style')?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('never reports needsViewport pages ready while viewportActive is false', async () => {
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(8000);
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(5000);
  const draw = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: draw, clearRect() {} } as any);
  const ready = vi.fn();
  const content = (active: boolean) => (
    <div className="reader-stage">
      <ReaderImageEffects
        sourceKey="ultra-40mp"
        gammaId="gamma"
        settings={DEFAULT_ADJUSTMENTS}
        sourceWidth={8000}
        sourceHeight={5000}
        viewportActive={active}
        onReadinessChange={ready}
      >
        <img src="omicomic-image://page/1" />
      </ReaderImageEffects>
    </div>
  );
  const view = render(content(false));
  try {
    expect(ready).toHaveBeenLastCalledWith(false);
    expect(view.container.querySelector('.reader-effects')?.classList.contains('is-display-pending')).toBe(true);
    view.rerender(content(true));
    await act(async () => { await Promise.resolve(); });
    expect(draw).toHaveBeenCalled();
    expect(ready).toHaveBeenLastCalledWith(true);
    expect(view.container.querySelector('.reader-effects')?.classList.contains('is-display-pending')).toBe(false);
  } finally {
    view.unmount();
  }
});

it('draws offscreen viewport only when marked as the incoming target', async () => {
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(8000);
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(5000);
  const draw = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: draw, clearRect() {} } as any);
  function Probe({ target }: { target: boolean }) {
    const host = useRef<HTMLDivElement>(null);
    const vp = useReaderViewportRaster(host, 'vp-target', true);
    return (
      <div className="reader-stage">
        <figure data-reader-page-index="2" aria-hidden="true" data-reader-viewport-target={target ? 'true' : undefined}>
          <div ref={host} data-ready={vp.ready}>
            <div className="reader-effects-original"><img src="omicomic-image://page/2" /></div>
            <canvas ref={vp.canvas} width={0} height={0} />
          </div>
        </figure>
      </div>
    );
  }
  const view = render(<Probe target={false} />);
  try {
    await act(async () => { await Promise.resolve(); });
    expect(draw).not.toHaveBeenCalled();
    view.rerender(<Probe target={true} />);
    await waitFor(() => expect(draw).toHaveBeenCalledOnce());
    expect(view.container.querySelector('canvas')?.parentElement?.dataset.ready).toBe('true');
  } finally {
    view.unmount();
  }
});

it.each([false, true])('warms only the immediate next spread during Android entryPending in single mode (panorama: %s)', async panorama => {
  installMock({ count: 6 });
  document.documentElement.dataset.platform = 'android';
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'scrollTo').mockImplementation(() => {});
  const settings = await window.omicomic.updateSettings({
    readerPageMode: 'single',
    doublePageFirstSingle: false,
    smartDetectSpreadPage: false,
    readerDefaultFitMode: 'fit-window',
    readerPreloadPages: 4,
    readerDefaultPanorama: panorama,
    readerDefaultFlow: 'horizontal',
    doublePageDirection: 'left-to-right',
    mobileReaderAutoHide: false,
  });
  const book = await window.omicomic.getResourcePages({ path: '/comics/Book', type: 'folder' });
  if (!settings.ok || !book.ok) throw Error('fixture');
  prepare.mockImplementation(async (input: { sourcePath: string }) => ({
    native: true,
    url: input.sourcePath,
    width: 400,
    height: 600,
    decodedBytes: 960000,
  }));
  const resource = { ...book.data, readerInit: { settings: settings.data, progress: null } };
  const view = render(
    <ReaderPage
      resource={resource as any}
      initialPageIndex={0}
      isActive
      interactive
      entryPending
      recordProgress={false}
      onBack={vi.fn()}
      onSwitchResource={vi.fn()}
      onProgressSaved={vi.fn()}
      onBookmarksChanged={vi.fn()}
    />
  );
  try {
    await waitFor(() => expect(prepare.mock.calls.some(([arg]) => String(arg.sourcePath).endsWith('0.png'))).toBe(true));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
    const prefetched = prepare.mock.calls
      .filter(([arg]) => arg.prefetch)
      .map(([arg]) => String(arg.sourcePath).match(/(\d+)\.png$/)?.[1]);
    if (panorama) {
      expect(prefetched).toEqual([]);
    } else {
      expect(prefetched).toEqual(['1']);
      view.rerender(
        <ReaderPage
          resource={resource as any}
          initialPageIndex={0}
          isActive
          interactive
          entryPending={false}
          recordProgress
          onBack={vi.fn()}
          onSwitchResource={vi.fn()}
          onProgressSaved={vi.fn()}
          onBookmarksChanged={vi.fn()}
        />
      );
      await act(async () => { await Promise.resolve(); });
      const seeks = notify.mock.calls.filter(([method]) => method === 'readerSeek').map(([, payload]) => payload);
      expect(seeks.length).toBeGreaterThan(0);
      expect(seeks.at(-1).keep.some((key: string) => key.includes('1.png'))).toBe(true);
    }
  } finally {
    view.unmount();
  }
});
