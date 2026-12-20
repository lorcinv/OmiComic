import fs from 'node:fs';
import path from 'node:path';
import React, { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import LibraryPage from '../src/pages/LibraryPage';
import MarqueeTitle from '../src/components/MarqueeTitle';
import DesktopShortcutSettings from '../src/components/DesktopShortcutSettings';
import useMobilePageSwipe from '../src/hooks/useMobilePageSwipe';
import { installMock } from './mock';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.platform;
  vi.restoreAllMocks();
});

it('MarqueeTitle renders endless dual-copy track only when enabled and overflowing', async () => {
  const origMatchMedia = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return true; },
    }),
  });
  try {
    const { container, rerender } = render(
      <MarqueeTitle text="Very Long Comic Title For Snake Loop Verification" enabled={false} className="mobile-reader-title" />,
    );
    expect(container.querySelector('.omi-marquee-track')).toBeNull();
    expect(container.querySelector('.omi-marquee-copy')).toBeNull();

    // Mock overflow dimensions on the host element
    const strong = container.querySelector('strong')!;
    Object.defineProperty(strong, 'clientWidth', { configurable: true, value: 120 });
    Object.defineProperty(strong, 'scrollWidth', { configurable: true, value: 360 });

    rerender(
      <MarqueeTitle text="Very Long Comic Title For Snake Loop Verification" enabled className="mobile-reader-title" />,
    );

    await waitFor(() => {
      expect(container.querySelector('.is-marquee-overflow')).toBeTruthy();
      const copies = container.querySelectorAll('.omi-marquee-copy');
      expect(copies).toHaveLength(2);
      expect(copies[0].textContent).toBe('Very Long Comic Title For Snake Loop Verification');
      expect(copies[1].getAttribute('aria-hidden')).toBe('true');
    });
  } finally {
    Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: origMatchMedia });
  }
});

it('MarqueeTitle avoids React #185 infinite loop when scrollWidth overhang exceeds advance width or when mounted already overflowing', async () => {
  const origMatchMedia = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return true; },
    }),
  });
  try {
    let spanAdvanceWidth = 138;
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.tagName === 'STRONG') {
        return { width: 140, height: 18, top: 0, left: 0, right: 140, bottom: 18, x: 0, y: 0, toJSON() {} } as DOMRect;
      }
      if (this.tagName === 'SPAN' && !this.classList.contains('omi-marquee-track') && !this.classList.contains('omi-marquee-copy')) {
        return { width: spanAdvanceWidth, height: 18, top: 0, left: 0, right: spanAdvanceWidth, bottom: 18, x: 0, y: 0, toJSON() {} } as DOMRect;
      }
      return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON() {} } as DOMRect;
    });
    const scrollSpy = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.tagName === 'STRONG' ? 146 : 0;
    });

    // Case 1: handwriting font overhang where host.scrollWidth (146) > hostWidth (140) + 2,
    // while measured advance span width (138) fits inside 140px. Must not loop or mount marquee track.
    const { container, rerender } = render(
      <MarqueeTitle text="手写体字形溢出而不超框标题" enabled className="mobile-card-title-marquee" />,
    );
    expect(container.querySelector('.omi-marquee-track')).toBeNull();
    expect(container.querySelector('.is-marquee-overflow')).toBeNull();

    // Case 2: true advance overflow mounts dual-copy track cleanly on first commit without looping.
    spanAdvanceWidth = 240;
    rerender(
      <MarqueeTitle text="真正超宽需要无缝滚动的长标题文本" enabled className="mobile-card-title-marquee" />,
    );
    await waitFor(() => {
      expect(container.querySelector('.is-marquee-overflow')).toBeTruthy();
      expect(container.querySelectorAll('.omi-marquee-copy')).toHaveLength(2);
    });

    rectSpy.mockRestore();
    scrollSpy.mockRestore();
  } finally {
    Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: origMatchMedia });
  }
});

