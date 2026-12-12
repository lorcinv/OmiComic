import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import BookReaderSettings from '../src/components/BookReaderSettings';
import LibraryPage from '../src/pages/LibraryPage';
import ReaderPage from '../src/pages/ReaderPage';
import { flushReaderAutoRead } from '../src/reader/autoReadSettings';
import { normalizeGlobalAutoRead } from '../electron/shared/readerPreferences';
import { createDataBackup, parseDataBackup, mergeBackup } from '../electron/shared/dataBackup';
import { createAndroidApi } from '../src/android/data';
import { setUiLanguage } from '../src/i18n';
import { installMock } from './mock';

const observed = vi.hoisted(() => ({ speed: 0 }));
vi.mock('../src/reader/useAutoRead', () => ({
  useAutoRead: (options: any) => {
    observed.speed = options.settings.scrollPixelsPerSecond;
    return { running: false, pause() {}, toggle() {} };
  },
}));
const oldDecode = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'decode');
beforeEach(() => {
  setUiLanguage('zh-CN');
  observed.speed = 0;
  Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: vi.fn().mockResolvedValue(undefined) });
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(800);
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(1200);
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
});
afterEach(async () => {
  await flushReaderAutoRead();
  if (oldDecode) Object.defineProperty(HTMLImageElement.prototype, 'decode', oldDecode);
  else Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
});

async function seed() {
  installMock({ count: 3 });
  const initial = await window.omicomic.getAppData();
  if (!initial.ok) throw Error('Fixture unavailable');
  const data = initial.data;
  data.settings.readerAutoRead = { intervalSeconds: 5, scrollPixelsPerSecond: 80 };
  const pages = window.omicomic.getResourcePages;
  window.omicomic.getAppData = async () => ({ ok: true, data: structuredClone(data) });
  window.omicomic.updateSettings = async input => {
    Object.assign(data.settings, input);
    return { ok: true, data: structuredClone(data.settings) };
  };
  window.omicomic.getReadingProgress = async key => ({ ok: true, data: structuredClone(data.readingProgress[key] ?? null) });
  window.omicomic.saveReadingProgress = async input => {
    const progress = { ...input, updatedAt: Date.now() } as any;
    data.readingProgress[input.resourceKey] = progress;
    return { ok: true, data: structuredClone(progress) };
  };
  window.omicomic.getResourcePages = async input => {
    const result = await pages(input);
    if (!result.ok) return result;
    return { ok: true, data: {
      ...result.data,
      pages: result.data.pages.map(page => ({ ...page, sourcePath: input.path + '/' + page.name })),
      readerInit: structuredClone({ settings: data.settings, progress: data.readingProgress[result.data.resourceKey] ?? null }),
    } };
  };
  return data;
}

function mountReader(resource: any) {
  return render(<ReaderPage resource={resource} initialPageIndex={0} isActive
    onBack={vi.fn()} onSwitchResource={vi.fn()} onProgressSaved={vi.fn()} onBookmarksChanged={vi.fn()} />);
}

it('saves 160 globally before any book has been opened and applies it to a different new book', async () => {
  const data = await seed();
  data.readingProgress = {};
  data.recentOpened = [];
  const settings = render(<BookReaderSettings preferred={null} onSaved={vi.fn()} />);
  const slider = settings.getByRole('slider', { name: /滚动速度/ });
  await waitFor(() => expect((slider as HTMLInputElement).disabled).toBe(false));
  fireEvent.change(slider, { target: { value: '160' } });
  fireEvent.pointerUp(slider);
  await act(() => flushReaderAutoRead());
  settings.unmount();
  expect(data.settings.readerAutoRead?.scrollPixelsPerSecond).toBe(160);
  const resource = await window.omicomic.getResourcePages({ path: '/comics/NewBook', type: 'folder' });
  if (!resource.ok) throw Error('New book unavailable');
  const reader = mountReader(resource.data);
  await waitFor(() => expect(observed.speed).toBe(160));
  await waitFor(() => expect(data.readingProgress[resource.data.resourceKey]?.readerViewState?.autoRead?.scrollPixelsPerSecond).toBe(160), { timeout: 2500 });
  reader.unmount();
});

