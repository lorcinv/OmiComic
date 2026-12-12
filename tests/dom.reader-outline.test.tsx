import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ReaderOutlineSidebar from '../src/components/ReaderOutlineSidebar';
import type { DocumentSource } from '../src/reader/documentSource';
import { epubOutline, folderFilenameOutline, imageOutline, pdfOutline, readerPageCode } from '../src/reader/readerOutline';
import type { 阅读资源结果 } from '../src/types';
import { sortReaderPages } from '../electron/shared/readerPreferences';

function book(names: string[], type: 'archive' | 'folder' | 'image' = 'archive'): 阅读资源结果 {
  return {
    sourcePath: '/comics/test', resourceKey: 'test', key: 'test', title: 'Test',
    sourceType: type, total: names.length,
    pages: names.map((name, index) => ({ name, index, sourcePath: '/comics/test', type: type === 'archive' ? 'archive-image' : 'folder-image' })),
  };
}

describe('reader outline', () => {
  it('skips the shared wrapper and lists archive chapter starting pages', () => {
    const resource = book(['Book/第01话/001.jpg', 'Book/第01话/002.jpg', 'Book/第02话.cbz / 001.jpg']);
    expect(imageOutline(resource.pages)).toEqual([
      { title: '第01话', depth: 0, target: { page: 0 } },
      { title: '第02话', depth: 0, target: { page: 2 } },
    ]);
    expect(imageOutline(book(['Book/001.jpg', 'Book/002.jpg']).pages)).toEqual([]);
  });

  it.each([
    ['第一话', '第二话'], ['第01章', '第02章'], ['第01話', '第02話'],
    ['Chapter 01', 'Chapter 02'], ['Episode 11', 'Episode 101'],
  ])('reads %s and %s from folder filenames in the supplied reading order', (first, second) => {
    const resource = book(['000.jpg', second + '-001.jpg', second + '-002.jpg', first + '-001.png'], 'folder');
    expect(folderFilenameOutline(resource.pages)).toEqual([
      { title: second, depth: 0, target: { page: 1 } },
      { title: first, depth: 0, target: { page: 3 } },
    ]);
  });

  it.each([
    ['001.jpg', '002.jpg', '卷3-001.jpg', '2026-01.jpg'],
    ['Chapter 1-001.jpg', 'chapter 01-002.jpg'],
    ['第01话-001.jpg', '第02话-001.jpg', '第01话-002.jpg'],
    ['漫画 Chapter 01-001.jpg', '漫画 Chapter 02-001.jpg'],
  ].map(names => [names]))('keeps a page list for names without clear chapter boundaries', (names) => {
    expect(folderFilenameOutline(book(names, 'folder').pages)).toEqual([]);
  });

  it.each(['folder', 'image'] as const)('jumps to a filename chapter from a %s entry point', (type) => {
    const resource = book(['第01话-001.jpg', '第01话-002.jpg', '第02话-001.jpg'], type);
    const onJump = vi.fn();
    render(<ReaderOutlineSidebar mobile={false} resource={resource} currentPage={0} onClose={vi.fn()} onJump={onJump} />);
    const dialog = within(screen.getByRole('dialog', { name: '章节' }));
    expect(dialog.getAllByRole('button')).toHaveLength(2);
    fireEvent.click(dialog.getByRole('button', { name: '第02话 第 3 页' }));
    expect(onJump).toHaveBeenCalledWith(2, { title: '第02话', depth: 0, target: { page: 2 } });
  });

  it.each([
    ['第一卷', '第二卷'], ['第01卷', '第02卷'], ['第九卷', '第十一卷'], ['第2卷', '第十卷'],
    ['第一回', '第二回'], ['第09回', '第11回'],
  ])('groups %s and %s by chapter before page and jumps from the outline', (first, second) => {
    const names = [second + '-002.jpg', first + '-002.jpg', second + '-001.jpg', first + '-001.jpg'];
    const resource = book(names, 'folder');
    resource.pages = sortReaderPages(resource.pages, 'name-asc');
    expect(resource.pages.map(page => page.name)).toEqual([
      first + '-001.jpg', first + '-002.jpg', second + '-001.jpg', second + '-002.jpg',
    ]);
    const onJump = vi.fn();
    render(<ReaderOutlineSidebar mobile={false} resource={resource} currentPage={0} onClose={vi.fn()} onJump={onJump} />);
    const dialog = within(screen.getByRole('dialog', { name: '章节' }));
    expect(dialog.getAllByRole('button')).toHaveLength(2);
    fireEvent.click(dialog.getByRole('button', { name: second + ' 第 3 页' }));
    expect(onJump).toHaveBeenCalledWith(2, { title: second, depth: 0, target: { page: 2 } });
  });

  it.each([false, true])('orders special sections and jumps to extras (mobile: %s)', mobile => {
    const names = [
      'cover.png', '序章-001.jpg', '序章-002.jpg', '第一话-001.jpg', '第一话-002.jpg',
      '第二回-001.jpg', '第二回-002.jpg', '终章-001.jpg', '番外-001.jpg', '番外01-001.jpg',
      '番外篇02-001.jpg', '番外-10-001.jpg',
    ];
    const resource = book([...names].reverse(), mobile ? 'image' : 'folder');
    resource.pages = sortReaderPages(resource.pages, 'name-asc');
    expect(resource.pages.map(page => page.name)).toEqual(names);
    expect(sortReaderPages(resource.pages, 'name-desc').map(page => page.name)).toEqual([...names].reverse());
    const onJump = vi.fn();
    render(<ReaderOutlineSidebar mobile={mobile} resource={resource} currentPage={0} onClose={vi.fn()} onJump={onJump} />);
    const dialog = within(screen.getByRole('dialog', { name: '章节' }));
    const labels = [
      '序章 第 2 页', '第一话 第 4 页', '第二回 第 6 页', '终章 第 8 页',
      '番外 第 9 页', '番外01 第 10 页', '番外篇02 第 11 页', '番外-10 第 12 页',
    ];
    expect(dialog.getAllByRole('button')).toEqual(labels.map(name => dialog.getByRole('button', { name })));
    fireEvent.click(dialog.getByRole('button', { name: '番外篇02 第 11 页' }));
    expect(onJump).toHaveBeenCalledWith(10, { title: '番外篇02', depth: 0, target: { page: 10 } });
  });

  it('keeps the original archive outline rules for flat image names', () => {
    const resource = book(['第01话-001.jpg', '第02话-001.jpg']);
    render(<ReaderOutlineSidebar mobile={false} resource={resource} currentPage={0} onClose={vi.fn()} onJump={vi.fn()} />);
    expect(within(screen.getByRole('dialog', { name: '章节' })).getByRole('button', { name: '001 1' })).toBeTruthy();
  });

  it('resolves EPUB 3 nested entries and percent-encoded anchors', () => {
    const entries = epubOutline({
      chapters: ['OPS/text/ch 1.xhtml', 'OPS/text/ch2.xhtml'],
      documents: [{
        path: 'OPS/navigation/nav.xhtml', kind: 'nav',
        xml: '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><nav epub:type="toc"><ol><li><a href="../text/ch%201.xhtml">卷一</a><ol><li><a href="../text/ch2.xhtml#sec%202">第二话</a></li><li><a href="https://example.com">外部</a></li></ol></li></ol></nav></html>',
      }],
    });
    expect(entries).toEqual([
      { title: '卷一', depth: 0, target: { chapter: 0, anchor: undefined } },
      { title: '第二话', depth: 1, target: { chapter: 1, anchor: 'sec 2' } },
    ]);
  });

  it('reads the EPUB 2 NCX if the EPUB 3 nav has no usable links', () => {
    expect(epubOutline({
      chapters: ['OPS/text.xhtml'],
      documents: [
        { path: 'OPS/nav.xhtml', kind: 'nav', xml: '<html />' },
        { path: 'OPS/toc.ncx', kind: 'ncx', xml: '<!DOCTYPE ncx PUBLIC "-//NISO//DTD ncx 2005-1//EN" "http://www.daisy.org/z3986/2005/ncx-2005-1.dtd"><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap><navPoint><navLabel><text>序章</text></navLabel><content src="text.xhtml#start"/></navPoint></navMap></ncx>' },
      ],
    })).toEqual([{ title: '序章', depth: 0, target: { chapter: 0, anchor: 'start' } }]);
  });

  it('resolves PDF named and direct destinations in outline order', async () => {
    const pdf = {
      numPages: 12,
      getOutline: async () => [{ title: '第一章', dest: 'start', items: [{ title: '第二节', dest: [8], items: [] }] }],
      getDestination: async () => [{ num: 2, gen: 0 }],
      getPageIndex: async () => 3,
    } as unknown as Parameters<typeof pdfOutline>[0];
    expect(await pdfOutline(pdf)).toEqual([
      { title: '第一章', depth: 0, target: { page: 3 } },
      { title: '第二节', depth: 1, target: { page: 8 } },
    ]);
  });

  it('shows the page code and unpadded reading position, regardless of the image filename', () => {
    expect(readerPageCode(0, 1)).toBe('001');
    expect(readerPageCode(1, 1234)).toBe('0002');
    const onClose = vi.fn();
    const onJump = vi.fn();
    const resource = book(['001.jpg', '000.jpg', '000.webp'], 'folder');
    render(<ReaderOutlineSidebar mobile={false} resource={resource} currentPage={1} onClose={onClose} onJump={onJump} />);
    const dialog = screen.getByRole('dialog', { name: '章节' });
    expect(within(dialog).getByRole('button', { name: '002 2' }).getAttribute('aria-current')).toBe('page');
    expect(within(dialog).getByRole('button', { name: '003 3' })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '001 1' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onJump).toHaveBeenCalledWith(0, undefined);
  });

  it('lists only chapter names and their starting pages in the mobile left drawer', () => {
    const resource = book(['第一话/1.jpg', '第一话/2.jpg', '第二话/1.jpg']);
    render(<ReaderOutlineSidebar mobile resource={resource} currentPage={0} onClose={vi.fn()} onJump={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: '章节' });
    const drawer = dialog.closest('.is-side-drawer');
    expect(drawer).not.toBeNull();
    expect(drawer?.classList.contains('reader-outline-drawer')).toBe(true);
    expect(drawer?.classList.contains('is-right-drawer')).toBe(false);
    expect(dialog.querySelector('.mobile-sheet-grab-area')).toBeNull();
    expect(within(dialog).getAllByRole('button')).toHaveLength(2);
    expect(within(dialog).getByRole('button', { name: '第二话 第 3 页' })).toBeTruthy();
  });

  it('waits for the document outline before choosing the list to show', async () => {
    const resource: 阅读资源结果 = { ...book(['1', '2']), sourceType: 'pdf' };
    const source = {
      readOutline: async () => [{ title: '序章', depth: 0, target: { page: 1 } }],
      outlinePage: () => 1,
    } as unknown as DocumentSource;
    render(<ReaderOutlineSidebar mobile={false} resource={resource} source={source} currentPage={0} onClose={vi.fn()} onJump={vi.fn()} />);
    const dialog = within(screen.getByRole('dialog', { name: '章节' }));
    expect(dialog.queryAllByRole('button')).toHaveLength(0);
    expect(await dialog.findByRole('button', { name: '序章 第 2 页' })).toBeTruthy();
    expect(dialog.getAllByRole('button')).toHaveLength(1);
  });
});

