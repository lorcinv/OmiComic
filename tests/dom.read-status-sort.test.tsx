import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { directoryOrder } from '../src/library/directoryOrder';
import { buildFolderReadingStats, isComicRead, normalizeReadCompleteThreshold, readingProgressPercent } from '../src/library/readProgress';
import LibraryPage from '../src/pages/LibraryPage';
import MobileSettings from '../src/components/MobileSettings';
import type { ReadingProgress, 文件条目 } from '../src/types';
import { installMock } from './mock';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.platform;
  vi.restoreAllMocks();
});

const mkProgress = (resourceKey: string, percent: number, completed = false, hasStartedReading = percent > 0): ReadingProgress => ({
  resourceKey,
  sourcePath: `/comics/${resourceKey}`,
  sourceType: 'archive',
  title: resourceKey,
  currentPageIndex: completed ? 19 : Math.max(0, Math.round(percent / 5) - 1),
  totalPages: 20,
  percent,
  completed,
  hasStartedReading,
  firstReadAt: 1000,
  updatedAt: 2000,
});

it('evaluates reading progress thresholds across 80% to 100%', () => {
  expect(normalizeReadCompleteThreshold(undefined)).toBe(100);
  expect(normalizeReadCompleteThreshold(82)).toBe(100);
  expect(normalizeReadCompleteThreshold(85)).toBe(85);
  expect(normalizeReadCompleteThreshold(80)).toBe(80);

  expect(readingProgressPercent(null)).toBe(0);
  expect(readingProgressPercent({ ...mkProgress('a', 10, false, false), currentPageIndex: 0 })).toBe(0);
  expect(readingProgressPercent(mkProgress('b', 85, false, true))).toBe(85);
  expect(readingProgressPercent(mkProgress('c', 90, true, true))).toBe(100);

  const p85 = mkProgress('p85', 85, false, true);
  expect(isComicRead(null, 80)).toBe(false);
  expect(isComicRead(p85, 100)).toBe(false);
  expect(isComicRead(p85, 90)).toBe(false);
  expect(isComicRead(p85, 85)).toBe(true);
  expect(isComicRead(p85, 80)).toBe(true);
  expect(isComicRead(mkProgress('done', 100, true, true), 100)).toBe(true);
});

it('sorts directory items by type asc/desc and reading progress asc/desc with natural fallback', () => {
  const folderItem: 文件条目 = { id: 'f', name: 'Folder', path: '/comics/Folder', type: 'folder', extension: '', modifiedAt: 1 };
  const archiveItem: 文件条目 = { id: 'a', name: 'Alpha.cbz', path: '/comics/Alpha.cbz', type: 'archive', extension: '.cbz', modifiedAt: 2 };
  const pdfItem: 文件条目 = { id: 'p', name: 'Beta.pdf', path: '/comics/Beta.pdf', type: 'pdf', extension: '.pdf', modifiedAt: 3 };
  const archive2: 文件条目 = { id: 'z', name: 'Zeta.cbz', path: '/comics/Zeta.cbz', type: 'archive', extension: '.cbz', modifiedAt: 4 };

  const progressMap: Record<string, number> = {
    [folderItem.path]: 0,
    [archiveItem.path]: 40,
    [pdfItem.path]: 95,
    [archive2.path]: 40,
  };
  const getPct = (item: 文件条目) => progressMap[item.path] ?? 0;

  expect([pdfItem, archiveItem, folderItem].sort(directoryOrder({ sortMode: 'type-asc', folderFirst: false })).map(i => i.name))
    .toEqual(['Folder', 'Alpha.cbz', 'Beta.pdf']);
  expect([pdfItem, archiveItem, folderItem].sort(directoryOrder({ sortMode: 'type-desc', folderFirst: false })).map(i => i.name))
    .toEqual(['Beta.pdf', 'Alpha.cbz', 'Folder']);

  expect([archive2, pdfItem, archiveItem].sort(directoryOrder({ sortMode: 'progress-desc', folderFirst: false }, getPct)).map(i => i.name))
    .toEqual(['Beta.pdf', 'Alpha.cbz', 'Zeta.cbz']);
  expect([archive2, pdfItem, archiveItem].sort(directoryOrder({ sortMode: 'progress-asc', folderFirst: false }, getPct)).map(i => i.name))
    .toEqual(['Alpha.cbz', 'Zeta.cbz', 'Beta.pdf']);
});

