import { animationFinished } from '../reader/animationFinished';
import { tr, t } from '../i18n';
import { useLayoutEffect, useRef, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { estimateTouchVelocity, motionTimestamp, recordMotionSample, touchReleaseSample, type MotionSample } from '../reader/motion';
import { pageSettleDuration, pageSettleFrames } from '../reader/transitionAnimation';
import { drawerTouch, takeDrawerGesture } from '../hooks/mobileDrawerGesture';
import { useMobileScrim } from '../hooks/mobileScrim';
import { useRememberedScroll } from '../hooks/useRememberedScroll';

type DrawerTarget = 0 | 1;
type DrawerSwipe = {
  identifier?: number; samples: MotionSample[]; x: number; y: number;
  initial: number; originTarget: DrawerTarget; horizontal: boolean;
};

const sheets: HTMLElement[] = [];
export const MOBILE_SHEET_MOTION_MS = 180;
export function dismissMobileSheet(afterClose?: () => void): void {
  window.dispatchEvent(new CustomEvent('omi-mobile-sheet-dismiss', { detail: afterClose }));
}
export default function MobileSheet({ title, onClose, onDismissStart, beforeClose, children, side = false, showClose = true, showHeading = true, showHandle = true, overlayClassName = '' }: { title: string; onClose: () => void; onDismissStart?: () => void; beforeClose?: () => boolean; children: ReactNode; side?: boolean | 'right'; showClose?: boolean; showHeading?: boolean; showHandle?: boolean; overlayClassName?: string }) {
  const panel = useRef<HTMLElement>(null), backdrop = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useRememberedScroll(side ? content : panel, `mobile:sheet:${side || 'bottom'}:${title}`);
  const scrim = useMobileScrim(true, 0);
  const close = useRef(onClose); close.current = onClose;
  const dismissStart = useRef(onDismissStart); dismissStart.current = onDismissStart;
  const guard = useRef(beforeClose); guard.current = beforeClose;
  const motion = useRef<Animation | null>(null);
  const progress = useRef(0), closing = useRef(false);
  const suppressClick = useRef(false);
  const initialGesture = useRef<ReturnType<typeof takeDrawerGesture> | undefined>(undefined);
  const originTarget = useRef<DrawerTarget>(0);
  const swipe = useRef<DrawerSwipe | null>(null);
  const handleDrag = useRef<{ pointer: number; y: number; initial: number; lastY: number; lastTime: number; velocity: number; moved: boolean } | null>(null);
  const direction = side === 'right' ? 1 : -1;
  const transform = (value: number) => side ? `translate3d(${direction*(1-value)*100}%,0,0)` : `translate3d(0,${(1-value)*100}%,0)`;
  function paint(value: number) {
    progress.current=value;
    if(panel.current)panel.current.style.transform=transform(value);
    scrim.set(value);
  }
  function stop() {
    const element=panel.current;
    if(element && motion.current) {
      const matrix=new DOMMatrixReadOnly(getComputedStyle(element).transform);
      progress.current=Math.max(0,Math.min(1,1-(side?Math.abs(matrix.m41)/element.clientWidth:Math.abs(matrix.m42)/element.clientHeight)));
    }
    motion.current?.cancel();motion.current=null;
    paint(progress.current);
  }
  function settle(to: DrawerTarget, afterClose?: () => void, velocity?: number) {
    if (motion.current) stop();
    swipe.current=null;handleDrag.current=null;
    if(!to && guard.current && !guard.current())to=1;
    originTarget.current = to;
    if (!to && !closing.current) dismissStart.current?.();
    closing.current=to===0;
    const element=panel.current,from=progress.current;
    if (!to && element?.contains(document.activeElement) && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const finish = () => {
      // Commit the endpoint before cancelling, so unmount cannot flash it open.
      paint(to);
      motion.current?.cancel();
      motion.current = null;
      if (element) element.style.willChange = '';
      if (!to) { close.current(); afterClose?.(); }
    };
    if (!element || typeof element.animate !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(to - from) < .001) return finish();
    element.style.willChange='transform';
    const quintic = side && velocity !== undefined;
    const duration = quintic ? pageSettleDuration(from, to, Math.max(1, element.clientWidth), velocity)
      : side ? MOBILE_SHEET_MOTION_MS : Math.max(80, MOBILE_SHEET_MOTION_MS * Math.abs(to - from));
    const values = quintic ? pageSettleFrames(from, to) : [from, to];
    const animation = element.animate(values.map(value => ({ transform: transform(value) })), {
      duration, easing: quintic ? 'linear' : 'cubic-bezier(.2,.7,.2,1)', fill: 'both',
    });
    scrim.set(to, duration, quintic);
    motion.current=animation;
    animationFinished(animation).then(()=>{
      if (motion.current === animation) finish();
    }).catch(()=>undefined);
  }
  function startHandleDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (side || closing.current || event.button !== 0 || event.isPrimary === false || sheets.at(-1) !== panel.current || document.querySelector('.root-delete-overlay,.settings-window-overlay')) return;
    event.preventDefault(); stop();
    handleDrag.current = { pointer: event.pointerId, y: event.clientY, initial: progress.current, lastY: event.clientY, lastTime: performance.now(), velocity: 0, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function moveHandleDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = handleDrag.current, element = panel.current;
    if (!gesture || !element || gesture.pointer !== event.pointerId) return;
    const distance = event.clientY - gesture.y;
    if (!gesture.moved && Math.abs(distance) < 4) return;
    gesture.moved = true; event.preventDefault(); element.style.willChange = 'transform';
    const now = performance.now();
    gesture.velocity = (event.clientY - gesture.lastY) / Math.max(8, now - gesture.lastTime);
    gesture.lastY = event.clientY; gesture.lastTime = now;
    paint(Math.max(0, Math.min(1, gesture.initial - distance / Math.max(1, element.clientHeight))));
  }
  function endHandleDrag(event: ReactPointerEvent<HTMLDivElement>, cancelled = false) {
    const gesture = handleDrag.current;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    handleDrag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    const distance = gesture.lastY - gesture.y;
    const velocity = performance.now() - gesture.lastTime < 100 ? gesture.velocity : 0;
    const closeEnough = velocity >= -.45 && (distance >= Math.min(120, (panel.current?.clientHeight ?? 400) * .3) || (distance > 8 && velocity > .45));
    settle(!cancelled && gesture.moved && closeEnough ? 0 : 1);
  }
  const settleRef=useRef(settle);settleRef.current=settle;
  useLayoutEffect(()=>{
    const element=panel.current!;sheets.push(element);
    // Autofocus can already belong to this sheet. Never restore a closing input.
    const previous=element.contains(document.activeElement)?null:document.activeElement as HTMLElement|null;
    const isTop=()=>sheets.at(-1)===element&&!document.querySelector('.root-delete-overlay,.settings-window-overlay');
    const back=(event:Event)=>{if(!isTop())return;event.preventDefault();event.stopImmediatePropagation();if(document.querySelector('.reader-tool-panel'))window.dispatchEvent(new Event('omi-reader-close-panel'));else settleRef.current(0);};
    const dismiss=(event:Event)=>{if(isTop())settleRef.current(0,(event as CustomEvent<(()=>void)|undefined>).detail);};
    const key=(event:KeyboardEvent)=>{
      if(!isTop()||document.querySelector('[role="listbox"],.reader-tool-panel'))return;
      if(event.key==='Escape')back(event);
      if(event.key!=='Tab')return;
      const items=[...element.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),[tabindex="0"]')].filter(el=>el.getClientRects().length);
      if(event.shiftKey&&(document.activeElement===items[0]||document.activeElement===element)){event.preventDefault();items.at(-1)?.focus();}
      else if(!event.shiftKey&&document.activeElement===items.at(-1)){event.preventDefault();items[0]?.focus();}
    };
    if(initialGesture.current===undefined)initialGesture.current=side?takeDrawerGesture(side==='right'?'right':'left'):null;
    const opening=initialGesture.current;
    if(opening){
      const { x, y, time, identifier, samples = [{ x, y, time }] } = opening;
      swipe.current = { x, y, identifier, samples, initial: 0, originTarget: 0, horizontal: true };
      element.style.willChange='transform';paint(Math.max(0,Math.min(1,(opening.currentX-opening.x)*-direction/element.clientWidth)));
    }else{if(!element.contains(document.activeElement))element.focus({preventScroll:true});settleRef.current(1);}
    let clickTimeout: number | undefined;
    const down=(event:TouchEvent)=>{
      if(!side||!isTop()||event.touches.length!==1)return;
      const target = event.target instanceof Element ? event.target : (event.target as Node | null)?.parentElement;
      if(!target || !element.parentElement?.contains(target))return;
      suppressClick.current=false;
      if(target.closest('input,textarea,[role="slider"],[data-tag-sort],.tag-completion-strip,[data-reorder-key].is-dragging,.tag-sort-list.is-sorting'))return;
      // Until the horizontal gesture wins, let an in-flight close finish,
      // including its original afterClose callback.
      const { clientX: x, clientY: y, identifier } = event.touches[0];
      swipe.current = {
        x, y, identifier, initial: progress.current, originTarget: originTarget.current, horizontal: false,
        samples: [{ x, y, time: motionTimestamp(event.timeStamp) }],
      };
    };
    const relinquish = (g: DrawerSwipe) => {
      swipe.current = null;
      if (!motion.current && progress.current !== g.originTarget) settleRef.current(g.originTarget);
    };
    const move = (event: TouchEvent) => {
      const g = swipe.current;
      if (!g || !isTop()) return;
      const touch = drawerTouch(event.changedTouches.length ? event.changedTouches : event.touches, g.identifier);
      if (!touch) return;
      recordMotionSample(g.samples, touch, event.timeStamp);
      const dx = touch.clientX - g.x, dy = touch.clientY - g.y;
      if (!g.horizontal) {
        if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) return relinquish(g);
        if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.25) return;
        if (element.querySelector('[data-reorder-key].is-dragging, .tag-sort-list.is-sorting')) return relinquish(g);
        if (motion.current) stop();
        g.initial = progress.current;
        g.horizontal = true;
        closing.current = false;
        element.style.willChange = 'transform';
      }
      event.preventDefault(); event.stopPropagation();
      paint(Math.max(0, Math.min(1, g.initial + dx * -direction / Math.max(1, element.clientWidth))));
    };
    const end = (event: TouchEvent) => {
      const g = swipe.current;
      if (!g) return;
      const touch = drawerTouch(event.changedTouches, g.identifier);
      if (!touch && (event.changedTouches.length || drawerTouch(event.touches, g.identifier))) return;
      if (!g.horizontal) return relinquish(g);
      swipe.current = null;
      // Opening swipes start outside the sheet. The first tap inside is intentional.
      if (g.initial > 0) {
        suppressClick.current = true;
        window.clearTimeout(clickTimeout);
        clickTimeout = window.setTimeout(() => { suppressClick.current = false; }, 300);
      }
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.type === 'touchcancel') return settleRef.current(g.originTarget, undefined, 0);

      const width = Math.max(1, element.clientWidth);
      const distance = (progress.current - g.initial) * width;
      const last = g.samples[g.samples.length - 1];
      const release = touchReleaseSample(g.samples, {
        x: touch?.clientX ?? last.x, y: touch?.clientY ?? last.y, time: motionTimestamp(event.timeStamp),
      }, false);
      let velocity = estimateTouchVelocity([...g.samples, release], false).x * -direction;
      if (velocity * distance < 0) {
        // Measure from the recent signed extreme to the last MOVE. An UP
        // correction alone cannot establish a reversal.
        const sign = Math.sign(distance) * -direction;
        const reversal = g.samples.reduce((max, sample) => Math.max(max, (sample.x - last.x) * sign), 0);
        if (reversal < 12) velocity = 0;
      }
      const fling = Math.abs(velocity) > .15 && Math.abs(distance) > 18;
      const target = fling ? (velocity > 0 ? 1 : 0)
        : Math.abs(distance) >= Math.min(80, width * .22) ? (distance > 0 ? 1 : 0) : g.originTarget;
      settleRef.current(target, undefined, velocity);
    };
    window.addEventListener('keydown',key,true);window.addEventListener('omi-library-back',back,true);window.addEventListener('omi-reader-back',back,true);window.addEventListener('omi-mobile-sheet-dismiss',dismiss);
    window.addEventListener('touchstart',down,{capture:true,passive:true});window.addEventListener('touchmove',move,{capture:true,passive:false});window.addEventListener('touchend',end,{capture:true,passive:false});window.addEventListener('touchcancel',end,{capture:true,passive:false});
    return()=>{
      handleDrag.current=null;
      window.clearTimeout(clickTimeout);
      motion.current?.cancel();motion.current=null;const index=sheets.indexOf(element);if(index>=0)sheets.splice(index,1);
      window.removeEventListener('keydown',key,true);window.removeEventListener('omi-library-back',back,true);window.removeEventListener('omi-reader-back',back,true);window.removeEventListener('omi-mobile-sheet-dismiss',dismiss);
      window.removeEventListener('touchstart',down,true);window.removeEventListener('touchmove',move,true);window.removeEventListener('touchend',end,true);window.removeEventListener('touchcancel',end,true);
      if(element.contains(document.activeElement) && document.activeElement instanceof HTMLElement)document.activeElement.blur();
      if(previous?.isConnected)previous.focus({preventScroll:true});
    };
  },[]);
  return createPortal(<div className={`mobile-sheet-overlay ${side?'is-side-drawer':''} ${side==='right'?'is-right-drawer':''} ${overlayClassName}`} onClick={event=>{if(event.target===event.currentTarget||event.target===backdrop.current){event.preventDefault();event.stopPropagation();if(!closing.current)settle(0);}}}>
    <div className="mobile-sheet-backdrop" ref={backdrop} style={{opacity:0}} aria-hidden="true"/>
    <section className={`mobile-sheet${showHeading ? '' : ' is-headingless'}`} ref={panel} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
      onClickCapture={event => {
        if (!suppressClick.current) return;
        suppressClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}>
      {showHandle&&!side&&<div className="mobile-sheet-grab-area" onPointerDown={startHandleDrag} onPointerMove={moveHandleDrag} onPointerUp={event=>endHandleDrag(event)} onPointerCancel={event=>endHandleDrag(event,true)} onLostPointerCapture={event=>{if(event.target===event.currentTarget)endHandleDrag(event,true);}}><div className="mobile-sheet-handle" aria-hidden="true"/></div>}
      {showHeading&&<header className="mobile-sheet-heading"><h2>{title}</h2>{!side&&showClose&&<button onClick={()=>settle(0)} aria-label={tr`关闭${title}`}>{t("完成")}</button>}</header>}
      <div className="mobile-sheet-content" ref={content}>{children}</div>
    </section>
  </div>,document.body);
}
