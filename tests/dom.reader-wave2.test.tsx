import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import LibraryPage from '../src/pages/LibraryPage';
import ReaderPage from '../src/pages/ReaderPage';
import { installMock } from './mock';

const originalDecode = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'decode');
beforeEach(() => {
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {configurable:true,value:vi.fn(async()=>{})});
  installMock({ count: 101 });
  const style = document.createElement('style');
  style.id = 'reader-test-size';
  style.textContent = '.reader-stage { padding: 0px; }';
  document.head.appendChild(style);
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(800);
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(1200);
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 900));
  vi.spyOn(HTMLElement.prototype, 'scrollTo').mockImplementation(function(this: HTMLElement, options: any) {
    this.scrollLeft = options.left;
  });
});
afterEach(() => {
  document.getElementById('reader-test-size')?.remove();
  delete document.documentElement.dataset.platform;
  if (originalDecode) Object.defineProperty(HTMLImageElement.prototype,'decode',originalDecode);
  else Reflect.deleteProperty(HTMLImageElement.prototype,'decode');
});

async function open(settings = {}) {
  await window.omicomic.updateSettings(settings);
  const result = await window.omicomic.getResourcePages({path:'/comics/Book',type:'folder'});
  if (!result.ok) throw Error('Missing book');
  const onBack = vi.fn();
  const reader = render(<ReaderPage resource={result.data} initialPageIndex={0} isActive onBack={onBack}
    onSwitchResource={vi.fn()} onProgressSaved={vi.fn()} onBookmarksChanged={vi.fn()}/>);
  await waitFor(() => expect(document.querySelector('.reader-page-spread img')).toBeTruthy());
  const rail = screen.getByRole('slider', {name:'阅读进度'});
  return { reader, rail, onBack };
}

function mouse(el: HTMLElement, type: string, x: number) {
  Object.assign(el, {setPointerCapture: vi.fn(), hasPointerCapture: () => false});
  fireEvent(el, Object.assign(new MouseEvent(type, {bubbles:true, cancelable:true, clientX:x, clientY:450}),
    {pointerId:1,pointerType:'mouse',isPrimary:true}));
}

it('seeks with desktop progress, click, drag and wheel, and consumes Escape and outside dismissal', async () => {
  const {reader,rail,onBack} = await open();
  const strip = () => document.querySelector<HTMLElement>('.mobile-reader-filmstrip')!;
  const current = () => Number(rail.getAttribute('aria-valuenow'));
  expect((window as any).__previewCalls).toBe(0);
  mouse(rail,'pointerdown',150);
  expect(strip()).toBeTruthy();
  expect(document.querySelector('.reader-progress-label')).toBeNull();
  mouse(rail,'pointermove',300); mouse(rail,'pointerup',300);
  await waitFor(() => expect(current()).toBe(51));
  await waitFor(() => expect(rail.classList.contains('is-dragging')).toBe(false));
  expect(strip().querySelectorAll('button').length).toBeLessThan(12);
  fireEvent.click(screen.getByRole('button',{name:/第 52 页：/}));
  await waitFor(() => expect(current()).toBe(52));
  expect(fireEvent.wheel(strip(),{deltaY:120, cancelable:true})).toBe(false);
  expect(strip().scrollLeft).toBe(52*120);
  fireEvent.scroll(strip());
  await waitFor(() => expect(current()).toBe(53));
  mouse(strip(),'pointerdown',400);
  mouse(strip(),'pointermove',160);
  mouse(strip(),'pointerup',160);
  fireEvent.click(screen.getByRole('button',{name:/第 54 页：/}));
  await waitFor(() => expect(current()).toBe(55));
  fireEvent.pointerDown(document.querySelector('.reader-footer')!);
  expect(strip()).toBeTruthy();
  fireEvent.keyDown(window,{key:'Escape'});
  expect(onBack).not.toHaveBeenCalled();
  expect(strip()).toBeNull();
  mouse(rail,'pointerdown',240); mouse(rail,'pointerup',240);
  expect(strip()).toBeTruthy();
  mouse(document.body,'pointerdown',10);
  expect(strip()).toBeNull();
  mouse(document.body,'pointerup',10); fireEvent.click(document.body);
  const count = (window as any).__previewCalls;
  await act(async () => {});
  expect((window as any).__previewCalls).toBe(count);
  reader.unmount();
});

