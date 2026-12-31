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

async function openBookmarks() {
  installMock({ count: 0 });
  const api = window.omicomic;
  const result = await api.getAppData();
  if (!result.ok) throw new Error('missing data');
  const data = result.data;
  data.settings.sortMode = 'time-desc';
  data.bookmarks = [
    mark('ten', 'Book 10', 0),
    { ...mark('late', 'Book 2', 12), bookmarkTitle: 'AAA' },
    mark('other', 'Book 2', 5, 'b'),
    { ...mark('early', 'Book 2', 2), bookmarkTitle: 'ZZZ' },
  ].map((item, sortIndex) => ({ ...item, sortIndex }));
  api.getBookmarks = async () => ({ ok: true, data: data.bookmarks });
  api.getBookmarkPagePreview = async () => ({ ok: true, data: { dataUrl: 'data:,' } });
  api.reorderBookmarks = vi.fn(async (ids: string[]) => ({
    ok: true as const, data: ids.map((id, sortIndex) => ({
      ...data.bookmarks.find(item => item.id === id)!, sortIndex,
    })),
  }));
  render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);
  const nav = document.querySelector<HTMLElement>('.sidebar-primary-nav')!;
  fireEvent.click(await within(nav).findByRole('button', { name: /^书签.*4/ }));
  await waitFor(() => expect(cards()).toEqual(['ten', 'late', 'other', 'early']));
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