it('refreshes an already open details snapshot and keeps 160 after the reader autosaves', async () => {
  const data = await seed();
  const open = vi.fn();
  const library = render(<LibraryPage isActive refreshToken={0} onHome={vi.fn()} onOpenReader={open} />);
  let card: HTMLElement | undefined;
  await waitFor(() => {
    card = [...document.querySelectorAll<HTMLElement>('.resource-card')].find(node => node.textContent?.includes('Book'));
    expect(card).toBeTruthy();
  });
  fireEvent.click(within(card!).getByRole('button', { name: '打开资源信息' }));
  await waitFor(() => expect(document.querySelector('.resource-detail-thumbnail')).not.toBeNull());
  act(() => window.dispatchEvent(new Event('omi-open-settings')));
  const category = await waitFor(() => {
    const node = document.getElementById('settings-category-reader');
    expect(node).not.toBeNull();
    return node!;
  });
  fireEvent.click(category);
  const preview = library.getByRole('checkbox', { name: '拖动进度时显示页面预览' }) as HTMLInputElement;
  expect(preview.checked).toBe(true);
  fireEvent.click(preview);
  await waitFor(() => expect(data.settings.desktopReaderPreviews).toBe(false));
  const slider = await library.findByRole('slider', { name: /滚动速度/ });
  await waitFor(() => expect((slider as HTMLInputElement).disabled).toBe(false));
  fireEvent.change(slider, { target: { value: '160' } });
  fireEvent.pointerUp(slider);
  await act(() => flushReaderAutoRead());
  fireEvent.click(library.getByRole('button', { name: '关闭设置' }));
  fireEvent.click(document.querySelector('.resource-detail-primary-actions .primary-action')!);
  await waitFor(() => expect(open).toHaveBeenCalled());
  const resource = open.mock.calls.at(-1)![0];
  expect(resource.readerInit.settings.readerAutoRead.scrollPixelsPerSecond).toBe(160);
  library.unmount();
  const reader = mountReader(resource);
  await waitFor(() => expect(data.readingProgress[resource.resourceKey]?.readerViewState?.autoRead?.scrollPixelsPerSecond).toBe(160), { timeout: 2500 });
  expect(data.settings.readerAutoRead?.scrollPixelsPerSecond).toBe(160);
  reader.unmount();
});

it('coalesces both slider fields and persists the final value after an immediate close', async () => {
  const data = await seed();
  data.readingProgress = {};
  data.recentOpened = [];
  const persist = window.omicomic.updateSettings;
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  const save = vi.spyOn(window.omicomic, 'updateSettings').mockImplementationOnce(async input => {
    await held;
    return persist(input);
  });
  const changedBook = vi.fn();
  const settings = render(<BookReaderSettings preferred={null} onSaved={changedBook} />);
  const speed = settings.getByRole('slider', { name: /滚动速度/ });
  await waitFor(() => expect((speed as HTMLInputElement).disabled).toBe(false));
  fireEvent.change(speed, { target: { value: '110' } });
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  fireEvent.change(settings.getByRole('slider', { name: '翻页间隔' }), { target: { value: '8' } });
  fireEvent.change(speed, { target: { value: '130' } });
  fireEvent.change(speed, { target: { value: '160' } });
  settings.unmount();
  await act(async () => { release(); await flushReaderAutoRead(); });
  expect(data.settings.readerAutoRead).toEqual({ intervalSeconds: 8, scrollPixelsPerSecond: 160 });
  expect(save).toHaveBeenCalledTimes(2);
  expect(changedBook).not.toHaveBeenCalled();
});

it('migrates actual legacy values, preserves the global setting and carries it through Android and backups', async () => {
  const legacy = [
    { updatedAt: 1, readerViewState: { autoRead: { intervalSeconds: 8, scrollPixelsPerSecond: 160 } } },
    { updatedAt: 2, readerViewState: {} },
  ];
  expect(normalizeGlobalAutoRead(undefined, legacy)).toEqual({ intervalSeconds: 8, scrollPixelsPerSecond: 160 });
  expect(normalizeGlobalAutoRead({ intervalSeconds: 8, scrollPixelsPerSecond: 160 }, [{ updatedAt: 3, readerViewState: { autoRead: { scrollPixelsPerSecond: 80 } } }]).scrollPixelsPerSecond).toBe(160);
  let stored: any = null;
  const native = async <T,>(method: string, args: any = {}): Promise<T> => {
    if (method === 'loadData') return structuredClone(stored);
    if (method === 'saveData') { stored = structuredClone(args.data); return null as T; }
    throw Error(method);
  };
  const api = await createAndroidApi(native);
  await api.updateSettings({ readerVolumePanoramaPages: 1.23, desktopReaderPreviews: false, readerAutoRead: { intervalSeconds: 8, scrollPixelsPerSecond: 160 } });
  const restarted = await (await createAndroidApi(native)).getAppData();
  if (!restarted.ok) throw Error('Restart failed');
  expect(restarted.data.settings.readerVolumePanoramaPages).toBe(1.25);
  expect(restarted.data.settings.readerAutoRead?.scrollPixelsPerSecond).toBe(160);
  const backup = parseDataBackup(JSON.stringify(createDataBackup(restarted.data as any, 'android', 'test')));
  const local = structuredClone(restarted.data);
  local.settings.readerVolumePanoramaPages = 1;
  local.settings.desktopReaderPreviews = true;
  local.settings.readerAutoRead = { intervalSeconds: 5, scrollPixelsPerSecond: 80 };
  const merged = mergeBackup(local as any, backup, { mappings: [], mode: 'merge', prefer: 'imported', includeSettings: true }, 'win32');
  expect(merged.settings.desktopReaderPreviews).toBe(false);
  expect(merged.settings.readerVolumePanoramaPages).toBe(1.25);
  expect(merged.settings.readerAutoRead).toEqual({ intervalSeconds: 8, scrollPixelsPerSecond: 160 });
});

