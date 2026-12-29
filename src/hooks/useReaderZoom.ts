import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { animateReaderMotion, zoomRestoreProgress } from '../reader/transitionAnimation';
import { readerMotionStyle } from '../reader/cssMotion';
import { holdDisplaySampling, noteDisplaySamplingMotion } from '../reader/displaySampling';
import { advanceInertia, estimateReleaseVelocity, estimateTouchVelocity, mouseDragGain, MAX_MOTION_SPEED, touchInertiaTime, type MotionSample } from '../reader/motion';
import { rotatedBoundingSize } from '../reader/layout';
import { primaryModifier } from '../platform';

type View = { scale: number; x: number; y: number };
const initial: View = { scale: 1, x: 0, y: 0 };
let nextZoomAnimId = 0;
export const MIN_READER_ZOOM = .25, MAX_READER_ZOOM = 6;
export const READER_DOUBLE_TAP_ZOOM = 2;
export function isReaderCenter(x: number, y: number, box: Pick<DOMRect, 'left'|'top'|'width'|'height'>) {
  const rx=(x-box.left)/box.width,ry=(y-box.top)/box.height;
  return rx>=.25&&rx<=.75&&ry>=.25&&ry<=.75;
}
export default function useReaderZoom(stage: RefObject<HTMLDivElement>, resetKey: string, options: {panorama?: boolean; vertical?: boolean; pageSwipe?: boolean; doubleTapZoom?: boolean; nativeZoomAnim?: boolean | (() => boolean); suppressPanoramaPan?: (x: number, y: number) => boolean; rotation?: number; domRotated?: boolean | (() => boolean); onBegin?:()=>void} = {}) {
  const [view, setView] = useState(initial), current = useRef(initial), committedScale = useRef(initial.scale), config=useRef(options);config.current=options;
  const points = useRef(new Map<number, {x:number;y:number}>());
  const drag = useRef<{x:number;y:number;view:View;distance:number}|null>(null);
  const cachedLimits = useRef<{scale:number;minX:number;maxX:number;minY:number;maxY:number}|null>(null);
  const panFrame = useRef<number|null>(null);
  const pendingPan = useRef<View|null>(null);
  const gesture = useRef(false), pinching = useRef(false), lastTap = useRef({time:0,x:0,y:0});
  const animation = useRef(() => {}), zoomAnimating = useRef(false);
  const pendingNativeZoomAnim = useRef<{ id: number; duration: number; restoring: boolean } | null>(null);
  const zoomAnchor = useRef<{x:number;y:number}|null>(null);
  const momentum = useRef<number | null>(null), samples = useRef<MotionSample[]>([]);
  const momentumHold = useRef<(() => void) | null>(null);
  const panned = useRef(false), caught = useRef(false);
  const stoppedInertiaTap = useRef(false);
  const stopMomentum = () => {
    if(momentum.current!==null)cancelAnimationFrame(momentum.current);
    momentum.current=null;
    momentumHold.current?.();
    momentumHold.current = null;
  };
  const clearPendingPan = (flush = false) => {
    if(panFrame.current!==null){cancelAnimationFrame(panFrame.current);panFrame.current=null;}
    const next=pendingPan.current;pendingPan.current=null;
    if(flush&&next)apply(next,true,false);
  };
  const useNativeZoomAnim = () => typeof config.current.nativeZoomAnim === 'function' ? config.current.nativeZoomAnim() : Boolean(config.current.nativeZoomAnim);
  const isDomRotated = () => typeof config.current.domRotated === 'function' ? config.current.domRotated() : config.current.domRotated !== false;
  const clearNativeZoomAnim = () => {
    pendingNativeZoomAnim.current = null;
    if (stage.current) delete stage.current.dataset.readerZoomAnim;
  };
  const endRestore = () => { stage.current?.removeAttribute('data-reader-restoring'); };
  const interrupt = () => {
    stopMomentum();
    clearPendingPan(false);
    cachedLimits.current = null;
    animation.current();
    endRestore();
    zoomAnchor.current = null;
    if (zoomAnimating.current) {
      zoomAnimating.current = false;
      if (current.current.scale !== committedScale.current) commitCurrent();
    }
  };
  const pageOverflow = useRef<number | null>(null);
  const spreadSize = (fit?: {width:number;height:number}) => {
    const element=stage.current;
    if(fit)return fit;
    const content=element?.querySelector('.reader-page-spread')?.getBoundingClientRect();
    const old=Number(element?.dataset.readerZoom)||current.current.scale;
    return {width:(content?.width??0)/old,height:(content?.height??0)/old};
  };
  const rotatedSpreadSize = (fit?: {width:number;height:number}) => {
    const raw = spreadSize(fit);
    const rotation = config.current.rotation ?? 0;
    if (Math.abs(rotation) <= 0.001) return raw;
    return (!isDomRotated() || Boolean(fit)) ? rotatedBoundingSize(raw, rotation) : raw;
  };
  const origin = (box: DOMRect, fit?: {width:number;height:number}) => {
    const element=stage.current,center={x:box.left+box.width/2,y:box.top+box.height/2};
    if(!element||!config.current.doubleTapZoom||config.current.panorama)return center;
    const style=getComputedStyle(element),padding=(key:'paddingLeft'|'paddingRight'|'paddingTop'|'paddingBottom')=>parseFloat(style[key])||0;
    const left=padding('paddingLeft'),right=padding('paddingRight'),top=padding('paddingTop'),bottom=padding('paddingBottom');
    if (Math.abs(config.current.rotation ?? 0) > 0.001) {
      return {x:box.left+left+(box.width-left-right)/2,y:box.top+top+(box.height-top-bottom)/2};
    }
    const size = rotatedSpreadSize(fit);
    // The ordinary Android page is fitted inside stable safe padding. Its
    // transform origin is that fitted box, not the full-bleed canvas centre.
    return {x:box.left+left+Math.max(box.width-left-right,size.width)/2-element.scrollLeft,
      y:box.top+top+Math.max(box.height-top-bottom,size.height)/2-element.scrollTop};
  };
  const panLimits = (scale: number, fit?: {width:number;height:number}) => {
    const clampedScale = Math.max(MIN_READER_ZOOM, Math.min(MAX_READER_ZOOM, scale));
    const element=stage.current,viewport=element?.getBoundingClientRect();
    const size = rotatedSpreadSize(fit);
    const maxX=viewport?(size.width*clampedScale-viewport.width)/2:0;
    const maxY=viewport?(size.height*clampedScale-viewport.height)/2:0;
    const center=viewport?origin(viewport,fit):null;
    const shiftX=viewport&&center?center.x-viewport.left-viewport.width/2:0,shiftY=viewport&&center?center.y-viewport.top-viewport.height/2:0;
    const panorama=config.current.panorama,vertical=config.current.vertical;
    const minX = panorama&&!vertical?0:Math.min(0,-maxX-shiftX);
    const maxBoundX = panorama&&!vertical?0:Math.max(0,maxX-shiftX);
    const minY = panorama&&vertical?0:Math.min(0,-maxY-shiftY);
    const maxBoundY = panorama&&vertical?0:Math.max(0,maxY-shiftY);
    return { scale: clampedScale, minX, maxX: maxBoundX, minY, maxY: maxBoundY };
  };
  const constrain = (next: View, fit?: {width:number;height:number}): View => {
    const clampedScale = Math.max(MIN_READER_ZOOM, Math.min(MAX_READER_ZOOM, next.scale));
    const limits = !fit && cachedLimits.current && cachedLimits.current.scale === clampedScale
      ? cachedLimits.current
      : panLimits(clampedScale, fit);
    // Preserve the original fitted pose at 100%, while allowing enlarged
    // content to reach either edge of the full canvas, including the cutout.
    return {scale:limits.scale,x:Math.max(limits.minX,Math.min(limits.maxX,next.x)),y:Math.max(limits.minY,Math.min(limits.maxY,next.y))};
  };
  const hasRotatedOverflow = () => {
    if (config.current.panorama || Math.abs(config.current.rotation ?? 0) <= 0.001) return false;
    const viewport = stage.current?.getBoundingClientRect();
    if (!viewport) return false;
    const size = rotatedSpreadSize();
    return size.width * current.current.scale > viewport.width + 1 || size.height * current.current.scale > viewport.height + 1;
  };
  const applyDomTransform = (value: View) => {
    const spread = stage.current?.querySelector<HTMLElement>('.reader-page-spread');
    if (!spread) return;
    const motion = readerMotionStyle(
      value.x,
      value.y,
      config.current.panorama ? 1 : value.scale,
      config.current.panorama ? (config.current.vertical ? 'vertical' : 'horizontal') : undefined,
      config.current.panorama || !isDomRotated() ? 0 : (config.current.rotation ?? 0),
    );
    if ('translate' in motion && motion.translate !== undefined) spread.style.translate = String(motion.translate);
    if ('rotate' in motion && motion.rotate !== undefined) spread.style.rotate = String(motion.rotate);
    else if (!('transform' in motion)) spread.style.removeProperty('rotate');
    if ('scale' in motion && motion.scale !== undefined) spread.style.scale = String(motion.scale);
    if ('transform' in motion && motion.transform !== undefined) spread.style.transform = String(motion.transform);
  };
  const commitCurrent = () => {
    committedScale.current = current.current.scale;
    setView(current.current);
  };
  const apply = (next: View, bounded=true, commitReact=true) => {
    const value=bounded?constrain(next):next;
    if(value.scale===current.current.scale&&value.x===current.current.x&&value.y===current.current.y){
      if(commitReact)commitCurrent();
      return;
    }
    // Separate wheel notches belong to one zoom gesture. Do not sharpen the
    // image in each short pause between them.
    noteDisplaySamplingMotion(160);
    current.current=value;
    if (!commitReact && value.scale === committedScale.current) {
      applyDomTransform(value);
      return;
    }
    committedScale.current=value.scale;
    setView(value);
  };
  const sample = (point: MotionSample) => {
    samples.current.push(point);
    samples.current=samples.current.filter(value=>value.time>=point.time-120);
  };
  const samplePointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && typeof e.nativeEvent?.getCoalescedEvents === 'function') {
      const coalesced = e.nativeEvent.getCoalescedEvents();
      if (coalesced.length) {
        for (const point of coalesced) sample({ x: point.clientX, y: point.clientY, time: point.timeStamp });
        return;
      }
    }
    sample({ x: e.clientX, y: e.clientY, time: e.timeStamp });
  };
  const coast = (release: MotionSample, pointerType = 'touch') => {
    // Estimate from held movement, then attenuate a pause before UP separately.
    // A delayed/corrected UP must neither reverse the fling nor discard the
    // last two MOVE samples merely because they straddle the sampling window.
    const pause=Math.max(0,release.time-(samples.current.at(-1)?.time??release.time));
    const attenuation=Math.max(0,1-pause/120)**2;
    let vx: number, vy: number;
    if (pointerType === 'mouse') {
      const rawX = estimateReleaseVelocity(samples.current, false).x;
      const rawY = estimateReleaseVelocity(samples.current, true).y;
      const speed = Math.hypot(rawX, rawY);
      const factor = speed > 0 ? Math.min(MAX_MOTION_SPEED, speed * mouseDragGain(speed)) / speed : 0;
      vx = rawX * factor * attenuation;
      vy = rawY * factor * attenuation;
    } else {
      vx=Math.max(-4,Math.min(4,estimateTouchVelocity(samples.current,false).x))*attenuation;
      vy=Math.max(-4,Math.min(4,estimateTouchVelocity(samples.current,true).y))*attenuation;
    }
    if(config.current.panorama){if(config.current.vertical)vy=0;else vx=0;}
    if(Math.abs(vx)<.08)vx=0;if(Math.abs(vy)<.08)vy=0;
    if(!vx&&!vy)return;
    cachedLimits.current = panLimits(current.current.scale);
    const decay=pointerType==='mouse'?undefined:touchInertiaTime(Math.hypot(vx,vy));let previous=performance.now();
    const frame=(now:number)=>{
      momentum.current=null;
      const elapsed=Math.min(pointerType === 'mouse' ? 34 : 64,Math.max(0,now-previous));previous=now;
      const dx=advanceInertia(vx,elapsed,decay),dy=advanceInertia(vy,elapsed,decay);
      const next={...current.current,x:current.current.x+dx.distance,y:current.current.y+dy.distance};
      apply(next, true, false);
      // Stop axes independently at the image edge; inertia never turns a page.
      vx=Math.abs(next.x-current.current.x)>.01?0:dx.velocity;
      vy=Math.abs(next.y-current.current.y)>.01?0:dy.velocity;
      if(Math.abs(vx)>.015||Math.abs(vy)>.015)momentum.current=requestAnimationFrame(frame);
      else{momentumHold.current?.();momentumHold.current=null;cachedLimits.current=null;commitCurrent();}
    };
    if (pointerType === 'mouse') momentumHold.current ??= holdDisplaySampling();
    momentum.current=requestAnimationFrame(frame);
  };
  const reset=(notify=true)=>{
    interrupt();
    if(notify)config.current.onBegin?.();
    const captured=[...points.current.keys()];points.current.clear();drag.current=null;gesture.current=false;pinching.current=false;lastTap.current={time:0,x:0,y:0};
    samples.current=[];panned.current=false;caught.current=false;
    for(const id of captured)if(stage.current?.hasPointerCapture?.(id))stage.current.releasePointerCapture(id);
    const from=current.current;
    if(!notify||from.scale===1&&from.x===0&&from.y===0){clearNativeZoomAnim();current.current=initial;committedScale.current=initial.scale;setView(initial);return;}
    if(useNativeZoomAnim()&&stage.current){
      pendingNativeZoomAnim.current={id:++nextZoomAnimId,duration:260,restoring:true};
      current.current=initial;committedScale.current=initial.scale;
      setView(initial);
      return;
    }
    stage.current?.setAttribute('data-reader-restoring','true');
    if(!config.current.panorama){
      zoomAnimating.current=true;
      animation.current=animateReaderMotion(280,progress=>{
        const remaining=1-zoomRestoreProgress(progress);
        const next={scale:1+(from.scale-1)*remaining,x:from.x*remaining,y:from.y*remaining};
        noteDisplaySamplingMotion(160);
        current.current=next;
        applyDomTransform(next);
        if(stage.current)stage.current.dataset.readerZoom=String(next.scale);
      },()=>{zoomAnimating.current=false;commitCurrent();endRestore();});
      return;
    }
    animation.current=animateReaderMotion(300,progress=>{
      const remaining=1-zoomRestoreProgress(progress);
      apply({scale:1+(from.scale-1)*remaining,x:from.x*remaining,y:from.y*remaining},false);
    },endRestore);
  };
  useLayoutEffect(()=>{reset(false);return interrupt;},[resetKey]);
  useLayoutEffect(()=>{if(!options.panorama)apply(current.current);},[options.rotation]);
  useLayoutEffect(()=>{const pending=pendingNativeZoomAnim.current;if(!pending||!stage.current)return;pendingNativeZoomAnim.current=null;stage.current.dataset.readerZoomAnim=`${pending.id}:${pending.duration}:${pending.restoring?1:0}`;},[view]);
  useLayoutEffect(()=>{
    if(stage.current?.dataset.mobileSwiping==='true')return;
    if(zoomAnimating.current||(current.current.scale===committedScale.current&&(current.current.x!==view.x||current.current.y!==view.y))){
      applyDomTransform(current.current);
    }
  });
  useEffect(()=>{
    const stop=()=>{interrupt();samples.current=[];};
    const outside=(event:PointerEvent)=>{if(!stage.current?.contains(event.target as Node))stopMomentum();};
    window.addEventListener('blur',stop);window.addEventListener('resize',stop);
    window.addEventListener('pointerdown',outside,true);
    document.addEventListener('visibilitychange',stop);
    return()=>{window.removeEventListener('blur',stop);window.removeEventListener('resize',stop);window.removeEventListener('pointerdown',outside,true);document.removeEventListener('visibilitychange',stop);};
  },[]);
  const setScale=(scale:number)=>{clearNativeZoomAnim();interrupt();config.current.onBegin?.();apply({scale,x:0,y:0});};
  const toggleAt=(clientX:number,clientY:number)=>{
    if(Math.abs(current.current.scale-1)>.001){reset();return;}
    const box=stage.current?.getBoundingClientRect();if(!box)return;
    interrupt();config.current.onBegin?.();
    const center=origin(box),from={...current.current},x=clientX-center.x,y=clientY-center.y;
    const ratio=READER_DOUBLE_TAP_ZOOM/from.scale;
    const target=constrain({scale:READER_DOUBLE_TAP_ZOOM,x:x-(x-from.x)*ratio,y:y-(y-from.y)*ratio});
    zoomAnchor.current={x:clientX,y:clientY};
    if(useNativeZoomAnim()&&stage.current){
      pendingNativeZoomAnim.current={id:++nextZoomAnimId,duration:240,restoring:false};
      current.current=target;committedScale.current=target.scale;
      setView(target);
      return;
    }
    if(!config.current.panorama){
      zoomAnimating.current=true;
      animation.current=animateReaderMotion(220,progress=>{
        const amount=zoomRestoreProgress(progress);
        const next={scale:from.scale+(target.scale-from.scale)*amount,x:from.x+(target.x-from.x)*amount,y:from.y+(target.y-from.y)*amount};
        noteDisplaySamplingMotion(320);
        current.current=next;
        applyDomTransform(next);
        if(stage.current)stage.current.dataset.readerZoom=String(next.scale);
      },()=>{zoomAnimating.current=false;commitCurrent();});
      return;
    }
    animation.current=animateReaderMotion(220,progress=>{
      // Bound the destination once, then interpolate the fitted page and its
      // offset together. Re-clamping against full-bleed edges each frame would
      // switch centres as the growing page crosses its original safe margin.
      const amount=zoomRestoreProgress(progress);
      apply({scale:from.scale+(target.scale-from.scale)*amount,x:from.x+(target.x-from.x)*amount,y:from.y+(target.y-from.y)*amount},false);
    });
  };
  useEffect(()=>{
    const element=stage.current;if(!element)return;
    const wheel=(e:WheelEvent)=>{
      stopMomentum();
      if(!primaryModifier(e))return;
      clearNativeZoomAnim();
      e.preventDefault();e.stopPropagation();interrupt();config.current.onBegin?.();
      const box=element.getBoundingClientRect(),old=current.current;
      const scale=Math.max(MIN_READER_ZOOM,Math.min(MAX_READER_ZOOM,old.scale*Math.exp(-e.deltaY*.002)));
      const center=origin(box),x=e.clientX-center.x,y=e.clientY-center.y,ratio=scale/old.scale;
      if (config.current.panorama) zoomAnchor.current = { x: e.clientX, y: e.clientY };
      apply({scale,x:x-(x-old.x)*ratio,y:y-(y-old.y)*ratio});
    };
    element.addEventListener('wheel',wheel,{passive:false});
    return()=>element.removeEventListener('wheel',wheel);
  },[stage]);
  const base=()=>{
    const values=[...points.current.values()];if(!values.length)return;
    const a=values[0],b=values[1]??a;
    drag.current={x:(a.x+b.x)/2,y:(a.y+b.y)/2,view:{...current.current},distance:Math.hypot(a.x-b.x,a.y-b.y)};
  };
  const down=(e:ReactPointerEvent<HTMLDivElement>)=>{
    if((e.target as Element).closest('button,input,a,select,textarea')||e.button>0)return false;
    if(!points.current.size){caught.current=momentum.current!==null;panned.current=false;}
    clearNativeZoomAnim();
    interrupt();
    pageOverflow.current = null;
    points.current.set(e.pointerId,{x:e.clientX,y:e.clientY});base();
    samples.current=[];sample({x:e.clientX,y:e.clientY,time:e.timeStamp});
    if(points.current.size>1)pinching.current=true;
    if(points.current.size===1&&(current.current.scale>1||hasRotatedOverflow()))cachedLimits.current=panLimits(current.current.scale);
    else cachedLimits.current=null;
    if(points.current.size>1||!config.current.panorama&&(current.current.scale>1||hasRotatedOverflow())){
      if(!gesture.current)config.current.onBegin?.();
      gesture.current=true;e.currentTarget.setPointerCapture(e.pointerId);e.preventDefault();return true;
    }
    return false;
  };
  const move=(e:ReactPointerEvent<HTMLDivElement>)=>{
    const hadOverflow = pageOverflow.current !== null && Math.abs(pageOverflow.current) > 0.5;
    pageOverflow.current = null;
    if(!points.current.has(e.pointerId))return false;
    points.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
    const start=drag.current;if(!start)return false;
    const values=[...points.current.values()],a=values[0],b=values[1]??a;
    if(values.length>1&&start.distance>0){
      samples.current=[];
      const box=stage.current!.getBoundingClientRect(),cx=(a.x+b.x)/2,cy=(a.y+b.y)/2;
      const scale=Math.max(MIN_READER_ZOOM,Math.min(MAX_READER_ZOOM,start.view.scale*Math.hypot(a.x-b.x,a.y-b.y)/start.distance)),ratio=scale/start.view.scale;
      const center=origin(box);
      apply({scale,x:cx-center.x-(start.x-center.x-start.view.x)*ratio,y:cy-center.y-(start.y-center.y-start.view.y)*ratio});
      gesture.current=true;e.preventDefault();return true;
    }
    if(config.current.panorama){
      if(gesture.current)return true;
      if(current.current.scale>1&&!config.current.suppressPanoramaPan?.(start.x,start.y)){
        pendingPan.current={...current.current,x:start.view.x+a.x-start.x,y:start.view.y+a.y-start.y};
        if(panFrame.current===null){
          panFrame.current=requestAnimationFrame(()=>{
            panFrame.current=null;
            const next=pendingPan.current;pendingPan.current=null;
            if(next)apply(next,true,false);
          });
        }
        if(e.pointerType==='mouse')samplePointer(e);else sample({x:a.x,y:a.y,time:e.timeStamp});
        if(Math.hypot(a.x-start.x,a.y-start.y)>=8)panned.current=true;
      }
      return false;
    }
    if(current.current.scale>1||hasRotatedOverflow()){
      // Capturing a zoomed page reserves panning, without consuming a tap.
      if(!pinching.current&&!panned.current&&Math.hypot(a.x-start.x,a.y-start.y)<(e.pointerType==='mouse'?4:8))return false;
      const x=start.view.x+a.x-start.x, y=start.view.y+a.y-start.y;
      const limits=cachedLimits.current&&cachedLimits.current.scale===current.current.scale
        ?cachedLimits.current
        :(cachedLimits.current=panLimits(current.current.scale));
      const clampedX=Math.max(limits.minX,Math.min(limits.maxX,x));
      const overflow=config.current.pageSwipe&&!pinching.current&&e.pointerType==='touch'?x-clampedX:null;
      const crossingOverflow=Boolean(hadOverflow||(overflow!==null&&Math.abs(overflow)>0.5));
      apply({...current.current,x,y}, true, crossingOverflow);
      if(e.pointerType==='mouse')samplePointer(e);else sample({x:a.x,y:a.y,time:e.timeStamp});panned.current=true;
      if(overflow!==null)pageOverflow.current=x-current.current.x;
      gesture.current=true;e.preventDefault();return true;
    }
    return gesture.current;
  };
  const up=(e:ReactPointerEvent<HTMLDivElement>,allowInertia=true)=>{
    stoppedInertiaTap.current=false;
    if(!points.current.has(e.pointerId))return false;
    clearPendingPan(true);
    const start=drag.current,wasGesture=gesture.current,wasPinch=pinching.current;
    let restored=false;
    if(!config.current.doubleTapZoom&&!caught.current&&!panned.current&&!pinching.current&&e.pointerType==='touch'&&Math.abs(current.current.scale-1)>.001&&points.current.size===1&&start&&Math.hypot(e.clientX-start.x,e.clientY-start.y)<8&&isReaderCenter(e.clientX,e.clientY,stage.current!.getBoundingClientRect())){
      const last=lastTap.current;
      if(e.timeStamp-last.time<320&&Math.hypot(e.clientX-last.x,e.clientY-last.y)<30){reset();restored=true;}
      else lastTap.current={time:e.timeStamp,x:e.clientX,y:e.clientY};
    }
    if(!restored&&allowInertia&&!wasPinch&&panned.current&&points.current.size===1&&(current.current.scale>1||hasRotatedOverflow()))
      coast({x:e.clientX,y:e.clientY,time:e.timeStamp},e.pointerType);
    if(!restored&&momentum.current===null&&(panned.current||wasPinch))commitCurrent();
    if(panned.current||caught.current)lastTap.current={time:0,x:0,y:0};
    points.current.delete(e.pointerId);if(points.current.size)base();else{drag.current=null;gesture.current=false;pinching.current=false;if(momentum.current===null)cachedLimits.current=null;}
    const tap=!panned.current&&!wasPinch&&start&&Math.hypot(e.clientX-start.x,e.clientY-start.y)<(e.pointerType==='mouse'?4:8);
    stoppedInertiaTap.current=Boolean(caught.current&&tap);
    return (wasGesture&&!tap)||restored||(caught.current&&!panned.current);
  };
  const cancel=(e:ReactPointerEvent<HTMLDivElement>)=>{
    // Normal pointer-up releases capture too. Only an interrupted live gesture
    // cancels momentum; the ensuing lostpointercapture must not kill its fling.
    if(!points.current.has(e.pointerId))return;
    interrupt();samples.current=[];points.current.delete(e.pointerId);
    if(panned.current||pinching.current)commitCurrent();
    if(points.current.size)base();else{drag.current=null;gesture.current=false;pinching.current=false;}
  };
  const clampPan=(pan:{x:number;y:number},fit:{width:number;height:number})=>{const value=constrain({...current.current,...pan},fit);return {x:value.x,y:value.y};};
  const hasOverflow=()=>Math.abs(current.current.scale-1)>.001||hasRotatedOverflow();
  const panBounds=()=>{const limits=panLimits(current.current.scale);return {minX:limits.minX,maxX:limits.maxX,minY:limits.minY,maxY:limits.maxY,x:current.current.x,y:current.current.y};};
  const panBy=(dx:number,dy:number,settling=false)=>{
    interrupt();
    const before=current.current;
    apply({...before,x:before.x+dx,y:before.y+dy},true,settling);
    // A native stop can arrive after pointerdown. Preserve finger displacement.
    const start=drag.current;
    if(start&&points.current.size===1){
      start.view.x+=current.current.x-before.x;
      start.view.y+=current.current.y-before.y;
    }
  };
  return {active:Math.abs(view.scale-1)>.001,hasOverflow,get scale(){return current.current.scale;},get x(){return current.current.x;},get y(){return current.current.y;},setScale,toggleAt,zoomAnchor,stop:interrupt,canDoubleClick:()=>!panned.current&&!caught.current&&!pinching.current,stoppedInertiaTap:()=>stoppedInertiaTap.current,clampPan,panBounds,panBy,panTo:(x:number,y:number)=>{interrupt();apply({...current.current,x,y});},pageOverflow:()=>pageOverflow.current,reset:()=>reset(),down,move,up,cancel,style:readerMotionStyle(view.x,view.y,options.panorama?1:view.scale,options.panorama?(options.vertical?'vertical':'horizontal'):undefined,options.panorama||(typeof options.domRotated==='function'?!options.domRotated():options.domRotated===false)?0:(options.rotation??0)) as CSSProperties};
}
