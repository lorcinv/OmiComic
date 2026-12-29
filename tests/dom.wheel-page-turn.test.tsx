import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ReaderPage from '../src/pages/ReaderPage';
import {
  consumeWheelPageTurn,
  createWheelPageTurnState,
  resetWheelPageTurnState,
} from '../src/reader/wheelPageTurn';
import { installMock } from './mock';

describe('wheelPageTurn helper', () => {
  it('turns 1-for-1 for discrete mouse wheel notches spaced 50ms apart', () => {
    const state = createWheelPageTurnState();
    const results: number[] = [];
    for (let i = 0; i < 5; i++) {
      results.push(
        consumeWheelPageTurn(state, {
          deltaY: 100,
          deltaMode: 0,
          viewportHeight: 800,
          now: 1000 + i * 50,
        }),
      );
    }
    expect(results).toEqual([1, 1, 1, 1, 1]);
  });

  it('handles DOM_DELTA_LINE small deltas immediately without dropping < 8', () => {
    const state = createWheelPageTurnState();
    expect(
      consumeWheelPageTurn(state, { deltaY: 1, deltaMode: 1, viewportHeight: 800, now: 1000 }),
    ).toBe(1);
    expect(
      consumeWheelPageTurn(state, { deltaY: -3, deltaMode: 1, viewportHeight: 800, now: 1060 }),
    ).toBe(-1);
  });

  it('accumulates smooth touchpad deltas and ignores inertia tail inside cooldown', () => {
    const state = createWheelPageTurnState();
    const results: number[] = [];
    for (let i = 0; i < 6; i++) {
      results.push(
        consumeWheelPageTurn(state, {
          deltaY: 5,
          deltaMode: 0,
          viewportHeight: 800,
          now: 1000 + i * 16,
        }),
      );
    }
    expect(results).toEqual([0, 0, 0, 0, 0, 1]);
    // Decaying inertia tail inside the 115ms continuous cooldown must not fire or accumulate.
    for (let i = 1; i <= 5; i++) {
      expect(
        consumeWheelPageTurn(state, {
          deltaY: 15,
          deltaMode: 0,
          viewportHeight: 800,
          now: 1080 + i * 16,
        }),
      ).toBe(0);
    }
    expect(state.accumulated).toBe(0);
  });

  it('reverses direction immediately without lockout', () => {
    const state = createWheelPageTurnState();
    expect(
      consumeWheelPageTurn(state, { deltaY: 100, deltaMode: 0, viewportHeight: 800, now: 1000 }),
    ).toBe(1);
    expect(
      consumeWheelPageTurn(state, { deltaY: -100, deltaMode: 0, viewportHeight: 800, now: 1020 }),
    ).toBe(-1);
  });

  it('ignores horizontal-dominant gestures and resets cleanly', () => {
    const state = createWheelPageTurnState();
    expect(
      consumeWheelPageTurn(state, {
        deltaX: 40,
        deltaY: 4,
        deltaMode: 0,
        viewportHeight: 800,
        now: 1000,
      }),
    ).toBe(0);
    consumeWheelPageTurn(state, { deltaY: 10, deltaMode: 0, viewportHeight: 800, now: 1050 });
    resetWheelPageTurnState(state);
    expect(state).toEqual({
      accumulated: 0,
      direction: 0,
      lastEventAt: 0,
      lastTurnAt: 0,
      lastTurnDirection: 0,
      continuousUntil: 0,
    });
  });

  it('never drops bunched discrete mouse wheel clicks behind a busy frame', () => {
    const state = createWheelPageTurnState();
    const timestamps = [1000, 1005, 1018, 1022, 1060];
    const results = timestamps.map(now =>
      consumeWheelPageTurn(state, {
        deltaY: 100,
        deltaX: 0,
        deltaMode: 0,
        viewportHeight: 800,
        now,
      }),
    );
    expect(results).toEqual([1, 1, 1, 1, 1]);
  });

  it('never drops bunched 125%/150%/200% DPI discrete wheel notches', () => {
    for (const deltaY of [80, 66.67, 50]) {
      const state = createWheelPageTurnState();
      const timestamps = [1000, 1008, 1019, 1030, 1045];
      const results = timestamps.map(now =>
        consumeWheelPageTurn(state, {
          deltaY,
          deltaX: 0,
          deltaMode: 0,
          viewportHeight: 800,
          now,
        }),
      );
      expect(results).toEqual([1, 1, 1, 1, 1]);
    }
  });

  it('keeps ramping touchpad flings inside continuous mode so peaks do not bypass cooldown', () => {
    const state = createWheelPageTurnState();
    const deltas = [10, 30, 100, 110, 70, 30];
    const results = deltas.map((deltaY, i) =>
      consumeWheelPageTurn(state, {
        deltaY,
        deltaX: 0,
        deltaMode: 0,
        viewportHeight: 800,
        now: 1000 + i * 16,
      }),
    );
    expect(results).toEqual([0, 1, 0, 0, 0, 0]);
  });
});

