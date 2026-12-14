import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { NativeCall } from '../src/android/bridge';
import { createAndroidApi } from '../src/android/data';
import LibraryPage from '../src/pages/LibraryPage';
import type { LibraryCatalog, 目录结果, 文件条目 } from '../src/types';
import { installMock } from './mock';

const ok = <T,>(data: T) => ({ ok: true as const, data });
const file = (path: string, type: 文件条目['type'] = 'archive'): 文件条目 => ({
  id: path, path, name: path.split('/').at(-1)!, type, extension: type === 'archive' ? 'cbz' : '',
});

async function setup(platform: 'desktop' | 'android', suffix = '') {
  installMock({ count: 0 });
  if (platform === 'android') document.documentElement.dataset.platform = 'android';
  const root = platform === 'android' ? '/local/random-test/library' : `/random-test${suffix}/library`;
  const one = `${root}/1`, two = `${one}/2`, three = `${two}/3`, empty = `${one}/empty`;
  const outsideOne = `${root}/10`, outsideTwo = `${one}/20`;
  const book = (directory: string) => `${directory}/Book-${directory.split('/').at(-1)}.cbz`;
  const tree = new Map([
    [root, [file(one, 'folder'), file(outsideOne, 'folder'), file(book(root))]],
    [one, [file(two, 'folder'), file(outsideTwo, 'folder'), file(empty, 'folder'), file(book(one))]],
    [two, [file(three, 'folder'), file(book(two))]],
    [three, [file(book(three)), file(`${three}/1.png`, 'image'), file(`${three}/2.png`, 'image')]],
    [outsideOne, [file(book(outsideOne))]], [outsideTwo, [file(book(outsideTwo))]], [empty, []],
  ]);
  const app = await window.omicomic.getAppData();
  if (!app.ok) throw new Error('Missing app data');
  app.data.library = { roots: [{ path: root, name: 'Library', addedAt: 0, lastOpenedAt: 0 }], lastActiveRootPath: root, lastCurrentPath: root };
  const directory = (path: string): 目录结果 => {
    const items = tree.get(path)!;
    return { path, parentPath: path === root ? null : path.slice(0, path.lastIndexOf('/')), items, total: items.length };
  };
  const catalog = (path: string): LibraryCatalog => {
    const folders = [path];
    const items: 文件条目[] = [];
    for (const folder of folders) {
      const children = tree.get(folder)!;
      items.push({ ...file(folder, 'folder'), containsImages: children.some(child => child.type === 'image') });
      for (const child of children) {
        if (child.type === 'folder') folders.push(child.path);
        if (child.type === 'archive') items.push(child);
      }
    }
    return { items, directories: folders.length, skipped: 0, scannedAt: Date.now(), complete: true };
  };
  const scan = vi.fn(async (path: string, _options?: { restart?: boolean }) => catalog(path));
  const list = vi.fn(async (path: string) => directory(path));
  window.omicomic.listDirectory = async path => ok(await list(path));
  if (platform === 'android') {
    const native = vi.fn(async (method: string, args?: unknown) => {
      if (method === 'scanLibrary') {
        const input = args as { path: string; restart?: boolean };
        return scan(input.path, input);
      }
      return null;
    });
    window.omicomic.scanLibrary = (await createAndroidApi(native as NativeCall)).scanLibrary;
  } else {
    window.omicomic.scanLibrary = async (path, _refresh, _booksOnly, options) => ok(await scan(path, options));
  }
  const openPages = vi.fn(async () => ({ ok: false as const, error: { code: 'NO_IMAGES', message: 'Open as directory' } }));
  window.omicomic.getResourcePages = openPages;
  const pageImages = vi.spyOn(window.omicomic, 'getPageImage');
  const openFolder = (path: string) => {
    const card = document.querySelector(`[data-selection-key="${path}"]`)!;
    if (platform === 'android') fireEvent.click(card); else fireEvent.doubleClick(card);
  };
  const options = () => {
    if (platform === 'android') fireEvent.click(screen.getByRole('button', { name: '显示选项' }));
  };
  const closeOptions = () => {
    if (platform === 'android') fireEvent.click(document.querySelector('.mobile-sheet-backdrop')!);
  };
  const randomSwitch = () => screen.getByRole('switch', { name: '随机阅读' });
  const toggle = () => { options(); fireEvent.click(randomSwitch()); closeOptions(); };
  const sortRandom = () => {
    options();
    fireEvent.click(screen.getByRole('combobox', { name: platform === 'android' ? '资源库默认排序' : '排序方式' }));
    expect(screen.queryByRole('option', { name: '随机排序' })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: '名称升序' }));
    fireEvent.click(randomSwitch());
    closeOptions();
  };
  const back = () => {
    if (platform === 'android') act(() => { window.dispatchEvent(new Event('omi-library-back', { cancelable: true })); });
    else fireEvent.click(screen.getByRole('button', { name: '返回', exact: true }));
  };
  render(<LibraryPage isActive refreshToken={0} onHome={() => {}} onOpenReader={() => {}} />);
  await waitFor(() => expect(cards()).toContain(one));
  openFolder(one);
  await waitFor(() => expect(cards()).toContain(book(one)));
  openPages.mockClear();
  return { root, one, two, three, outsideOne, outsideTwo, empty, book, catalog, scan, list, directory,
    openFolder, toggle, back, sortRandom, randomSwitch, pageImages };
}

