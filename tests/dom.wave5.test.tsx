import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import LibraryPage from '../src/pages/LibraryPage';
import MobileSettings from '../src/components/MobileSettings';
import ReaderPage from '../src/pages/ReaderPage';
import { installMock } from './mock';

function setPointerCaptureMocks(el: HTMLElement) {
  el.setPointerCapture = vi.fn();
  el.releasePointerCapture = vi.fn();
  el.hasPointerCapture = vi.fn(() => true);
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 36));
}

it('desktop settings disables click-hide toggle when drag previews are off and syncs default false', async () => {
  installMock({ count: 10 });
  render(<LibraryPage isActive onHome={vi.fn()} onOpenReader={vi.fn()} refreshToken={0} />);
  fireEvent.click(await screen.findByRole('button', { name: '设置' }));
  fireEvent.click(screen.getByRole('tab', { name: /漫画阅读设置/ }));
  const previewToggle = screen.getByLabelText('拖动进度时显示页面预览') as HTMLInputElement;
  const clickHideToggle = screen.getByLabelText('点击进度条时不显示页面预览') as HTMLInputElement;
  expect(previewToggle.checked).toBe(true);
  expect(clickHideToggle.checked).toBe(false);
  expect(clickHideToggle.disabled).toBe(false);
  fireEvent.click(clickHideToggle);
  await waitFor(() => expect(clickHideToggle.checked).toBe(true));
  fireEvent.click(previewToggle);
  await waitFor(() => expect(clickHideToggle.disabled).toBe(true));
  fireEvent.click(previewToggle);
  await waitFor(() => expect(clickHideToggle.disabled).toBe(false));
});

it('mobile settings book category disables click-hide toggle when mobile previews are off', async () => {
  installMock({ count: 10 });
  const app = await window.omicomic.getAppData();
  if (!app.ok) throw Error('missing data');
  const onSaved = vi.fn();
  render(<MobileSettings settings={{ ...app.data.settings, mobileReaderPreviews: true, mobileHidePreviewOnRailClick: false }} onSaved={onSaved} onClose={vi.fn()} bookSettings={null} />);
  fireEvent.click(screen.getByRole('button', { name: /漫画阅读设置/ }));
  const previewToggle = screen.getByLabelText('拖动进度时显示页面预览') as HTMLInputElement;
  const clickHideToggle = screen.getByLabelText('点击进度条时不显示页面预览') as HTMLInputElement;
  expect(previewToggle.checked).toBe(true);
  expect(clickHideToggle.checked).toBe(false);
  expect(clickHideToggle.disabled).toBe(false);
  fireEvent.click(previewToggle);
  await waitFor(() => expect(clickHideToggle.disabled).toBe(true));
});

function dispatchPointer(el: HTMLElement, type: string, clientX: number, pointerId: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  el.dispatchEvent(event);
}

it('clicking the progress bar skips preview when desktopHidePreviewOnRailClick is enabled while dragging still shows it', async () => {
  installMock({ count: 12 });
  await window.omicomic.updateSettings({ desktopReaderPreviews: true, desktopHidePreviewOnRailClick: true });
  const pages = await window.omicomic.getResourcePages({ path: '/comics/Book', type: 'folder' });
  if (!pages.ok) throw Error('missing pages');
  render(<ReaderPage resource={pages.data} initialPageIndex={0} isActive onBack={vi.fn()} />);
  const rail = await screen.findByRole('slider', { name: '阅读进度' });
  setPointerCaptureMocks(rail);
  // Pure click (<= 3px movement) should jump without opening previews.
  dispatchPointer(rail, 'pointerdown', 100, 1);
  dispatchPointer(rail, 'pointerup', 101, 1);
  expect(document.querySelector('.mobile-reader-previews')).toBeNull();
  // Dragging (> 3px movement) should still open previews.
  dispatchPointer(rail, 'pointerdown', 80, 2);
  dispatchPointer(rail, 'pointermove', 120, 2);
  await waitFor(() => expect(document.querySelector('.mobile-reader-previews')).toBeTruthy());
  dispatchPointer(rail, 'pointerup', 120, 2);
  // Clicking again closes the previously opened preview bar.
  dispatchPointer(rail, 'pointerdown', 40, 3);
  dispatchPointer(rail, 'pointerup', 40, 3);
  await waitFor(() => expect(document.querySelector('.mobile-reader-previews')).toBeNull());
});