describe('ReaderPage wheel turning and cascading pre-sampling', () => {
  type Request = { id: number; url: string; width: number; height: number; originalWidth?: number };
  const requests: Array<Request & { reply: (ok?: boolean) => void }> = [];
  const cancelled: number[] = [];
  const idle = new Set<() => void>();

  class SamplingWorker {
    onmessage?: (event: { data: unknown }) => void;
    terminate() {}
    postMessage(job: Request | { cancel: number }) {
      if ('cancel' in job) {
        cancelled.push(job.cancel);
        this.onmessage?.({ data: { id: job.cancel, cancelled: true } });
        return;
      }
      requests.push({
        ...job,
        reply: (ok = true) =>
          this.onmessage?.({ data: { id: job.id, bitmap: ok ? { close: vi.fn() } : undefined } }),
      });
    }
  }

  const url = 'omicomic-image://page/';
  const frame = () => act(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));

  beforeEach(() => {
    installMock({ count: 20 });
    vi.stubGlobal('Worker', SamplingWorker);
    vi.stubGlobal('createImageBitmap', vi.fn());
    vi.stubGlobal('requestIdleCallback', (run: () => void) => {
      idle.add(run);
      return run;
    });
    vi.stubGlobal('cancelIdleCallback', (run: () => void) => idle.delete(run));
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 700));
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(500);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
      clearRect: vi.fn(),
    } as any);
  });

  afterEach(() => {
    cleanup();
    requests.length = 0;
    cancelled.length = 0;
    idle.clear();
    document.getElementById('wheel-test-style')?.remove();
    vi.restoreAllMocks();
    for (const name of ['Worker', 'requestIdleCallback', 'cancelIdleCallback', 'createImageBitmap']) {
      Reflect.deleteProperty(globalThis, name);
    }
  });

  async function openBook(
    settingsPatch: Record<string, unknown> = {},
    index = 0,
    imageOverrides: { ext?: string; width?: number; height?: number; staticJpeg?: boolean; encodedBytes?: number } = {},
  ) {
    const ext = imageOverrides.ext ?? 'jpg';
    const book = await window.omicomic.getResourcePages({ path: '/comics/Book', type: 'folder' });
    const settings = await window.omicomic.updateSettings({
      readerDefaultFitMode: 'fit-window',
      readerPageMode: 'single',
      readerMemoryCacheSizeMb: 1024,
      readerPreloadPages: 5,
      wheelPageTurn: true,
      ...settingsPatch,
    });
    if (!book.ok || !settings.ok) throw Error('fixture');
    book.data.pages.forEach(p => {
      p.name = p.sourcePath = `page${p.index}.${ext}`;
    });
    window.omicomic.getPageImage = vi.fn(async (input: any) => ({
      ok: true as const,
      data: {
        url: url + input.sourcePath,
        width: imageOverrides.width ?? 3840,
        height: imageOverrides.height ?? 5495,
        animated: false,
        staticJpeg: imageOverrides.staticJpeg ?? (ext === 'jpg'),
        encodedBytes: imageOverrides.encodedBytes ?? 8_000_000,
      },
    }));
    const style = document.createElement('style');
    style.id = 'wheel-test-style';
    style.textContent = '.reader-stage { padding: 0px; }';
    document.head.appendChild(style);
    const ready = vi.fn();
    render(
      <ReaderPage
        resource={{ ...book.data, readerInit: { settings: settings.data, progress: null } }}
        initialPageIndex={index}
        isActive
        onReady={ready}
        onBack={vi.fn()}
        onSwitchResource={vi.fn()}
        onBookmarksChanged={vi.fn()}
        onProgressSaved={vi.fn()}
      />,
    );
    await waitFor(() => expect(requests.length).toBeGreaterThanOrEqual(1));
    return { ready };
  }

  it('advances pages on rapid discrete wheel turns without dropping events', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    let clock = 5000;
    nowSpy.mockImplementation(() => clock);
    const { ready } = await openBook({}, 0);
    act(() => requests[0].reply());
    await frame();
    await waitFor(() => expect(ready).toHaveBeenCalled());

    const stage = document.querySelector<HTMLElement>('.reader-stage')!;
    for (let i = 1; i <= 4; i++) {
      clock += 60;
      fireEvent.wheel(stage, { deltaY: 100, deltaMode: 0 });
    }
    const input = document.querySelector<HTMLInputElement>('.reader-page-jump input')!;
    await waitFor(() => expect(input.value).toBe('5'));
  });

  it('clips hidden preloaded figures so they cannot inflate scrollHeight in fit-width mode', async () => {
    const { ready } = await openBook({ readerDefaultFitMode: 'fit-width' }, 0);
    act(() => requests[0].reply());
    await frame();
    await waitFor(() => expect(ready).toHaveBeenCalled());
    await waitFor(() => expect(idle.size).toBeGreaterThan(0));
    act(() => idle.forEach(run => run()));
    await waitFor(() => expect(document.querySelector('figure[aria-hidden="true"]')).toBeTruthy());

    const hidden = document.querySelector<HTMLElement>('figure[aria-hidden="true"]')!;
    expect(hidden.style.top).toBe('0px');
    expect(hidden.style.left).toBe('0px');
    expect(hidden.style.maxHeight).toBe('100%');
    expect(hidden.style.maxWidth).toBe('100%');
    expect(hidden.style.overflow).toBe('hidden');
  });

  it('cascades pre-sampling to ahead2 once ahead1 finishes', async () => {
    const { ready } = await openBook({}, 0);
    expect(requests.map(r => r.url)).toEqual([url + 'page0.jpg']);
    act(() => requests[0].reply());
    await frame();
    await waitFor(() => expect(ready).toHaveBeenCalled());
    await waitFor(() => expect(idle.size).toBeGreaterThan(0));
    act(() => idle.forEach(run => run()));
    await waitFor(() => expect(requests.map(r => r.url)).toEqual([url + 'page0.jpg', url + 'page1.jpg']));

    act(() => requests[1].reply());
    await frame();
    await waitFor(() => expect(requests.map(r => r.url)).toEqual([
      url + 'page0.jpg',
      url + 'page1.jpg',
      url + 'page2.jpg',
    ]));
  });

  it('advances synchronously on back-to-back same-frame wheel and ArrowRight turns', async () => {
    const { ready } = await openBook({}, 0);
    act(() => requests[0].reply());
    await frame();
    await waitFor(() => expect(ready).toHaveBeenCalled());

    const stage = document.querySelector<HTMLElement>('.reader-stage')!;
    const input = document.querySelector<HTMLInputElement>('.reader-page-jump input')!;
    act(() => {
      for (let i = 0; i < 4; i++) {
        fireEvent.wheel(stage, { deltaY: 100, deltaMode: 0 });
      }
    });
    await waitFor(() => expect(input.value).toBe('5'));

    act(() => {
      for (let i = 0; i < 4; i++) {
        fireEvent.keyDown(window, { key: 'ArrowRight' });
      }
    });
    await waitFor(() => expect(input.value).toBe('9'));
  });

  it('launches double-page ahead1 and ahead2 in parallel and keeps them alive on forward turn', async () => {
    vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockReturnValue(8);
    const { ready } = await openBook({ readerPageMode: 'double', doublePageFirstSingle: false, smartDetectSpreadPage: false }, 0);
    await waitFor(() => expect(requests.map(r => r.url).sort()).toEqual([url + 'page0.jpg', url + 'page1.jpg']));
    act(() => {
      requests[0].reply();
      requests[1].reply();
    });
    await frame();
    await waitFor(() => expect(ready).toHaveBeenCalled());
    await waitFor(() => expect(idle.size).toBeGreaterThan(0));
    act(() => idle.forEach(run => run()));
    await waitFor(() => expect(requests.map(r => r.url).sort()).toEqual([
      url + 'page0.jpg',
      url + 'page1.jpg',
      url + 'page2.jpg',
      url + 'page3.jpg',
      url + 'page4.jpg',
      url + 'page5.jpg',
    ]));
    const aheadIds = requests.slice(2, 6).map(r => r.id);

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await frame();
    await waitFor(() => expect(document.querySelector<HTMLInputElement>('.reader-page-jump input')!.value).toBe('3'));
    for (const id of aheadIds) {
      expect(cancelled).not.toContain(id);
    }
  });

  it('uses direct worker sampling without mounting eager img for >12MP PNGs in double-page mode', async () => {
    const { ready } = await openBook(
      { readerPageMode: 'double', doublePageFirstSingle: false, smartDetectSpreadPage: false },
      0,
      { ext: 'png', width: 3444, height: 5120, staticJpeg: false, encodedBytes: 8_400_000 },
    );
    await waitFor(() => expect(requests.map(r => r.url).sort()).toEqual([url + 'page0.png', url + 'page1.png']));
    expect(document.querySelector('.reader-effects-original img')).toBeNull();
    act(() => {
      requests[0].reply();
      requests[1].reply();
    });
    await frame();
    await waitFor(() => expect(ready).toHaveBeenCalled());
    expect(document.querySelectorAll('.reader-effects.has-display-raster')).toHaveLength(2);
    expect(document.querySelector('.reader-effects-original img')).toBeNull();

    const stage = document.querySelector<HTMLElement>('.reader-stage')!;
    fireEvent.wheel(stage, { deltaY: -120, ctrlKey: true });
    await waitFor(() => expect(document.querySelector('.reader-effects-original img')).not.toBeNull());
  });

  it('coalesces rapid cold turns and shows a non-blocking loading pill after 180ms', async () => {
    const { ready } = await openBook({ readerPageMode: 'double', doublePageFirstSingle: false, smartDetectSpreadPage: false, readerPreloadPages: 0 }, 0);
    await waitFor(() => expect(requests.map(r => r.url).sort()).toEqual([url + 'page0.jpg', url + 'page1.jpg']));
    act(() => {
      requests[0].reply();
      requests[1].reply();
    });
    await frame();
    await waitFor(() => expect(ready).toHaveBeenCalled());

    // First cold turn starts immediately (no burst yet).
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() => expect(requests.some(r => r.url === url + 'page2.jpg')).toBe(true));

    // Second cold turn within 180ms is deferred for 80ms so skipped spreads do not flood workers.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(requests.some(r => r.url === url + 'page4.jpg')).toBe(false);

    // After the 80ms burst delay, sampling starts for the landed spread.
    await waitFor(() => expect(requests.some(r => r.url === url + 'page4.jpg')).toBe(true));
    expect(requests.some(r => r.url === url + 'page5.jpg')).toBe(true);

    // After 180ms waiting on the uncached spread, the loading pill appears.
    await waitFor(() => expect(document.querySelector('.reader-turn-loading-pill')).not.toBeNull(), { timeout: 600 });

    // Once both pages finish decoding, the pill clears and the spread flips visually.
    const page4 = requests.find(r => r.url === url + 'page4.jpg')!;
    const page5 = requests.find(r => r.url === url + 'page5.jpg')!;
    act(() => {
      page4.reply();
      page5.reply();
    });
    await frame();
    await waitFor(() => expect(document.querySelector('.reader-turn-loading-pill')).toBeNull());
    expect(document.querySelector<HTMLElement>('figure:not([aria-hidden])')?.dataset.readerPageIndex).toBe('4');
  });

  it('uses direct worker URL without mounting eager img for <=12MP ZIP pages with 2% denoise in double-page mode', async () => {
    const { ready } = await openBook(
      {
        readerPageMode: 'double',
        doublePageFirstSingle: false,
        smartDetectSpreadPage: false,
        readerPreloadPages: 0,
        readerImageAdjustments: { enabled: true, brightness: 100, contrast: 100, gamma: 1, warmth: 0, grayscale: false, invert: false, denoise: 2, sharpen: 0 },
      },
      0,
      { ext: 'jpg', width: 2000, height: 3000, staticJpeg: true, encodedBytes: 1_200_000 },
    );
    await waitFor(() => expect(requests.map(r => r.url).sort()).toEqual([url + 'page0.jpg', url + 'page1.jpg']));
    expect(document.querySelector('.reader-effects-original img')).toBeNull();
    act(() => {
      requests[0].reply();
      requests[1].reply();
    });
    await frame();
    await waitFor(() => expect(ready).toHaveBeenCalled());
    expect(document.querySelectorAll('.reader-effects.has-processed-image')).toHaveLength(2);
    expect(document.querySelector('.reader-effects-original img')).toBeNull();

    const stage = document.querySelector<HTMLElement>('.reader-stage')!;
    fireEvent.wheel(stage, { deltaY: -120, ctrlKey: true });
    await waitFor(() => expect(document.querySelector('.reader-effects-original img')).not.toBeNull());
  });
});