it('DesktopShortcutSettings leaves unassigned actions empty and handles record, conflict reassignment, clear and reset', async () => {
  let latest: Record<string, string> | undefined = {};
  const Host = () => {
    const [val, setVal] = React.useState<Record<string, string>>({});
    latest = val;
    return <DesktopShortcutSettings value={val as any} onChange={(next) => setVal(next as Record<string, string>)} />;
  };

  render(<Host />);
  const toggleBtn = screen.getByRole('button', { name: '添加或取消书签快捷键' });
  expect(toggleBtn.textContent).toContain('未设置');

  // Record F for readerToggleBookmark -> moves default 'F' from readerToggleImmersive
  fireEvent.click(toggleBtn);
  expect(toggleBtn.getAttribute('aria-pressed')).toBe('true');
  expect(document.querySelector('.desktop-shortcuts-panel')?.getAttribute('data-shortcut-recording')).toBe('true');
  fireEvent.keyDown(window, { key: 'f', code: 'KeyF', bubbles: true });

  await waitFor(() => expect(latest?.readerToggleBookmark).toBe('F'));
  expect(latest?.readerToggleImmersive).toBe('');

  // Clear readerToggleBookmark via Backspace
  fireEvent.click(toggleBtn);
  fireEvent.keyDown(window, { key: 'Backspace', code: 'Backspace', bubbles: true });
  await waitFor(() => expect(latest?.readerToggleBookmark).toBeUndefined());

  // Reset to defaults restores readerToggleImmersive -> F and removes overrides
  fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
  await waitFor(() => expect(latest).toEqual({}));
});

it('Bookmark detail keeps true comic cover, highlights and jumps to bookmarked page on PC and Android, and normal opens reset to top', async () => {
  installMock({ count: 60 });
  const api = window.omicomic;
  const origData = api.getAppData.bind(api);
  const origPages = api.getResourcePages.bind(api);
  const coverUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mP8z8BQzwAEAAX/AgH3dJ3VAAAAAElFTkSuQmCC';
  const bookmarkPagePreviewUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNQ8yoBAAF+AOUqTs0pAAAAAElFTkSuQmCC';

  const bookmarkList = [{
    id: 'bm-jump-1',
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
  api.getResourcePages = async (input) => {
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

  // Mock scrollable container metrics & scrollTo behavior in JSDOM so ContinuousDetailPreviews virtualizes to page 50
  let gridScrollTop = 0;
  let detailScrollTop = 0;
  const origScrollTo = HTMLElement.prototype.scrollTo;
  const origScrollTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTop');
  const origClientH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
  const origScrollH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
  const origClientW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  try {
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
      get() { return (this as HTMLElement).classList?.contains('resource-detail-thumbnail-grid') ? 600 : origClientH?.get?.call(this) ?? 0; },
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get() { return (this as HTMLElement).classList?.contains('resource-detail-thumbnail-grid') ? 6000 : origScrollH?.get?.call(this) ?? 0; },
    });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() { return (this as HTMLElement).classList?.contains('resource-detail-thumbnail-grid') ? 900 : origClientW?.get?.call(this) ?? 0; },
    });

    render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);

    // Open Bookmarks view on Desktop -> click info button on bookmark card
    fireEvent.click(await screen.findByRole('button', { name: /^书签/ }));
    const bmCard = await waitFor(() => {
      const el = document.querySelector('.resource-card') as HTMLElement | null;
      expect(el).toBeTruthy();
      return el!;
    });
    fireEvent.click(within(bmCard).getByRole('button', { name: '打开资源信息' }));

    const detail = await waitFor(() => {
      const el = document.querySelector('.resource-detail-page') as HTMLElement | null;
      expect(el).toBeTruthy();
      return el!;
    });
    expect(detail.classList.contains('is-header-collapsed')).toBe(true);

    // Even on Desktop (non-mobile), bookmark detail highlights page 50 and scrolls ContinuousDetailPreviews to it
    await waitFor(() => {
      const selected = detail.querySelector('.resource-detail-thumbnail.is-selected');
      expect(selected).toBeTruthy();
      expect(selected!.textContent).toContain('50');
    });

    const expandBtn = detail.querySelector('.resource-detail-compact-expand-button') as HTMLButtonElement | null;
    expect(expandBtn).toBeTruthy();
    fireEvent.click(expandBtn!);
    await waitFor(() => expect(detail.classList.contains('is-header-collapsed')).toBe(false));

    const coverImg = await waitFor(() => {
      const img = detail.querySelector('.resource-detail-cover img') as HTMLImageElement | null;
      expect(img).toBeTruthy();
      return img!;
    });
    expect(coverImg.src).toBe(coverUrl);
    expect(coverImg.src).not.toBe(bookmarkPagePreviewUrl);

    fireEvent.click(screen.getByRole('button', { name: '返回资源列表' }));
    await waitFor(() => expect(document.querySelector('.resource-detail-page')).toBeNull());

    // Subsequent normal book open starts cleanly at scrollTop = 0 without jumping down
    fireEvent.click(screen.getByRole('button', { name: /^资源库/ }));
    const cards = await waitFor(() => {
      const list = document.querySelectorAll('.resource-card');
      expect(list.length).toBeGreaterThan(0);
      return list;
    });
    const spyScroll = vi.spyOn(HTMLElement.prototype, 'scrollTo');
    fireEvent.click(within(cards[0] as HTMLElement).getByRole('button', { name: '打开资源信息' }));
    await waitFor(() => expect(document.querySelector('.resource-detail-page')).toBeTruthy());
    expect(document.querySelector('.resource-detail-page')?.classList.contains('is-header-collapsed')).toBe(false);
    expect(spyScroll).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
  } finally {
    if (origClientH) Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientH);
    if (origScrollH) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', origScrollH);
    if (origClientW) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientW);
    if (origScrollTop) Object.defineProperty(HTMLElement.prototype, 'scrollTop', origScrollTop);
  }
});

