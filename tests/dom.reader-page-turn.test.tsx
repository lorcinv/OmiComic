import { expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import useMobilePageSwipe from '../src/hooks/useMobilePageSwipe';
import { pageTurnMotion } from '../src/reader/transitionAnimation';

it('never extends a turn for a same-direction fling on a tablet', () => {
  expect(pageTurnMotion(400, 800, 5).duration).toBe(240);
  expect(pageTurnMotion(400, 800, -5).duration).toBe(280);
  for (const distance of [-2253, 2253]) {
    const slow = pageTurnMotion(distance, 2560, 0).duration;
    for (const speed of [2, 24]) {
      expect(pageTurnMotion(distance, 2560, Math.sign(distance) * speed).duration).toBeLessThanOrEqual(slow);
    }
  }
});

it('stays monotone for pauses, flings and short remaining distances', () => {
  for (const remaining of [-850, -20, .5, 100, 650]) for (const speed of [-12, -.4, 0, .4, 12]) {
    const { duration, progress } = pageTurnMotion(remaining, 891, speed);
    expect(duration).toBeGreaterThanOrEqual(180);
    expect(duration).toBeLessThanOrEqual(340);
    expect(progress(.5)).toBe(.875);
    expect(progress(1000 / 60 / duration)).toBeLessThan(.3);
    expect(progress(1/60)).toBeGreaterThan(1/60);
    expect(progress(0)).toBe(0);
    expect(progress(1)).toBe(1);
    let last=Infinity;
    for (let i = 1; i <= 60; i++) {
      const step=progress(i/60)-progress((i-1)/60);
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThan(last);
      last=step;
    }
  }
});

it('delivers the port payload for all swipe events and preserves parameterless events',async()=>{
  const {connectAndroid}=await import('../src/android/bridge');
  const port={start(){},postMessage(){},onmessage:null as null|((event:{data:string})=>void)};
  const connected=connectAndroid();
  window.dispatchEvent(new MessageEvent('message',{data:'omi-native',ports:[port as unknown as MessagePort]}));
  await connected;
  for(const [event,data] of [
    ['native-swipe-commit',{session:123,token:9,direction:1,key:'book:9',commitSeq:8}],
    ['native-swipe-prepare',{session:123,token:9,direction:1,key:'book:9'}],
    ['native-swipe-boundary',{session:123,direction:-1}],
    ['resume',undefined]
  ] as const){
    const seen:unknown[]=[];
    window.addEventListener('omi-'+event,e=>seen.push((e as CustomEvent).detail),{once:true});
    port.onmessage!({data:JSON.stringify({event,data})});
    expect(seen).toEqual([data??null]);
  }
});

it.each(['timeout','cancel','key change'])('releases a pending WebView turn on %s',reason=>{
  vi.useFakeTimers();
  const stage=document.createElement('div');
  Object.defineProperty(stage,'clientWidth',{value:400});
  stage.setPointerCapture=vi.fn();
  const navigate=vi.fn();
  const event=(x:number)=>({target:stage,currentTarget:stage,clientX:x,clientY:10,timeStamp:500-x,
    pointerType:'touch',isPrimary:true,pointerId:2,preventDefault:vi.fn()} as any);
  const view=renderHook((key:string)=>useMobilePageSwipe({current:stage},true,false,key,
    ()=>({key:'pair:2',index:2}),vi.fn(),navigate),{initialProps:'pair:0'});
  try{
    act(()=>{view.result.current.down(event(350));view.result.current.move(event(40));});
    act(()=>{view.result.current.onPrepared('pair:2');view.result.current.up(event(40));});
    expect(navigate).toHaveBeenCalledWith(2);
    expect(view.result.current.offset).toBe(-400);
    act(()=>vi.advanceTimersByTime(449));
    expect(view.result.current.down(event(100))).toBe(true);
    if(reason==='timeout')act(()=>vi.advanceTimersByTime(1));
    if(reason==='cancel')act(()=>view.result.current.cancel());
    if(reason==='key change')view.rerender('pair:2');
    expect(view.result.current.offset).toBe(0);
    expect(view.result.current.settling).toBe(false);
    expect(view.result.current.down(event(300))).toBe(false);
    act(()=>{view.result.current.move(event(190));vi.advanceTimersByTime(500);});
    expect(view.result.current.offset).toBe(-104);
  }finally{view.unmount();vi.useRealTimers();}
});
