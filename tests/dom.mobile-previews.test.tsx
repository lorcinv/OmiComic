import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { 阅读页面项 } from '../src/types';
import { clearMobilePagePreviews, requestMobilePagePreview } from '../src/reader/mobilePagePreviews';
import ReaderOutlineSidebar from '../src/components/ReaderOutlineSidebar';
import MobileReaderPreviews from '../src/components/MobileReaderPreviews';
import DetailPagePreview from '../src/components/DetailPagePreview';

class PendingImage {
  static all: PendingImage[] = [];
  src = ''; decoding = ''; fetchPriority = ''; naturalWidth = 120; naturalHeight = 180;
  onload: (() => void) | null = null; onerror: (() => void) | null = null;
  decode = vi.fn(async () => {});
  constructor() { PendingImage.all.push(this); }
  removeAttribute(name: string) { if (name === 'src') this.src = ''; }
  finish() { this.onload?.(); }
}
const page = (index: number, modifiedAt = 1): 阅读页面项 => ({ index, sourcePath: '/book.cbz', archiveInnerPath: `${index}.png`, name: `${index}.png`, type: 'archive-image', modifiedAt });
const flush = async () => { await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); }); };
const finishAll = async () => { for(let i=0;i<8;i++){PendingImage.all.forEach(image=>image.finish());await flush();} };
const BrowserImage = globalThis.Image;
let reads: string[];

beforeEach(() => {
  clearMobilePagePreviews(); PendingImage.all = []; reads = [];
  document.documentElement.dataset.platform = 'android';
  Object.defineProperty(globalThis, 'Image', { configurable: true, writable: true, value: PendingImage });
  window.omicomic = { getPageImage: vi.fn(async input => {
    reads.push(input.archiveInnerPath!);
    return { ok: true, data: { url: `https://omi.local/media/${input.archiveInnerPath}` } };
  }) } as unknown as Window['omicomic'];
});
afterEach(() => { clearMobilePagePreviews(); delete document.documentElement.dataset.platform; globalThis.Image = BrowserImage; });

it('desktop EPUB and MOBI previews use the live document session',async()=>{
  delete document.documentElement.dataset.platform;
  const documentSource={readPreview:vi.fn(async()=> 'data:image/jpeg;base64,ready')};
  const result=render(<DetailPagePreview page={{index:0,sourcePath:'/book.epub',name:'First',type:'epub-chapter'}} documentSource={documentSource as any} eager selected onSelect={()=>{}} onOpen={()=>{}}/>);
  await waitFor(()=>expect(result.container.querySelector('img')?.getAttribute('src')).toBe('data:image/jpeg;base64,ready'));
  expect(documentSource.readPreview).toHaveBeenCalledWith(0,expect.any(AbortSignal));expect(window.omicomic.getPageImage).not.toHaveBeenCalled();
});

