import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import LibraryPage from '../src/pages/LibraryPage';
import type { BookmarkItem } from '../src/types';
import { installMock } from './mock';
import { getNoticeSnapshot } from '../src/notifications';

afterEach(() => { delete document.documentElement.dataset.platform; });

function mark(id: string, title: string, pageIndex: number, folder = 'a'): BookmarkItem {
  const sourcePath = `/comics/${folder}/${title}`;
  return {
    id, title, sourcePath, resourceKey: `folder:${sourcePath}`, sourceType: 'folder',
    pageIndex, totalPages: 20, createdAt: 1, updatedAt: 1, sortIndex: 0,
  };
}

const cards = () => Array.from(document.querySelectorAll<HTMLElement>('[data-bookmark-card-id]'),
  card => card.dataset.bookmarkCardId);

async function openBookmarks(customBookmarks?: BookmarkItem[]) {
  installMock({ count: 0 });
  const api = window.omicomic;
  const result = await api.getAppData();
  if (!result.ok) throw new Error('missing data');
  const data = result.data;
  data.settings.sortMode = 'time-desc';
  data.bookmarks = (customBookmarks ?? [
    mark('ten', 'Book 10', 0),
    { ...mark('late', 'Book 2', 12), bookmarkTitle: 'AAA' },
    mark('other', 'Book 2', 5, 'b'),
    { ...mark('early', 'Book 2', 2), bookmarkTitle: 'ZZZ' },
  ]).map((item, sortIndex) => ({ ...item, sortIndex }));
  api.getBookmarks = async () => ({ ok: true, data: data.bookmarks });
  api.getBookmarkPagePreview = async () => ({ ok: true, data: { dataUrl: 'data:,' } });
  api.reorderBookmarks = vi.fn(async (ids: string[]) => ({
    ok: true as const, data: ids.map((id, sortIndex) => ({
      ...data.bookmarks.find(item => item.id === id)!, sortIndex,
    })),
  }));
  render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);
  const nav = document.querySelector<HTMLElement>('.sidebar-primary-nav')!;
  fireEvent.click(await within(nav).findByRole('button', { name: new RegExp(`^书签.*${data.bookmarks.length}`) }));
  await waitFor(() => expect(cards()).toEqual(data.bookmarks.map(item => item.id)));
  return data;
}

function sortBy(label: string) {
  const controls = document.querySelector<HTMLElement>('.mobile-sort-row') ?? document.body;
  fireEvent.click(within(controls).getByRole('combobox', { name: '排序方式' }));
  fireEvent.click(screen.getByRole('option', { name: label }));
}

it.each(['desktop', 'android'])('sorts by work and page without overwriting manual or library order (%s)', async platform => {
  if (platform === 'android') document.documentElement.dataset.platform = 'android';
  const data = await openBookmarks();
  if (platform === 'android') fireEvent.click(screen.getByRole('button', { name: '显示选项' }));
  sortBy('作品与页码');
  expect(cards()).toEqual(['early', 'late', 'other', 'ten']);
  sortBy('手动顺序');
  expect(cards()).toEqual(['ten', 'late', 'other', 'early']);
  expect(data.settings.sortMode).toBe('time-desc');
  expect(window.omicomic.reorderBookmarks).not.toHaveBeenCalled();
});

it('keeps work order when a bookmark search is applied or cleared', async () => {
  await openBookmarks();
  sortBy('作品与页码');
  const search = screen.getByRole('textbox', { name: '搜索书签' });
  fireEvent.change(search, { target: { value: 'Book 2' } });
  expect(cards()).toEqual(['early', 'late', 'other']);
  fireEvent.change(search, { target: { value: '' } });
  expect(cards()).toEqual(['early', 'late', 'other', 'ten']);
});

it('returns to manual order after pinning a bookmark in work order', async () => {
  await openBookmarks();
  sortBy('作品与页码');
  fireEvent.contextMenu(document.querySelector('[data-bookmark-card-id="other"]')!);
  fireEvent.click(screen.getByRole('menuitem', { name: '置顶' }));
  await waitFor(() => expect(cards()).toEqual(['other', 'early', 'late', 'ten']));
  expect(screen.getByRole('combobox', { name: '排序方式' }).textContent).toContain('手动顺序');
});

