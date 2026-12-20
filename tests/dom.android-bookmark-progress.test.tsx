import React, { useRef } from 'react';
import { act, fireEvent, render, renderHook, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAndroidApi } from '../src/android/data';
import type { NativeCall } from '../src/android/bridge';
import useMobilePageSwipe from '../src/hooks/useMobilePageSwipe';
import useReaderZoom from '../src/hooks/useReaderZoom';
import LibraryPage from '../src/pages/LibraryPage';
import ReaderPage from '../src/pages/ReaderPage';
import { installMock } from './mock';
import type { OmiComicAppData, ReadingProgress } from '../src/types';

function nativeStore() {
  let saved: OmiComicAppData | null = null;
  const native: NativeCall = async (method, args: any) => {
    if (method === 'loadData') return structuredClone(saved) as any;
    if (method === 'saveData') {
      saved = structuredClone(args.data);
      return null as any;
    }
    return null as any;
  };
  return {
    native,
    seed(data: OmiComicAppData) {
      saved = structuredClone(data);
    },
    snapshot() {
      return structuredClone(saved);
    },
  };
}

function makeProgress(overrides: Partial<ReadingProgress> = {}): ReadingProgress {
  return {
    resourceKey: 'folder:/comics/BookA',
    sourcePath: '/comics/BookA',
    sourceType: 'folder',
    title: 'BookA',
    currentPageIndex: 49,
    currentPageId: 'page-50',
    totalPages: 100,
    percent: 50,
    updatedAt: 1000,
    readerViewState: {
      fitMode: 'fit-width',
      pageMode: 'single',
      flowMode: 'horizontal',
      panorama: false,
    },
    ...overrides,
  };
}