function setupComicsFixture() {
  installMock({ count: 0 });
  const api = window.omicomic;
  const origList = api.listDirectory.bind(api);
  api.listDirectory = async (path: string) => {
    if (path === '/comics') {
      return {
        ok: true,
        data: {
          path: '/comics',
          parentPath: null,
          items: [
            { id: 'c1', name: 'Alpha.cbz', path: '/comics/Alpha.cbz', type: 'archive', extension: '.cbz', size: 1000, modifiedAt: 100 },
            { id: 'c2', name: 'Beta.cbz', path: '/comics/Beta.cbz', type: 'archive', extension: '.cbz', size: 1000, modifiedAt: 200 },
            { id: 'c3', name: 'Gamma.cbz', path: '/comics/Gamma.cbz', type: 'archive', extension: '.cbz', size: 1000, modifiedAt: 300 },
          ],
          total: 3,
        },
      };
    }
    return origList(path);
  };
}

async function seedProgress() {
  const dataRes = await window.omicomic.getAppData();
  if (!dataRes.ok) throw new Error('missing data');
  Object.assign(dataRes.data.readingProgress, {
    'archive:/comics/Beta.cbz': mkProgress('archive:/comics/Beta.cbz', 85, false, true),
    'archive:/comics/Gamma.cbz': mkProgress('archive:/comics/Gamma.cbz', 100, true, true),
  });
}

it('desktop sorts by progress, removes random sort, and filters reading status in view popover without extra text', async () => {
  setupComicsFixture();
  await seedProgress();

  render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);
  await waitFor(() => expect(document.querySelectorAll('.resource-card')).toHaveLength(3));

  const cardNames = () => Array.from(document.querySelectorAll<HTMLElement>('.resource-card')).map(c => (
    c.querySelector('.resource-details strong')?.textContent?.trim() ?? c.dataset.selectionKey ?? ''
  ));

  // Sort dropdown excludes 随机排序 and supports progress asc/desc + type asc/desc
  const sortCombo = screen.getByRole('combobox', { name: '排序方式' });
  fireEvent.click(sortCombo);
  expect(screen.queryByRole('option', { name: '随机排序' })).toBeNull();
  expect(screen.getByRole('option', { name: '类型升序' })).toBeTruthy();
  expect(screen.getByRole('option', { name: '类型降序' })).toBeTruthy();
  expect(screen.getByRole('option', { name: '已读进度升序' })).toBeTruthy();
  fireEvent.click(screen.getByRole('option', { name: '已读进度降序' }));
  await waitFor(() => expect(cardNames()).toEqual(['Gamma.cbz', 'Beta.cbz', 'Alpha.cbz']));

  fireEvent.click(sortCombo);
  fireEvent.click(screen.getByRole('option', { name: '已读进度升序' }));
  await waitFor(() => expect(cardNames()).toEqual(['Alpha.cbz', 'Beta.cbz', 'Gamma.cbz']));

  // Open View popover -> check Style A segmented buttons without extra status text
  const viewMenu = document.querySelector('details.view-options-menu')!;
  const viewSummary = viewMenu.querySelector('summary')!;
  fireEvent.click(viewSummary);

  const statusRow = viewMenu.querySelector('.view-option-segment-row')!;
  expect(Array.from(statusRow.children).map(el => el.tagName)).toEqual(['SPAN', 'DIV']);
  expect(statusRow.querySelector('span')?.textContent).toBe('阅读状态');

  const seg = within(statusRow as HTMLElement).getByRole('radiogroup', { name: '阅读状态' });
  fireEvent.click(within(seg).getByRole('radio', { name: '只看已读' }));
  await waitFor(() => expect(cardNames()).toEqual(['Gamma.cbz']));
  expect(viewMenu.classList.contains('has-active-filter')).toBe(true);
  expect(viewMenu.querySelector('.view-options-filter-dot')).toBeTruthy();

  // Lower threshold in settings from 100% -> 85% -> Beta.cbz (85%) counts as read too
  fireEvent.click(screen.getByRole('button', { name: '设置' }));
  const thresholdSelect = await screen.findByRole('combobox', { name: '已读判定进度' });
  fireEvent.click(thresholdSelect);
  fireEvent.click(screen.getByRole('option', { name: '85%' }));
  fireEvent.keyDown(window, { key: 'Escape' });

  await waitFor(() => expect(cardNames()).toEqual(['Beta.cbz', 'Gamma.cbz']));

  fireEvent.click(within(seg).getByRole('radio', { name: '隐藏已读' }));
  await waitFor(() => expect(cardNames()).toEqual(['Alpha.cbz']));
});