describe('Android page preview scheduling', () => {
  function filmstrip() {
    vi.useFakeTimers();
    const pages=Array.from({length:100},(_,i)=>page(i)),onPage=vi.fn(),change=vi.fn();
    const props={pages,width:8,onPage,onScrubbingChange:change};
    const view=render(<MobileReaderPreviews {...props} current={0}/>);
    const rail=view.container.querySelector<HTMLElement>('.mobile-reader-filmstrip')!;
    const advance=(ms:number)=>act(()=>{vi.advanceTimersByTime(ms);});
    const scroll=(left:number,ms=0)=>{advance(ms);rail.scrollLeft=left;fireEvent.scroll(rail);};
    const end=()=>fireEvent(rail,new Event('scrollend'));
    return {view,props,rail,advance,scroll,end,onPage,change};
  }
  afterEach(()=>vi.useRealTimers());
  it.each([1,2])('centres the final release when pointer-up advances %i pages',delta=>{
    vi.spyOn(HTMLElement.prototype,'scrollTo').mockImplementation(function(this:HTMLElement,options:any){this.scrollLeft=options.left;});
    vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(360);
    const {view,props,rail,onPage}=filmstrip();
    view.rerender(<MobileReaderPreviews {...props} current={12} followingProgress/>);
    const final=12+delta;
    view.rerender(<MobileReaderPreviews {...props} current={final} followingProgress={false}/>);
    expect(rail.scrollLeft).toBe(final*16);
    expect(rail.querySelector('[aria-pressed=true]')?.getAttribute('aria-label')).toContain('第 '+(final+1)+' 页');
    fireEvent.click(view.getByRole('button',{name:/第 13 页：/}));
    expect(onPage).toHaveBeenCalledWith(12);
  });
  it('shortens slow motion to 32ms and never postpones a scheduled publication on acceleration',()=>{
    const spy=vi.spyOn(HTMLElement.prototype,'scrollTo');
    const {scroll,advance,end,onPage,change}=filmstrip();
    spy.mockClear();
    scroll(23);scroll(25,10);scroll(60,5);
    advance(16);expect(onPage.mock.calls).toEqual([[1]]);
    advance(1);expect(onPage.mock.calls).toEqual([[1],[4]]);
    scroll(90,4);end();end();advance(200);
    expect(onPage.mock.calls).toEqual([[1],[4],[6]]);
    expect(change.mock.calls).toEqual([[true],[false]]);
    expect(spy).not.toHaveBeenCalled();
  });
  it('publishes a changing medium-speed selection at 64ms and a fast one at 100ms',()=>{
    const {scroll,advance,onPage,change}=filmstrip();
    scroll(16);
    for(let i=2;i<=4;i++)scroll(i*16,20);
    advance(3);expect(onPage.mock.calls).toEqual([[1]]);
    advance(1);expect(onPage.mock.calls).toEqual([[1],[4]]);
    scroll(112,10);advance(89);expect(onPage).toHaveBeenCalledTimes(2);
    advance(1);expect(onPage).toHaveBeenLastCalledWith(7);
    expect(change.mock.calls).toEqual([[true]]);
    advance(70);expect(change.mock.calls).toEqual([[true],[false]]);
  });
  it('commits 32ms after the page stops changing even while pixels move, and flushes taps',()=>{
    const {view,props,scroll,advance,onPage,change}=filmstrip();
    scroll(16);scroll(26,10);scroll(32,10);scroll(37,10);
    advance(11);expect(onPage.mock.calls).toEqual([[1]]);
    advance(1);expect(onPage.mock.calls).toEqual([[1],[2]]);
    expect(change.mock.calls).toEqual([[true],[false]]);
    view.rerender(<MobileReaderPreviews {...props} current={1} currentGroup={[1,2]}/>);
    scroll(48,2);
    fireEvent.click(view.getByRole('button',{name:/第 5 页：/}));
    advance(200);
    expect(onPage.mock.calls).toEqual([[1],[2],[4]]);
    expect(change.mock.calls).toEqual([[true],[false],[true],[false]]);
  });
  it('drops pending targets on cancellation, external navigation and unmount',()=>{
    const {view,props,rail,scroll,advance,onPage,change}=filmstrip();
    scroll(16);scroll(32,1);
    fireEvent(rail,Object.assign(new Event('pointercancel',{bubbles:true}),{pointerType:'touch'}));
    advance(200);
    scroll(48);scroll(64,1);
    view.rerender(<MobileReaderPreviews {...props} current={25}/>);
    advance(200);
    scroll(80);scroll(96,1);view.unmount();advance(200);
    expect(onPage.mock.calls).toEqual([[1],[3],[5]]);
    expect(change.mock.calls).toEqual([[true],[false],[true],[false],[true],[false]]);
  });
  it('reverses the visible order and scroll mapping without changing the current page',async()=>{
    const pages=Array.from({length:30},(_,index)=>page(index)),onPage=vi.fn();
    const scroll=vi.spyOn(HTMLElement.prototype,'scrollTo').mockImplementation(function(this:HTMLElement,options:any){this.scrollLeft=options.left;});
    const view=render(<MobileReaderPreviews pages={pages} current={10} width={88} onPage={onPage}/>);
    await flush();
    const rail=view.container.querySelector('.mobile-reader-filmstrip') as HTMLElement;
    view.rerender(<MobileReaderPreviews pages={pages} current={10} width={88} onPage={onPage} rtl/>);
    await flush();expect(rail.scrollLeft).toBe(19*96);expect(onPage).not.toHaveBeenCalled();
    const labels=[...view.container.querySelectorAll('.mobile-filmstrip-page button')].map(el=>Number(/第 (\d+) 页/.exec(el.getAttribute('aria-label')!)?.[1]));
    expect(labels.length).toBeGreaterThan(2);expect(labels.every((n,i)=>!i||n<labels[i-1])).toBe(true);
    fireEvent.pointerDown(rail);rail.scrollLeft=18*96;fireEvent.scroll(rail);
    expect(onPage).toHaveBeenLastCalledWith(11);
    view.rerender(<MobileReaderPreviews pages={pages} current={11} width={88} onPage={onPage} rtl/>);
    view.rerender(<MobileReaderPreviews pages={pages} current={11} width={88} onPage={onPage}/>);
    await flush();expect(rail.scrollLeft).toBe(11*96);
    expect(onPage.mock.calls).toEqual([[11]]);scroll.mockRestore();
  });
  it('does not wait for pages outside the directional native preload window',async()=>{
    vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(390);
    const pages=Array.from({length:30},(_,i)=>page(i));
    const nativeImages=Object.fromEntries([9,10,11,12,13].map(index=>[index,{url:`native:${index}`,native:true}]));
    render(<MobileReaderPreviews pages={pages} current={10} width={88} onPage={()=>{}} nativeImage="native:10" nativeImages={nativeImages} nativePages={[10,11,9,12,13]} nativeRadius={2}/>);
    await flush();
    expect(reads).toEqual(['10.png','9.png','11.png']);
    await finishAll();expect(reads).toContain('8.png');
  });
  it('allows thumbnail fallback when speculative clear decoding fails',async()=>{
    vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(390);
    const pages=Array.from({length:30},(_,i)=>page(i));
    const nativeImages={10:{url:'native:10',native:true},11:{url:'',prefetchFailed:true}};
    render(<MobileReaderPreviews pages={pages} current={10} width={88} onPage={()=>{}} nativeImage="native:10" nativeImages={nativeImages} nativePages={[10,11]} nativeRadius={2}/>);
    await flush();
    await finishAll();expect(reads).toContain('11.png');
    expect(reads).toContain('8.png');
  });
  it('keeps following native momentum after a delayed scroll event',async()=>{
    vi.useFakeTimers();
    try{
      const pages=Array.from({length:200},(_,index)=>page(index)),onPage=vi.fn();
      const props={pages,width:88,onPage,nativeImage:null};
      const view=render(<MobileReaderPreviews {...props} current={20}/>);
      await act(async()=>{vi.advanceTimersByTime(40);});
      const rail=view.container.querySelector('.mobile-reader-filmstrip') as HTMLElement;
      fireEvent.pointerDown(rail);rail.scrollLeft=40*96;fireEvent.scroll(rail);
      view.rerender(<MobileReaderPreviews {...props} current={40}/>);
      await act(async()=>{vi.advanceTimersByTime(240);});
      // A slow frame/decode does not mean Android has finished flinging.
      rail.scrollLeft=70*96;fireEvent.scroll(rail);
      expect(onPage).toHaveBeenLastCalledWith(70);
      expect(view.container.querySelector('[aria-label="第 71 页：70.png"]')).not.toBeNull();
    }finally{vi.useRealTimers();}
  });
  it('does not suppress user scroll when a programmatic scroll frame is interrupted',()=>{
    let next=0;const frames=new Map<number,FrameRequestCallback>();
    const raf=vi.spyOn(globalThis,'requestAnimationFrame').mockImplementation((fn:FrameRequestCallback)=>{frames.set(++next,fn);return next;});
    const cancel=vi.spyOn(globalThis,'cancelAnimationFrame').mockImplementation((id:number)=>{frames.delete(id);});
    try{
      const pages=Array.from({length:200},(_,index)=>page(index)),onPage=vi.fn();
      const props={pages,width:88,onPage,nativeImage:null};
      const view=render(<MobileReaderPreviews {...props} current={20}/>);
      const rail=view.container.querySelector('.mobile-reader-filmstrip') as HTMLElement;
      fireEvent.pointerDown(rail);
      view.rerender(<MobileReaderPreviews {...props} current={21}/>);
      rail.scrollLeft=40*96;fireEvent.scroll(rail);
      expect(onPage).toHaveBeenLastCalledWith(40);
    }finally{raf.mockRestore();cancel.mockRestore();}
  });
  it('keeps decoded WebView thumbnails after the native preview layer is replaced',async()=>{
    vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(390);
    const pages=Array.from({length:40},(_,index)=>page(index));
    const nativeImages=Object.fromEntries([18,19,20,21,22].map(index=>[index,{url:`native-${index}`,native:true}]));
    const view=render(<MobileReaderPreviews pages={pages} current={20} width={88} nativeImage="native-20" nativeImages={nativeImages} nativeRadius={2} onPage={()=>{}}/>);
    await flush();
    expect([...view.container.querySelectorAll('[data-native-preview]')].map(node=>node.getAttribute('data-native-preview'))).toEqual(['native-18','native-19','native-20','native-21','native-22']);
    expect(reads).toEqual(['20.png','19.png','21.png']);await finishAll();
    expect(view.container.querySelectorAll('img').length).toBeGreaterThanOrEqual(5);
    expect(view.container.querySelectorAll('[data-native-preview]')).toHaveLength(0);
  });
  it('prioritizes a newly adjacent page over distant reads even when the selected image is native',async()=>{
    requestMobilePagePreview(page(3),5);requestMobilePagePreview(page(1),4);requestMobilePagePreview(page(2),3);await flush();
    const near=requestMobilePagePreview(page(18),1);await flush();
    expect(reads).toEqual(['2.png','1.png','3.png','18.png']);
    expect(PendingImage.all[2].src).toBe('');
    PendingImage.all[3].finish();await flush();await expect(near.promise).resolves.toContain('/18.png');
  });
  it('loads visible tiny previews without waiting for full native neighbours, including failed bodies',async()=>{
    vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(390);
    const pages=Array.from({length:40},(_,index)=>page(index));
    const props={pages,current:20,width:88,nativeImage:'native-20',nativeRadius:2,onPage:()=>{}};
    const view=render(<MobileReaderPreviews {...props} nativeImages={{20:{url:'native-20',native:true}}}/>);
    await flush();expect(reads).toEqual(['20.png','19.png','21.png']);
    const nativeImages=Object.fromEntries([18,19,20,21].map(index=>[index,{url:`native-${index}`,native:true}]));
    view.rerender(<MobileReaderPreviews {...props} nativeImages={{...nativeImages,22:{url:'',error:'unreadable'}}}/>);
    await finishAll();expect(reads).toContain('22.png');expect(reads.some(name=>/^(16|17|23|24)\.png$/.test(name))).toBe(true);
  });
  it('falls back to bounded thumbnails if a neighbour was discarded under a small memory budget',async()=>{
    const pages=Array.from({length:40},(_,index)=>page(index));
    const props={pages,current:20,width:88,nativeImage:'native-20',nativeRadius:2,onPage:()=>{}};
    const nativeImages=Object.fromEntries([18,19,20,21,22].map(index=>[index,{url:`native-${index}`,native:true}]));
    const view=render(<MobileReaderPreviews {...props} nativeImages={nativeImages}/>);await flush();await finishAll();const before=reads.length;
    view.rerender(<MobileReaderPreviews {...props} nativeImages={{20:nativeImages[20]}}/>);await flush();
    expect(reads.length).toBe(before);expect(view.container.querySelectorAll('img').length).toBeGreaterThanOrEqual(3);
  });
  it('loads a bounded fallback while native pixels are pending and retains it when native pixels are lost', async () => {
    const view=render(<DetailPagePreview page={page(7)} selected eager nativeImage={null} onSelect={()=>{}} onOpen={()=>{}}/>);
    await flush();expect(reads).toEqual(['7.png']);expect(PendingImage.all).toHaveLength(1);
    view.rerender(<DetailPagePreview page={page(7)} selected eager nativeImage="https://omi.local/media/body-page-7" onSelect={()=>{}} onOpen={()=>{}}/>);
    expect(document.querySelector('[data-native-preview]')?.getAttribute('data-native-preview')).toBe('https://omi.local/media/body-page-7');
    await finishAll();expect(document.querySelector('img')?.getAttribute('src')).toContain('/7.png');
    view.rerender(<DetailPagePreview page={page(7)} selected={false} eager onSelect={()=>{}} onOpen={()=>{}}/>);
    await flush();expect(reads).toEqual(['7.png']);
    expect(document.querySelector('img')?.getAttribute('src')).toContain('/7.png');
  });
  it('starts the selected page first and holds slots until image decode, not URL registration', async () => {
    requestMobilePagePreview(page(7), 3);
    requestMobilePagePreview(page(8), 2);
    requestMobilePagePreview(page(9), 1);
    requestMobilePagePreview(page(10), 0);
    await flush();
    expect(reads).toEqual(['10.png', '9.png', '8.png']);
    let decoded!: () => void;
    PendingImage.all[0].decode.mockImplementation(() => new Promise<void>(resolve => { decoded = resolve; }));
    PendingImage.all[0].finish(); await flush();
    expect(reads).toEqual(['10.png', '9.png', '8.png']);
    decoded(); await flush();
    expect(reads).toEqual(['10.png', '9.png', '8.png', '7.png']);
  });

  it('preempts an off-centre image for a new target without waiting for the slow old decode', async () => {
    const oldTarget = requestMobilePagePreview(page(10), 0);
    requestMobilePagePreview(page(11), 1);
    requestMobilePagePreview(page(12), 2);
    await flush();
    oldTarget.setPriority(20);
    const selected = requestMobilePagePreview(page(30), 0);
    await flush();
    expect(reads).toEqual(['10.png', '11.png', '12.png', '30.png']);
    expect(PendingImage.all[0].src).toBe('');
    PendingImage.all[3].finish(); await flush();
    await expect(selected.promise).resolves.toContain('/30.png');
  });

  it('cancels both queued and in-flight obsolete pages after a long scrub', async () => {
    const stale = [0, 1, 2, 3].map(index => requestMobilePagePreview(page(index), index));
    await flush(); expect(reads).toEqual(['0.png', '1.png', '2.png']);
    stale.forEach(request => request.cancel());
    const current = requestMobilePagePreview(page(240), 0);
    await flush();
    expect(reads).toEqual(['0.png', '1.png', '2.png', '240.png']);
    expect(PendingImage.all.slice(0, 3).every(image => image.src === '')).toBe(true);
    PendingImage.all[3].finish(); await flush();
    await expect(current.promise).resolves.toContain('/240.png');
  });

  it('shares active work, reuses a decoded preview on reopen and invalidates changed file metadata', async () => {
    const first = requestMobilePagePreview(page(4), 0), other = requestMobilePagePreview(page(4), 0);
    first.cancel(); await flush(); expect(reads).toEqual(['4.png']);
    PendingImage.all[0].finish(); await flush(); await other.promise;
    await requestMobilePagePreview(page(4), 0).promise;
    expect(reads).toEqual(['4.png']);
    requestMobilePagePreview(page(4, 2), 0); await flush(); expect(reads).toHaveLength(2);
    clearMobilePagePreviews('/book.cbz');
    requestMobilePagePreview(page(4), 0); await flush(); expect(reads).toHaveLength(3);
  });

  it('bounds retained decoded images instead of accumulating pages from old comics', async () => {
    for (let index = 0; index < 30; index++) {
      const request = requestMobilePagePreview(page(index), 0); await flush();
      const image = PendingImage.all.at(-1)!;
      image.naturalWidth = image.naturalHeight = 480;
      image.finish(); await flush(); await request.promise;
    }
    expect(PendingImage.all.filter(image => image.src)).toHaveLength(9);
    expect(PendingImage.all[0].src).toBe('');
  });

  it('mounts the current filmstrip window immediately and drops its previous window on a distant seek', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
    const pages = Array.from({ length: 500 }, (_, index) => page(index));
    const props = { pages, width: 96, onPage: vi.fn() };
    const view = render(<MobileReaderPreviews {...props} current={120} />);
    await flush();
    expect(reads[0]).toBe('120.png');
    expect(view.container.querySelectorAll('.mobile-filmstrip-page')).toHaveLength(7);
    view.rerender(<MobileReaderPreviews {...props} current={350} />);
    await flush();
    expect(reads[3]).toBe('350.png');
    expect(view.container.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label')).toContain('351');
    PendingImage.all[3].finish(); await flush();
    await waitFor(() => expect(view.container.querySelector('[aria-pressed="true"] img')?.getAttribute('src')).toContain('/350.png'));
  });

  it('cancels offscreen detail reads, retries on return and preserves completed previews', async () => {
    const original = globalThis.IntersectionObserver;
    let change!: (visible: boolean) => void;
    class VisibilityObserver {
      constructor(callback: IntersectionObserverCallback) {
        change = visible => callback([{ isIntersecting: visible } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
      }
      observe() {} disconnect() {}
    }
    Object.defineProperty(globalThis, 'IntersectionObserver', { configurable: true, writable: true, value: VisibilityObserver });
    try {
      const view = render(<DetailPagePreview page={page(7)} selected={false} onSelect={() => {}} onOpen={() => {}} />);
      await act(async () => change(true)); await flush(); expect(reads).toEqual(['7.png']);
      await act(async () => change(false)); await flush(); expect(PendingImage.all[0].src).toBe('');
      await act(async () => change(true)); await flush(); expect(reads).toHaveLength(2);
      PendingImage.all[1].finish(); await flush();
      expect(view.container.querySelector('img')).not.toBeNull();
      await act(async () => { change(false); change(true); }); await flush();
      expect(reads).toHaveLength(2);
      expect(view.container.querySelector('img')).not.toBeNull();
    } finally { globalThis.IntersectionObserver = original; }
  });

  it('uses the bounded Android loader for the active outline window and aborts on close', async () => {
    const pages = Array.from({length: 60}, (_, i) => page(i));
    const resource = { sourceType: 'archive' as const, sourcePath: '/book.cbz', resourceKey: 'archive:test', key: 'test', title: 'Test', total: pages.length, pages };
    const view = render(<ReaderOutlineSidebar mobile resource={resource} currentPage={28} onJump={vi.fn()} onClose={vi.fn()}/>);
    await flush();
    expect(view.baseElement.querySelectorAll('.reader-outline-thumb')).toHaveLength(60);
    expect(reads).toEqual(['28.png','27.png','29.png']);
    expect(PendingImage.all.every(image => image.fetchPriority === 'low')).toBe(true);
    view.unmount();
    await flush();
    expect(PendingImage.all.map(image=>image.src)).toEqual(['','','']);
    expect(reads).toHaveLength(3);
  });

  it('leaves desktop preview loading on the existing code path', async () => {
    delete document.documentElement.dataset.platform;
    const view = render(<DetailPagePreview page={page(2)} selected onSelect={() => {}} onOpen={() => {}} />);
    await flush();
    view.rerender(<DetailPagePreview page={page(2, 3)} selected onSelect={() => {}} onOpen={() => {}} />);
    await flush();
    expect(reads).toEqual(['2.png']);
    expect(PendingImage.all).toHaveLength(0);
  });

  it('defers cold filmstrip preview reads while following rapid progress drags and serves cached items immediately', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
      vi.spyOn(HTMLElement.prototype, 'scrollTo').mockImplementation(function(this: HTMLElement, options: any) { this.scrollLeft = options.left; });
      const pages = Array.from({ length: 100 }, (_, i) => page(i));
      const warm = requestMobilePagePreview(pages[40], 0);
      await Promise.resolve();
      await Promise.resolve();
      PendingImage.all[0].finish();
      await Promise.resolve();
      await Promise.resolve();
      await warm.promise;
      reads.length = 0;

      const props = { pages, width: 88, onPage: vi.fn() };
      const view = render(<MobileReaderPreviews {...props} current={10} followingProgress />);
      await act(async () => { vi.advanceTimersByTime(30); });
      view.rerender(<MobileReaderPreviews {...props} current={25} followingProgress />);
      await act(async () => { vi.advanceTimersByTime(30); });
      view.rerender(<MobileReaderPreviews {...props} current={40} followingProgress />);
      await act(async () => { vi.advanceTimersByTime(30); });
      expect(reads).toEqual([]);
      expect(view.container.querySelector('[aria-label="第 41 页：40.png"] img')?.getAttribute('src')).toContain('/40.png');
      await act(async () => { vi.advanceTimersByTime(100); });
      expect(reads.length).toBeGreaterThan(0);
      expect(reads).not.toContain('40.png');
    } finally {
      vi.useRealTimers();
    }
  });
});