describe('Android bookmark entry preservePageProgress', () => {
  it('warms the exact page once after adding a bookmark without waiting for image work',async()=>{
    const native=vi.fn(nativeStore().native);
    const api=await createAndroidApi(native);
    const input={...makeProgress(),pageIndex:49,pageName:'050.jpg'};
    expect((await api.toggleBookmark(input)).ok).toBe(true);
    expect((await api.toggleBookmark(input)).ok).toBe(true);
    expect(native.mock.calls.filter(([method])=>method==='getBookmarkPagePreview')).toEqual([
      ['getBookmarkPagePreview',expect.objectContaining({pageName:'050.jpg',warmOnly:true})],
    ]);
  });
  it('refreshes recent reading order and timestamp while preserving existing x/y page progress', async () => {
    const store = nativeStore();
    const initialApi = await createAndroidApi(store.native);
    const initial = await initialApi.getAppData();
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;

    const data = structuredClone(initial.data);
    const existing = makeProgress();
    const other = makeProgress({
      resourceKey: 'folder:/comics/BookOther',
      sourcePath: '/comics/BookOther',
      title: 'BookOther',
      currentPageIndex: 4,
      currentPageId: 'page-5',
      totalPages: 20,
      percent: 25,
      updatedAt: 2000,
    });
    data.readingProgress[existing.resourceKey] = structuredClone(existing);
    data.readingProgress[other.resourceKey] = structuredClone(other);
    data.recentOpened = [other, existing].map(item => structuredClone(item));
    store.seed(data);
    const api = await createAndroidApi(store.native);

    const saved = await api.saveReadingProgress({
      resourceKey: existing.resourceKey,
      sourcePath: existing.sourcePath,
      sourceType: 'folder',
      title: existing.title,
      currentPageIndex: 11,
      currentPageId: 'page-12',
      totalPages: 100,
      percent: 12,
      updatedAt: 5000,
      readerViewState: {
        fitMode: 'fit-height',
        pageMode: 'double',
        flowMode: 'vertical',
        panorama: true,
      },
      preservePageProgress: true,
    });

    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect('preservePageProgress' in saved.data).toBe(false);
    expect(saved.data.currentPageIndex).toBe(49);
    expect(saved.data.currentPageId).toBe('page-50');
    expect(saved.data.percent).toBe(50);
    expect(saved.data.updatedAt).toBeGreaterThan(2000);
    expect(saved.data.readerViewState?.fitMode).toBe('fit-width');

    const snapshot = store.snapshot()!;
    const storedProgress = snapshot.readingProgress[existing.resourceKey];
    expect(storedProgress).toBeDefined();
    expect('preservePageProgress' in storedProgress).toBe(false);
    expect(storedProgress.currentPageIndex).toBe(49);
    expect(storedProgress.percent).toBe(50);
    expect(storedProgress.updatedAt).toBeGreaterThan(2000);
    expect(snapshot.recentOpened[0].resourceKey).toBe(existing.resourceKey);
    expect(snapshot.recentOpened[0].currentPageIndex).toBe(49);
    expect(snapshot.recentOpened[0].percent).toBe(50);
    expect(snapshot.recentOpened[0].updatedAt).toBeGreaterThan(2000);
  });

  it('refreshes recent reading order without writing bookmark page into empty readingProgress until turning a page', async () => {
    const store = nativeStore();
    const initialApi = await createAndroidApi(store.native);
    const initial = await initialApi.getAppData();
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;

    const data = structuredClone(initial.data);
    const other = makeProgress({
      resourceKey: 'folder:/comics/BookOther',
      sourcePath: '/comics/BookOther',
      title: 'BookOther',
      currentPageIndex: 3,
      totalPages: 10,
      percent: 40,
      updatedAt: 2000,
    });
    data.readingProgress[other.resourceKey] = structuredClone(other);
    data.recentOpened = [structuredClone(other)];
    store.seed(data);
    const api = await createAndroidApi(store.native);

    const bookmarkOpen = await api.saveReadingProgress({
      resourceKey: 'folder:/comics/BookB',
      sourcePath: '/comics/BookB',
      sourceType: 'folder',
      title: 'BookB',
      currentPageIndex: 11,
      currentPageId: 'page-12',
      totalPages: 100,
      percent: 12,
      updatedAt: 3000,
      preservePageProgress: true,
    });

    expect(bookmarkOpen.ok && bookmarkOpen.data.percent).toBe(0);
    const firstSnapshot = store.snapshot()!;
    expect(firstSnapshot.readingProgress['folder:/comics/BookB']).toBeUndefined();
    expect(firstSnapshot.recentOpened[0].resourceKey).toBe('folder:/comics/BookB');
    expect(firstSnapshot.recentOpened[0].currentPageIndex).toBe(0);
    expect(firstSnapshot.recentOpened[0].totalPages).toBe(100);
    expect(firstSnapshot.recentOpened[0].updatedAt).toBeGreaterThan(2000);

    const turned = await api.saveReadingProgress({
      resourceKey: 'folder:/comics/BookB',
      sourcePath: '/comics/BookB',
      sourceType: 'folder',
      title: 'BookB',
      currentPageIndex: 12,
      currentPageId: 'page-13',
      totalPages: 100,
      percent: 13,
      updatedAt: 4000,
    });

    expect(turned.ok).toBe(true);
    const secondSnapshot = store.snapshot()!;
    expect(secondSnapshot.readingProgress['folder:/comics/BookB']?.currentPageIndex).toBe(12);
    expect(secondSnapshot.readingProgress['folder:/comics/BookB']?.percent).toBe(13);
    expect(secondSnapshot.recentOpened[0].currentPageIndex).toBe(12);
  });
});