const cards = () => [...document.querySelectorAll<HTMLElement>('.resource-card[data-selection-key]')]
  .map(card => card.dataset.selectionKey!).sort();
const expectCards = (...paths: string[]) => waitFor(() => expect(cards()).toEqual(paths.sort()));
const redraw = () => screen.getByRole<HTMLButtonElement>('button', { name: '重随机' });

afterEach(() => { delete document.documentElement.dataset.platform; });

it.each(['desktop', 'android'] as const)('uses the current subtree from switches, sort and redraw on %s', async platform => {
  const { root, one, two, three, outsideOne, outsideTwo, empty, book, scan, list, openFolder, toggle, back, sortRandom, pageImages } = await setup(platform);
  const oneBooks = [book(one), book(two), three, book(three), book(outsideTwo)];
  toggle();
  await expectCards(...oneBooks);
  expect(scan.mock.calls.map(([path]) => path)).toEqual([one]);
  const reads = list.mock.calls.length;
  fireEvent.click(redraw());
  fireEvent.click(redraw());
  await expectCards(...oneBooks);
  expect(scan.mock.calls.map(([path]) => path)).toEqual([one]);
  expect(list).toHaveBeenCalledTimes(reads);
  expect(pageImages).not.toHaveBeenCalled();
  expect(window.omicomic.getResourcePages).not.toHaveBeenCalled();

  toggle(); openFolder(two);
  await waitFor(() => expect(cards()).toContain(book(two)));
  sortRandom();
  await expectCards(book(two), three, book(three));
  expect(scan.mock.calls.map(([path]) => path)).toEqual([one, two]);

  toggle(); back();
  await waitFor(() => expect(cards()).toContain(book(one)));
  toggle();
  await expectCards(...oneBooks);
  expect(scan).toHaveBeenCalledTimes(2);
  toggle(); openFolder(two);
  await waitFor(() => expect(cards()).toContain(book(two)));
  openFolder(three);
  await waitFor(() => expect(cards()).toContain(`${three}/1.png`));
  toggle();
  await expectCards(three, book(three));
  await waitFor(() => expect(scan.mock.calls.map(([path]) => path)).toEqual([one, two, three]));
  if (platform === 'android') back(); else toggle();
  await waitFor(() => expect(cards()).toContain(`${three}/1.png`));
  back();
  await waitFor(() => expect(cards()).toContain(book(two)));
  back();
  await waitFor(() => expect(cards()).toContain(empty));
  openFolder(empty);
  await screen.findByText('此文件夹为空');
  toggle();
  await screen.findByText('暂无可随机阅读的资源');
  expect(cards()).toEqual([]);
  expect(scan.mock.calls.map(([path]) => path)).toEqual([one, two, three, empty]);

  toggle(); back();
  await waitFor(() => expect(cards()).toContain(book(one)));
  back();
  await waitFor(() => expect(cards()).toContain(book(root)));
  toggle();
  await expectCards(book(root), book(outsideOne), ...oneBooks);
  expect(scan.mock.calls.map(([path]) => path)).toEqual([one, two, three, empty, root]);
});

