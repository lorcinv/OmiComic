import { StrictMode, useRef, useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import MobileSheet from '../src/components/MobileSheet';
import MobileReorderList from '../src/components/MobileReorderList';
import * as drawerGesture from '../src/hooks/mobileDrawerGesture';

let time = 0;
class SheetPointerEvent extends MouseEvent {
  readonly pointerId: number;
  readonly isPrimary: boolean;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init); this.pointerId = init.pointerId ?? 1; this.isPrimary = init.isPrimary ?? true;
  }
}
beforeEach(() => {
  time = 0;
  vi.stubGlobal('PointerEvent', SheetPointerEvent);
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', { configurable: true, value: () => true });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
});
function pointer(target: Element, type: 'pointerDown'|'pointerMove'|'pointerUp'|'pointerCancel'|'lostPointerCapture', y: number, at: number) {
  time = at; fireEvent[type](target, { pointerId: 1, button: 0, clientY: y, bubbles: true });
}
function setup(beforeClose?: () => boolean) {
  const close = vi.fn(); render(<MobileSheet title="菜单" onClose={close} beforeClose={beforeClose}><button>操作</button></MobileSheet>);
  return { close, grip: document.querySelector('.mobile-sheet-grab-area')!, panel: screen.getByRole('dialog', { name: '菜单' }) };
}
it('follows a downward drag and closes only when released beyond the threshold', () => {
  const { close, grip, panel } = setup();
  pointer(grip, 'pointerDown', 100, 0); pointer(grip, 'pointerMove', 260, 500);
  expect(panel.style.transform).toBe('translate3d(0,40%,0)'); expect(close).not.toHaveBeenCalled();
  pointer(grip, 'pointerUp', 260, 510); expect(close).toHaveBeenCalledOnce();
});
it('snaps a short slow drag back without closing', () => {
  const { close, grip, panel } = setup();
  pointer(grip, 'pointerDown', 100, 0); pointer(grip, 'pointerMove', 130, 500); pointer(grip, 'pointerUp', 130, 510);
  expect(close).not.toHaveBeenCalled(); expect(panel.style.transform).toBe('translate3d(0,0%,0)');
});
it('dismisses on a short fast downward flick and reopens on an upward reversal', () => {
  const { close, grip, panel } = setup();
  pointer(grip, 'pointerDown', 100, 0); pointer(grip, 'pointerMove', 300, 500); pointer(grip, 'pointerMove', 230, 520); pointer(grip, 'pointerUp', 230, 530);
  expect(close).not.toHaveBeenCalled(); expect(panel.style.transform).toBe('translate3d(0,0%,0)');
  pointer(grip, 'pointerDown', 100, 600); pointer(grip, 'pointerMove', 130, 620); pointer(grip, 'pointerUp', 130, 625);
  expect(close).toHaveBeenCalledOnce();
});
it('cancels a long drag and respects an active close guard', () => {
  const guard = vi.fn(() => false), { close, grip, panel } = setup(guard);
  pointer(grip, 'pointerDown', 100, 0); pointer(grip, 'pointerMove', 320, 500); pointer(grip, 'pointerCancel', 320, 510);
  expect(close).not.toHaveBeenCalled(); expect(guard).not.toHaveBeenCalled(); expect(panel.style.transform).toBe('translate3d(0,0%,0)');
  pointer(grip, 'pointerDown', 100, 600); pointer(grip, 'pointerMove', 320, 1100); pointer(grip, 'pointerUp', 320, 1110);
  expect(guard).toHaveBeenCalledOnce(); expect(close).not.toHaveBeenCalled(); expect(panel.style.transform).toBe('translate3d(0,0%,0)');
});
it('ignores bubbled child capture loss and never starts a bottom drag on a side drawer', () => {
  const { close, grip } = setup();
  pointer(grip, 'pointerDown', 100, 0); pointer(grip.firstElementChild!, 'lostPointerCapture', 100, 1);
  pointer(grip, 'pointerMove', 260, 500); pointer(grip, 'pointerUp', 260, 510); expect(close).toHaveBeenCalledOnce();
  render(<MobileSheet side title="侧栏" onClose={vi.fn()}><button>操作</button></MobileSheet>);
  expect(screen.getByRole('dialog', { name: '侧栏' }).querySelector('.mobile-sheet-grab-area')).toBeNull();
});