it('android display options renders bare 3-segment buttons, filters comics, and settings exposes read threshold', async () => {
  document.documentElement.dataset.platform = 'android';
  setupComicsFixture();
  await seedProgress();

  render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);
  await waitFor(() => expect(document.querySelectorAll('.mobile-resource-card')).toHaveLength(3));

  const cardNames = () => Array.from(document.querySelectorAll<HTMLElement>('.mobile-resource-card')).map(c => c.getAttribute('aria-label'));

  const optionsBtn = screen.getByRole('button', { name: '显示选项' });
  fireEvent.click(optionsBtn);

  // Android Display Options combobox has no 随机排序
  fireEvent.click(screen.getByRole('combobox', { name: '资源库默认排序' }));
  expect(screen.queryByRole('option', { name: '随机排序' })).toBeNull();
  fireEvent.click(screen.getByRole('option', { name: '已读进度降序' }));
  await waitFor(() => expect(cardNames()).toEqual(['Gamma.cbz', 'Beta.cbz', 'Alpha.cbz']));

  // Only the 3-segment button row (no text label inside .mobile-read-status-row)
  const row = document.querySelector('.mobile-read-status-row')!;
  expect(row.children).toHaveLength(1);
  const seg = within(row as HTMLElement).getByRole('radiogroup', { name: '阅读状态' });
  fireEvent.click(within(seg).getByRole('radio', { name: '只看已读' }));
  await waitFor(() => expect(cardNames()).toEqual(['Gamma.cbz']));
  expect(optionsBtn.classList.contains('is-filter-active')).toBe(true);

  // Directory view keeps RandomBrowseToggle beside sort -> no is-without-random inset class
  const dirSortRow = document.querySelector('.mobile-sort-row')!;
  expect(dirSortRow.classList.contains('is-without-random')).toBe(false);
  expect(dirSortRow.querySelector('.random-browse-toggle')).toBeTruthy();

  // Switch to Recent view where RandomBrowseToggle is absent -> .mobile-sort-row gets is-without-random
  fireEvent.click(document.querySelector('.mobile-sheet-backdrop')!);
  await waitFor(() => expect(document.querySelector('.mobile-sheet-overlay')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: /^最近阅读/ }));
  fireEvent.click(screen.getByRole('button', { name: '显示选项' }));
  const recentSortRow = await waitFor(() => {
    const el = document.querySelector('.mobile-sort-row');
    expect(el?.classList.contains('is-without-random')).toBe(true);
    return el!;
  });
  expect(recentSortRow.querySelector('.random-browse-toggle')).toBeNull();

  cleanup();
  const app = await window.omicomic.getAppData();
  if (!app.ok) throw new Error('missing data');
  const onSaved = vi.fn();
  render(<MobileSettings settings={app.data.settings} onSaved={onSaved} onClose={vi.fn()} bookSettings={null} />);
  fireEvent.click(screen.getByRole('button', { name: /资源库/ }));
  fireEvent.click(screen.getByRole('combobox', { name: '已读判定进度' }));
  fireEvent.click(screen.getByRole('option', { name: '80%' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ readCompleteThreshold: 80 })));
});