it.each([false, true])('persists all three paging controls and restores them in a different book (Android %s)', async android => {
  if (android) document.documentElement.dataset.platform = 'android';
  try {
    const data = await seed();
    const open = async (path: string) => {
      const resource = await window.omicomic.getResourcePages({ path, type: 'folder' });
      if (!resource.ok) throw Error('Missing book');
      const reader = mountReader(resource.data);
      const settings = reader.getByRole('button', { name: '阅读设置' });
      await waitFor(() => expect((settings as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(settings);
      const toggle = await reader.findByRole('button', { name: '翻页设置' });
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(reader.queryByRole('slider', { name: '全景翻页页数' })).toBeNull();
      if (android) {
        expect(toggle.previousElementSibling?.classList.contains('reader-extra-tools')).toBe(true);
        expect(toggle.previousElementSibling?.textContent).toContain('画面调整');
        expect(toggle.previousElementSibling?.textContent).toContain('沉浸');
        expect(document.querySelector('.mobile-volume-settings input[type=range]')).toBeNull();
        expect(document.querySelectorAll('.reader-actions input[type=checkbox]')).toHaveLength(6);
      }
      fireEvent.click(toggle);
      const panel = android ? reader.getByRole('dialog', { name: '翻页设置' }) : document.querySelector<HTMLElement>('.reader-sidebar-collapse-body')!;
      expect(reader.getAllByRole('dialog')).toHaveLength(android ? 2 : 1);
      const inputs = within(panel).getAllByRole('slider') as HTMLInputElement[];
      expect(inputs.map(el => el.getAttribute('aria-label'))).toEqual(['全景翻页页数','全景滚动速度','自动翻页间隔']);
      expect(inputs.map(el => [el.min, el.max, el.step])).toEqual([['0.25','2','0.25'],['10','400','10'],['1','60','1']]);
      return { reader, inputs, toggle, settings };
    };
    const { reader, inputs, toggle, settings } = await open('/comics/A');
    expect(inputs.map(input => input.value)).toEqual(['1','80','5']);
    ['0.5','170','9'].forEach((value, i) => fireEvent.change(inputs[i], { target: { value } }));
    fireEvent.pointerUp(inputs[1]); fireEvent.keyUp(inputs[2]); fireEvent.blur(inputs[2]);
    await act(() => flushReaderAutoRead());
    expect(data.settings.readerVolumePanoramaPages).toBe(.5);
    expect(data.settings.readerAutoRead).toEqual({ scrollPixelsPerSecond: 170, intervalSeconds: 9 });
    expect(observed.speed).toBe(170);
    if (android) {
      fireEvent(window, new Event('omi-reader-back'));
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(toggle);
      fireEvent.keyDown(window, {key:'Escape'});
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(toggle);
      fireEvent.click(reader.getByRole('button', { name: '关闭面板' }));
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
    } else {
      fireEvent.click(toggle);
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(toggle);
      fireEvent.keyDown(window, {key:'Escape'});
      fireEvent.click(settings);
      expect(reader.getByRole('button', { name:'翻页设置' }).getAttribute('aria-expanded')).toBe('false');
    }
    reader.unmount();
    const other = await open('/comics/B');
    expect(other.inputs.map(input => input.value)).toEqual(['0.5','170','9']);
    other.reader.unmount();
  } finally { delete document.documentElement.dataset.platform; }
});