it('keeps the original desktop label and performs no preview reads when disabled', async () => {
  const {rail} = await open({desktopReaderPreviews:false});
  mouse(rail,'pointerdown',150); mouse(rail,'pointermove',300);
  expect(document.querySelector('.reader-progress-label')).toBeTruthy();
  mouse(rail,'pointerup',300);
  expect(document.querySelector('.mobile-reader-previews')).toBeNull();
  expect((window as any).__previewCalls).toBe(0);
});

it.each([false,true])('accumulates fractional panorama steps and returns to the first edge (Android %s)', async android => {
  if (android) document.documentElement.dataset.platform='android';
  const {rail} = await open({readerDefaultPanorama:true, readerVolumeKeys:true, readerVolumePanoramaPages:.25});
  const transform = () => document.querySelector<HTMLElement>('.reader-stage.is-panorama .reader-page-spread')!.style.getPropertyValue('--reader-panorama-translate');
  const turn = (forward: boolean) => android
    ? fireEvent(window,new Event(forward ? 'omi-volume-down' : 'omi-volume-up'))
    : fireEvent.keyDown(window,{key:forward ? 'PageDown' : 'PageUp'});
  await waitFor(() => expect(transform()).toMatch(/px/));
  const first=transform();
  turn(true);
  await waitFor(() => expect(transform()).not.toBe(first));
  expect(rail.getAttribute('aria-valuenow')).toBe('1');
  turn(false);
  await waitFor(() => expect(transform()).toBe(first));
  turn(true);turn(true);turn(true);turn(true);
  await waitFor(() => expect(rail.getAttribute('aria-valuenow')).toBe('2'));
});

const widthLabel = '缩略预览行宽';
const previewLabel = '拖动进度时显示页面预览';
const widthInput = () => screen.getByRole('slider', {name:widthLabel}) as HTMLInputElement;
const previewToggle = () => screen.getByRole('checkbox', {name:previewLabel}) as HTMLInputElement;

async function libraryForSettings() {
  // Keep IPC snapshots independent so a shared mock object cannot mask a stale library setting.
  const get = window.omicomic.getAppData, update = window.omicomic.updateSettings;
  window.omicomic.getAppData = async () => structuredClone(await get());
  window.omicomic.updateSettings = async patch => structuredClone(await update(patch));
  const props = {onHome: vi.fn(), onOpenReader: vi.fn()};
  const view = (isActive: boolean, refreshToken: number) =>
    <LibraryPage {...props} isActive={isActive} refreshToken={refreshToken}/>;
  const library = render(view(true, 0));
  await waitFor(() => expect(document.querySelector('.resource-card,.mobile-resource-card')).toBeTruthy());
  return {
    leave: () => library.rerender(view(false, 0)),
    resume: async () => { await act(async () => library.rerender(view(true, 1))); },
    openSettings: () => act(() => {window.dispatchEvent(new Event('omi-open-settings'));}),
    unmount: library.unmount,
  };
}

