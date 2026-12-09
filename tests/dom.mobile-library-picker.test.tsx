import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import LibraryPage from '../src/pages/LibraryPage';
import { installMock } from './mock';

afterEach(() => { delete document.documentElement.dataset.platform; });

it('keeps the mobile library drawer visible while folder and file pickers open and return', async () => {
  installMock({ count: 0 });
  document.documentElement.dataset.platform = 'android';
  const resolvers: Array<() => void> = [];
  const pending = () => new Promise<any>(resolve => { resolvers.push(() => resolve({ ok: true, data: null })); });
  const selectFolder = vi.fn(pending);
  window.omicomic.selectFolder = selectFolder;
  const chooseExternalFiles = vi.fn(pending);
  window.omicomic.chooseExternalFiles = chooseExternalFiles;
  render(<LibraryPage isActive refreshToken={0} onHome={() => {}} onOpenReader={() => {}} />);
  await waitFor(() => expect(document.querySelector('.is-mobile-library')).not.toBeNull());
  fireEvent.click(screen.getByRole('button', { name: '资源库目录', exact: true }));
  const drawer = screen.getByRole('dialog', { name: '资源库', exact: true });
  for (const [label, api] of [['添加目录', selectFolder], ['打开文件', chooseExternalFiles]] as const) {
    fireEvent.click(within(drawer).getByRole('button', { name: label, exact: true }));
    expect(api).toHaveBeenCalledOnce();
    expect(screen.getByRole('dialog', { name: '资源库', exact: true })).toBe(drawer);
    await act(async () => { resolvers.shift()!(); });
    expect(screen.getByRole('dialog', { name: '资源库', exact: true })).toBe(drawer);
  }
});