it('aggregates nested sub-comics into outer folders for read status and average progress', () => {
  const folderA: 文件条目 = { id: 'fa', name: 'FolderA', path: '/comics/FolderA', type: 'folder', extension: '', modifiedAt: 1 };
  const folderB: 文件条目 = { id: 'fb', name: 'FolderB', path: '/comics/FolderB', type: 'folder', extension: '', modifiedAt: 2 };
  const folderC: 文件条目 = { id: 'fc', name: 'FolderC', path: '/comics/FolderC', type: 'folder', extension: '', modifiedAt: 3, containsImages: true };

  const catalog: 文件条目[] = [
    { id: 'fa_dir', name: 'FolderA', path: '/comics/FolderA', type: 'folder', extension: '', containsImages: false },
    { id: 'fa_sub', name: 'Season1', path: '/comics/FolderA/Season1', type: 'folder', extension: '', containsImages: false },
    { id: 'a1', name: '1.cbz', path: '/comics/FolderA/Season1/1.cbz', type: 'archive', extension: '.cbz' },
    { id: 'a2', name: '2.cbz', path: '/comics/FolderA/Season1/2.cbz', type: 'archive', extension: '.cbz' },
    { id: 'fb_dir', name: 'FolderB', path: '/comics/FolderB', type: 'folder', extension: '', containsImages: false },
    { id: 'b1', name: '1.cbz', path: '/comics/FolderB/1.cbz', type: 'archive', extension: '.cbz' },
    { id: 'b2', name: '2.cbz', path: '/comics/FolderB/2.cbz', type: 'archive', extension: '.cbz' },
    { id: 'fc_dir', name: 'FolderC', path: '/comics/FolderC', type: 'folder', extension: '', containsImages: true },
  ];

  const progressMap: Record<string, ReadingProgress> = {
    'archive:/comics/FolderA/Season1/1.cbz': { ...mkProgress('archive:/comics/FolderA/Season1/1.cbz', 100, true, true), sourcePath: '/comics/FolderA/Season1/1.cbz' },
    'archive:/comics/FolderA/Season1/2.cbz': { ...mkProgress('archive:/comics/FolderA/Season1/2.cbz', 100, true, true), sourcePath: '/comics/FolderA/Season1/2.cbz' },
    'archive:/comics/FolderB/1.cbz': { ...mkProgress('archive:/comics/FolderB/1.cbz', 85, false, true), sourcePath: '/comics/FolderB/1.cbz' },
    'folder:/comics/FolderC': { ...mkProgress('folder:/comics/FolderC', 90, false, true), sourceType: 'folder', sourcePath: '/comics/FolderC' },
  };

  const at100 = buildFolderReadingStats('/comics', [folderA, folderB, folderC], catalog, progressMap, 100);
  expect(at100.get('/comics/FolderA')).toEqual({ totalBooks: 2, readBooks: 2, averageProgress: 100, hasDescendantBooks: true });
  expect(at100.get('/comics/FolderB')).toEqual({ totalBooks: 2, readBooks: 0, averageProgress: 42.5, hasDescendantBooks: true });
  expect(at100.get('/comics/FolderC')).toEqual({ totalBooks: 1, readBooks: 0, averageProgress: 90, hasDescendantBooks: false });

  const at85 = buildFolderReadingStats('/comics', [folderA, folderB, folderC], catalog, progressMap, 85);
  expect(at85.get('/comics/FolderB')?.readBooks).toBe(1);
  expect(at85.get('/comics/FolderC')?.readBooks).toBe(1);
});

