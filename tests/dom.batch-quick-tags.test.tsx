import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import QuickTagsDrawer from '../src/components/QuickTagsDrawer';
import LibraryPage from '../src/pages/LibraryPage';
import { installMock } from './mock';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.platform;
  vi.restoreAllMocks();
});

function setupLibraryFixture() {
  installMock({ count: 0 });
  const api = window.omicomic;
  const origList = api.listDirectory.bind(api);
  const origThumb = api.getThumbnail.bind(api);

  api.listDirectory = async (path: string) => {
    if (path === '/comics') {
      return {
        ok: true,
        data: {
          path: '/comics',
          parentPath: null,
          items: [
            { id: 'c1', name: 'Comic A', path: '/comics/Comic A', type: 'folder', extension: '', size: 0, modifiedAt: 100 },
            { id: 'c2', name: 'Comic B.cbz', path: '/comics/Comic B.cbz', type: 'archive', extension: '.cbz', size: 1200, modifiedAt: 101 },
            { id: 'f1', name: 'Collection Folder', path: '/comics/Collection Folder', type: 'folder', extension: '', size: 0, modifiedAt: 102 },
          ],
          total: 3,
        },
      };
    }
    if (path === '/comics/Collection Folder') {
      return {
        ok: true,
        data: {
          path: '/comics/Collection Folder',
          parentPath: '/comics',
          items: [
            { id: 'n1', name: 'Nested Book', path: '/comics/Collection Folder/Nested Book', type: 'folder', extension: '', size: 0, modifiedAt: 103 },
          ],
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
          url: 'data:image/png;base64,AAAA',
          itemCount: 2,
          childFolderCount: 1,
          folderSummary: { folders: 1, books: 1, images: 0, unsupported: 0 },
        },
      };
    }
    if (input.path === '/comics/Comic A') {
      return { ok: true, data: { url: 'data:image/png;base64,BBBB', itemCount: 0, childFolderCount: 0 } };
    }
    return origThumb(input);
  };
}

it('QuickTagsDrawer disables remove actions in multi-book batch mode and isolates overlay close', async () => {
  const onAddTags = vi.fn(async () => true);
  const onSave = vi.fn(async () => true);
  const onClose = vi.fn();
  const parentClick = vi.fn();

  render(
    <div onMouseDown={parentClick} onClick={parentClick}>
      <QuickTagsDrawer
        tags={['Common']}
        allTags={['Common', 'Action', 'SciFi']}
        mobile={false}
        disableRemove
        batchCount={3}
        onAddTags={onAddTags}
        onSave={onSave}
        onClose={onClose}
      />
    </div>,
  );

  const dialog = screen.getByRole('dialog', { name: '快速标签', exact: true });
  expect(screen.getByRole('heading', { name: '快速标签', exact: true })).toBeTruthy();
  expect(within(dialog).queryByText(/已选 \d+ 本/)).toBeNull();

  const commonChip = within(dialog).getByRole('button', { name: 'Common' }) as HTMLButtonElement;
  const removeBtn = within(dialog).getByRole('button', { name: '移出' }) as HTMLButtonElement;
  expect(commonChip.disabled).toBe(true);
  expect(removeBtn.disabled).toBe(true);

  fireEvent.click(commonChip);
  fireEvent.click(removeBtn);
  expect(onSave).not.toHaveBeenCalled();

  fireEvent.click(within(dialog).getByRole('button', { name: 'Action' }));
  fireEvent.click(within(dialog).getByRole('button', { name: /加入/ }));
  await waitFor(() => expect(onAddTags).toHaveBeenCalledWith(['Action']));
  expect(onSave).not.toHaveBeenCalled();

  parentClick.mockClear();
  const overlay = document.querySelector('.quick-tags-overlay')!;
  fireEvent.mouseDown(overlay);
  expect(onClose).toHaveBeenCalledOnce();
  expect(parentClick).not.toHaveBeenCalled();
});