describe('Android zoomed edge swipe hysteresis and native zoom animation contract', () => {
  let clock = 1000;
  let seq = 0;
  let frames = new Map<number, FrameRequestCallback>();
  let origRAF: typeof globalThis.requestAnimationFrame;
  let origCAF: typeof globalThis.cancelAnimationFrame;

  beforeEach(() => {
    clock = 1000;
    seq = 0;
    frames = new Map();
    origRAF = globalThis.requestAnimationFrame;
    origCAF = globalThis.cancelAnimationFrame;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      frames.set(++seq, cb);
      return seq;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) => {
      frames.delete(id);
    }) as typeof cancelAnimationFrame;
  });

  afterEach(() => {
    globalThis.requestAnimationFrame = origRAF;
    globalThis.cancelAnimationFrame = origCAF;
  });

  it('requires larger horizontal distance and steeper angle when zoomed overflow is active', () => {
    const stage = document.createElement('div');
    Object.defineProperty(stage, 'clientWidth', { value: 400 });
    stage.setPointerCapture = vi.fn();
    const pointer = (x: number, y: number, id = 1) =>
      ({
        pointerId: id,
        pointerType: 'touch',
        isPrimary: true,
        clientX: x,
        clientY: y,
        timeStamp: ++clock,
        target: stage,
        currentTarget: stage,
        preventDefault: vi.fn(),
      }) as any;

    const { result, unmount } = renderHook(() =>
      useMobilePageSwipe(
        { current: stage },
        true,
        false,
        'page:0',
        () => ({ key: 'page:1', index: 1 }),
        vi.fn(),
        vi.fn(),
      ),
    );

    act(() => {
      result.current.down(pointer(200, 200, 1));
      result.current.move(pointer(190, 200, 1), -10);
    });
    expect(result.current.offset).toBe(0);
    act(() => {
      result.current.up(pointer(190, 200, 1));
    });

    act(() => {
      result.current.down(pointer(200, 200, 2));
      result.current.move(pointer(176, 220, 2), -24);
    });
    expect(result.current.offset).toBe(0);
    act(() => {
      result.current.up(pointer(176, 220, 2));
    });

    act(() => {
      result.current.down(pointer(200, 200, 3));
      result.current.move(pointer(176, 204, 3), -24);
    });
    expect(result.current.offset).toBeLessThan(0);
    act(() => {
      result.current.cancel();
    });

    act(() => {
      result.current.down(pointer(200, 200, 4));
      result.current.move(pointer(190, 200, 4));
    });
    expect(result.current.offset).toBeLessThan(0);
    unmount();
  });

  it('emits native zoom animation tokens on double-tap zoom and reset without per-frame React re-renders', () => {
    let zoom!: ReturnType<typeof useReaderZoom>;
    let renders = 0;
    function Harness() {
      const ref = useRef<HTMLDivElement>(null);
      renders += 1;
      zoom = useReaderZoom(ref, 'book-native', { doubleTapZoom: true, nativeZoomAnim: true });
      return (
        <div ref={ref} data-testid="stage" data-reader-zoom={zoom.scale}>
          <div className="reader-page-spread" style={zoom.style} />
        </div>
      );
    }

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const size = this.classList.contains('reader-page-spread') ? 400 * zoom.scale : 400;
      return { x: 0, y: 0, left: 0, top: 0, width: size, height: size, right: size, bottom: size, toJSON() {} } as DOMRect;
    });

    const view = render(<Harness />);
    const stage = view.getByTestId('stage');
    const initialRenders = renders;

    act(() => {
      zoom.toggleAt(100, 120);
    });
    expect(zoom.scale).toBe(2);
    expect(frames.size).toBe(0);
    const zoomInToken = stage.dataset.readerZoomAnim;
    expect(zoomInToken).toMatch(/^\d+:240:0$/);
    const zoomInId = Number(zoomInToken!.split(':')[0]);

    act(() => {
      zoom.reset();
    });
    expect(zoom.scale).toBe(1);
    expect(frames.size).toBe(0);
    expect(stage.dataset.readerZoomAnim).toBe(`${zoomInId + 1}:260:1`);
    expect(renders - initialRenders).toBeLessThanOrEqual(3);
  });
});