it('applies the desktop width and refreshes both desktop controls when returning to the library', async () => {
  const library = await libraryForSettings();
  library.openSettings();
  fireEvent.click(document.getElementById('settings-category-reader')!);
  const width = widthInput();
  expect([width.min, width.max, width.step, width.value]).toEqual(['64','180','8','112']);
  const clickHide = screen.getByLabelText('点击进度条时不显示页面预览') as HTMLInputElement;
  expect(width.closest('#settings-section-reader')).toBeTruthy();
  expect(Boolean(width.compareDocumentPosition(clickHide) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  expect(clickHide.closest('.settings-toggle')?.previousElementSibling?.contains(previewToggle())).toBe(true);
  fireEvent.change(width,{target:{value:'136'}});
  expect(width.parentElement?.querySelector('output')?.textContent).toBe('136 px');
  fireEvent.click(screen.getByRole('button',{name:'关闭设置'}));
  library.leave();
  const {rail,reader} = await open();
  mouse(rail,'pointerdown',300);
  expect(document.querySelector<HTMLElement>('.mobile-filmstrip-page')?.style.width).toBe('136px');
  mouse(rail,'pointerup',300);
  reader.unmount();
  await window.omicomic.updateSettings({desktopPreviewWidth: 88, desktopReaderPreviews:false});
  await library.resume();
  library.openSettings();
  fireEvent.click(document.getElementById('settings-category-reader')!);
  expect(widthInput().value).toBe('88');
  expect(previewToggle().checked).toBe(false);
});

it('synchronizes Android reader, book and appearance preview settings in both directions', async () => {
  document.documentElement.dataset.platform='android';
  const library = await libraryForSettings();
  library.leave();
  const {reader} = await open();
  fireEvent.click(screen.getByRole('button',{name:'阅读设置'}));
  expect(previewToggle().checked).toBe(true);
  fireEvent.click(previewToggle());
  await waitFor(() => expect(previewToggle().checked).toBe(false));
  reader.unmount();
  await library.resume();
  library.openSettings();
  const category = async (name:RegExp) => fireEvent.click(await screen.findByRole('button',{name}));
  await category(/漫画阅读设置/);
  expect(previewToggle().checked).toBe(false);
  expect(widthInput().value).toBe('120');
  fireEvent.click(previewToggle());
  fireEvent.change(widthInput(), {target:{value:'104'}});
  await category(/返回设置/);
  await category(/外观与主题/);
  expect(widthInput().value).toBe('104');
  fireEvent.change(widthInput(), {target:{value:'88'}});
  await category(/返回设置/);
  await category(/漫画阅读设置/);
  expect(widthInput().value).toBe('88');
  expect(previewToggle().checked).toBe(true);
  library.unmount();
  const next = await open();
  fireEvent.click(screen.getByRole('button',{name:'阅读设置'}));
  expect(previewToggle().checked).toBe(true);
  fireEvent.keyDown(window, {key:'Escape'});
  const stage = document.querySelector<HTMLElement>('.reader-stage')!;
  mouse(stage,'pointerdown',300);
  mouse(stage,'pointerup',300);
  await waitFor(() => expect(document.querySelector('.is-mobile-chrome-visible')).toBeTruthy());
  mouse(next.rail,'pointerdown',300);
  await waitFor(() => expect(document.querySelector<HTMLElement>('.mobile-filmstrip-page')?.style.width).toBe('88px'));
  mouse(next.rail,'pointerup',300);
});

it.each([false,true])('groups adjustments and uses the common paging icon (Android %s)', async android => {
  if (android) document.documentElement.dataset.platform='android';
  await open();
  fireEvent.click(screen.getByRole('button',{name:'阅读设置'}));
  const toggle = screen.getByRole('button',{name:'翻页设置'});
  expect(toggle.querySelectorAll('.reader-paging-icon path')).toHaveLength(3);
  fireEvent.click(toggle);
  if (android) {
    const sheet = document.querySelector('.mobile-sheet')!;
    expect([...sheet.querySelectorAll('.mobile-volume-settings > .settings-toggle')].map(row=>row.textContent))
      .toEqual(['双击放大画面','音量键翻页','反转音量键翻页方向','全景点击翻页','拖动进度时显示页面预览','点击进度条时不显示页面预览']);
    const overlay = sheet.parentElement!;
    expect(overlay.classList.contains('is-subpanel-open')).toBe(true);
    expect(document.querySelector('.reader-stage')?.closest('.is-subpanel-open')).toBeNull();
    fireEvent.pointerDown(sheet);
    fireEvent.pointerUp(sheet);
    expect(fireEvent.click(sheet)).toBe(false);
    expect(overlay.classList.contains('is-subpanel-open')).toBe(false);
    expect(sheet.isConnected).toBe(true);
    fireEvent.click(screen.getByRole('button',{name:'画面调整'}));
    expect(overlay.classList.contains('is-subpanel-open')).toBe(true);
  } else {
    expect(toggle.querySelector('.reader-sidebar-collapse-chevron')).toBeTruthy();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  }
  const lead = screen.getByText('全局画面调整').parentElement!;
  expect(screen.queryByText(/应用于所有漫画/)).toBeNull();
  expect(lead.querySelector('.reader-tool-subtitle')?.textContent).toBe('基础调整');
  expect([...document.querySelectorAll('strong.reader-tool-subtitle')].map(el=>el.textContent))
    .toEqual(['基础调整','滤镜','图像处理']);
  expect(lead.querySelectorAll('input[type=range]')).toHaveLength(3);
  fireEvent.keyDown(window,{key:'Escape'});
  expect(document.querySelector('.is-subpanel-open')).toBeNull();
});
