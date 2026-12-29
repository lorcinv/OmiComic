import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ReaderPage from '../src/pages/ReaderPage';
import { DocumentSource } from '../src/reader/documentSource';
import { installMock } from './mock';

const bridge = vi.hoisted(() => ({
  android: false,
  notify: vi.fn(),
  call: vi.fn(async () => true),
  prepare: vi.fn(),
}));
vi.mock('../src/android/bridge', () => ({
  hasAndroidRenderer: () => bridge.android,
  androidNotify: bridge.notify,
  androidCall: bridge.call,
}));
vi.mock('../src/android/readerRequests', () => ({
  prepareNativeReaderPage: (args: () => unknown, signal: AbortSignal) => bridge.prepare(args(), signal),
  readerRequestCancelled: () => false,
}));

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.platform;
  delete document.documentElement.dataset.nativeReader;
  bridge.android = false;
  bridge.notify.mockClear();
  bridge.call.mockClear();
  bridge.prepare.mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function makeEbookResource(sourceType: 'epub' | 'mobi', opts: { mode?: 'single' | 'double'; preload?: number } = {}) {
  const settings = await window.omicomic.updateSettings({
    readerPageMode: opts.mode ?? 'single',
    readerDefaultFitMode: 'fit-window',
    readerDefaultPanorama: false,
    readerPreloadPages: opts.preload ?? 0,
    doublePageDirection: 'left-to-right',
    mobileReaderAutoHide: false,
  });
  if (!settings.ok) throw new Error('settings failed');
  const sourcePath = `/books/Sample.${sourceType}`;
  const pages = [0, 1, 2].map(index => ({
    index,
    name: `第 ${index + 1} 页`,
    pageId: `epub-chapter:${index}`,
    sourcePath,
    type: 'epub-chapter' as const,
  }));
  return {
    key: `${sourceType}:${sourcePath}`,
    resourceKey: `${sourceType}:${sourcePath}`,
    sourcePath,
    sourceType,
    title: 'Sample',
    total: pages.length,
    documentPaginated: true,
    pages,
    readerInit: { settings: settings.data, progress: null },
  };
}

function stubDocumentSource(resource: Awaited<ReturnType<typeof makeEbookResource>>, pageFor: (index: number) => any) {
  vi.spyOn(DocumentSource.prototype, 'open').mockImplementation(async function (this: DocumentSource) {
    return resource;
  });
  vi.spyOn(DocumentSource.prototype, 'startIndexing').mockImplementation(() => {});
  vi.spyOn(DocumentSource.prototype, 'readPage').mockImplementation(async (index: number) => pageFor(index));
  vi.spyOn(DocumentSource.prototype, 'dispose').mockImplementation(() => {});
}

it('unwraps split-page identities in DocumentSource open() and acquirePrepared()', async () => {
  installMock({ count: 3 });
  const openDocument = vi.fn(async () => ({
    ok: true as const,
    data: {
      size: 1024,
      chapters: [
        { index: 0, name: 'Ch 0', fixedLayout: true },
        { index: 1, name: 'Ch 1', fixedLayout: false },
      ],
    },
  }));
  const readDocumentChapter = vi.fn(async (_id: string, index: number) => ({
    ok: true as const,
    data: `<html><body><img src="https://omi.local/ch${index}.png" width="2000" height="1200"></body></html>`,
  }));
  window.omicomic.openDocument = openDocument;
  window.omicomic.readDocumentChapter = readDocumentChapter;
  window.omicomic.closeDocument = vi.fn(async () => ({ ok: true as const, data: true }));

  const input = {
    key: 'epub:/books/Split.epub',
    resourceKey: 'epub:/books/Split.epub',
    sourcePath: '/books/Split.epub',
    sourceType: 'epub' as const,
    title: 'Split',
    pages: [],
    total: 0,
    requestedPageId: 'omi-split:L:epub-chapter:1',
  };

  // open() unwraps requestedPageId and lays out chapter 1 immediately
  const source = new DocumentSource(input, 'thumbnail', 1);
  try {
    await source.open();
    expect(readDocumentChapter).toHaveBeenCalledWith(expect.any(String), 1);
  } finally {
    // Also exercise acquirePrepared() using a fresh split chapter id
    readDocumentChapter.mockClear();
    const prepared = await DocumentSource.acquirePrepared({
      ...input,
      requestedPageId: 'omi-split:R:epub-chapter:1',
    }, 1);
    expect(prepared).toBeTruthy();
    prepared!.source.releaseReader();
    source.dispose();
  }

  // Test acquirePrepared() actually triggers layoutChapter for an unlaid-out split chapter
  const open2 = new DocumentSource({
    ...input,
    resourceKey: 'epub:/books/Split2.epub',
    sourcePath: '/books/Split2.epub',
    requestedPageId: undefined,
  }, 'thumbnail', 0);
  try {
    await open2.open();
    readDocumentChapter.mockClear();
    const prepared2 = await DocumentSource.acquirePrepared({
      ...input,
      resourceKey: 'epub:/books/Split2.epub',
      sourcePath: '/books/Split2.epub',
      requestedPageId: 'omi-split:R:epub-chapter:1',
    }, 1);
    expect(prepared2).toBeTruthy();
    expect(readDocumentChapter).toHaveBeenCalledWith(expect.any(String), 1);
    prepared2!.source.releaseReader();
  } finally {
    open2.dispose();
  }
});