it('desktop right-click allows comic quick tags, excludes collection folders, and keeps multi-select on close', async () => {
  setupLibraryFixture();
  await window.omicomic.updateResourceMeta({
    resourceKey: 'folder:/comics/Comic A',
    sourcePath: '/comics/Comic A',
    sourceType: 'folder',
    title: 'Comic A',
    note: 'Keep me',
    tags: ['OriginalTag'],
  });
  await window.omicomic.updateResourceMeta({
    resourceKey: 'archive:/comics/Comic B.cbz',
    sourcePath: '/comics/Comic B.cbz',
    sourceType: 'archive',
    title: 'Comic B.cbz',
    tags: ['ExtraTag'],
  });

  render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);
  await waitFor(() => expect(document.querySelectorAll('.resource-card')).toHaveLength(3));

  const cardByTitle = (title: string) =>
    Array.from(document.querySelectorAll<HTMLElement>('.resource-card')).find(card => card.textContent?.includes(title))!;

  // Wait for Collection Folder's thumbnail metadata so folder classification is active
  await waitFor(() => expect(cardByTitle('Collection Folder').textContent).toMatch(/1|2/));

  // Folder right-click must NOT show 快速标签
  fireEvent.contextMenu(cardByTitle('Collection Folder'));
  const folderMenu = await screen.findByRole('menu');
  expect(within(folderMenu).queryByRole('menuitem', { name: '快速标签' })).toBeNull();
  fireEvent.keyDown(window, { key: 'Escape' });

  // Enter multi-select via toolbar 选择 button
  fireEvent.click(screen.getByRole('button', { name: '选择', exact: true }));
  fireEvent.click(within(cardByTitle('Comic A')).getByRole('checkbox'));
  fireEvent.click(within(cardByTitle('Comic B.cbz')).getByRole('checkbox'));

  const selectedCount = () => document.querySelectorAll('.resource-card .selection-check input:checked').length;
  expect(selectedCount()).toBe(2);

  // Right-click selected comic opens context menu with 快速标签
  fireEvent.contextMenu(cardByTitle('Comic A'));
  const comicMenu = await screen.findByRole('menu');
  const quickTagItem = within(comicMenu).getByRole('menuitem', { name: '快速标签' });
  fireEvent.click(quickTagItem);

  const drawer = await screen.findByRole('dialog', { name: '快速标签', exact: true });
  expect(within(drawer).queryByText(/已选 \d+ 本/)).toBeNull();
  expect((within(drawer).getByRole('button', { name: '移出' }) as HTMLButtonElement).disabled).toBe(true);

  const batchSpy = vi.spyOn(window.omicomic, 'batchAddResourceTags');
  fireEvent.click(within(drawer).getByRole('button', { name: 'ExtraTag' }));
  fireEvent.click(within(drawer).getByRole('button', { name: /加入/ }));
  await waitFor(() => expect(batchSpy).toHaveBeenCalledOnce());

  // Click blank overlay to close drawer WITHOUT clearing multi-select
  fireEvent.mouseDown(document.querySelector('.quick-tags-overlay')!);
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '快速标签', exact: true })).toBeNull());
  expect(selectedCount()).toBe(2);

  // Verify Comic A kept its note and gained ExtraTag
  const data = await window.omicomic.getAppData();
  if (!data.ok) throw new Error('missing app data');
  expect(data.data.resourceMeta['folder:/comics/Comic A'].note).toBe('Keep me');
  expect(data.data.resourceMeta['folder:/comics/Comic A'].tags).toEqual(['OriginalTag', 'ExtraTag']);
});

