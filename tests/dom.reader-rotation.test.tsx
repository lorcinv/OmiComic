import React, { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_ADJUSTMENTS } from '../electron/shared/readerPreferences';
import ReaderDisplaySidebar from '../src/components/ReaderDisplaySidebar';
import ReaderTools from '../src/components/ReaderTools';
import { fitPage, fitSpread, rotatedBoundingSize } from '../src/reader/layout';
import ReaderPage from '../src/pages/ReaderPage';
import useNativeReaderSurface, { useNativeReaderSession } from '../src/android/useNativeReaderSurface';
import { installMock } from './mock';

const bridgeState = vi.hoisted(() => ({ android: false, notify: vi.fn() }));
vi.mock('../src/android/bridge', () => ({
  hasAndroidRenderer: () => bridgeState.android,
  androidNotify: bridgeState.notify,
}));

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.platform;
  delete document.documentElement.dataset.nativeReader;
  bridgeState.android = false;
  bridgeState.notify.mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('computes rotated fitPage and fitSpread sizes accurately across angles', () => {
  const portrait = { width: 1000, height: 2000 };
  const viewport = { width: 1200, height: 800 };

  expect(fitPage(portrait, viewport, 'fit-window', 0)).toEqual({ width: 400, height: 800 });

  const rot90 = fitPage(portrait, viewport, 'fit-window', 90);
  expect(rot90.width).toBeCloseTo(600);
  expect(rot90.height).toBeCloseTo(1200);

  const rotNeg90 = fitPage(portrait, viewport, 'fit-window', -90);
  expect(rotNeg90.width).toBeCloseTo(600);
  expect(rotNeg90.height).toBeCloseTo(1200);

  const rot180 = fitPage(portrait, viewport, 'fit-window', 180);
  expect(rot180.width).toBeCloseTo(400);
  expect(rot180.height).toBeCloseTo(800);

  const squareFit45 = fitPage({ width: 1000, height: 1000 }, { width: 1000, height: 1000 }, 'fit-window', 45);
  const expectedSide = 1000 / Math.SQRT2;
  expect(squareFit45.width).toBeCloseTo(expectedSide);
  expect(squareFit45.height).toBeCloseTo(expectedSide);
  const bound45 = rotatedBoundingSize(squareFit45, 45);
  expect(bound45.width).toBeCloseTo(1000);
  expect(bound45.height).toBeCloseTo(1000);

  const spread = fitSpread(
    [{ width: 800, height: 1200 }, { width: 800, height: 1200 }],
    { width: 1000, height: 1400 },
    'fit-window',
    90,
  );
  expect(spread).toHaveLength(2);
  expect(spread[0].height).toBeCloseTo(1000);
  expect(spread[0].width).toBeCloseTo(1000 * (800 / 1200));
  expect(spread[1].width).toBeCloseTo(spread[0].width);
});

