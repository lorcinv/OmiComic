import { isAndroid } from '../platform';
import { t } from '../i18n';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import {
  acceleratedMouseVelocity, advanceInertia, estimateReleaseVelocity, MIN_MOTION_SPEED,
  MOTION_SAMPLE_WINDOW_MS, motionTimestamp, recordMotionSample, type MotionSample,
} from '../reader/motion';
import type { 阅读页面项 } from '../types';
import DetailPagePreview from './DetailPagePreview';
import type { DocumentSource } from '../reader/documentSource';
import {requestMobilePagePreview} from '../reader/mobilePagePreviews';

type MouseDrag = { id: number; x: number; left: number; moved: boolean; samples: MotionSample[] };

function previewReleaseVelocity(gesture: MouseDrag, release: PointerEvent<HTMLDivElement>) {
  const { samples, x } = gesture;
  const time = motionTimestamp(release.timeStamp);
  if (time - samples[samples.length - 1].time >= MOTION_SAMPLE_WINDOW_MS || Math.abs(release.clientX - x) <= 18) return 0;
  recordMotionSample(samples, release, time);
  const raw = -estimateReleaseVelocity(samples, false).x, speed = Math.abs(raw);
  if (speed <= .45 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 0;
  const t = Math.min(1, (speed - .45) / .45);
  const gain = t * t * (3 - 2 * t);
  return Math.max(-12, Math.min(12, acceleratedMouseVelocity(raw) * gain));
}

export default function MobileReaderPreviews({ pages, current, currentGroup, followingProgress = false, rtl = false, width, onPage, onScrubbingChange, nativeImage, nativeImages, nativePages, nativeRadius = 0, documentSource, onMouseEnter, onMouseLeave }: {
  pages: 阅读页面项[]; current: number; width: number; onPage: (index: number, scrubbing?: boolean) => void; nativeImage?: string | null;
  currentGroup?: readonly number[]; followingProgress?: boolean; rtl?: boolean;
  onScrubbingChange?: (scrubbing: boolean) => void;
  nativeImages?: Record<number, { url: string; native?: boolean; error?: string | null; prefetchFailed?: boolean }>; nativeRadius?: number; nativePages?: readonly number[];
  documentSource?: DocumentSource; onMouseEnter?: () => void; onMouseLeave?: () => void;
}) {
  const stride=width+8;
  // Keep browser scrolling LTR; only map visual positions to source pages.
  // This avoids differing negative scrollLeft conventions in Android WebViews.
  const visualIndex=(index:number)=>rtl?pages.length-1-index:index;
  const sourceIndex=visualIndex;
  const rail=useRef<HTMLDivElement>(null), programmatic=useRef<number|null>(null), timer=useRef<ReturnType<typeof setTimeout>>();
  const moving=useRef(false), requested=useRef(current), align=useRef<number|null>(visualIndex(current)*stride);
  const pending=useRef<number[]>([]);
  const progressTarget=useRef<number|null>(null);
  const progressOrigin=useRef<number|null>(null);
  if(followingProgress)progressTarget.current=current;
  const ownsScroll=useRef(false),publishTimer=useRef<ReturnType<typeof setTimeout>>(),lastPublish=useRef(-Infinity),lastSent=useRef(current);
  const publishAt = useRef(0), stableTimer = useRef<ReturnType<typeof setTimeout>>();
  const lastScroll = useRef<{left:number; time:number}>(), changedAt = useRef(0), touch = useRef(false);
  const scrubbing = useRef(false), scrubCallback = useRef(onScrubbingChange);
  scrubCallback.current = onScrubbingChange;
  const reportScrubbing = (active: boolean) => {
    if (scrubbing.current === active) return;
    scrubbing.current = active;
    scrubCallback.current?.(active);
  };
  const stopPublishing = () => {
    clearTimeout(timer.current);
    clearTimeout(publishTimer.current);
    clearTimeout(stableTimer.current);
    publishTimer.current = stableTimer.current = undefined;
    lastScroll.current = undefined;
    requested.current = lastSent.current;
    moving.current = false;
    reportScrubbing(false);
  };
  const direction=useRef(rtl?-1:1),lastOffset=useRef(visualIndex(current)*stride);
  const drag = useRef<MouseDrag | null>(null);
  const suppressClick = useRef(false), inertiaFrame = useRef<number | null>(null);
  const cancelMouseMotion = () => {
    if (inertiaFrame.current === null && !drag.current) return;
    if (inertiaFrame.current !== null) cancelAnimationFrame(inertiaFrame.current);
    drag.current = null;
    inertiaFrame.current = null;
    stopPublishing();
    // A scroll event from the last animation frame may still be queued.
    programmatic.current = rail.current?.scrollLeft ?? null;
  };
  const onPageRef=useRef(onPage);onPageRef.current=onPage;
  const publish = () => {
    publishTimer.current = undefined;
    const target = requested.current;
    if (target === lastSent.current) return;
    lastSent.current = target;
    lastPublish.current = Date.now();
    pending.current.push(target);
    if (scrubbing.current && (touch.current || drag.current || inertiaFrame.current !== null)) onPageRef.current(target, true);
    else onPageRef.current(target);
  };
  const requestPage = (index: number, immediate = false, interval = 100) => {
    if (immediate) stopPublishing();
    requested.current = index;
    if (index === lastSent.current && publishTimer.current === undefined) return;
    const now = Date.now(), due = lastPublish.current + interval;
    if (immediate || due <= now) {
      clearTimeout(publishTimer.current);
      publish();
    } else if (publishTimer.current === undefined || due < publishAt.current) {
      // The timer always uses the latest target. A faster fling cannot defer it.
      clearTimeout(publishTimer.current);
      publishAt.current = due;
      publishTimer.current = setTimeout(publish, due - now);
    }
  };
  const scrollPage = (left: number, index: number) => {
    const now = Date.now(), previous = lastScroll.current;
    const changed = !scrubbing.current || requested.current !== index;
    reportScrubbing(true);
    if (!isAndroid() && !touch.current) return requestPage(index);
    const speed = previous ? Math.abs(left - previous.left) / Math.max(1, now - previous.time) : Infinity;
    lastScroll.current = { left, time: now };
    if (changed) changedAt.current = now;
    if (changed || speed >= 1.2) {
      clearTimeout(stableTimer.current);
      stableTimer.current = undefined;
    }
    requestPage(index, false, speed < .35 ? 32 : speed < 1.2 ? 64 : 100);
    if (speed < 1.2 && stableTimer.current === undefined) {
      // Stability is measured from crossing a page boundary, not the last pixel.
      stableTimer.current = setTimeout(() => {
        stableTimer.current = undefined;
        clearTimeout(publishTimer.current);
        // Update the counter even at low speed. During touch momentum a
        // page can remain centred for 32 ms without the gesture ending.
        // Only scrollend or the idle fallback releases body admission.
        if (!touch.current && !drag.current && inertiaFrame.current === null) reportScrubbing(false);
        publish();
      }, Math.max(0, changedAt.current + 32 - now));
    }
  };
  const [offset,setOffset]=useState(visualIndex(current)*stride), [viewport,setViewport]=useState(360);
  const [progressSettled, setProgressSettled] = useState(true);
  useEffect(() => {
    if (!isAndroid() || !followingProgress) {
      setProgressSettled(true);
      return;
    }
    setProgressSettled(false);
    const timerId = window.setTimeout(() => setProgressSettled(true), 120);
    return () => window.clearTimeout(timerId);
  }, [followingProgress, current]);
  const geometry=useRef({stride,viewport,rtl,count:pages.length,pages,current,followingProgress});
  const settled=useRef({center:current,pages:new Set<number>()});
  if(settled.current.center!==current)settled.current={center:current,pages:new Set()};
  const nativeTargets=new Set((nativePages??Array.from({length:nativeRadius*2+1},(_,i)=>current-nativeRadius+i)).filter(index=>index>=0&&index<pages.length&&Math.abs(index-current)<=nativeRadius));
  for(const index of nativeTargets){
    if(nativeImages?.[index]?.url||nativeImages?.[index]?.error||nativeImages?.[index]?.prefetchFailed)settled.current.pages.add(index);
  }
  useLayoutEffect(() => {
    const el=rail.current!; const resize=() => setViewport(el.clientWidth);
    resize(); const observer=new ResizeObserver(resize); observer.observe(el);
    const strip = el.parentElement!;
    const footer = strip.closest('.reader-layout:not(.is-mobile-reader)')?.querySelector<HTMLElement>('.reader-footer');
    if (footer) {
      const position = () => strip.style.setProperty('--reader-footer-preview-offset',
        (footer.offsetHeight + (footer.classList.contains('is-controls-hidden') ? 2 : 10)) + 'px');
      position();
      const footerObserver = new ResizeObserver(position);
      footerObserver.observe(footer);
      return () => { footerObserver.disconnect(); observer.disconnect(); };
    }
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const previous = geometry.current;
    if (followingProgress) {
      if (!previous.followingProgress) progressOrigin.current = previous.current;
      else if (current !== previous.current) progressOrigin.current = null;
    }
    const mouseActive = inertiaFrame.current !== null || drag.current !== null;
    const reordered = previous.rtl !== rtl || rtl && previous.count !== pages.length
      || mouseActive && (previous.pages !== pages || previous.count !== pages.length);
    const resized = previous.stride !== stride || Math.abs(previous.viewport - viewport) >= 1;
    geometry.current = {stride,viewport,rtl,count:pages.length,pages,current,followingProgress};
    if (mouseActive && (reordered || previous.followingProgress !== followingProgress || previous.stride !== stride)) {
      cancelMouseMotion();
    }
    // Pointer-up may land beyond the last move. The committed reader page
    // owns the alignment even when the previous progress target never arrived.
    if(reordered || previous.followingProgress && !followingProgress){
      stopPublishing();
      pending.current=[];drag.current=null;ownsScroll.current=false;moving.current=false;
      progressTarget.current=null;requested.current=current;lastSent.current=current;
      // A single pending progress tap may briefly echo the exact pre-tap
      // body. Keep its scroll position until the body catches up. A drag
      // invalidates that origin on the first changed progress sample.
      const echo=!reordered && current===progressOrigin.current && current!==previous.current;
      progressOrigin.current=null;
      direction.current=rtl?-1:1;lastOffset.current=visualIndex(echo?previous.current:current)*stride;
      align.current=lastOffset.current;setOffset(lastOffset.current);return;
    }
    if(!followingProgress&&progressTarget.current!==null){
      const target=progressTarget.current;
      if(current!==target&&!currentGroup?.includes(target))return;
      stopPublishing();
      progressTarget.current=null;requested.current=target;lastSent.current=target;pending.current=[];
      ownsScroll.current=true;moving.current=false;align.current=visualIndex(target)*stride;setOffset(align.current);return;
    }
    // Reader updates caused by this strip must not scroll it a second time.
    // A paired-page reader may report the other page in the same group.
    if(!resized && !followingProgress){
      let acknowledged=-1;
      for(let i=pending.current.length-1;i>=0;i--)if(pending.current[i]===current||currentGroup?.includes(pending.current[i])){acknowledged=i;break;}
      if(acknowledged>=0){pending.current.splice(0,acknowledged+1);return;}
      if (mouseActive && current !== previous.current) {
        // An unacknowledged change comes from outside the filmstrip.
        cancelMouseMotion();
        ownsScroll.current = false;
      } else if (scrubbing.current && current !== previous.current && !currentGroup?.includes(requested.current)) {
        // Late panorama feedback must never reposition a manually scrolled strip.
        stopPublishing();
      }
      if(ownsScroll.current||moving.current||current===requested.current||currentGroup?.includes(requested.current))return;
    }
    if(resized&&moving.current&&!followingProgress)return;
    stopPublishing();
    requested.current=current;lastSent.current=current;
    pending.current=[];
    // Outside explicit progress seeks, keep the current page inside a central
    // band. A normal page turn need not drag it back to the exact centre.
    const left=rail.current?.scrollLeft??0,slack=Math.min(Math.max(stride,viewport*.24),Math.max(0,(viewport-width)/2-8)),target=visualIndex(current)*stride;
    const next=followingProgress||resized?target:Math.max(target-slack,Math.min(target+slack,left));
    if(Math.abs(next-left)<1)return;
    align.current=next;setOffset(next);
  }, [current,stride,viewport,followingProgress,pages,pages.length,rtl]);
  useLayoutEffect(() => {
    if(!rail.current || align.current===null || Math.abs(offset-align.current)>.01) return;
    // Mount the destination's virtual pages before an explicit progress seek.
    // User scrolling never schedules a second positioning operation.
    rail.current.scrollTo({left:align.current,behavior:'instant'});
    programmatic.current=rail.current.scrollLeft;align.current=null;
  }, [offset,current,stride,viewport,followingProgress,rtl,pages,pages.length]);
  useEffect(() => {
    const el=rail.current;
    const end = () => {
      if (geometry.current.followingProgress || drag.current || inertiaFrame.current !== null) return;
      moving.current = false;
      clearTimeout(timer.current);
      requestPage(requested.current, true);
    };
    el?.addEventListener('scrollend',end);return()=>el?.removeEventListener('scrollend',end);
  }, []);
  useEffect(()=>{
    const external=(event:Event)=>{
      if(event.type==='pointerdown'&&(event.target as Element)?.closest('.mobile-reader-previews'))return;
      cancelMouseMotion();
      stopPublishing();
      progressTarget.current=null;
      if(ownsScroll.current&&rail.current){rail.current.scrollTo({left:rail.current.scrollLeft,behavior:'instant'});programmatic.current=rail.current.scrollLeft;}
      ownsScroll.current=false;moving.current=false;
    };
    document.addEventListener('pointerdown',external,true);window.addEventListener('keydown',external);window.addEventListener('omi-volume-up',external);window.addEventListener('omi-volume-down',external);
    return()=>{document.removeEventListener('pointerdown',external,true);window.removeEventListener('keydown',external);window.removeEventListener('omi-volume-up',external);window.removeEventListener('omi-volume-down',external);};
  },[]);
  useEffect(() => {
    const el = rail.current!;
    if (isAndroid()) return;
    // React delegates wheel passively. A non-passive listener prevents the
    // browser from scrolling the reader a second time on a trackpad.
    const onWheel = (event: WheelEvent) => {
      const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      progressTarget.current = null;
      touch.current = false;
      programmatic.current = null;
      ownsScroll.current = true;
      el.scrollLeft += delta * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientWidth : 1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('wheel', cancelMouseMotion, { capture: true, passive: true });
    return () => {
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('wheel', cancelMouseMotion, true);
    };
  }, []);
  const finish = () => {
    inertiaFrame.current = null;
    moving.current = false;
    clearTimeout(timer.current);
    const left = rail.current!.scrollLeft;
    const index = sourceIndex(Math.max(0, Math.min(pages.length - 1, Math.round(left / stride))));
    setOffset(left);
    requestPage(index, true);
  };
  const finishDrag = (release?: PointerEvent<HTMLDivElement>) => {
    const gesture = drag.current;
    drag.current = null;
    moving.current = false;
    clearTimeout(timer.current);
    if (!gesture?.moved) return false;
    suppressClick.current = true;
    const el = rail.current!;
    let velocity = release ? previewReleaseVelocity(gesture, release) : 0;
    if (Math.abs(velocity) < MIN_MOTION_SPEED || el.scrollWidth <= el.clientWidth) {
      finish();
      return true;
    }
    // Keep fractional pixels between frames, even on integer scrollLeft implementations.
    let position = el.scrollLeft, lastTime = performance.now();
    const tick = (now: number) => {
      const dt = now - lastTime;
      if (dt > 250) return finish();
      lastTime = now;
      const next = advanceInertia(velocity, dt);
      const max = el.scrollWidth - el.clientWidth;
      position = Math.max(0, Math.min(max, position + next.distance));
      el.scrollLeft = position;
      velocity = next.velocity;
      if (position <= 0 || position >= max || Math.abs(velocity) < MIN_MOTION_SPEED) return finish();
      inertiaFrame.current = requestAnimationFrame(tick);
    };
    moving.current = true;
    inertiaFrame.current = requestAnimationFrame(tick);
    return true;
  };
  useLayoutEffect(() => {
    const cancel = () => { cancelMouseMotion(); stopPublishing(); };
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('blur', cancel);
      cancel();
    };
  }, []);
  // Follow the actual offset throughout native inertia. Mount only the visible
  // pages plus one on each side, including during a long fling.
  const center=Math.max(0,Math.min(pages.length-1,offset/stride));
  const releasing = geometry.current.followingProgress && !followingProgress;
  const selected=releasing ? current : progressTarget.current??(ownsScroll.current?sourceIndex(Math.round(center)):current);
  const radius=Math.ceil(viewport/stride/2)+1;
  const start=Math.max(0,Math.floor(center)-radius), end=Math.min(pages.length,Math.ceil(center)+radius+1);
  useEffect(()=>{
    if(!isAndroid()||documentSource||!ownsScroll.current)return;
    // Warm a short directional runway in the same bounded preview cache.
    const requests=Array.from({length:3},(_,step)=>direction.current>0?end+step:start-1-step)
      .filter(index=>index>=0&&index<pages.length).map(sourceIndex).map(index=>requestMobilePagePreview(pages[index],8+Math.abs(index-selected)));
    for(const request of requests)void request.promise.catch(()=>undefined);
    return()=>requests.forEach(request=>request.cancel());
  },[start,end,documentSource,rtl]);
  // The body and tiny previews have separate budgets. A missing body page
  // must not freeze the whole visible strip behind a large source decode.
  return <section onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave} className="mobile-reader-previews" aria-label={t("拖动页面预览")}>
    <div className="mobile-reader-filmstrip" dir="ltr" data-reading-direction={rtl?'rtl':'ltr'} ref={rail} onPointerDown={event=>{
        cancelMouseMotion();
        if(event.pointerType!=='touch'&&(event.button!==0||!event.isPrimary))return;
        touch.current = event.pointerType === 'touch';
        lastScroll.current = {left:event.currentTarget.scrollLeft,time:Date.now()};
        progressTarget.current=null;suppressClick.current=false;programmatic.current=null;moving.current=true;ownsScroll.current=true;clearTimeout(timer.current);
        // Capturing and preventing touch moves disables native fast scrolling.
        if (event.pointerType !== 'touch') {
          const samples: MotionSample[] = [];
          recordMotionSample(samples, event, event.timeStamp);
          drag.current = {id:event.pointerId,x:event.clientX,left:event.currentTarget.scrollLeft,moved:false,samples};
        }
      }} onPointerMove={event=>{
        const gesture=drag.current;if(!gesture||gesture.id!==event.pointerId)return;
        recordMotionSample(gesture.samples, event, event.timeStamp);
        const delta=gesture.x-event.clientX;if(!gesture.moved&&Math.abs(delta)<3)return;
        if(!gesture.moved){gesture.moved=true;event.currentTarget.setPointerCapture(event.pointerId);}
        event.preventDefault();event.currentTarget.scrollLeft=gesture.left+delta;
      }} onPointerUp={event=>{
        if(drag.current?.id!==event.pointerId)return;
        if(finishDrag(event)){event.preventDefault();event.stopPropagation();}
        if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
      }} onPointerCancel={event=>{
        // Native pan takes over with pointercancel and continues after release.
        if(event.pointerType==='touch'){suppressClick.current=true;stopPublishing();return;}
        if(drag.current?.id===event.pointerId)finishDrag();
      }} onLostPointerCapture={event=>{
        // Touch initially captures the pressed thumbnail. Taking that capture
        // for the rail also bubbles the child's lost event through this handler.
        if(event.target===event.currentTarget&&drag.current?.id===event.pointerId)finishDrag();
      }}
      onClickCapture={event=>{if(suppressClick.current){suppressClick.current=false;event.preventDefault();event.stopPropagation();}}}
      onScroll={event => { const left=event.currentTarget.scrollLeft; setOffset(left);
        const expected=programmatic.current; programmatic.current=null;
        // During a rail drag this scroll follows the pointer. A delayed
        // programmatic event must never publish a second body destination.
        if (followingProgress) return;
        if(expected!==null && Math.abs(left-expected)<1) return;
        if(Math.abs(left-lastOffset.current)>1)direction.current=left>lastOffset.current?1:-1;lastOffset.current=left;
        // Native momentum may resume after a slow frame. An idle timer is not
        // evidence that scrolling ended; always follow a real changed offset.
        moving.current=true;ownsScroll.current=true;
        const index=sourceIndex(Math.max(0,Math.min(pages.length-1,Math.round(left/stride))));
        scrollPage(left,index);
        // Older WebViews may omit scrollend. This only ends gesture ownership;
        // it never changes the scroll position after native inertia finishes.
        clearTimeout(timer.current);
        if (inertiaFrame.current === null && !drag.current) {
          timer.current=setTimeout(()=>{moving.current=false;requestPage(requested.current,true);},160);
        }
      }}>
      <div className="mobile-filmstrip-track" style={{width:pages.length*stride+viewport-width-8,paddingLeft:(viewport-width)/2,paddingRight:(viewport-width)/2}}>
        <div style={{width:start*stride,flex:'none'}}/>
        {Array.from({length:end-start},(_,offset)=>pages[sourceIndex(start+offset)]).map(page => {
          const shared = nativeImages?.[page.index];
          const native = page.index===current && nativeImage ? nativeImage
            : shared?.native && shared.url && nativeTargets.has(page.index) && !/\.gif$/i.test(page.name) ? shared.url : undefined;
          return <div key={page.index} className="mobile-filmstrip-page" style={{width}}><DetailPagePreview page={page} selected={page.index===selected} nativeImage={native} documentSource={documentSource} deferColdLoad={isAndroid()&&followingProgress&&!progressSettled} previewPriority={Math.abs(page.index-selected)+(direction.current*(rtl?-1:1)*(page.index-selected)<-1?2:0)} eager onSelect={() => {cancelMouseMotion();progressTarget.current=null;ownsScroll.current=true;moving.current=false;clearTimeout(timer.current);align.current=visualIndex(page.index)*stride;setOffset(align.current);requestPage(page.index,true);}} onOpen={() => {}}/></div>;
        })}
      </div>
    </div>
  </section>;
}