it('Android back-to-top responds on 1 tap without double trigger, and detail 加入书架 stacks cleanly and closes both sheets', async () => {
  document.documentElement.dataset.platform = 'android';
  installMock({ count: 12 });
  const api = window.omicomic;
  const origData = api.getAppData.bind(api);
  api.getAppData = async () => {
    const res = await origData();
    if (!res.ok) return res;
    res.data.bookshelves = [{ id: 'cat-1', name: '默认分类', createdAt: 1, updatedAt: 1, sortIndex: 0 }];
    res.data.virtualFolders = [{ id: 'shelf-1', bookshelfId: 'cat-1', name: '我的书架', note: '', tags: [], items: [], createdAt: 1, updatedAt: 1, sortIndex: 0 }];
    return res;
  };
  api.listDirectory = async (path) => ({
    ok: true,
    data: {
      path,
      parentPath: null,
      items: path === '/comics'
        ? [{ id: '/comics/Vol1', name: 'Vol1', path: '/comics/Vol1', type: 'folder', extension: '', size: 0, modifiedAt: 1 }]
        : [{ id: `${path}/01.png`, name: '01.png', path: `${path}/01.png`, type: 'image', extension: 'png', size: 100, modifiedAt: 1 }],
      total: 1,
    },
  });

  render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);
  const card = await waitFor(() => {
    const el = document.querySelector('.mobile-resource-card') as HTMLElement | null;
    expect(el).toBeTruthy();
    return el!;
  });
  fireEvent.click(within(card).getByRole('button', { name: '打开资源信息' }));

  const detail = await waitFor(() => {
    const el = document.querySelector('.resource-detail-page') as HTMLElement | null;
    expect(el).toBeTruthy();
    return el!;
  });
  Object.defineProperty(detail, 'scrollTop', { configurable: true, value: 420 });
  const scrollToSpy = vi.spyOn(detail, 'scrollTo');
  const heading = detail.querySelector('#resource-preview-heading') as HTMLElement;
  vi.spyOn(detail, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 800, left: 0, right: 390, width: 390, height: 800, x: 0, y: 0, toJSON() {} } as DOMRect);
  vi.spyOn(heading, 'getBoundingClientRect').mockReturnValue({ top: -60, bottom: -30, left: 12, right: 300, width: 288, height: 30, x: 12, y: -60, toJSON() {} } as DOMRect);
  fireEvent.scroll(detail);

  // Single pointerdown -> pointerup triggers scrollTo top:0 on 1st tap, and dedupes immediate synthetic click
  const backTopBtn = await screen.findByRole('button', { name: '回到顶部' });
  fireEvent.pointerDown(backTopBtn, { isPrimary: true, pointerId: 1, clientX: 350, clientY: 20 });
  fireEvent.pointerUp(backTopBtn, { isPrimary: true, pointerId: 1, clientX: 351, clientY: 20 });
  expect(scrollToSpy).toHaveBeenCalledTimes(1);
  expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
  fireEvent.click(backTopBtn);
  expect(scrollToSpy).toHaveBeenCalledTimes(1);

  // Stacked sheets: 漫画操作 stays mounted behind 加入书架 with .is-under-stacked-sheet, then closing dismisses both
  fireEvent.click(screen.getByRole('button', { name: '详情操作' }));
  const opSheet = await screen.findByRole('dialog', { name: '漫画操作' });
  fireEvent.click(within(opSheet).getByRole('button', { name: '加入书架' }));

  const shelfSheet = await screen.findByRole('dialog', { name: '加入书架' });
  expect(document.querySelector('.mobile-sheet-overlay.is-under-stacked-sheet')).toBeTruthy();

  fireEvent.click(within(shelfSheet).getByRole('button', { name: /关闭加入书架/ }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: '加入书架' })).toBeNull();
    expect(screen.queryByRole('dialog', { name: '漫画操作' })).toBeNull();
  });
});