it('keeps random active without reusing drawn cards as incomplete scopes switch', async () => {
  const { one, two, three, book, catalog, directory, list, scan, openFolder, back, toggle, randomSwitch } = await setup('desktop', '-pending');
  openFolder(two);
  await waitFor(() => expect(cards()).toContain(book(two)));
  back();
  await waitFor(() => expect(cards()).toContain(book(one)));

  let releaseOne!: (value: LibraryCatalog) => void;
  let releaseTwo!: (value: LibraryCatalog) => void;
  const pendingOne = new Promise<LibraryCatalog>(resolve => { releaseOne = resolve; });
  const pendingTwo = new Promise<LibraryCatalog>(resolve => { releaseTwo = resolve; });
  scan.mockImplementation(async (path, options) => options?.restart
    ? { ...catalog(path), items: [file(book(path))], complete: false }
    : path === one ? pendingOne : pendingTwo);
  toggle();
  await expectCards(book(one));
  await waitFor(() => expect(scan.mock.calls.filter(([path]) => path === one)).toHaveLength(2));

  let openTwo!: (value: 目录结果) => void;
  list.mockImplementationOnce(() => new Promise(resolve => { openTwo = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: '前进', exact: true }));
  expect(randomSwitch()).toHaveProperty('disabled', true);
  expect(redraw().disabled).toBe(true);
  await act(async () => openTwo(directory(two)));
  expect(randomSwitch().getAttribute('aria-checked')).toBe('true');
  await expectCards(book(two));
  await waitFor(() => expect(scan.mock.calls.filter(([path]) => path === two)).toHaveLength(2));

  await act(async () => releaseOne(catalog(one)));
  expect(cards()).toEqual([book(two)]);
  expect(randomSwitch().getAttribute('aria-checked')).toBe('true');
  await act(async () => releaseTwo(catalog(two)));
  await expectCards(book(two), three, book(three));
  fireEvent.click(redraw());
  await expectCards(book(two), three, book(three));
  expect(scan.mock.calls.map(([path]) => path)).toEqual([one, one, two, two]);
});

it('keeps the root-wide search and applies its query within the random directory', async () => {
  const { root, one, three, outsideOne, book, scan, openFolder, toggle, back, randomSwitch } = await setup('desktop', '-search');
  const search = screen.getByRole('textbox', { name: '搜索当前资源库' });
  fireEvent.change(search, { target: { value: 'Book-' } });
  await waitFor(() => expect(cards()).toContain(book(outsideOne)));
  toggle();
  await waitFor(() => expect(cards()).toContain(book(three)));
  expect(cards()).not.toContain(book(outsideOne));
  expect(cards()).not.toContain(three);
  expect(scan.mock.calls.map(([path]) => path)).toEqual([root, one]);
  toggle();
  await waitFor(() => expect(cards()).toContain(book(outsideOne)));

  fireEvent.change(search, { target: { value: '3' } });
  toggle();
  await expectCards(three, book(three));
  openFolder(three);
  await waitFor(() => expect(cards()).toContain(`${three}/1.png`));
  expect(randomSwitch().getAttribute('aria-checked')).toBe('false');
  back();
  await expectCards(three, book(three));
  expect(randomSwitch().getAttribute('aria-checked')).toBe('true');
});