function drawer(kind: 'library' | 'tags' | 'outline') {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(320);
  const close = vi.fn(), click = vi.fn();
  const button = <button onClick={click}>{kind === 'outline' ? '第1章' : '选项'}</button>;
  render(<MobileSheet title="侧栏" side={kind === 'tags' ? 'right' : true} onClose={close}>
    {kind === 'library' ? <MobileReorderList items={['root']} itemKey={key => key} onReorder={vi.fn()} render={() => button} />
      : kind === 'tags' ? <div className="quick-tags-list">{button}</div> : button}
  </MobileSheet>);
  return { close, click, button: screen.getByRole('button') };
}
const touch = (clientX: number, clientY = 100) => ({ touches: [{ clientX, clientY }] });

it.each(['library', 'tags', 'outline'] as const)('dismisses from a %s button and swallows only the swipe click', kind => {
  const { close, click, button } = drawer(kind);
  const target = kind === 'outline' ? button.firstChild! : button;
  fireEvent.touchStart(target, touch(kind === 'tags' ? 40 : 280));
  fireEvent.touchMove(target, touch(kind === 'tags' ? 280 : 40));
  fireEvent.touchEnd(target);
  expect(close).toHaveBeenCalledOnce();
  expect(fireEvent.click(button)).toBe(false);
  expect(click).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(click).toHaveBeenCalledOnce();
});

it('yields a pending drawer swipe to a 420ms hold on a nested reorder button', () => {
  vi.useFakeTimers();
  try {
    const { close, button } = drawer('library');
    fireEvent.pointerDown(button, { button: 0, clientX: 280, clientY: 100 });
    fireEvent.touchStart(button, touch(280));
    act(() => vi.advanceTimersByTime(420));
    expect(button.closest('[data-reorder-key].is-dragging')).not.toBeNull();
    fireEvent.touchMove(button, touch(40));
    fireEvent.touchEnd(button);
    expect(close).not.toHaveBeenCalled();
    fireEvent.pointerUp(button);
  } finally { vi.useRealTimers(); }
});

it('accepts an immediate tag click after swiping the drawer open from outside', () => {
  vi.spyOn(drawerGesture, 'takeDrawerGesture').mockReturnValueOnce({
    side: 'right', x: 350, currentX: 100, y: 100, time: 0,
  });
  const { close, click, button } = drawer('tags');
  fireEvent.touchEnd(document.body);
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(click).toHaveBeenCalledOnce();
});

