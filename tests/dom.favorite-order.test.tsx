import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import LibraryPage from '../src/pages/LibraryPage';
import type { FavoriteItem, ReadingProgress } from '../src/types';
import { installMock } from './mock';
import { getNoticeSnapshot } from '../src/notifications';

afterEach(() => { delete document.documentElement.dataset.platform; });

const EXPECTED_OPTIONS = [
  '手动顺序',
  '名称升序',
  '名称降序',
  '修改时间升序',
  '修改时间降序',
  '类型升序',
  '类型降序',
  '已读进度升序',
  '已读进度降序',
];

function fav(
  title: string,
  sourceType: FavoriteItem['sourceType'],
  updatedAt: number,
  addedAt = updatedAt,
): FavoriteItem {
  const sourcePath = sourceType === 'folder' ? `/comics/${title}` : `/comics/${title}.cbz`;
  const resourceKey = `${sourceType}:${sourcePath}`;
  return { resourceKey, sourcePath, sourceType, title, addedAt, updatedAt, sortIndex: 0 };
}

function progressFor(item: FavoriteItem, percent: number): ReadingProgress {
  return {
    resourceKey: item.resourceKey,
    sourcePath: item.sourcePath,
    sourceType: item.sourceType,
    title: item.title,
    currentPageIndex: percent > 0 ? Math.max(1, Math.round(percent / 10)) : 0,
    totalPages: 10,
    percent,
    completed: percent >= 100,
    hasStartedReading: percent > 0,
    firstReadAt: 1,
    updatedAt: 1,
  };
}

const cards = () => Array.from(document.querySelectorAll<HTMLElement>('[data-selection-key]'),
  card => card.dataset.selectionKey);

async function openFavorites() {
  installMock({ count: 0 });
  const api = window.omicomic;
  const result = await api.getAppData();
  if (!result.ok) throw new Error('missing data');
  const data = result.data;
  data.settings.sortMode = 'time-desc';
  const items: FavoriteItem[] = [
    fav('Book 10', 'pdf', 200),
    fav('Book 2', 'folder', 300),
    fav('Alpha', 'archive', 100),
    fav('Zeta', 'image', 400),
  ].map((item, sortIndex) => ({ ...item, sortIndex }));
  data.favorites = items;
  data.readingProgress = {
    [items[0].resourceKey]: progressFor(items[0], 50),
    [items[1].resourceKey]: progressFor(items[1], 100),
    [items[2].resourceKey]: progressFor(items[2], 20),
    [items[3].resourceKey]: progressFor(items[3], 0),
  };
  api.getFavorites = async () => ({ ok: true, data: data.favorites });
  api.reorderFavorites = vi.fn(async (keys: string[]) => ({
    ok: true as const,
    data: keys.map((key, sortIndex) => ({
      ...data.favorites.find(item => item.resourceKey === key)!,
      sortIndex,
    })),
  }));
  render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);
  const nav = document.querySelector<HTMLElement>('.sidebar-primary-nav')!;
  fireEvent.click(await within(nav).findByRole('button', { name: new RegExp(`^收藏.*${items.length}`) }));
  await waitFor(() => expect(cards()).toEqual(items.map(item => item.resourceKey)));
  return { data, items };
}

function sortBy(label: string) {
  const controls = document.querySelector<HTMLElement>('.mobile-sort-row') ?? document.body;
  fireEvent.click(within(controls).getByRole('combobox', { name: '排序方式' }));
  fireEvent.click(screen.getByRole('option', { name: label }));
}

it.each(['desktop', 'android'])('exposes all favorite sort options and keeps manual/library order intact (%s)', async platform => {
  if (platform === 'android') document.documentElement.dataset.platform = 'android';
  const { data, items } = await openFavorites();
  const [ten, two, alpha, zeta] = items.map(item => item.resourceKey);
  if (platform === 'android') fireEvent.click(screen.getByRole('button', { name: '显示选项' }));

  const controls = document.querySelector<HTMLElement>('.mobile-sort-row') ?? document.body;
  fireEvent.click(within(controls).getByRole('combobox', { name: '排序方式' }));
  expect(within(screen.getByRole('listbox')).getAllByRole('option').map(el => el.querySelector('span:first-child')?.textContent?.trim()))
    .toEqual(EXPECTED_OPTIONS);
  fireEvent.click(screen.getByRole('option', { name: '名称升序' }));
  expect(cards()).toEqual([alpha, two, ten, zeta]);

  sortBy('名称降序');
  expect(cards()).toEqual([zeta, ten, two, alpha]);
  sortBy('修改时间升序');
  expect(cards()).toEqual([alpha, ten, two, zeta]);
  sortBy('修改时间降序');
  expect(cards()).toEqual([zeta, two, ten, alpha]);
  sortBy('类型升序');
  expect(cards()).toEqual([two, zeta, alpha, ten]);
  sortBy('类型降序');
  expect(cards()).toEqual([ten, alpha, zeta, two]);
  sortBy('已读进度升序');
  expect(cards()).toEqual([zeta, alpha, ten, two]);
  sortBy('已读进度降序');
  expect(cards()).toEqual([two, ten, alpha, zeta]);
  sortBy('手动顺序');
  expect(cards()).toEqual([ten, two, alpha, zeta]);

  expect(data.settings.sortMode).toBe('time-desc');
  expect(window.omicomic.reorderFavorites).not.toHaveBeenCalled();
});

it('pins from a sorted favorite view using visible order and switches back to manual order', async () => {
  const { items } = await openFavorites();
  const [ten, two, alpha, zeta] = items.map(item => item.resourceKey);
  sortBy('已读进度降序');
  expect(cards()).toEqual([two, ten, alpha, zeta]);

  fireEvent.contextMenu(document.querySelector(`[data-card-drag-key="${alpha}"]`)!);
  fireEvent.click(screen.getByRole('menuitem', { name: '置顶' }));
  await waitFor(() => expect(cards()).toEqual([alpha, two, ten, zeta]));
  expect(screen.getByRole('combobox', { name: '排序方式' }).textContent).toContain('手动顺序');
});

it.each(['error-result', 'rejected'])('preserves favorite sort view and manual list when pinning fails (%s)', async mode => {
  const { items } = await openFavorites();
  const [ten, two, alpha, zeta] = items.map(item => item.resourceKey);
  sortBy('名称升序');
  expect(cards()).toEqual([alpha, two, ten, zeta]);
  if (mode === 'error-result') {
    vi.mocked(window.omicomic.reorderFavorites).mockResolvedValueOnce({
      ok: false, error: { code: 'SAVE_FAILED', message: 'save failed' },
    });
  } else {
    vi.mocked(window.omicomic.reorderFavorites).mockRejectedValueOnce(new Error('ipc rejected'));
  }

  fireEvent.contextMenu(document.querySelector(`[data-card-drag-key="${zeta}"]`)!);
  fireEvent.click(screen.getByRole('menuitem', { name: '置顶' }));
  await waitFor(() => expect(getNoticeSnapshot().some(item => item.kind === 'error')).toBe(true));
  expect(cards()).toEqual([alpha, two, ten, zeta]);
  sortBy('手动顺序');
  expect(cards()).toEqual([ten, two, alpha, zeta]);
});