it('selects work order with the keyboard and restores focus to the combobox', async () => {
  await openBookmarks();
  const select = screen.getByRole('combobox', { name: '排序方式' });
  select.focus();
  fireEvent.keyDown(select, { key: 'Enter' });
  fireEvent.keyDown(select, { key: 'ArrowDown' });
  const option = screen.getByRole('option', { name: '作品与页码' });
  expect(select.getAttribute('aria-activedescendant')).toBe(option.id);
  fireEvent.keyDown(select, { key: 'Enter' });
  expect(select.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(select);
  expect(cards()).toEqual(['early', 'late', 'other', 'ten']);
});

it('preserves work order and the saved manual list when pinning fails', async () => {
  await openBookmarks();
  sortBy('作品与页码');
  vi.mocked(window.omicomic.reorderBookmarks).mockResolvedValueOnce({
    ok: false, error: { code: 'SAVE_FAILED', message: 'save failed' },
  });
  fireEvent.contextMenu(document.querySelector('[data-bookmark-card-id="other"]')!);
  fireEvent.click(screen.getByRole('menuitem', { name: '置顶' }));
  await waitFor(() => expect(getNoticeSnapshot().map(item => item.kind)).toEqual(['error']));
  expect(cards()).toEqual(['early', 'late', 'other', 'ten']);
  sortBy('手动顺序');
  expect(cards()).toEqual(['ten', 'late', 'other', 'early']);
});

it('shows an error notice and preserves state when reorderBookmarks rejects', async () => {
  await openBookmarks();
  sortBy('作品与页码');
  vi.mocked(window.omicomic.reorderBookmarks).mockRejectedValueOnce(new Error('ipc rejected'));
  fireEvent.contextMenu(document.querySelector('[data-bookmark-card-id="other"]')!);
  fireEvent.click(screen.getByRole('menuitem', { name: '置顶' }));
  await waitFor(() => expect(getNoticeSnapshot().some(item => item.kind === 'error' && item.text === '保存失败，请重试。')).toBe(true));
  expect(cards()).toEqual(['early', 'late', 'other', 'ten']);
  sortBy('手动顺序');
  expect(cards()).toEqual(['ten', 'late', 'other', 'early']);
});

it('preserves relative order for same-page ties and handles non-finite pageIndex safely', async () => {
  await openBookmarks([
    mark('tie-first', 'Book 2', 4),
    mark('tie-second', 'Book 2', 4),
    mark('bad-page', 'Book 2', Number.NaN),
    mark('page-one', 'Book 2', 1),
  ]);
  sortBy('作品与页码');
  expect(cards()).toEqual(['bad-page', 'page-one', 'tie-first', 'tie-second']);
});

it('supports name-desc and modified-time bookmark sorts and pins using the visible order', async () => {
  const data = await openBookmarks([
    { ...mark('m1', 'Alpha', 1), bookmarkTitle: 'Middle', updatedAt: 200, createdAt: 10 },
    { ...mark('m2', 'Zeta', 2), bookmarkTitle: 'First', updatedAt: 300, createdAt: 20 },
    { ...mark('m3', 'Beta', 3), bookmarkTitle: 'Last', updatedAt: 100, createdAt: 30 },
  ]);
  const select = screen.getByRole('combobox', { name: '排序方式' });
  fireEvent.click(select);
  expect(within(screen.getByRole('listbox')).getAllByRole('option').map(el => el.querySelector('span:first-child')?.textContent?.trim()))
    .toEqual(['手动顺序', '作品与页码', '名称降序', '修改时间升序', '修改时间降序']);
  fireEvent.click(screen.getByRole('option', { name: '名称降序' }));
  expect(cards()).toEqual(['m1', 'm3', 'm2']);

  sortBy('修改时间升序');
  expect(cards()).toEqual(['m3', 'm1', 'm2']);

  sortBy('修改时间降序');
  expect(cards()).toEqual(['m2', 'm1', 'm3']);

  sortBy('名称降序');
  fireEvent.contextMenu(document.querySelector('[data-bookmark-card-id="m2"]')!);
  fireEvent.click(screen.getByRole('menuitem', { name: '置顶' }));
  await waitFor(() => expect(cards()).toEqual(['m2', 'm1', 'm3']));
  expect(select.textContent).toContain('手动顺序');
  expect(data.settings.sortMode).toBe('time-desc');
});