it('android mobile long-press / multi-select shows floating quick tag button with SVG icon and preserves selection on close', async () => {
  document.documentElement.dataset.platform = 'android';
  setupLibraryFixture();
  await window.omicomic.updateResourceMeta({
    resourceKey: 'folder:/comics/Comic A',
    sourcePath: '/comics/Comic A',
    sourceType: 'folder',
    title: 'Comic A',
    tags: ['TagOne'],
  });
  await window.omicomic.updateResourceMeta({
    resourceKey: 'archive:/comics/Comic B.cbz',
    sourcePath: '/comics/Comic B.cbz',
    sourceType: 'archive',
    title: 'Comic B.cbz',
    tags: ['TagTwo'],
  });

  render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);
  await waitFor(() => expect(document.querySelectorAll('.mobile-resource-card')).toHaveLength(3));

  const cardByTitle = (title: string) =>
    Array.from(document.querySelectorAll<HTMLElement>('.mobile-resource-card')).find(card => card.textContent?.includes(title))!;

  await waitFor(() => expect(cardByTitle('Collection Folder').textContent).toMatch(/1|2|项/));

  // Long press (contextMenu triggers onHold in MobileResourceCard) on Comic A
  fireEvent.contextMenu(cardByTitle('Comic A'));
  const floatingNav = await waitFor(() => {
    const el = document.querySelector('.mobile-floating-actions');
    if (!el) throw new Error('missing floating actions');
    return el as HTMLElement;
  });

  const quickTagBtn = within(floatingNav).getByRole('button', { name: '快速标签' });
  expect(quickTagBtn.querySelector('svg path')).toBeTruthy();
  const selectRow = floatingNav.lastElementChild as HTMLElement;
  expect(selectRow.classList.contains('mobile-floating-select-row')).toBe(true);
  expect(within(selectRow).getByRole('button', { name: '全选' })).toBeTruthy();
  expect(selectRow.children[0].classList.contains('mobile-selection-count')).toBe(true);
  expect(selectRow.children[1].classList.contains('mobile-floating-dot')).toBe(true);
  expect(within(selectRow).getByRole('status', { name: '已选 1 项' }).textContent).toBe('已选 1 项');

  // Select second comic -> count reaches 2
  fireEvent.click(cardByTitle('Comic B.cbz'));
  await waitFor(() => expect(document.querySelectorAll('.mobile-resource-card.is-selected')).toHaveLength(2));
  expect(within(floatingNav).getByRole('status', { name: '已选 2 项' }).textContent).toBe('已选 2 项');

  // Click 全选 -> 取消全选 to test count reaching 3 then hiding at 0
  fireEvent.click(within(selectRow).getByRole('button', { name: '全选' }));
  await waitFor(() => expect(document.querySelectorAll('.mobile-resource-card.is-selected')).toHaveLength(3));
  expect(within(floatingNav).getByRole('status', { name: '已选 3 项' }).textContent).toBe('已选 3 项');

  fireEvent.click(within(floatingNav).getByRole('button', { name: '取消全选' }));
  await waitFor(() => expect(document.querySelectorAll('.mobile-resource-card.is-selected')).toHaveLength(0));
  expect(document.querySelector('.mobile-floating-actions .mobile-selection-count')).toBeNull();
  expect(document.querySelector('.mobile-floating-actions .mobile-floating-dot')).toBeNull();
  expect((floatingNav.lastElementChild as HTMLElement).textContent).toContain('全选');

  // Consume contextmenu suppress click on Comic A, then select Comic A + Comic B.cbz -> count returns to 2
  fireEvent.click(cardByTitle('Comic A'));
  fireEvent.click(cardByTitle('Comic A'));
  fireEvent.click(cardByTitle('Comic B.cbz'));
  await waitFor(() => expect(document.querySelectorAll('.mobile-resource-card.is-selected')).toHaveLength(2));
  expect(within(floatingNav).getByRole('status', { name: '已选 2 项' }).textContent).toBe('已选 2 项');

  fireEvent.click(within(document.querySelector('.mobile-floating-actions') as HTMLElement).getByRole('button', { name: '快速标签' }));
  const drawer = await screen.findByRole('dialog', { name: '快速标签', exact: true });
  expect(within(drawer).queryByText(/已选 \d+ 本/)).toBeNull();
  expect((within(drawer).getByRole('button', { name: '移出' }) as HTMLButtonElement).disabled).toBe(true);

  fireEvent.click(within(drawer).getByRole('button', { name: 'TagTwo' }));
  fireEvent.click(within(drawer).getByRole('button', { name: /加入/ }));
  await waitFor(async () => {
    const res = await window.omicomic.getAppData();
    expect(res.ok && res.data.resourceMeta['folder:/comics/Comic A']?.tags.includes('TagTwo')).toBe(true);
  });

  // Tap blank backdrop on MobileSheet to dismiss without clearing selection
  await act(async () => {
    fireEvent.click(document.querySelector('.mobile-sheet-overlay')!);
    await Promise.resolve();
  });
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '快速标签', exact: true })).toBeNull());
  expect(document.querySelectorAll('.mobile-resource-card.is-selected')).toHaveLength(2);
  expect(document.querySelector('.mobile-floating-actions')).toBeTruthy();
});