it.each(['epub', 'mobi'] as const)('allows rotation and split-page on %s wide image pages while resetting and disabling on text HTML pages', async sourceType => {
  vi.stubGlobal('ResizeObserver', class { observe = vi.fn(); unobserve = vi.fn(); disconnect = vi.fn(); });
  installMock({ count: 3 });
  const resource = await makeEbookResource(sourceType);
  stubDocumentSource(resource, index => (
    index === 2
      ? { url: `epub:doc:${index}`, html: '<html><body><p>Text page</p></body></html>', width: 900, height: 1200 }
      : { url: `https://omi.local/${sourceType}-${index}.png`, width: 2000, height: 1200 }
  ));

  render(<ReaderPage resource={resource} initialPageIndex={0} isActive onBack={vi.fn()} />);
  const stage = await waitFor(() => {
    const el = document.querySelector<HTMLElement>('.reader-stage');
    if (!el) throw new Error('missing stage');
    return el;
  });

  const moreBtn = await screen.findByRole('button', { name: '阅读设置' });
  await waitFor(() => expect((moreBtn as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(moreBtn);
  const sidebar = screen.getByRole('dialog', { name: '阅读设置' });

  // Wait for image page 0 to resolve so rotation unlocks
  const rotateBtn = within(sidebar).getByRole('button', { name: '旋转' }) as HTMLButtonElement;
  await waitFor(() => expect(rotateBtn.disabled).toBe(false));

  // Rotate to 90° and lock
  fireEvent.click(rotateBtn);
  fireEvent.click(within(sidebar).getByRole('button', { name: '90°' }));
  expect(stage.dataset.readerRotation).toBe('90');
  const spread = stage.querySelector<HTMLElement>('.reader-page-spread')!;
  expect(spread.style.rotate === '90deg' || spread.style.transform.includes('rotate(90deg)')).toBe(true);
  fireEvent.click(within(sidebar).getByRole('button', { name: '锁定旋转' }));

  // Turn to pure-image page 1 -> locked rotation persists
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  await waitFor(() => expect(document.body.textContent).toContain('2'));
  expect(stage.dataset.readerRotation).toBe('90');
  expect(rotateBtn.disabled).toBe(false);

  // Turn to text HTML page 2 -> resets and disables rotation
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  await waitFor(() => expect(rotateBtn.disabled).toBe(true));
  expect(stage.dataset.readerRotation).toBeUndefined();
  expect(spread.style.rotate).not.toBe('90deg');
  expect(spread.style.transform).not.toContain('90deg');

  // Enable split-page: text page 2 must NOT split
  const splitBtn = within(sidebar).getByRole('button', { name: /跨页拆分/ }) as HTMLButtonElement;
  expect(splitBtn.disabled).toBe(false);
  fireEvent.click(splitBtn);
  expect(stage.querySelector('[data-reader-half]')).toBeNull();

  // Navigate back to wide pure-image page 1 -> splits into R then L halves
  fireEvent.keyDown(window, { key: 'ArrowLeft' });
  await waitFor(() => expect(stage.querySelector('[data-reader-half="R"]')).toBeTruthy());
  fireEvent.keyDown(window, { key: 'ArrowLeft' });
  await waitFor(() => expect(stage.querySelector('[data-reader-half="L"]')).toBeTruthy());
});

it.each(['epub', 'mobi'] as const)('keeps pure-text %s rotation disabled', async sourceType => {
  vi.stubGlobal('ResizeObserver', class { observe = vi.fn(); unobserve = vi.fn(); disconnect = vi.fn(); });
  installMock({ count: 3 });
  const resource = await makeEbookResource(sourceType);
  stubDocumentSource(resource, index => ({
    url: `epub:text:${index}`,
    html: '<html><body><p>Pure text chapter</p></body></html>',
    width: 900,
    height: 1200,
  }));

  render(<ReaderPage resource={resource} initialPageIndex={0} isActive onBack={vi.fn()} />);
  const moreBtn = await screen.findByRole('button', { name: '阅读设置' });
  await waitFor(() => expect((moreBtn as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(moreBtn);
  const sidebar = screen.getByRole('dialog', { name: '阅读设置' });
  await waitFor(() => expect(document.querySelector('.reader-chapter')).toBeTruthy());
  expect((within(sidebar).getByRole('button', { name: '旋转' }) as HTMLButtonElement).disabled).toBe(true);
});

it.each(['epub', 'mobi'] as const)('avoids CSS double-rotation for Android native %s image pages', async sourceType => {
  bridge.android = true;
  document.documentElement.dataset.platform = 'android';
  const callbacks = new Map<number, FrameRequestCallback>();
  let seq = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = ++seq;
    callbacks.set(id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id));
  vi.stubGlobal('ResizeObserver', class { observe = vi.fn(); unobserve = vi.fn(); disconnect = vi.fn(); });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('reader-page-spread')) return new DOMRect(0, 100, 400, 600);
    if (this.hasAttribute('data-native-image')) return new DOMRect(0, 100, 400, 600);
    return new DOMRect(0, 0, 400, 800);
  });

  installMock({ count: 3 });
  const resource = await makeEbookResource(sourceType);
  stubDocumentSource(resource, index => ({
    url: `https://omi.local/${sourceType}-native-${index}.png`,
    width: 1000,
    height: 1500,
    native: true,
    decodedBytes: 4 * 1024 * 1024,
  }));

  render(<ReaderPage resource={resource} initialPageIndex={0} isActive onBack={vi.fn()} />);
  const stage = await waitFor(() => {
    const el = document.querySelector<HTMLElement>('.reader-stage');
    if (!el || !el.querySelector('[data-native-image]')) throw new Error('missing native stage');
    return el;
  });

  // Tap center to show mobile toolbar, then open reader settings sheet and rotate
  Object.assign(stage, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });
  for (const name of ['pointerdown', 'pointerup']) {
    fireEvent(stage, Object.assign(new MouseEvent(name, { bubbles: true, clientX: 200, clientY: 400 }), { pointerId: 1, isPrimary: true, pointerType: 'mouse' }));
  }
  const settingsBtn = await screen.findByRole('button', { name: '阅读设置' });
  fireEvent.click(settingsBtn);
  const rotateBtn = await screen.findByRole('button', { name: '旋转' }) as HTMLButtonElement;
  await waitFor(() => expect(rotateBtn.disabled).toBe(false));
  fireEvent.click(rotateBtn);
  fireEvent.click(await screen.findByRole('button', { name: '90°' }));

  await waitFor(() => expect(stage.dataset.readerRotation).toBe('90'));
  const spread = stage.querySelector<HTMLElement>('.reader-page-spread')!;
  expect(spread.style.rotate).not.toBe('90deg');
  expect(spread.style.transform).not.toContain('90deg');

  // Flush queued RAFs so useNativeReaderSurface sends readerFrame
  act(() => {
    const pending = [...callbacks.values()];
    callbacks.clear();
    pending.forEach(cb => cb(0));
  });
  const frame = bridge.notify.mock.calls.filter(c => c[0] === 'readerFrame').at(-1)?.[1];
  expect(frame).toBeTruthy();
  expect(frame.rotation).toBe(90);
  expect(frame.rotationPivot).toEqual([200, 400]);
});
