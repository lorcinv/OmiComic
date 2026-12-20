import React, { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import LibraryPage from '../src/pages/LibraryPage';
import NoticeStack from '../src/components/NoticeStack';
import useNativeReaderSurface, { useNativeReaderSession } from '../src/android/useNativeReaderSurface';
import useReaderDisplaySampling from '../src/hooks/useReaderDisplaySampling';
import MobileResourceCard from '../src/components/MobileResourceCard';
import { DEFAULT_ADJUSTMENTS } from '../electron/shared/readerPreferences';
import { installMock } from './mock';

const notify = vi.hoisted(() => vi.fn());
vi.mock('../src/android/bridge', () => ({
  androidCall: vi.fn(async () => true),
  androidNotify: notify,
  hasAndroidRenderer: () => true,
}));

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.platform;
  notify.mockClear();
  vi.restoreAllMocks();
});

function setupEnhancementFixture() {
  installMock({ count: 6 });
  const api = window.omicomic;
  const origList = api.listDirectory.bind(api);
  const origThumb = api.getThumbnail.bind(api);
  const origData = api.getAppData.bind(api);

  let stateCache: any = null;
  const ensureState = async () => {
    if (!stateCache) {
      const res = await origData();
      if (!res.ok) throw new Error('missing mock data');
      stateCache = res.data;
      stateCache.bookshelves = [{ id: 'cat-1', name: '默认分类', createdAt: 1, updatedAt: 1, sortIndex: 0 }];
      stateCache.virtualFolders = [{
        id: 'shelf-1',
        bookshelfId: 'cat-1',
        name: '我的收藏架',
        note: '',
        tags: [],
        items: [],
        createdAt: 1,
        updatedAt: 1,
        sortIndex: 0,
      }];
      stateCache.favorites = [{
        resourceKey: 'folder:/comics/Fav Comic',
        sourcePath: '/comics/Fav Comic',
        sourceType: 'folder',
        title: 'Fav Comic',
        addedAt: 10,
        updatedAt: 10,
        sortIndex: 0,
        tags: [],
        note: '',
      }];
      stateCache.bookmarks = [{
        id: 'bm-1',
        resourceKey: 'folder:/comics/Book',
        sourcePath: '/comics/Book',
        sourceType: 'folder',
        title: 'Book',
        bookmarkTitle: 'Book · P1',
        pageIndex: 0,
        totalPages: 6,
        createdAt: 10,
      }];
    }
    return stateCache;
  };

  api.getAppData = async () => ({ ok: true, data: structuredClone(await ensureState()) });
  api.getFavorites = async () => ({ ok: true, data: structuredClone((await ensureState()).favorites) });
  api.getBookmarks = async () => ({ ok: true, data: structuredClone((await ensureState()).bookmarks) });
  api.getBookmarkPagePreview = async () => ({
    ok: true,
    data: { dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNQ8yoBAAF+AOUqTs0pAAAAAElFTkSuQmCC', pageIndex: 0, totalPages: 6 },
  });
  api.addFavorite = async (input) => {
    const d = await ensureState();
    const item = { ...input, addedAt: Date.now(), updatedAt: Date.now(), sortIndex: 0, tags: [], note: '' };
    d.favorites = [item, ...d.favorites.filter((x: any) => x.resourceKey !== input.resourceKey)];
    return { ok: true, data: structuredClone(item) };
  };
  api.removeFavorite = async (resourceKey) => {
    const d = await ensureState();
    d.favorites = d.favorites.filter((x: any) => x.resourceKey !== resourceKey);
    return { ok: true, data: { removed: true } };
  };
  api.updateSettings = async (patch) => {
    const d = await ensureState();
    Object.assign(d.settings, patch);
    return { ok: true, data: structuredClone(d.settings) };
  };
  api.listDirectory = async (path: string) => {
    if (path === '/comics') {
      return {
        ok: true,
        data: {
          path: '/comics',
          parentPath: null,
          items: [
            { id: 'b1', name: 'Book', path: '/comics/Book', type: 'folder', extension: '', size: 0, modifiedAt: 100 },
            { id: 'c1', name: 'Collection Folder', path: '/comics/Collection Folder', type: 'folder', extension: '', size: 0, modifiedAt: 101 },
            { id: 'u1', name: 'Uncached Collection', path: '/comics/Uncached Collection', type: 'folder', extension: '', size: 0, modifiedAt: 102 },
          ],
          total: 3,
        },
      };
    }
    if (path === '/comics/Book' || path === '/comics/Fav Comic') {
      return {
        ok: true,
        data: {
          path,
          parentPath: '/comics',
          items: [{ id: `${path}/01.png`, name: '01.png', path: `${path}/01.png`, type: 'image', extension: 'png', size: 68, modifiedAt: 100 }],
          total: 1,
        },
      };
    }
    if (path === '/comics/Collection Folder' || path === '/comics/Uncached Collection') {
      return {
        ok: true,
        data: {
          path,
          parentPath: '/comics',
          items: [{ id: `${path}/Vol1`, name: 'Vol1', path: `${path}/Vol1`, type: 'folder', extension: '', size: 0, modifiedAt: 100 }],
          total: 1,
        },
      };
    }
    return origList(path);
  };
  api.getThumbnail = async (input) => {
    if (input.path === '/comics/Collection Folder') {
      return {
        ok: true,
        data: {
          url: null,
          itemCount: 2,
          childFolderCount: 1,
          folderSummary: { folders: 1, books: 1, images: 0, unsupported: 0 },
        },
      };
    }
    if (input.path === '/comics/Book' || input.path === '/comics/Uncached Collection') {
      return { ok: true, data: { url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNQ8yoBAAF+AOUqTs0pAAAAAElFTkSuQmCC', itemCount: 0, childFolderCount: 0 } };
    }
    return origThumb(input);
  };
  return api;
}

it('PC detail page includes borderless favorite heart, path open action and bookshelf action left of quick tags', async () => {
  const api = setupEnhancementFixture();
  const openDirSpy = vi.spyOn(api, 'openResourceDirectory');

  render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);
  await waitFor(() => expect(document.querySelectorAll('.resource-card')).toHaveLength(3));

  const bookCard = Array.from(document.querySelectorAll<HTMLElement>('.resource-card')).find(c => c.textContent?.includes('Book'))!;
  fireEvent.click(within(bookCard).getByRole('button', { name: '打开资源信息' }));

  await waitFor(() => expect(screen.getByRole('heading', { name: 'Book' })).toBeTruthy());

  // 1. Favorite heart button next to title toggles state
  const headingRow = document.querySelector('.resource-detail-heading-row')!;
  const favBtn = within(headingRow as HTMLElement).getByRole('button', { name: '收藏' });
  expect(favBtn.classList.contains('resource-detail-favorite-button')).toBe(true);
  fireEvent.click(favBtn);
  await waitFor(() => expect(within(headingRow as HTMLElement).getByRole('button', { name: '取消收藏' }).getAttribute('aria-pressed')).toBe('true'));

  // 2. Bottom bar has 加入书架 to the left of 快速标签
  const footerActions = document.querySelector('.resource-detail-file-actions')!;
  const footerLabels = Array.from(footerActions.querySelectorAll('button')).map(b => b.textContent?.trim());
  expect(footerLabels[0]).toBe('加入书架');
  expect(footerLabels[1]).toBe('快速标签');

  fireEvent.click(within(footerActions as HTMLElement).getByRole('button', { name: '加入书架' }));
  await waitFor(() => expect(document.querySelector('.shelf-picker')).toBeTruthy());
  fireEvent.mouseDown(document.querySelector('.bookshelf-target-context-layer')!);
  fireEvent.click(document.querySelector('.bookshelf-target-context-layer')!);
  await waitFor(() => expect(document.querySelector('.shelf-picker')).toBeNull());

  // 3. Path popover includes 打开路径 and 复制路径; 打开路径 exits detail page and navigates
  fireEvent.click(screen.getByRole('button', { name: '路径' }));
  const pathDialog = await screen.findByRole('dialog', { name: '资源路径' });
  const popButtons = Array.from(within(pathDialog).getAllByRole('button')).map(b => b.textContent?.trim());
  expect(popButtons).toEqual(['打开路径', '复制路径']);

  fireEvent.click(within(pathDialog).getByRole('button', { name: '打开路径' }));
  await waitFor(() => expect(openDirSpy).toHaveBeenCalledWith(expect.objectContaining({ sourcePath: '/comics/Book' })));
  await waitFor(() => expect(document.querySelector('.resource-detail-page')).toBeNull());
});

it('Android blocks collection folders from bookshelf while allowing single comic image folders', async () => {
  document.documentElement.dataset.platform = 'android';
  setupEnhancementFixture();

  render(<><LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} /><NoticeStack /></>);
  await waitFor(() => expect(document.querySelectorAll('.mobile-resource-card')).toHaveLength(3));

  const cardByTitle = (title: string) =>
    Array.from(document.querySelectorAll<HTMLElement>('.mobile-resource-card')).find(c => c.getAttribute('aria-label') === title)!;

  await waitFor(() => expect(cardByTitle('Collection Folder').textContent).toMatch(/2\s*项/));

  // Long press collection folder -> 加入书架 must be disabled
  fireEvent.contextMenu(cardByTitle('Collection Folder'));
  const actionBar = await waitFor(() => document.querySelector('.mobile-action-bar') as HTMLElement);
  expect((within(actionBar).getByRole('button', { name: '加入书架' }) as HTMLButtonElement).disabled).toBe(true);

  // Switch selection to Book (first click clears contextmenu suppress flag) -> 加入书架 is enabled
  fireEvent.click(cardByTitle('Collection Folder'));
  fireEvent.click(cardByTitle('Collection Folder'));
  fireEvent.click(cardByTitle('Book'));
  await waitFor(() => expect((within(actionBar).getByRole('button', { name: '加入书架' }) as HTMLButtonElement).disabled).toBe(false));

  // Switch selection to Uncached Collection -> clicking 加入书架 rejects with explicit message
  fireEvent.click(cardByTitle('Book'));
  fireEvent.click(cardByTitle('Uncached Collection'));
  await waitFor(() => expect((within(actionBar).getByRole('button', { name: '加入书架' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(within(actionBar).getByRole('button', { name: '加入书架' }));

  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('合集文件夹不能直接加入书架');
  expect(document.querySelector('.shelf-picker')).toBeNull();
});

it('Android detail page supports favorite toggle, sheet actions, back-to-top FAB, bookmarks/favorites open-path and marquee setting', async () => {
  document.documentElement.dataset.platform = 'android';
  const api = setupEnhancementFixture();
  const openDirSpy = vi.spyOn(api, 'openResourceDirectory');

  render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);
  await waitFor(() => expect(document.querySelectorAll('.mobile-resource-card')).toHaveLength(3));

  // Default mobileTitleMarquee is false -> no marquee title node
  expect(document.querySelector('.mobile-card-title-marquee')).toBeNull();

  // Open Book detail page
  const bookCard = Array.from(document.querySelectorAll<HTMLElement>('.mobile-resource-card')).find(c => c.getAttribute('aria-label') === 'Book')!;
  fireEvent.click(within(bookCard).getByRole('button', { name: '打开资源信息' }));
  await waitFor(() => expect(document.querySelector('.mobile-detail-toolbar')).toBeTruthy());

  // Favorite heart in toolbar
  const toolbar = document.querySelector('.mobile-detail-toolbar-actions') as HTMLElement;
  fireEvent.click(within(toolbar).getByRole('button', { name: '收藏' }));
  await waitFor(() => expect(within(toolbar).getByRole('button', { name: '取消收藏' }).getAttribute('aria-pressed')).toBe('true'));

  // Scroll past #resource-preview-heading -> back-to-top FAB appears and scrolls back to top
  const detailPage = document.querySelector('.resource-detail-page') as HTMLElement;
  const heading = detailPage.querySelector('#resource-preview-heading') as HTMLElement;
  vi.spyOn(detailPage, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 800, left: 0, right: 390, width: 390, height: 800, x: 0, y: 0, toJSON() {} } as DOMRect);
  vi.spyOn(heading, 'getBoundingClientRect').mockReturnValue({ top: -40, bottom: -10, left: 12, right: 300, width: 288, height: 30, x: 12, y: -40, toJSON() {} } as DOMRect);
  Object.defineProperty(detailPage, 'scrollTop', { configurable: true, value: 320 });
  const scrollToSpy = vi.spyOn(detailPage, 'scrollTo');
  fireEvent.scroll(detailPage);

  const backTopBtn = await screen.findByRole('button', { name: '回到顶部' });
  expect(backTopBtn.querySelector('circle')).toBeTruthy();
  fireEvent.click(backTopBtn);
  expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));

  // Detail `...` menu has 加入书架 and 打开路径
  fireEvent.click(within(toolbar).getByRole('button', { name: '详情操作' }));
  const detailSheet = await screen.findByRole('dialog', { name: '漫画操作' });
  expect(within(detailSheet).getByRole('button', { name: '加入书架' })).toBeTruthy();
  fireEvent.click(within(detailSheet).getByRole('button', { name: '打开路径' }));
  await waitFor(() => expect(openDirSpy).toHaveBeenCalledWith(expect.objectContaining({ sourcePath: '/comics/Book' })));
  await waitFor(() => expect(document.querySelector('.resource-detail-page')).toBeNull());
  await waitFor(() => expect(document.querySelectorAll('.mobile-resource-card')).toHaveLength(3));

  // Bookmarks view floating bar includes 打开路径 and keeps label separate from circular <button>
  fireEvent.click(within(document.querySelector('.sidebar-primary-nav') as HTMLElement).getByRole('button', { name: /^书签/ }));
  await waitFor(() => expect(document.querySelectorAll('.mobile-resource-card')).toHaveLength(1));
  fireEvent.contextMenu(document.querySelector('.mobile-resource-card')!);
  const bmFloating = await waitFor(() => document.querySelector('.mobile-floating-actions') as HTMLElement);
  const openPathBtn = within(bmFloating).getByRole('button', { name: '打开路径' });
  expect(openPathBtn.textContent).toBe('');
  expect(openPathBtn.previousElementSibling?.classList.contains('mobile-floating-label')).toBe(true);

  // Favorites view floating bar includes 打开路径
  fireEvent.click(within(document.querySelector('.sidebar-primary-nav') as HTMLElement).getByRole('button', { name: /^收藏/ }));
  await waitFor(() => expect(document.querySelectorAll('.mobile-resource-card')).toHaveLength(2));
  fireEvent.contextMenu(document.querySelector('.mobile-resource-card')!);
  const favFloating = await waitFor(() => document.querySelector('.mobile-floating-actions') as HTMLElement);
  expect(within(favFloating).getByRole('button', { name: '打开路径' })).toBeTruthy();

  // Enable mobileTitleMarquee in MobileSettings -> 外观与主题
  fireEvent.click(screen.getByRole('button', { name: '显示选项' }));
  fireEvent.click(await screen.findByRole('button', { name: '应用设置' }));
  fireEvent.click(await screen.findByRole('button', { name: /外观与主题/ }));
  const marqueeToggle = await screen.findByLabelText('漫画名过长时单行滚动显示') as HTMLInputElement;
  expect(marqueeToggle.checked).toBe(false);
  fireEvent.click(marqueeToggle);
  await waitFor(async () => {
    const res = await api.getAppData();
    expect(res.ok && res.data.settings.mobileTitleMarquee).toBe(true);
  });
  fireEvent.click(screen.getByRole('button', { name: '返回设置' }));
  fireEvent.click(await screen.findByRole('button', { name: '关闭设置' }));

  await waitFor(() => expect(document.querySelector('.mobile-card-title-marquee')).toBeTruthy());
});

it('joins touching panorama strip slots edge-to-edge along vertical and horizontal axes', () => {
  vi.stubGlobal('devicePixelRatio', 2);
  let frameCb: FrameRequestCallback | null = null;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frameCb = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});

  const box = (left: number, top: number, width: number, height: number) => ({
    left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON() {},
  } as DOMRect);

  const runAxis = (vertical: boolean) => {
    notify.mockClear();
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('reader-stage')) return box(0, 0, 400, 800);
      const id = this.dataset.nativeImage;
      if (vertical) return id === 'p1' ? box(0, 0, 400, 300.24) : box(0, 300.24, 400, 300.24);
      return id === 'p1' ? box(0, 0, 300.24, 600) : box(300.24, 0, 300.24, 600);
    });

    function Harness() {
      const stage = useRef<HTMLDivElement>(null);
      useNativeReaderSession(90, true, true, { readerMemoryCacheSizeMb: 100, readerImageLoadConcurrency: 2 }, DEFAULT_ADJUSTMENTS);
      useNativeReaderSurface(stage, 90, true, true, false, undefined, {
        enabled: true,
        vertical,
        rtl: false,
        anchorKey: 'p1',
        bounds: () => ({ minDelta: -500, maxDelta: 500, syncAck: 1, enabled: true }),
      });
      return (
        <>
          <style>{'.reader-stage { padding: 0px } * { opacity: 1 }'}</style>
          <div ref={stage} className={`reader-stage is-panorama ${vertical ? 'is-flow-vertical' : ''}`}>
            <div className="reader-page-spread is-panorama-strip">
              <img data-native-image="p1" style={{ opacity: 1 }} />
              <img data-native-image="p2" style={{ opacity: 1 }} />
            </div>
          </div>
        </>
      );
    }

    const view = render(<Harness />);
    act(() => { frameCb?.(0); });
    const msg = notify.mock.calls.filter(c => c[0] === 'readerFrame').map(c => c[1]).at(-1);
    expect(msg.slots).toHaveLength(2);
    expect(msg.slots[1].joinPrevious).toBe(true);
    expect(msg.slots[1].joinAxis).toBe(vertical ? 'y' : 'x');
    if (vertical) expect(msg.slots[1].rect[1]).toBe(msg.slots[0].rect[3]);
    else expect(msg.slots[1].rect[0]).toBe(msg.slots[0].rect[2]);
    expect(msg.nativePanorama.strip[1].joinPrevious).toBe(true);
    if (vertical) expect(msg.nativePanorama.strip[1].rect[1]).toBe(msg.nativePanorama.strip[0].rect[3]);
    else expect(msg.nativePanorama.strip[1].rect[0]).toBe(msg.nativePanorama.strip[0].rect[2]);
    view.unmount();
  };

  runAxis(true);
  runAxis(false);
});