describe('Android bookmark detail shared-element transition', () => {
  it.each([false,true])('captures the selected bookmark directly with pending manifest %s', async pending => {
    const origMatchMedia = window.matchMedia;
    const origTransition = document.startViewTransition;
    const origScrollTo = HTMLElement.prototype.scrollTo;
    const origScrollTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTop');
    const origClientH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    const origScrollH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
    const origClientW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');

    let detailScrollTop = 0;
    let gridScrollTop = 0;
    let resolveFinished!: () => void;
    let captured = false;
    const snapshots: Array<{ before: string[]; after: string[]; afterSrc: string | null; detailScrollAtCapture: number }> = [];

    document.documentElement.dataset.platform = 'android';
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: () => ({
        matches: false,
        media: '',
        onchange: null,
        addListener() {},
        removeListener() {},
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() { return true; },
      }),
    });

    const coverUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mP8z8BQzwAEAAX/AgH3dJ3VAAAAAElFTkSuQmCC';
    const bookmarkPagePreviewUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNQ8yoBAAF+AOUqTs0pAAAAAElFTkSuQmCC';

    try {
      installMock({ count: 60 });
      const api = window.omicomic;
      const origData = api.getAppData.bind(api);
      const origPages = api.getResourcePages.bind(api);
      const bookmarkList = [{
        id: 'bm-anim-1',
        resourceKey: 'folder:/comics/Volume 1',
        sourcePath: '/comics/Volume 1',
        sourceType: 'folder' as const,
        title: 'Volume 1',
        bookmarkTitle: 'Volume 1 · 第 50 页',
        pageIndex: 49,
        totalPages: 60,
        createdAt: 100,
      }];
      api.getAppData = async () => {
        const res = await origData();
        if (!res.ok) return res;
        res.data.bookmarks = structuredClone(bookmarkList);
        return res;
      };
      api.getBookmarks = async () => ({ ok: true, data: structuredClone(bookmarkList) });
      api.getBookmarkPagePreview = async () => ({
        ok: true,
        data: { dataUrl: bookmarkPagePreviewUrl, pageIndex: 49, totalPages: 60 },
      });
      api.getThumbnail = async () => ({ ok: true, data: { url: coverUrl, itemCount: 0, byteSize: 2048 } });
      let release!: () => void;
      const gate=new Promise<void>(resolve=>{release=resolve;});
      api.getResourcePages = async (input) => {
        if(pending)await gate;
        const res = await origPages(input);
        if (!res.ok) return res;
        const basePage = res.data.pages[0];
        const pages = Array.from({ length: 60 }, (_, idx) => ({
          ...basePage,
          index: idx,
          name: `${String(idx + 1).padStart(3, '0')}.png`,
          pageId: `page:${idx + 1}`,
          path: `${input.path}/${String(idx + 1).padStart(3, '0')}.png`,
        }));
        return { ok: true, data: { ...res.data, total: 60, pages } };
      };

      vi.spyOn(HTMLElement.prototype, 'scrollTo').mockImplementation(function (this: HTMLElement, arg1: any, arg2?: any) {
        const top = typeof arg1 === 'object' && arg1 !== null ? Number(arg1.top ?? 0) : Number(arg2 ?? 0);
        if (this.classList.contains('resource-detail-thumbnail-grid')) gridScrollTop = top;
        else if (this.classList.contains('resource-detail-page')) detailScrollTop = top;
        return origScrollTo?.call(this, arg1, arg2);
      });
      Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
        configurable: true,
        get() {
          if ((this as HTMLElement).classList?.contains('resource-detail-thumbnail-grid')) return gridScrollTop;
          if ((this as HTMLElement).classList?.contains('resource-detail-page')) return detailScrollTop;
          return 0;
        },
        set(v: number) {
          if ((this as HTMLElement).classList?.contains('resource-detail-thumbnail-grid')) gridScrollTop = v;
          else if ((this as HTMLElement).classList?.contains('resource-detail-page')) detailScrollTop = v;
        },
      });
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
        configurable: true,
        get() {
          const el = this as HTMLElement;
          if (el.classList?.contains('resource-detail-thumbnail-grid')) return 600;
          if (el.classList?.contains('resource-detail-page')) return 780;
          return origClientH?.get?.call(this) ?? 0;
        },
      });
      Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
        configurable: true,
        get() {
          const el = this as HTMLElement;
          if (el.classList?.contains('resource-detail-thumbnail-grid') || el.classList?.contains('resource-detail-page')) return 6000;
          return origScrollH?.get?.call(this) ?? 0;
        },
      });
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        get() {
          const el = this as HTMLElement;
          if (el.classList?.contains('resource-detail-thumbnail-grid') || el.classList?.contains('resource-detail-page')) return 366;
          return origClientW?.get?.call(this) ?? 0;
        },
      });
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('resource-preview')) return new DOMRect(16, 120, 100, 140);
        if (this.classList.contains('resource-detail-page')) return new DOMRect(0, 0, 390, 844);
        if (this.classList.contains('resource-detail-cover')) return new DOMRect(12 - detailScrollTop, 68 - detailScrollTop, 162, 243);
        if (this.classList.contains('resource-detail-thumbnail-grid')) return new DOMRect(12, 420 - detailScrollTop, 366, 2000);
        if (this.classList.contains('resource-detail-thumbnail')) return new DOMRect(12, 120, 114, 180);
        if (this.classList.contains('resource-detail-thumbnail-image')) return new DOMRect(12, 120, 114, 150);
        return new DOMRect(0, 0, 390, 844);
      });

      const namedCover = () => [...document.querySelectorAll<HTMLElement>('.resource-preview, .resource-preview img, .resource-detail-cover, .resource-detail-cover img, .resource-detail-thumbnail-image, .resource-detail-thumbnail-image img')]
        .filter(el => el.style.viewTransitionName === 'mobile-detail-cover')
        .map(el => ({
          role: el.closest('.resource-detail-thumbnail.is-selected')
            ? 'selected-thumb'
            : el.closest('.resource-detail-cover')
              ? 'detail-cover'
              : 'card-cover',
          src: el instanceof HTMLImageElement ? el.src : (el.querySelector('img')?.src ?? null),
        }));

      Object.defineProperty(document, 'startViewTransition', {
        configurable: true,
        value: (update: () => Promise<void>) => {
          const isDetail = document.documentElement.dataset.mobileNavigation === 'detail';
          const before = isDetail ? namedCover().map(item => item.role) : [];
          let release = () => {};
          const finished = isDetail ? new Promise<void>(resolve => { release = resolve; resolveFinished = resolve; }) : Promise.resolve();
          const done = Promise.resolve().then(update).then(() => {
            if (!isDetail) return;
            const afterItems = namedCover();
            snapshots.push({
              before,
              after: afterItems.map(item => item.role),
              afterSrc: afterItems[0]?.src ?? null,
              detailScrollAtCapture: detailScrollTop,
            });
            captured = true;
          });
          return { updateCallbackDone: done, ready: done, finished: done.then(() => finished), skipTransition() { release(); } } as ViewTransition;
        },
      });

      const view = render(
        <div className="page-panel is-visible">
          <LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />
        </div>,
      );

      const bmTab = await within(document.querySelector('.sidebar-primary-nav') as HTMLElement).findByRole('button', { name: /^书签/ });
      fireEvent.click(bmTab);
      const bmCard = await waitFor(() => {
        const card = document.querySelector('.mobile-resource-card[data-selection-key="bm-anim-1"]') as HTMLElement | null;
        expect(card).toBeTruthy();
        expect((card!.querySelector('.resource-preview img') as HTMLImageElement | null)?.src).toBe(bookmarkPagePreviewUrl);
        return card!;
      });

      fireEvent.click(within(bmCard).getByRole('button', { name: '打开资源信息' }));
      await waitFor(() => expect(captured).toBe(true));

      expect(snapshots).toHaveLength(1);
      if(pending){
        expect(document.querySelector('.resource-detail-thumbnail.is-selected:disabled')).toBeTruthy();
        await act(async()=>{release();await gate;});
        await waitFor(()=>expect(document.querySelector('.resource-detail-thumbnail.is-selected:enabled')).toBeTruthy());
      }
      expect(snapshots[0].before).toEqual(['card-cover']);
      expect(snapshots[0].after).toEqual(['selected-thumb']);
      expect(snapshots[0].detailScrollAtCapture).toBeGreaterThan(0);
      expect(snapshots[0].afterSrc).toBe(bookmarkPagePreviewUrl);
      expect(document.documentElement.dataset.mobileNavigation).toBe('detail');

      await act(async () => {
        resolveFinished();
        await Promise.resolve();
      });

      const detail = document.querySelector('.resource-detail-page') as HTMLElement;
      expect(detail).toBeTruthy();
      expect(detail.dataset.detailKind).toBe('bookmark');
      const selected = detail.querySelector('.resource-detail-thumbnail.is-selected');
      expect(selected).toBeTruthy();
      expect(selected!.textContent).toContain('50');

      const coverImg = await waitFor(() => {
        const img = detail.querySelector('.resource-detail-cover img') as HTMLImageElement | null;
        expect(img).toBeTruthy();
        return img!;
      });
      expect(coverImg.src).toBe(coverUrl);
      expect(coverImg.src).not.toBe(bookmarkPagePreviewUrl);
      view.unmount();
    } finally {
      delete document.documentElement.dataset.platform;
      delete document.documentElement.dataset.mobileNavigation;
      Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: origMatchMedia });
      if (origTransition) Object.defineProperty(document, 'startViewTransition', { configurable: true, value: origTransition });
      else Reflect.deleteProperty(document, 'startViewTransition');
      if (origClientH) Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientH);
      if (origScrollH) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', origScrollH);
      if (origClientW) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientW);
      if (origScrollTop) Object.defineProperty(HTMLElement.prototype, 'scrollTop', origScrollTop);
    }
  });

  it('immediately requests visible neighbor thumbnails on bookmark open when manifest resolves rapidly', async () => {
    const origMatchMedia = window.matchMedia;
    const origClientH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    const origScrollH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
    const origClientW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    document.documentElement.dataset.platform = 'android';
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: () => ({
        matches: false, media: '', onchange: null,
        addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
      }),
    });
    const origObserver = globalThis.IntersectionObserver;
    const previewCalls: string[] = [];
    const bookmarkPagePreviewUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNQ8yoBAAF+AOUqTs0pAAAAAElFTkSuQmCC';

    try {
      // Simulate real-world mobile viewport where IntersectionObserver hasn't fired yet
      globalThis.IntersectionObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() { return []; }
        root = null; rootMargin = ''; thresholds = [];
      } as unknown as typeof IntersectionObserver;

      installMock({ count: 30 });
      const api = window.omicomic;
      const origData = api.getAppData.bind(api);
      const origPages = api.getResourcePages.bind(api);
      const origGetPageImage = api.getPageImage.bind(api);
      const bookmarkList = [{
        id: 'bm-fast-1',
        resourceKey: 'folder:/comics/Volume 1',
        sourcePath: '/comics/Volume 1',
        sourceType: 'folder' as const,
        title: 'Volume 1',
        bookmarkTitle: 'Volume 1 · 第 15 页',
        pageIndex: 14,
        totalPages: 30,
        createdAt: 100,
      }];
      api.getAppData = async () => {
        const res = await origData();
        if (!res.ok) return res;
        res.data.bookmarks = structuredClone(bookmarkList);
        return res;
      };
      api.getBookmarks = async () => ({ ok: true, data: structuredClone(bookmarkList) });
      api.getBookmarkPagePreview = async () => ({
        ok: true,
        data: { dataUrl: bookmarkPagePreviewUrl, pageIndex: 14, totalPages: 30 },
      });
      api.getResourcePages = async (input) => {
        const res = await origPages(input);
        if (!res.ok) return res;
        const basePage = res.data.pages[0];
        const pages = Array.from({ length: 30 }, (_, idx) => ({
          ...basePage,
          index: idx,
          name: `${String(idx + 1).padStart(3, '0')}.png`,
          pageId: `page:${idx + 1}`,
          virtualPath: `${input.path}/${String(idx + 1).padStart(3, '0')}.png`,
          path: `${input.path}/${String(idx + 1).padStart(3, '0')}.png`,
        }));
        return { ok: true, data: { ...res.data, total: 30, pages } };
      };
      api.getPageImage = async (input) => {
        if (input.preview) previewCalls.push(input.virtualPath ?? input.archiveInnerPath ?? input.sourcePath ?? '');
        return origGetPageImage(input);
      };

      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('resource-detail-page')) return new DOMRect(0, 0, 390, 844);
        if (this.classList.contains('resource-detail-thumbnail-grid')) return new DOMRect(12, 420, 366, 2000);
        if (this.classList.contains('resource-detail-thumbnail')) return new DOMRect(12, 120, 114, 180);
        return new DOMRect(0, 0, 390, 844);
      });

      Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
        configurable: true,
        get() { return (this as HTMLElement).classList?.contains('resource-detail-page') ? 780 : (origClientH?.get?.call(this) ?? 0); },
      });
      Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
        configurable: true,
        get() { return (this as HTMLElement).classList?.contains('resource-detail-page') ? 4000 : (origScrollH?.get?.call(this) ?? 0); },
      });
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        get() { return (this as HTMLElement).classList?.contains('resource-detail-thumbnail-grid') ? 366 : (origClientW?.get?.call(this) ?? 0); },
      });

      const view = render(
        <div className="page-panel is-visible">
          <LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />
        </div>,
      );

      const bmTab = await within(document.querySelector('.sidebar-primary-nav') as HTMLElement).findByRole('button', { name: /^书签/ });
      fireEvent.click(bmTab);
      const bmCard = await waitFor(() => {
        const card = document.querySelector('.mobile-resource-card[data-selection-key="bm-fast-1"]') as HTMLElement | null;
        expect(card).toBeTruthy();
        return card!;
      });

      fireEvent.click(within(bmCard).getByRole('button', { name: '打开资源信息' }));

      await waitFor(() => {
        const detail = document.querySelector('.resource-detail-page') as HTMLElement | null;
        expect(detail).toBeTruthy();
        expect(detail!.querySelector('.resource-detail-thumbnail.is-selected:enabled')).toBeTruthy();
        expect(detail!.querySelectorAll('.resource-detail-thumbnail:disabled')).toHaveLength(0);
      });

      await waitFor(() => {
        // Immediate neighbor thumbnails start eagerly even before IntersectionObserver callbacks fire
        expect(previewCalls.length).toBeGreaterThanOrEqual(3);
        expect(previewCalls.some(p => p.includes('014.png') || p.includes('016.png'))).toBe(true);
      });
      view.unmount();
    } finally {
      vi.restoreAllMocks();
      globalThis.IntersectionObserver = origObserver;
      delete document.documentElement.dataset.platform;
      Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: origMatchMedia });
      if (origClientH) Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientH);
      if (origScrollH) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', origScrollH);
      if (origClientW) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientW);
    }
  });

  it('suppresses JS cross-axis DOM pan in zoomed panorama when Android native panorama handles the touch area', async () => {
    let suppressed = true;
    let zoom!: ReturnType<typeof useReaderZoom>;
    function Harness() {
      const ref = useRef<HTMLDivElement>(null);
      zoom = useReaderZoom(ref, 'pan-suppress', {
        panorama: true,
        vertical: true,
        suppressPanoramaPan: () => suppressed,
      });
      return (
        <div
          ref={ref}
          data-testid="stage"
          data-reader-zoom={zoom.scale}
          onPointerDown={e => zoom.down(e)}
          onPointerMove={e => zoom.move(e)}
          onPointerUp={e => zoom.up(e)}
        >
          <div className="reader-page-spread is-panorama-strip" style={zoom.style} />
        </div>
      );
    }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const w = this.classList.contains('reader-page-spread') ? 400 * zoom.scale : 400;
      const h = this.classList.contains('reader-page-spread') ? 2400 * zoom.scale : 600;
      return new DOMRect(0, 0, w, h);
    });
    const view = render(<Harness />);
    const stage = view.getByTestId('stage');
    const spread = stage.querySelector('.reader-page-spread') as HTMLElement;
    act(() => { zoom.setScale(2); });
    expect(zoom.scale).toBe(2);

    const ptr = (x: number, y: number) => ({
      pointerId: 1, button: 0, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y,
      timeStamp: 10, target: stage, currentTarget: stage, preventDefault: vi.fn(),
    }) as any;

    // While suppressPanoramaPan returns true, JS must not apply DOM translate on 1-finger move
    act(() => { zoom.down(ptr(200, 300)); zoom.move(ptr(260, 260)); });
    await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
    expect(zoom.x).toBe(0);
    expect(spread.style.translate).toBe('0px 0px');
    act(() => { zoom.up(ptr(260, 260)); });

    // When not suppressed (e.g. PC or outside native safeArea), JS cross-axis pan remains active
    suppressed = false;
    act(() => { zoom.down(ptr(200, 300)); zoom.move(ptr(260, 260)); });
    await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
    expect(zoom.x).toBe(60);
    expect(spread.style.translate).toBe('60px 0px');
    view.unmount();
  });
});