it('aggregates outer folder reading status and progress sorting in desktop directory view', async () => {
  installMock({ count: 0 });
  const api = window.omicomic;
  const origList = api.listDirectory.bind(api);
  api.listDirectory = async (path: string) => {
    if (path === '/comics') {
      return {
        ok: true,
        data: {
          path: '/comics',
          parentPath: null,
          items: [
            { id: 'fa', name: 'FolderA', path: '/comics/FolderA', type: 'folder', extension: '', size: 0, modifiedAt: 100 },
            { id: 'fb', name: 'FolderB', path: '/comics/FolderB', type: 'folder', extension: '', size: 0, modifiedAt: 200 },
            { id: 'fc', name: 'FolderC', path: '/comics/FolderC', type: 'folder', extension: '', size: 0, modifiedAt: 300 },
          ],
          total: 3,
        },
      };
    }
    return origList(path);
  };
  api.scanLibrary = async (path: string) => ({
    ok: true,
    data: {
      items: path === '/comics' ? [
        { id: 'fa', name: 'FolderA', path: '/comics/FolderA', type: 'folder', extension: '', containsImages: false },
        { id: 'a1', name: '1.cbz', path: '/comics/FolderA/1.cbz', type: 'archive', extension: '.cbz' },
        { id: 'a2', name: '2.cbz', path: '/comics/FolderA/2.cbz', type: 'archive', extension: '.cbz' },
        { id: 'fb', name: 'FolderB', path: '/comics/FolderB', type: 'folder', extension: '', containsImages: false },
        { id: 'b1', name: '1.cbz', path: '/comics/FolderB/1.cbz', type: 'archive', extension: '.cbz' },
        { id: 'b2', name: '2.cbz', path: '/comics/FolderB/2.cbz', type: 'archive', extension: '.cbz' },
        { id: 'fc', name: 'FolderC', path: '/comics/FolderC', type: 'folder', extension: '', containsImages: false },
        { id: 'c1', name: '1.cbz', path: '/comics/FolderC/1.cbz', type: 'archive', extension: '.cbz' },
      ] : [],
      directories: 3,
      skipped: 0,
      scannedAt: Date.now(),
      complete: true,
    },
  });

  const dataRes = await api.getAppData();
  if (!dataRes.ok) throw new Error('missing data');
  Object.assign(dataRes.data.readingProgress, {
    'archive:/comics/FolderA/1.cbz': { ...mkProgress('archive:/comics/FolderA/1.cbz', 100, true, true), sourcePath: '/comics/FolderA/1.cbz' },
    'archive:/comics/FolderA/2.cbz': { ...mkProgress('archive:/comics/FolderA/2.cbz', 100, true, true), sourcePath: '/comics/FolderA/2.cbz' },
    'archive:/comics/FolderB/1.cbz': { ...mkProgress('archive:/comics/FolderB/1.cbz', 100, true, true), sourcePath: '/comics/FolderB/1.cbz' },
  });

  render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);
  await waitFor(() => expect(document.querySelectorAll('.resource-card')).toHaveLength(3));
  const cardNames = () => Array.from(document.querySelectorAll<HTMLElement>('.resource-card')).map(c => (
    c.querySelector('.resource-details strong')?.textContent?.trim() ?? ''
  ));

  const sortCombo = screen.getByRole('combobox', { name: '排序方式' });
  fireEvent.click(sortCombo);
  fireEvent.click(screen.getByRole('option', { name: '已读进度降序' }));
  await waitFor(() => expect(cardNames()).toEqual(['FolderA', 'FolderB', 'FolderC']));

  fireEvent.click(sortCombo);
  fireEvent.click(screen.getByRole('option', { name: '已读进度升序' }));
  await waitFor(() => expect(cardNames()).toEqual(['FolderC', 'FolderB', 'FolderA']));

  fireEvent.click(sortCombo);
  fireEvent.click(screen.getByRole('option', { name: '名称升序' }));
  await waitFor(() => expect(cardNames()).toEqual(['FolderA', 'FolderB', 'FolderC']));

  const viewMenu = document.querySelector('details.view-options-menu')!;
  fireEvent.click(viewMenu.querySelector('summary')!);
  const seg = within(viewMenu.querySelector('.view-option-segment-row') as HTMLElement).getByRole('radiogroup', { name: '阅读状态' });

  fireEvent.click(within(seg).getByRole('radio', { name: '只看已读' }));
  await waitFor(() => expect(cardNames()).toEqual(['FolderA', 'FolderB']));

  fireEvent.click(within(seg).getByRole('radio', { name: '隐藏已读' }));
  await waitFor(() => expect(cardNames()).toEqual(['FolderB', 'FolderC']));
});