it('keeps display sampling canvas intact when allowOffscreenMotion toggles false to true', () => {
  const workers: Array<{ postMessage: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn>; onmessage?: (event: { data: unknown }) => void }> = [];
  vi.stubGlobal('Worker', class {
    postMessage = vi.fn();
    terminate = vi.fn();
    onmessage?: (event: { data: unknown }) => void;
    constructor() { workers.push(this); }
  });
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close: vi.fn() })));
  const observers: Array<IntersectionObserverCallback> = [];
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: IntersectionObserverCallback) { observers.push(cb); }
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);

  function Harness({ allow }: { allow: boolean }) {
    const host = useRef<HTMLDivElement>(null);
    const sampled = useReaderDisplaySampling(
      host,
      'k1',
      true,
      false,
      undefined,
      { width: 3840, height: 5495, directUrl: 'omicomic-image://page/k1', allowOffscreenMotion: allow, priorityRank: 0 },
      'layout',
      true,
      true,
      false,
    );
    return (
      <div ref={host} data-ready={sampled.ready ? '1' : '0'}>
        <canvas ref={sampled.canvas} />
      </div>
    );
  }

  const view = render(<Harness allow={false} />);
  const canvas = view.container.querySelector('canvas')!;
  act(() => {
    observers.forEach(cb => cb([{
      isIntersecting: true,
      boundingClientRect: { width: 800, height: 1144 } as DOMRectReadOnly,
    } as IntersectionObserverEntry], {} as IntersectionObserver));
  });
  // Simulate a ready raster already committed before toggling into panorama.
  Object.defineProperty(canvas, 'width', { value: 800, writable: true, configurable: true });
  Object.defineProperty(canvas, 'height', { value: 1144, writable: true, configurable: true });
  const initialWorkerCount = workers.length;
  view.rerender(<Harness allow={true} />);
  expect(canvas.width).toBe(800);
  expect(canvas.height).toBe(1144);
  expect(workers.length).toBe(initialWorkerCount);
  view.unmount();
});

it('retries a failed local media thumbnail once on MobileResourceCard', () => {
  vi.useFakeTimers();
  try {
    const view = render(
      <MobileResourceCard
        id="bm-1"
        title="Bookmark"
        type="archive"
        thumbnail="https://omi.local/media/abc?v=1"
        layout="grid"
        onOpen={() => {}}
        onHold={() => {}}
        selecting={false}
        selected={false}
        onSelect={() => {}}
      />,
    );
    const firstImg = view.container.querySelector('img')!;
    expect(firstImg.getAttribute('src')).toBe('https://omi.local/media/abc?v=1');
    fireEvent.error(firstImg);
    expect(view.container.querySelector('img')).not.toBeNull();
    act(() => { vi.advanceTimersByTime(700); });
    const retriedImg = view.container.querySelector('img')!;
    expect(retriedImg.getAttribute('src')).toBe('https://omi.local/media/abc?v=1&omiRetry=1');
    fireEvent.error(retriedImg);
    expect(view.container.querySelector('img')).toBeNull();
    view.unmount();
  } finally {
    vi.useRealTimers();
  }
});