describe('PC bookmark entry preservePageProgress', () => {
  it('sets preservePageProgress while staying on the bookmark landing page and clears it once turning a page', async () => {
    delete document.documentElement.dataset.platform;
    const origDecode = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'decode');
    Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: vi.fn(async () => {}) });
    const style = document.createElement('style');
    style.textContent = '.reader-stage { padding: 0px; }';
    document.head.appendChild(style);
    try {
      installMock({ count: 20 });
      vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(800);
      vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(1200);
      vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(900);
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 900));

      const savedCalls: Array<ReadingProgress & { preservePageProgress?: boolean }> = [];
      const origSave = window.omicomic.saveReadingProgress.bind(window.omicomic);
      window.omicomic.saveReadingProgress = async (input) => {
        savedCalls.push(structuredClone(input));
        return origSave(input);
      };

      const res = await window.omicomic.getResourcePages({ path: '/comics/Book', type: 'folder' });
      expect(res.ok).toBe(true);
      if (!res.ok) return;

      const bookmarkResource = {
        ...res.data,
        openedFromBookmark: true,
        requestedPageId: res.data.pages[14].name,
      };

      const first = render(
        <ReaderPage
          resource={bookmarkResource}
          initialPageIndex={14}
          isActive
          onBack={vi.fn()}
          onSwitchResource={vi.fn()}
          onProgressSaved={vi.fn()}
          onBookmarksChanged={vi.fn()}
        />,
      );
      await waitFor(() => expect(document.querySelector('.reader-page-spread img')).toBeTruthy());
      const rail1 = document.querySelector('.reader-progress-rail')!;
      expect(rail1.getAttribute('aria-valuenow')).toBe('15');

      // Leaving without turning a page must keep preservePageProgress: true
      fireEvent.click(document.querySelector('.reader-toolbar button')!);
      await waitFor(() => expect(savedCalls.length).toBeGreaterThan(0));
      expect(savedCalls.at(-1)?.preservePageProgress).toBe(true);
      first.unmount();

      // Turning a page on desktop clears preservePageProgress and records the new page
      savedCalls.length = 0;
      const second = render(
        <ReaderPage
          resource={bookmarkResource}
          initialPageIndex={14}
          isActive
          onBack={vi.fn()}
          onSwitchResource={vi.fn()}
          onProgressSaved={vi.fn()}
          onBookmarksChanged={vi.fn()}
        />,
      );
      await waitFor(() => expect(document.querySelector('.reader-page-spread img')).toBeTruthy());
      fireEvent.keyDown(window, { key: 'ArrowRight' });
      await waitFor(() => expect(document.querySelector('.reader-progress-rail')?.getAttribute('aria-valuenow')).toBe('16'));

      fireEvent.click(document.querySelector('.reader-toolbar button')!);
      await waitFor(() => expect(savedCalls.length).toBeGreaterThan(0));
      expect(savedCalls.at(-1)?.preservePageProgress).toBeUndefined();
      expect(savedCalls.at(-1)?.currentPageIndex).toBe(15);
      second.unmount();
    } finally {
      style.remove();
      delete document.documentElement.dataset.platform;
      if (origDecode) Object.defineProperty(HTMLImageElement.prototype, 'decode', origDecode);
      else Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
    }
  });
});
