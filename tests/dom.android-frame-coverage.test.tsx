import {useRef} from 'react';
import {render} from '@testing-library/react';
import {expect,it,vi} from 'vitest';
const notify=vi.hoisted(()=>vi.fn());
vi.mock('../src/android/bridge',()=>({hasAndroidRenderer:()=>true,androidNotify:notify}));
import useNativeReaderSurface, { useNativeReaderSession } from '../src/android/useNativeReaderSurface';
import {DEFAULT_ADJUSTMENTS} from '../electron/shared/readerPreferences';
const originalFrame=globalThis.requestAnimationFrame,originalCancel=globalThis.cancelAnimationFrame;
function Scene({error=false,scrubbing=false,previewsOpen=false,withPreview=false}:{error?:boolean;scrubbing?:boolean;previewsOpen?:boolean;withPreview?:boolean}){
  const stage=useRef<HTMLDivElement>(null);
  useNativeReaderSession(error?2:1,true,true,{readerMemoryCacheSizeMb:100,readerImageLoadConcurrency:4},DEFAULT_ADJUSTMENTS);
  useNativeReaderSurface(stage,error?2:1,true,true,previewsOpen);
  return <div className="reader-layout"><div className="reader-stage is-panorama" data-reader-scrubbing={scrubbing || undefined} ref={stage}><div className="reader-page-spread">
    <figure className="reader-page-frame" data-native-work-key="first">{error?<div className="reader-page-error"/>:<span data-native-image="clear"/>}</figure>
    {!error&&<><figure className="reader-page-frame waiting" data-native-work-key="second"><div className="reader-page-loading"/></figure><figure className="reader-page-frame gif"><img/></figure></>}
  </div></div>{withPreview&&<div className="mobile-reader-filmstrip"><button><span data-native-preview="preview"/></button></div>}</div>;
}
it('sends visible unloaded geometry separately from ready pixels, and lets error/GIF content remain in WebView',()=>{
  notify.mockClear();vi.stubGlobal('requestAnimationFrame',()=>1);vi.stubGlobal('cancelAnimationFrame',()=>{});
  vi.spyOn(window,'getComputedStyle').mockImplementation(()=>({visibility:'visible',opacity:'1',getPropertyValue:()=> '#eee'}) as unknown as CSSStyleDeclaration);
  vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(){return new DOMRect(this.classList.contains('waiting')?300:this.classList.contains('gif')?600:0,0,this.classList.contains('reader-stage')?900:300,800);});
  const view=render(<Scene/>),frame=()=>notify.mock.calls.filter(c=>c[0]==='readerFrame').at(-1)![1];
  expect(frame().slots).toHaveLength(1);expect(frame().expected).toHaveLength(2);expect(frame().nativeExpected).toBe(true);expect(frame().visible).toEqual(['first','second']);
  expect(frame().scrubbing).toBe(false);
  view.rerender(<Scene error scrubbing/>);expect(frame().slots).toHaveLength(0);expect(frame().expected).toHaveLength(0);expect(frame().nativeExpected).toBe(false);expect(frame().scrubbing).toBe(true);
  view.unmount();vi.stubGlobal('requestAnimationFrame',originalFrame);vi.stubGlobal('cancelAnimationFrame',originalCancel);
});
it('queries only open previews and hit tests only under a covering panel',()=>{
  notify.mockClear();vi.stubGlobal('requestAnimationFrame',()=>1);vi.stubGlobal('cancelAnimationFrame',()=>{});
  vi.spyOn(window,'getComputedStyle').mockImplementation(()=>({visibility:'visible',opacity:'1',getPropertyValue:()=> '#eee'}) as unknown as CSSStyleDeclaration);
  vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(){return new DOMRect(0,0,this.classList.contains('reader-stage')?900:300,800);});
  const previousHit=Object.getOwnPropertyDescriptor(document,'elementFromPoint');
  const hit=vi.fn(()=>document.querySelector('[data-native-preview]'));
  Object.defineProperty(document,'elementFromPoint',{configurable:true,value:hit});
  const queries=vi.spyOn(Element.prototype,'querySelectorAll');
  const view=render(<Scene withPreview/>);
  try{
    expect(queries.mock.calls.some(([selector])=>selector==='[data-native-preview]')).toBe(false);expect(hit).not.toHaveBeenCalled();
    view.rerender(<Scene withPreview previewsOpen/>);
    expect(queries.mock.calls.some(([selector])=>selector==='[data-native-preview]')).toBe(true);expect(hit).not.toHaveBeenCalled();
    expect(notify.mock.calls.filter(call=>call[0]==='readerFrame').at(-1)![1].previews).toHaveLength(1);
    view.rerender(<Scene withPreview/>);
    const panel=document.createElement('div');
    panel.className='reader-tool-panel';
    view.container.querySelector('.reader-layout')!.append(panel);
    hit.mockReturnValue(panel);
    view.rerender(<Scene withPreview previewsOpen/>);
    expect(hit).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls.filter(call=>call[0]==='readerFrame').at(-1)![1].previews).toHaveLength(0);
  }finally{
    view.unmount();vi.stubGlobal('requestAnimationFrame',originalFrame);vi.stubGlobal('cancelAnimationFrame',originalCancel);
    if(previousHit)Object.defineProperty(document,'elementFromPoint',previousHit);else delete (document as any).elementFromPoint;
  }
});