it('handles desktop selection clicks with jitter, rapid clicks, blank marquee release, and keeps empty select disabled', async () => {
  setupComicsFixture();
  render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);
  await waitFor(() => expect(document.querySelectorAll('.resource-card')).toHaveLength(3));

  const cardFor = (title: string) =>
    Array.from(document.querySelectorAll<HTMLElement>('.resource-card')).find(el => el.textContent?.includes(title))!;
  const scrollEl = document.querySelector('.resource-list-scroll') as HTMLElement;
  vi.spyOn(scrollEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 500));
  Object.defineProperty(scrollEl, 'clientWidth', { configurable: true, value: 500 });
  Object.defineProperty(scrollEl, 'clientHeight', { configurable: true, value: 500 });

  fireEvent.click(screen.getByRole('button', { name: '选择', exact: true }));
  fireEvent.click(cardFor('Alpha.cbz'));
  await waitFor(() => expect(cardFor('Alpha.cbz').classList.contains('is-selected')).toBe(true));

  // Small mouse jitter (2px) during a card click must not trigger marquee selection or toggle back off
  const beta = cardFor('Beta.cbz');
  fireEvent.mouseDown(beta, { button: 0, clientX: 50, clientY: 50 });
  fireEvent.mouseMove(scrollEl, { clientX: 52, clientY: 52 });
  expect(document.querySelector('.selection-marquee')).toBeNull();
  fireEvent.mouseUp(window, { clientX: 52, clientY: 52 });
  fireEvent.click(beta);
  await waitFor(() => {
    expect(cardFor('Alpha.cbz').classList.contains('is-selected')).toBe(true);
    expect(cardFor('Beta.cbz').classList.contains('is-selected')).toBe(true);
  });

  // Rapid detail=2 click in selection mode still toggles
  fireEvent.click(beta, { detail: 2 });
  await waitFor(() => expect(cardFor('Beta.cbz').classList.contains('is-selected')).toBe(false));

  // Dragging > 5px on blank space and releasing must not swallow the next card click
  fireEvent.mouseDown(scrollEl, { button: 0, clientX: 10, clientY: 10 });
  fireEvent.mouseMove(scrollEl, { clientX: 35, clientY: 35 });
  expect(document.querySelector('.selection-marquee')).toBeTruthy();
  fireEvent.mouseUp(window, { clientX: 35, clientY: 35 });
  await new Promise(resolve => window.setTimeout(resolve, 0));

  // After a blank marquee clears Alpha, clicking Gamma must still select Gamma cleanly
  fireEvent.click(cardFor('Gamma.cbz'));
  await waitFor(() => expect(cardFor('Gamma.cbz').classList.contains('is-selected')).toBe(true));

  // Exit selection mode and filter down to 0 cards -> Select button remains mounted as disabled
  fireEvent.click(screen.getAllByRole('button', { name: '退出选择', exact: true })[0]);
  const viewMenu = document.querySelector('details.view-options-menu')!;
  fireEvent.click(viewMenu.querySelector('summary')!);
  const seg = within(viewMenu.querySelector('.view-option-segment-row') as HTMLElement).getByRole('radiogroup', { name: '阅读状态' });
  fireEvent.click(within(seg).getByRole('radio', { name: '只看已读' }));
  await waitFor(() => expect(document.querySelectorAll('.resource-card')).toHaveLength(0));
  expect((screen.getByRole('button', { name: '选择', exact: true }) as HTMLButtonElement).disabled).toBe(true);
});