it('renders ReaderDisplaySidebar rotation section above paging settings with slider, presets, reset and lock', () => {
  const onRotation = vi.fn();
  const onResetRotation = vi.fn();
  const onToggleRotationLock = vi.fn();
  const baseProps = {
    open: true,
    onClose: vi.fn(),
    fitMode: 'fit-window',
    onFit: vi.fn(),
    fitDisabled: false,
    adjustments: DEFAULT_ADJUSTMENTS,
    onAdjustments: vi.fn(),
    epub: false,
    splitControl: <button type="button" className="reader-split-toggle">跨页拆分</button>,
    panoramaPageStep: 1,
    onPanoramaPageStep: vi.fn(),
    autoRead: { enabled: false, intervalSec: 5, panoramaSpeedPx: 60 },
    onAutoRead: vi.fn(),
    onFlushAutoRead: vi.fn(),
    rotation: 0,
    rotationLocked: false,
    rotateDisabled: false,
    onRotation,
    onResetRotation,
    onToggleRotationLock,
  };

  const view = render(<ReaderDisplaySidebar {...baseProps} />);
  const sidebar = screen.getByRole('dialog', { name: '阅读设置' });
  const rotateSection = sidebar.querySelector('.reader-sidebar-rotate')!;
  const pagingSection = sidebar.querySelector('.reader-sidebar-paging')!;
  expect(rotateSection).toBeTruthy();
  expect(rotateSection.nextElementSibling).toBe(pagingSection);

  const rotateToggle = within(rotateSection as HTMLElement).getByRole('button', { name: '旋转' }) as HTMLButtonElement;
  expect(rotateToggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(rotateToggle);
  expect(rotateToggle.getAttribute('aria-expanded')).toBe('true');

  const slider = screen.getByRole('slider', { name: '旋转角度' }) as HTMLInputElement;
  expect(slider.min).toBe('-180');
  expect(slider.max).toBe('180');
  expect(slider.value).toBe('0');

  const presets = screen.getByRole('group', { name: '旋转预设' });
  expect(within(presets).getAllByRole('button').map(b => b.textContent)).toEqual(['-180°', '-90°', '0°', '90°', '180°']);

  fireEvent.click(within(presets).getByRole('button', { name: '90°' }));
  expect(onRotation).toHaveBeenCalledWith(90);

  fireEvent.change(slider, { target: { value: '-45' } });
  expect(onRotation).toHaveBeenCalledWith(-45);

  fireEvent.click(screen.getByRole('button', { name: '重置旋转' }));
  expect(onResetRotation).toHaveBeenCalledOnce();

  fireEvent.click(screen.getByRole('button', { name: '锁定旋转' }));
  expect(onToggleRotationLock).toHaveBeenCalledOnce();

  view.rerender(<ReaderDisplaySidebar {...baseProps} rotateDisabled />);
  expect(rotateToggle.disabled).toBe(true);
  expect(rotateToggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('slider', { name: '旋转角度' })).toBeNull();
});

it('places mobile rotation button next to paging settings and closes when disabled', () => {
  const onPanel = vi.fn();
  const props = {
    mobile: true,
    disabled: false,
    epub: false,
    adjustments: DEFAULT_ADJUSTMENTS,
    onAdjustments: vi.fn(),
    running: false,
    onPlay: vi.fn(),
    onPanel,
    panoramaPageStep: 1,
    onPanoramaPageStep: vi.fn(),
    autoRead: { enabled: false, intervalSec: 5, panoramaSpeedPx: 60 },
    onAutoRead: vi.fn(),
    onFlushAutoRead: vi.fn(),
    rotation: 0,
    rotationLocked: false,
    rotateDisabled: false,
    onRotation: vi.fn(),
    onResetRotation: vi.fn(),
    onToggleRotationLock: vi.fn(),
  };

  const view = render(<ReaderTools {...props} />);
  const pagingBtn = screen.getByRole('button', { name: '翻页设置' }) as HTMLButtonElement;
  const rotateBtn = screen.getByRole('button', { name: '旋转' }) as HTMLButtonElement;
  expect(pagingBtn.previousElementSibling?.classList.contains('reader-extra-tools')).toBe(true);
  expect(pagingBtn.nextElementSibling).toBe(rotateBtn);

  fireEvent.click(rotateBtn);
  expect(onPanel).toHaveBeenLastCalledWith(true);
  expect(screen.getByRole('dialog', { name: '旋转' })).toBeTruthy();
  expect(screen.getByRole('slider', { name: '旋转角度' })).toBeTruthy();

  view.rerender(<ReaderTools {...props} rotateDisabled />);
  expect(rotateBtn.disabled).toBe(true);
  expect(screen.queryByRole('dialog', { name: '旋转' })).toBeNull();
  expect(onPanel).toHaveBeenLastCalledWith(false);
});

it('removes split-page tooltip, resets unlocked rotation on turn, keeps locked rotation, and disables in panorama', async () => {
  vi.stubGlobal('ResizeObserver', class { observe = vi.fn(); unobserve = vi.fn(); disconnect = vi.fn(); });
  installMock({ count: 5 });
  const pages = await window.omicomic.getResourcePages({ path: '/comics/Book', type: 'folder' });
  if (!pages.ok) throw new Error('missing pages');

  render(<ReaderPage resource={pages.data} initialPageIndex={0} isActive onBack={vi.fn()} />);
  const stage = await waitFor(() => {
    const el = document.querySelector('.reader-stage');
    if (!el) throw new Error('missing stage');
    return el as HTMLElement;
  });

  const moreBtn = await screen.findByRole('button', { name: '阅读设置' });
  await waitFor(() => expect((moreBtn as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(moreBtn);

  const sidebar = screen.getByRole('dialog', { name: '阅读设置' });
  const splitBtn = within(sidebar).getByRole('button', { name: /跨页拆分/ });
  expect(splitBtn.getAttribute('title')).toBeNull();

  fireEvent.click(within(sidebar).getByRole('button', { name: '旋转' }));
  fireEvent.click(within(sidebar).getByRole('button', { name: '90°' }));
  expect(stage.dataset.readerRotation).toBe('90');
  expect(stage.classList.contains('is-rotated')).toBe(true);
  const spread = stage.querySelector('.reader-page-spread') as HTMLElement;
  expect(spread.style.rotate === '90deg' || spread.style.transform.includes('rotate(90deg)')).toBe(true);

  // Turn page while unlocked -> resets rotation to 0
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  await waitFor(() => expect(stage.dataset.readerRotation).toBeUndefined());
  expect(stage.classList.contains('is-rotated')).toBe(false);

  // Rotate to -90 and lock -> persists across page turn
  fireEvent.click(within(sidebar).getByRole('button', { name: '-90°' }));
  const lockBtn = within(sidebar).getByRole('button', { name: '锁定旋转' });
  fireEvent.click(lockBtn);
  expect(lockBtn.getAttribute('aria-pressed')).toBe('true');

  fireEvent.keyDown(window, { key: 'ArrowRight' });
  await waitFor(() => expect(document.body.textContent).toContain('3'));
  expect(stage.dataset.readerRotation).toBe('-90');
  expect(stage.classList.contains('is-rotated')).toBe(true);

  // Enter panorama -> resets rotation & lock and disables rotation
  fireEvent.click(screen.getByRole('button', { name: '开启全景连环画' }));
  await waitFor(() => expect(stage.classList.contains('is-panorama')).toBe(true));
  expect(stage.dataset.readerRotation).toBeUndefined();
  expect((within(sidebar).getByRole('button', { name: '旋转' }) as HTMLButtonElement).disabled).toBe(true);
});

it('emits rotation and rotationPivot from useNativeReaderSurface for Android', async () => {
  bridgeState.android = true;
  document.documentElement.dataset.platform = 'android';
  const callbacks = new Map<number, FrameRequestCallback>();
  let seq = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = ++seq;
    callbacks.set(id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id));
  vi.stubGlobal('ResizeObserver', class { observe = vi.fn(); unobserve = vi.fn(); disconnect = vi.fn(); });
  vi.spyOn(window, 'getComputedStyle').mockImplementation(() => ({
    columnGap: '0px',
    paddingLeft: '0px',
    paddingTop: '0px',
    opacity: '1',
    visibility: 'visible',
    display: 'block',
    getPropertyValue: () => '#efefed',
  } as unknown as CSSStyleDeclaration));
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
    if (this.classList.contains('reader-stage')) return new DOMRect(0, 0, 400, 800);
    if (this.classList.contains('reader-page-spread')) return new DOMRect(100, 200, 200, 400);
    if (this.hasAttribute('data-native-image')) return new DOMRect(100, 200, 200, 400);
    return new DOMRect(0, 0, 400, 800);
  });

  function NativeScene({ rotation, nextRotation }: { rotation: number; nextRotation: number }) {
    const stage = useRef<HTMLDivElement>(null);
    useNativeReaderSession(9, true, true, { readerMemoryCacheSizeMb: 100, readerImageLoadConcurrency: 2 }, DEFAULT_ADJUSTMENTS);
    useNativeReaderSurface(stage, 9, true, true, false, {
      pageKey: 'p:0',
      enabled: true,
      count: 1,
      current: [{ width: 400, height: 800, url: 'page0' }],
      viewport: { width: 400, height: 800 },
      mode: 'fit-window',
      rotation,
      nextRotation,
      right: { kind: 'native', direction: 1, token: 1, index: 1, key: 'p:1', pages: [{ width: 400, height: 800, url: 'page1' }] },
    });
    return (
      <section className="reader-layout">
        <div ref={stage} className="reader-stage is-rotated" data-reader-rotation={rotation || undefined}>
          <div className="reader-page-spread is-single-page">
            <figure className="reader-page-frame" data-native-work-key="k0">
              <span data-native-image="page0" />
            </figure>
          </div>
        </div>
      </section>
    );
  }

  render(<NativeScene rotation={90} nextRotation={90} />);
  const [firstId, run] = callbacks.entries().next().value!;
  callbacks.delete(firstId);
  act(() => run(0));

  const frame = bridgeState.notify.mock.calls.filter(c => c[0] === 'readerFrame').at(-1)?.[1];
  expect(frame).toBeTruthy();
  expect(frame.rotation).toBe(90);
  expect(frame.rotationPivot).toEqual([200, 400]);
  expect(frame.nativeSwipe.right.rotation).toBe(90);
  expect(frame.nativeSwipe.right.rotationPivot).toEqual([200, 400]);
});