describe('outline preview budget', () => {
  const props = { currentPage: 0, onJump: vi.fn(), onClose: vi.fn(), mobile: false };

  it('waits for visibility and cancels an obsolete chapter preview before caching a retry', async () => {
    const original = globalThis.IntersectionObserver;
    const changes = new Map<Element, (visible: boolean) => void>();
    class Observer {
      constructor(private callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
        expect(options.rootMargin).toBe('160px');
      }
      observe(target: Element) {
        changes.set(target, isIntersecting => this.callback([{ target, isIntersecting } as IntersectionObserverEntry], this as any));
      }
      disconnect() {}
    }
    const getPageImage = vi.fn().mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValue({ ok: true, data: { url: 'data:image/png;base64,AA' } });
    const cancelPageImage = vi.fn();
    window.omicomic = { getPageImage, cancelPageImage } as any;
    globalThis.IntersectionObserver = Observer as any;
    try {
      const resource = book(['第01话-001.jpg', '第01话-002.jpg', '第02话-001.jpg'], 'folder');
      resource.pages[2].sourcePath = '/lazy/chapter2.jpg';
      const open = () => render(<ReaderOutlineSidebar {...props} resource={resource}/>);
      const visible = async (value: boolean) => {
        const button = screen.getByRole('button', { name: '第02话 第 3 页' });
        const thumb = button.querySelector('.reader-outline-thumb')!;
        expect(thumb.getAttribute('aria-hidden')).toBe('true');
        expect(thumb.textContent).toBe('');
        await act(async () => changes.get(thumb)!(value));
      };
      const view = open();
      expect(getPageImage).not.toHaveBeenCalled();
      await visible(true);
      expect(getPageImage).toHaveBeenCalledWith(expect.objectContaining({ preview: true, sourcePath: '/lazy/chapter2.jpg' }));
      await visible(false);
      expect(cancelPageImage).toHaveBeenCalledWith(getPageImage.mock.calls[0][0].readerRequestId);
      await visible(true);
      expect(screen.getByRole('button', { name: '第02话 第 3 页' }).querySelector('img')?.alt).toBe('');
      view.unmount();
      const cached = open();
      await visible(true);
      expect(getPageImage).toHaveBeenCalledTimes(2);
      cached.unmount();
      resource.pages[2].modifiedAt = 2;
      open();
      await visible(true);
      expect(getPageImage).toHaveBeenCalledTimes(3);
    } finally { globalThis.IntersectionObserver = original; }
  });

  it.each([false, true])('centres a long list, bounds reads and cancels on scroll and close (mobile %s)', async mobile => {
    const resource = book(Array.from({length: 4000}, (_, i) => i + '.jpg'), 'folder');
    resource.pages.forEach(page => { page.sourcePath = '/long/' + page.name; });
    const getPageImage = vi.fn(() => new Promise(() => {})), cancelPageImage = vi.fn();
    window.omicomic = { getPageImage, cancelPageImage } as any;
    const view = render(<ReaderOutlineSidebar {...props} resource={resource} mobile={mobile} currentPage={2500}/>);
    const scroller = document.querySelector<HTMLElement>(mobile ? '.mobile-sheet-content' : '.reader-sidebar-content')!;
    expect(scroller.scrollTop).toBeGreaterThan(100000);
    expect(screen.getAllByRole('button').length).toBeLessThan(30);
    expect(screen.getByRole('button', { name: '2501 2501' }).getAttribute('aria-current')).toBe('page');
    await waitFor(() => expect(getPageImage).toHaveBeenCalledTimes(2));
    expect(getPageImage.mock.calls[0][0]).toMatchObject({ sourcePath: '/long/2500.jpg', preview: true });
    scroller.scrollTop = 0;
    fireEvent.scroll(scroller);
    expect(screen.queryByRole('button', { name: '2501 2501' })).toBeNull();
    expect(screen.getByRole('button', { name: '0001 1' })).toBeTruthy();
    await waitFor(() => expect(getPageImage).toHaveBeenCalledTimes(4));
    expect(cancelPageImage).toHaveBeenCalledTimes(2);
    view.unmount();
    await act(async () => {});
    expect(cancelPageImage).toHaveBeenCalledTimes(4);
    expect(getPageImage).toHaveBeenCalledTimes(4);
  });

  it.each(['pdf', 'epub', 'mobi'] as const)('only renders document thumbnails for PDF (%s)', async sourceType => {
    const readPreview = vi.fn((_index: number, _signal: AbortSignal) => new Promise(() => {}));
    const source = { readOutline: async () => [{ title: 'Intro', depth: 0, target: { page: 1 } }], outlinePage: () => 1, readPreview } as any;
    const resource = { ...book(['a','b']), sourceType };
    const view = render(<ReaderOutlineSidebar {...props} resource={resource} source={source}/>);
    const row = await screen.findByRole('button', { name: 'Intro 第 2 页' });
    if (sourceType === 'pdf') {
      await waitFor(() => expect(readPreview).toHaveBeenCalledWith(1, expect.any(AbortSignal)));
      view.unmount();
      expect(readPreview.mock.calls[0][1].aborted).toBe(true);
    } else {
      expect(row.querySelector('.reader-outline-thumb')).toBeNull();
      expect(readPreview).not.toHaveBeenCalled();
    }
  });
});