it('cancels a pending hold at 9px and expires swipe click suppression after 300ms', () => {
  vi.useFakeTimers();
  try {
    const { click, button } = drawer('library');
    fireEvent.pointerDown(button, { button: 0, clientX: 280 });
    fireEvent.touchStart(button, touch(280));
    fireEvent.pointerMove(button, { clientX: 271 });
    fireEvent.touchMove(button, touch(271));
    act(() => vi.advanceTimersByTime(420));
    expect(button.closest('.is-dragging')).toBeNull();
    fireEvent.touchEnd(button);
    act(() => vi.advanceTimersByTime(300));
    fireEvent.click(button);
    expect(click).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

it('keeps vertical scrolling in control even if the finger later moves horizontally', () => {
  const { close, button } = drawer('library');
  fireEvent.touchStart(button, touch(280));
  expect(fireEvent.touchMove(button, touch(275, 120))).toBe(true);
  fireEvent.touchMove(button, touch(40, 120));
  fireEvent.touchEnd(button);
  expect(close).not.toHaveBeenCalled();
});

function timedTouch(target: Element, type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel', x: number, at: number, identifier = 7, other?: number) {
  const point = {clientX:x, clientY:100, identifier};
  const touches = other === undefined ? [] : [{identifier:other,clientX:300,clientY:100}];
  if (type === 'touchstart' || type === 'touchmove') touches.push(point);
  const event = new TouchEvent(type, {bubbles:true, cancelable:true, touches:touches as Touch[], changedTouches:[point as Touch]});
  Object.defineProperty(event, 'timeStamp', {value: at});
  fireEvent(target, event);
}

function DrawerHost() {
  const ref = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState<drawerGesture.DrawerSide | null>(null);
  drawerGesture.useMobileDrawerGesture(ref, !side, next => { setSide(next); return true; });
  return <div data-testid="host" ref={ref}>{side && <MobileSheet side={side === 'left' ? true : 'right'} title="菜单" onClose={() => setSide(null)}>内容</MobileSheet>}</div>;
}

it.each([1, -1])('keeps the first 28px in 48ms across a StrictMode drawer mount (direction %s)', sign => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(320);
  render(<StrictMode><DrawerHost /></StrictMode>);
  const host = screen.getByTestId('host');
  timedTouch(host, 'touchstart', 160, 100);
  timedTouch(host, 'touchmove', 160 + sign * 28, 148);
  const panel = screen.getByRole('dialog');
  expect(panel.style.transform).toContain('91.25%');
  timedTouch(host, 'touchend', 160 + sign * 28, 156);
  expect(screen.getByRole('dialog').style.transform).toBe('translate3d(0%,0,0)');
});

it.each([3, 8, 25, 40])('distinguishes a %spx MOVE reversal from lift jitter', reversal => {
  const { close, button } = drawer('library');
  timedTouch(button, 'touchstart', 300, 100);
  timedTouch(button, 'touchmove', 110, 220);
  timedTouch(button, 'touchmove', 110 + reversal, 232);
  timedTouch(button, 'touchend', 110 + reversal, 236);
  expect(close).toHaveBeenCalledTimes(reversal < 12 ? 1 : 0);
});

it('ignores a secondary finger and a correction present only at UP', () => {
  const {close,button} = drawer('tags');
  timedTouch(button,'touchstart',20,100);
  timedTouch(button,'touchmove',48,148,7,8);
  timedTouch(button,'touchmove',12,150,8,7);
  timedTouch(button,'touchend',12,152,8,7);
  expect(close).not.toHaveBeenCalled();
  timedTouch(button,'touchend',18,156);
  expect(close).toHaveBeenCalledOnce();
});

it('returns to the original endpoint on cancel, then closes with a held 75px drag', () => {
  const {close,button} = drawer('library');
  timedTouch(button,'touchstart',280,100);
  timedTouch(button,'touchmove',50,145);
  timedTouch(button,'touchcancel',50,149);
  expect(close).not.toHaveBeenCalled();
  timedTouch(button,'touchstart',280,200);
  timedTouch(button,'touchmove',205,700);
  timedTouch(button,'touchend',205,900);
  expect(close).toHaveBeenCalledOnce();
});

it('synchronizes quintic shade and drawer, and a tap mid-close cannot reopen the drawer', async () => {
  const {close,button} = drawer('library');
  const reduce = window.matchMedia;
  window.matchMedia = q => ({...reduce(q), matches:false});
  const pending: {frames:Keyframe[]; options:KeyframeAnimationOptions; finish:()=>void; cancel:ReturnType<typeof vi.fn>}[] = [];
  const animate = (frames:Keyframe[], options:KeyframeAnimationOptions) => {
    let finish!: () => void;
    const finished = new Promise<void>(resolve => {finish = resolve;});
    const cancel = vi.fn();
    pending.push({frames,options,finish,cancel});
    return {finished,cancel};
  };
  const panel = screen.getByRole('dialog'), shade = document.querySelector('.mobile-screen-dimmer')!;
  Object.assign(panel,{animate});
  Object.assign(shade,{animate});
  try {
    timedTouch(button,'touchstart',300,100);
    timedTouch(button,'touchmove',170,160);
    timedTouch(button,'touchend',170,162);
    expect(pending).toHaveLength(2);
    const [slide,dim] = pending;
    expect(slide.options.duration).toBeGreaterThanOrEqual(120);
    expect(slide.options.duration).toBeLessThanOrEqual(360);
    expect(slide.options.easing).toBe('linear');
    expect(dim.options).toMatchObject({duration:slide.options.duration,easing:'linear'});
    expect(slide.frames).toHaveLength(33);
    expect(dim.frames).toHaveLength(33);
    expect(dim.frames[16].opacity).toBeCloseTo((1 - 130 / 320) / 32, 6);
    expect(slide.frames[16].transform).toBe('translate3d(-98.14453125%,0,0)');
    timedTouch(button,'touchstart',120,188);
    timedTouch(button,'touchend',120,200);
    expect(slide.cancel).not.toHaveBeenCalled();
    expect(pending).toHaveLength(2);
    await act(async () => {slide.finish(); dim.finish();});
    expect(panel.style.transform).toBe('translate3d(-100%,0,0)');
    expect(close).toHaveBeenCalledOnce();
  } finally {
    window.matchMedia = reduce;
    Reflect.deleteProperty(shade,'animate');
  }
});