it('useMobilePageSwipe resets offset to 0 when zoomed overflow reverses left then right', () => {
  const states: number[] = [];
  let hook!: ReturnType<typeof useMobilePageSwipe>;

  function Harness() {
    const stage = useRef<HTMLDivElement>(null);
    hook = useMobilePageSwipe(
      stage,
      true,
      false,
      'page-0',
      (dir) => ({ index: dir > 0 ? 1 : -1, key: `page-${dir}` }),
      () => {},
      () => {},
    );
    states.push(hook.offset);
    return <div ref={stage} style={{ width: 400, height: 800 }} />;
  }

  render(<Harness />);
  const stageEl = document.querySelector('div[style]') as HTMLDivElement;
  stageEl.setPointerCapture = vi.fn();

  const ev = (clientX: number) => ({
    pointerId: 1,
    pointerType: 'touch',
    isPrimary: true,
    clientX,
    clientY: 200,
    timeStamp: 100,
    target: stageEl,
    currentTarget: stageEl,
    preventDefault: vi.fn(),
  } as unknown as React.PointerEvent<HTMLDivElement>);

  act(() => { hook.down(ev(200)); });
  // Drag left past right edge -> overflow = -40px -> negative swipe offset (-34px)
  act(() => { hook.move(ev(160), -40); });
  expect(hook.offset).toBeLessThan(0);

  // Reverse right back into image bounds -> overflow returns to 0 -> offset resets cleanly to 0 (no white strip)
  act(() => { hook.move(ev(210), 0); });
  expect(hook.offset).toBe(0);
});

it('PC bookmark covers load reliably after hidden/in-flight refreshes and retain cache across tab switches', async () => {
  installMock({ count: 6 });
  const api = window.omicomic;
  const origData = api.getAppData.bind(api);
  const previewA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mP8z8BQzwAEAAX/AgH3dJ3VAAAAAElFTkSuQmCC';
  const previewB = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNQ8yoBAAF+AOUqTs0pAAAAAElFTkSuQmCC';
  const previewC = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  const makeBookmark = (id: string, pageIndex: number) => ({
    id,
    resourceKey: 'folder:/comics/Volume 1',
    sourcePath: '/comics/Volume 1',
    sourceType: 'folder' as const,
    title: 'Volume 1',
    bookmarkTitle: `Volume 1 · P${pageIndex + 1}`,
    pageIndex,
    pageName: `page${pageIndex}.png`,
    totalPages: 6,
    createdAt: 100 + pageIndex,
    updatedAt: 100 + pageIndex,
    sortIndex: pageIndex,
  });

  let currentBookmarks = [makeBookmark('bm-1', 0)];
  let resolveBm1: ((res: any) => void) | null = null;
  const previewCalls: string[] = [];

  api.getAppData = async () => {
    const res = await origData();
    if (!res.ok) return res;
    res.data.bookmarks = structuredClone(currentBookmarks);
    return res;
  };
  api.getBookmarks = async () => ({ ok: true, data: structuredClone(currentBookmarks) });
  api.getBookmarkPagePreview = async (input) => {
    const key = input.pageName ?? String(input.pageIndex);
    previewCalls.push(key);
    if (key === 'page0.png') {
      return new Promise((resolve) => {
        resolveBm1 = resolve;
      });
    }
    return {
      ok: true,
      data: {
        dataUrl: key === 'page1.png' ? previewB : previewC,
        pageIndex: input.pageIndex,
        totalPages: 6,
      },
    };
  };

  const { rerender } = render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);

  fireEvent.click(await screen.findByRole('button', { name: /^书签/ }));
  await waitFor(() => expect(previewCalls).toContain('page0.png'));

  // Add bm-2 while bm-1 preview is still in flight and trigger a library data refresh.
  currentBookmarks = [makeBookmark('bm-1', 0), makeBookmark('bm-2', 1)];
  rerender(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={1} />);

  await waitFor(() => expect(previewCalls).toContain('page1.png'));
  await waitFor(() => {
    const img2 = document.querySelector('[data-bookmark-card-id="bm-2"] img') as HTMLImageElement | null;
    expect(img2?.src).toBe(previewB);
  });

  // Resolve bm-1 after the list refresh; its cover must not be dropped or stuck loading.
  expect(resolveBm1).toBeTruthy();
  await act(async () => {
    resolveBm1!({ ok: true, data: { dataUrl: previewA, pageIndex: 0, totalPages: 6 } });
  });
  await waitFor(() => {
    const img1 = document.querySelector('[data-bookmark-card-id="bm-1"] img') as HTMLImageElement | null;
    expect(img1?.src).toBe(previewA);
  });

  // Add bm-3 while LibraryPage is inactive (e.g. reader foreground), then return to LibraryPage.
  rerender(<LibraryPage isActive={false} onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={1} />);
  currentBookmarks = [makeBookmark('bm-1', 0), makeBookmark('bm-2', 1), makeBookmark('bm-3', 2)];
  rerender(<LibraryPage isActive={false} onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={2} />);
  rerender(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={2} />);

  await waitFor(() => expect(previewCalls).toContain('page2.png'));
  await waitFor(() => {
    const img3 = document.querySelector('[data-bookmark-card-id="bm-3"] img') as HTMLImageElement | null;
    expect(img3?.src).toBe(previewC);
  });

  // Switching to Favorites and back preserves cached bookmark previews without refetching.
  const callsBeforeSwitch = previewCalls.length;
  fireEvent.click(screen.getByRole('button', { name: /^收藏/ }));
  fireEvent.click(screen.getByRole('button', { name: /^书签/ }));
  await waitFor(() => {
    expect((document.querySelector('[data-bookmark-card-id="bm-1"] img') as HTMLImageElement | null)?.src).toBe(previewA);
    expect((document.querySelector('[data-bookmark-card-id="bm-3"] img') as HTMLImageElement | null)?.src).toBe(previewC);
  });
  expect(previewCalls.length).toBe(callsBeforeSwitch);
});

it('PC detail heading places heart beside h2 title row and reader bookmark lights glyph only', async () => {
  installMock({ count: 6 });
  render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);

  const card = await waitFor(() => {
    const el = document.querySelector('.resource-card') as HTMLElement | null;
    expect(el).toBeTruthy();
    return el!;
  });
  fireEvent.click(within(card).getByRole('button', { name: '打开资源信息' }));

  const detail = await waitFor(() => {
    const el = document.querySelector('.resource-detail-page') as HTMLElement | null;
    expect(el).toBeTruthy();
    return el!;
  });

  const headingRow = detail.querySelector('.resource-detail-heading-row') as HTMLElement;
  const kicker = detail.querySelector('.resource-detail-kicker') as HTMLElement;
  const titleEl = detail.querySelector('#resource-detail-title') as HTMLElement;
  const favBtn = detail.querySelector('.resource-detail-favorite-button') as HTMLElement;
  expect(headingRow).toBeTruthy();
  expect(kicker).toBeTruthy();
  expect(kicker.closest('.resource-detail-heading-row')).toBeNull();
  expect(titleEl.parentElement).toBe(headingRow);
  expect(favBtn.parentElement).toBe(headingRow);

  const rootDir = path.resolve(__dirname, '..');
  const desktopThemeCss = fs.readFileSync(path.join(rootDir, 'src/styles/desktopTheme.css'), 'utf8');
  const globalCss = fs.readFileSync(path.join(rootDir, 'src/styles/global.css'), 'utf8');
  expect(desktopThemeCss).toMatch(/:not\([^)]*\.reader-bookmark-button[^)]*\)/);
  expect(desktopThemeCss).toContain('.reader-toolbar .reader-bookmark-button.is-active .reader-bookmark-icon');
  expect(desktopThemeCss).toMatch(/\.reader-bookmark-button\.is-active \.reader-bookmark-icon\s*\{\s*fill:\s*var\(--强调色\);\s*stroke:\s*var\(--强调色\);\s*\}/);
  expect(globalCss).toContain('--detail-title-size:');
  expect(globalCss).toContain('--detail-title-line-height:');
  expect(globalCss).toContain('margin-top: calc((var(--detail-title-size) * var(--detail-title-line-height) - 30px) / 2);');
});
