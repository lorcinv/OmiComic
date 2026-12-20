import { describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { useRef } from 'react';
import useReaderDisplaySampling from '../src/hooks/useReaderDisplaySampling';
import { displaySamplingMoving, displaySamplingSize, holdDisplayInertia, holdDisplaySampling, noteDisplaySamplingMotion, queueDisplayRasterCommit, queueDisplaySampling } from '../src/reader/displaySampling';

it('limits display copies to one per animation frame and submits visible pages first', () => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  const copied: string[] = [];
  try {
    queueDisplayRasterCommit(() => copied.push('offscreen'), false);
    const remove = queueDisplayRasterCommit(() => copied.push('obsolete'));
    expect(remove()).toBe(true);
    expect(remove()).toBe(false);
    queueDisplayRasterCommit(() => copied.push('visible'));
    queueDisplayRasterCommit(() => copied.push('visible-partner'));
    expect(copied).toEqual([]);
    vi.advanceTimersToNextFrame(); expect(copied).toEqual(['visible']);
    vi.advanceTimersToNextFrame(); expect(copied).toEqual(['visible', 'visible-partner']);
    vi.advanceTimersToNextFrame(); expect(copied).toEqual(['visible', 'visible-partner', 'offscreen']);
  } finally { vi.useRealTimers(); }
});

it('drains offscreen commits one per frame during inertia while visible and promoted commits go first', () => {
  vi.useFakeTimers();
  const copied: string[] = [], release = holdDisplayInertia(), releaseNested = holdDisplayInertia();
  const removals: Array<() => boolean> = [];
  const queue = (name: string, urgent = true) => {
    const remove = queueDisplayRasterCommit(() => copied.push(name), urgent);
    removals.push(remove); return remove;
  };
  try {
    queue('offscreen', false);
    const promoted = queue('promoted', false), cancelled = queue('cancelled', false);
    queue('visible'); queue('visible-partner');
    expect(cancelled()).toBe(true); expect(cancelled()).toBe(false);
    vi.advanceTimersToNextFrame(); expect(copied).toEqual(['visible']);
    promoted.prioritize(true);
    vi.advanceTimersToNextFrame(); expect(copied).toEqual(['visible', 'visible-partner']);
    vi.advanceTimersToNextFrame(); expect(copied).toEqual(['visible', 'visible-partner', 'promoted']);
    expect(promoted()).toBe(false);
    vi.advanceTimersToNextFrame(); expect(copied).toEqual(['visible', 'visible-partner', 'promoted', 'offscreen']);
    release(); release(); releaseNested();
  } finally {
    for (const remove of removals) remove();
    release(); releaseNested(); vi.advanceTimersByTime(65000); vi.useRealTimers();
  }
});

it('reorders a queued commit when its priority is downgraded and promoted again', () => {
  vi.useFakeTimers();
  const copied: string[] = [], release = holdDisplayInertia();
  const first = queueDisplayRasterCommit(() => copied.push('first'));
  const second = queueDisplayRasterCommit(() => copied.push('second'));
  const third = queueDisplayRasterCommit(() => copied.push('third'), false);
  try {
    first.prioritize(false); first.prioritize(false);
    vi.advanceTimersToNextFrame(); expect(copied).toEqual(['second']);
    third.prioritize(true);
    vi.advanceTimersToNextFrame(); expect(copied).toEqual(['second', 'third']);
    vi.advanceTimersToNextFrame(); expect(copied).toEqual(['second', 'third', 'first']);
    release();
  } finally { first(); second(); third(); release(); vi.advanceTimersByTime(65000); vi.useRealTimers(); }
});

describe('reader display sampling during panorama motion', () => {
  it('does not wait on a lazy HTML image before starting a URL job at rest',async()=>{
    vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']});
    let worker:{posted:any[];onmessage?:(event:{data:unknown})=>void}|undefined;
    vi.stubGlobal('Worker',class{posted:any[]=[];onmessage?:(event:{data:unknown})=>void;constructor(){worker=this;}postMessage(value:unknown){this.posted.push(value);}terminate(){}});
    const image=document.createElement('img');image.src='omicomic-image://page/lazy';image.decode=vi.fn();const makeBitmap=vi.fn();vi.stubGlobal('createImageBitmap',makeBitmap);
    try{
      const finish=vi.fn(),cancel=queueDisplaySampling(image,400,600,finish);
      expect(worker!.posted[0]).toMatchObject({url:image.src,width:400,height:600});expect(image.decode).not.toHaveBeenCalled();expect(makeBitmap).not.toHaveBeenCalled();
      worker!.onmessage!({data:{id:worker!.posted[0].id,bitmap:{close:vi.fn()}}});expect(finish).toHaveBeenCalledOnce();cancel();
    }finally{vi.advanceTimersByTime(65000);vi.useRealTimers();vi.unstubAllGlobals();}
  });
  it('loads URL sources off-thread and delivers new pages during a held drag', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout','clearTimeout','performance'] });
    let worker: { posted: any[]; onmessage?: (event: { data: unknown }) => void } | undefined;
    vi.stubGlobal('Worker', class { posted: any[] = []; onmessage?: (event: { data: unknown }) => void; constructor() { worker = this; } postMessage(data: unknown) { this.posted.push(data); } terminate() {} });
    const makeBitmap = vi.fn(); vi.stubGlobal('createImageBitmap', makeBitmap);
    const image = document.createElement('img'); image.src = 'omicomic-image://page/authorized-test';
    const release = holdDisplaySampling(), finish = vi.fn();
    try {
      const cancel = queueDisplaySampling(image, 659, 824, finish);
      expect(worker!.posted).toEqual([{ id: expect.any(Number), url: image.src, width: 659, height: 824, desktop: false }]);
      expect(makeBitmap).not.toHaveBeenCalled();
      const bitmap = { close: vi.fn() };
      worker!.onmessage!({ data: { id: worker!.posted[0].id, bitmap } });
      expect(finish).toHaveBeenCalledWith(bitmap); expect(displaySamplingMoving()).toBe(true);
      cancel();
    } finally { release(); vi.advanceTimersByTime(65000); vi.useRealTimers(); vi.unstubAllGlobals(); }
  });
  it('starts, delivers and resumes work only after the strip rests', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout','clearTimeout','performance'] });
    const workers: Array<{ posted: any[]; onmessage?: (event: { data: unknown }) => void }> = [];
    vi.stubGlobal('Worker', class { posted: any[] = []; onmessage?: (event: { data: unknown }) => void; constructor() { workers.push(this); } postMessage(data: unknown) { this.posted.push(data); } terminate() {} });
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close: vi.fn() })));
    const flush = async () => { for (let n = 0; n < 5; n++) await Promise.resolve(); };
    try {
      const release = holdDisplaySampling(), finish = vi.fn(), source = document.createElement('canvas');
      queueDisplaySampling(source, 10, 10, finish);
      await flush(); expect(workers).toHaveLength(0);
      vi.advanceTimersByTime(1000); await flush(); expect(workers).toHaveLength(0);
      release(); vi.advanceTimersByTime(159); await flush(); expect(workers).toHaveLength(0);
      vi.advanceTimersByTime(1); await flush();
      expect(displaySamplingMoving()).toBe(false); expect(workers[0].posted).toHaveLength(1);
      // A result arriving mid-fling is presented after inertia ends.
      noteDisplaySamplingMotion(); vi.advanceTimersByTime(100); noteDisplaySamplingMotion();
      const bitmap = { close: vi.fn() };
      workers[0].onmessage!({ data: { id: workers[0].posted[0].id, bitmap } });
      vi.advanceTimersByTime(159); expect(finish).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1); expect(finish).toHaveBeenCalledWith(bitmap); expect(bitmap.close).not.toHaveBeenCalled();
    } finally { vi.advanceTimersByTime(65000); vi.useRealTimers(); vi.unstubAllGlobals(); }
  });
  it('places on-screen pages ahead of pages prepared beside the screen', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout','clearTimeout','performance'] });
    const posted: Array<{ width: number }> = [];
    let worker: { onmessage?: (event: { data: unknown }) => void } | undefined;
    vi.stubGlobal('Worker', class { onmessage?: (event: { data: unknown }) => void; constructor() { worker = this; } postMessage(data: { width: number }) { posted.push(data); } terminate() {} });
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close: vi.fn() })));
    const flush = async () => { for (let n = 0; n < 5; n++) await Promise.resolve(); };
    const cancels:Array<()=>void>=[];
    try {
      const release = holdDisplaySampling(), source = document.createElement('canvas');
      cancels.push(queueDisplaySampling(source, 1, 1, vi.fn(), false));
      cancels.push(queueDisplaySampling(source, 2, 2, vi.fn(), false));
      cancels.push(queueDisplaySampling(source, 3, 3, vi.fn(), true));
      release(); vi.advanceTimersByTime(160); await flush();
      expect(posted.map(task => task.width)).toEqual([3]);
      worker!.onmessage!({ data: { id: (posted[0] as any).id, bitmap: { close: vi.fn() } } }); await flush();
      expect(posted.map(task => task.width)).toEqual([3, 1]);
    } finally { for(const cancel of cancels)cancel();vi.advanceTimersByTime(65000); vi.useRealTimers(); vi.unstubAllGlobals(); }
  });
});

it('yields a display frame between URL uploads while a drag is held', () => {
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']});
  let worker:any;vi.stubGlobal('Worker',class{posted:any[]=[];onmessage:any;constructor(){worker=this;}postMessage(value:any){this.posted.push(value);}terminate(){}});
  const source=document.createElement('img');source.src='data:image/png;base64,AA==';const release=holdDisplaySampling();
  const one=queueDisplaySampling(source,400,600,vi.fn()),two=queueDisplaySampling(source,401,601,vi.fn());
  try{expect(worker.posted).toHaveLength(1);worker.onmessage({data:{id:worker.posted[0].id,bitmap:{close:vi.fn()}}});expect(worker.posted).toHaveLength(1);vi.advanceTimersByTime(15);expect(worker.posted).toHaveLength(1);vi.advanceTimersByTime(1);expect(worker.posted).toHaveLength(2);}
  finally{one();two();release();vi.advanceTimersByTime(65000);vi.useRealTimers();vi.unstubAllGlobals();}
});

describe('reader display sampling dimensions', () => {
  it('uses physical output pixels at fractional screen density', () => {
    expect(displaySamplingSize(2000,3000,501.3,751.95,1.25)).toEqual({width:627,height:940});
  });
  it('returns the original source for full resolution, enlargement or an unbounded surface', () => {
    expect(displaySamplingSize(800,1200,800,1200,1)).toBeNull();
    expect(displaySamplingSize(800,1200,500,750,2)).toBeNull();
    expect(displaySamplingSize(8000,10000,4000,5000,1)).toBeNull();
    expect(displaySamplingSize(8000,10000,640,800,1)).toEqual({width:640,height:800});
  });
});

it('keeps decoded desktop image uploads off the UI thread',()=>{
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']});
  const workers:any[]=[];
  vi.stubGlobal('Worker',class{
    posted:any[]=[];onmessage:any;terminate=vi.fn();
    constructor(){workers.push(this);}
    postMessage(data:any){this.posted.push(data);}
  });
  const makeBitmap=vi.fn();vi.stubGlobal('createImageBitmap',makeBitmap);
  const image=document.createElement('img');image.src='omicomic-image://page/large-ready';
  Object.defineProperties(image,{complete:{value:true},naturalWidth:{value:3840},naturalHeight:{value:5495}});
  image.decode=vi.fn();const finish=vi.fn();
  let cancel=()=>{};
  try{
    cancel=queueDisplaySampling(image,576,824,finish,true,undefined,true);
    expect(workers).toHaveLength(1);
    expect(workers[0].posted[0]).toMatchObject({url:image.src,width:576,height:824,desktop:true});
    expect(image.decode).not.toHaveBeenCalled();expect(makeBitmap).not.toHaveBeenCalled();
    const bitmap={close:vi.fn()};
    workers[0].onmessage({data:{id:workers[0].posted[0].id,bitmap}});
    expect(finish).toHaveBeenCalledWith(bitmap);
  }finally{cancel();vi.advanceTimersByTime(65000);vi.useRealTimers();vi.unstubAllGlobals();}
});

it('runs two large desktop pages together without reviving a cancelled spread', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  class SamplingWorker {
    static instances: SamplingWorker[] = [];
    posted: { id: number; url: string }[] = [];
    onmessage?: (event: { data: { id: number; bitmap: { close: () => void } } }) => void;
    terminate = vi.fn();
    constructor() { SamplingWorker.instances.push(this); }
    postMessage(task: { id: number; url: string }) { this.posted.push(task); }
    reply() {
      const bitmap = { close: vi.fn() };
      this.onmessage?.({ data: { id: this.posted.filter(task => task.url).at(-1)!.id, bitmap } });
      return bitmap;
    }
  }
  vi.stubGlobal('Worker', SamplingWorker);
  const cancels: (() => void)[] = [];
  const queue = (name: string, pixels = 21_100_800) => {
    const source = document.createElement('img');
    source.src = 'omicomic-image://page/' + name;
    const finished = vi.fn();
    const cancel = queueDisplaySampling(source, 576, 824, finished, true, undefined, true, pixels);
    cancels.push(cancel);
    return { finished, cancel };
  };
  try {
    const a = queue('old');
    const b = queue('partner');
    const c = queue('latest');
    const [first, second] = SamplingWorker.instances;
    expect(SamplingWorker.instances).toHaveLength(2);
    expect(first.posted[0].url).toContain('old');
    expect(second.posted[0].url).toContain('partner');
    expect(c.finished).not.toHaveBeenCalled();
    a.cancel();
    expect(first.posted.at(-1)).toEqual({ cancel: first.posted[0].id });
    expect(first.terminate).not.toHaveBeenCalled();
    expect(second.terminate).not.toHaveBeenCalled();
    expect(first.reply().close).toHaveBeenCalledOnce();
    expect(a.finished).not.toHaveBeenCalled();
    expect(b.finished).toHaveBeenCalledWith(second.reply());
    expect(SamplingWorker.instances).toHaveLength(2);
    expect(first.posted.at(-1)!.url).toContain('latest');
    expect(c.finished).toHaveBeenCalledWith(first.reply());
    const largerA = queue('large-a', 25_000_000);
    const largerB = queue('large-b', 25_000_000);
    expect(SamplingWorker.instances.filter(worker => worker.posted.at(-1)?.url.includes('large-')))
      .toHaveLength(1);
    expect(largerA.finished).toHaveBeenCalledWith(first.reply());
    expect(largerB.finished).toHaveBeenCalledWith(first.reply());
  } finally {
    for (const cancel of cancels) cancel();
    vi.advanceTimersByTime(65000);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('orders queued jobs by numeric priorityRank and updates rank in place', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const posted: Array<{ id: number; url: string }> = [];
  const workerById = new Map<number, { onmessage?: (event: { data: unknown }) => void }>();
  vi.stubGlobal('Worker', class {
    onmessage?: (event: { data: unknown }) => void;
    constructor() {}
    postMessage(data: { id: number; url?: string }) {
      if (data.url) {
        posted.push({ id: data.id, url: data.url });
        workerById.set(data.id, this);
      }
    }
    terminate() {}
  });
  const release = holdDisplaySampling();
  const makeSrc = (name: string) => ({
    url: `omicomic-image://page/${name}`,
    width: 4000,
    height: 2500,
  });
  const cancels: Array<() => void> = [];
  try {
    // Queue far page first, then closer pages with explicit ranks.
    const far = queueDisplaySampling(makeSrc('p10'), 400, 600, vi.fn(), false, undefined, true, 10_000_000, false, false, 10);
    const mid = queueDisplaySampling(makeSrc('p05'), 400, 600, vi.fn(), false, undefined, true, 10_000_000, false, false, 5);
    const near = queueDisplaySampling(makeSrc('p02'), 400, 600, vi.fn(), false, undefined, true, 10_000_000, false, false, 2);
    cancels.push(far, mid, near);
    // Promote p10 to rank 1 before release -> order must become p10, p02, p05.
    far.setRank(1);
    release();
    vi.advanceTimersByTime(160);
    expect(posted.map(item => item.url.split('/').pop())).toEqual(['p10', 'p02']);
    workerById.get(posted[0].id)!.onmessage!({ data: { id: posted[0].id, bitmap: { close: vi.fn() } } });
    expect(posted.map(item => item.url.split('/').pop())).toEqual(['p10', 'p02', 'p05']);
  } finally {
    for (const cancel of cancels) cancel();
    vi.advanceTimersByTime(65000);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('measures untransformed offsetWidth/offsetHeight during gather scale animations', async () => {
  const { act, render } = await import('@testing-library/react');
  const { useRef } = await import('react');
  const { default: useReaderDisplaySampling } = await import('../src/hooks/useReaderDisplaySampling');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const posted: Array<{ width: number; height: number }> = [];
  let unmount: (() => void) | undefined;
  try {
    vi.stubGlobal('createImageBitmap', vi.fn());
    vi.stubGlobal('Worker', class {
      onmessage?: (event: { data: unknown }) => void;
      postMessage(data: { id?: number; width?: number; height?: number }) {
        if (data.width && data.height) posted.push({ width: data.width, height: data.height });
      }
      terminate() {}
    });
    const observers: Array<(entries: Array<{ isIntersecting: boolean; boundingClientRect: DOMRect }>) => void> = [];
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb: (entries: Array<{ isIntersecting: boolean; boundingClientRect: DOMRect }>) => void) { observers.push(cb); }
      observe() {}
      disconnect() {}
    });
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
    const Harness = () => {
      const host = useRef<HTMLDivElement>(null);
      const sampled = useReaderDisplaySampling(host, 'page-scale-test', true, false, undefined, { width: 1400, height: 2000, directUrl: 'omicomic-image://page/scale-test' }, 'pano', true, true, false);
      return <div className="reader-stage"><div className="reader-page-spread"><div ref={host} className="reader-effects"><canvas ref={sampled.canvas} /></div></div></div>;
    };
    const rendered = render(<Harness />);
    unmount = rendered.unmount;
    const hostEl = rendered.container.querySelector('.reader-effects') as HTMLDivElement;
    const scaledRect = { x: 0, y: 0, top: 0, left: 0, right: 698, bottom: 999, width: 698, height: 999, toJSON: () => ({}) } as DOMRect;
    Object.defineProperty(hostEl, 'offsetWidth', { value: 720, configurable: true });
    Object.defineProperty(hostEl, 'offsetHeight', { value: 1030, configurable: true });
    hostEl.getBoundingClientRect = () => scaledRect;
    act(() => {
      for (const cb of observers) cb([{ isIntersecting: true, boundingClientRect: scaledRect }]);
      vi.advanceTimersByTime(50);
    });
    expect(posted.length).toBeGreaterThan(0);
    expect(posted[0]).toEqual({ width: 720, height: 1030 });
  } finally {
    unmount?.();
    vi.advanceTimersByTime(65000);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('keeps original image and viewport bridge mounted when ReaderImageEffects transitions needsViewport true to false', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const src = readFileSync(resolve(process.cwd(), 'src/components/ReaderImageEffects.tsx'), 'utf8');
  expect(src).toContain('const viewportSource = sourceKey;');
  expect(src).toContain('!(needsViewport || retainViewport.current)');
  expect(src).toContain('const processingKey = JSON.stringify([sourceKey, sizeKey, settings.denoise, settings.sharpen]);');
  expect(src).toContain('const processedUrl = processed?.source === sourceKey ? processed.url : null;');
});

function samplingWorkerHarness() {
  type Job={id:number;url:string};
  const posted:Job[]=[];
  const active=new Map<number,SamplingWorker>();
  class SamplingWorker {
    onmessage?: (event:{data:{id:number;bitmap:{close:()=>void}}})=>void;
    postMessage(task:{id:number;url?:string}){
      if(task.url){posted.push({id:task.id,url:task.url});active.set(task.id,this);}
    }
    terminate(){}
  }
  vi.stubGlobal('Worker',SamplingWorker);
  const reply=(id=active.keys().next().value!)=>{
    const worker=active.get(id)!;active.delete(id);
    const bitmap={close:vi.fn()};worker.onmessage!({data:{id,bitmap}});return bitmap;
  };
  return {posted,active,reply};
}

it('runs four desktop panorama lanes up to 96MP during motion with zero cooldown and prioritizes urgent and lower forward ranks', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockReturnValue(8);
  const { posted, active, reply } = samplingWorkerHarness();
  const release = holdDisplayInertia(), cancels: Array<() => void> = [];
  const queue = (name: string, rank: number, pixels = 24_000_000, urgent = false) => {
    cancels.push(queueDisplaySampling({ url: `omicomic-image://page/${name}`, width: 4000, height: 6000 },
      400, 600, vi.fn(), urgent, undefined, true, pixels, false, true, rank));
  };
  const names = () => posted.map(task => task.url.split('/').pop());
  try {
    queue('far-10', 10); queue('near-1', 1); queue('mid-4', 4); queue('mid-6', 6);
    queue('visible', 100, 24_000_000, true); queue('extra-12', 12); queue('over-budget', 2, 24_000_000);
    // 4 lanes admitted immediately during inertia/motion up to 96MP, starting with near/mid/far before extra-12.
    expect(active.size).toBe(4);
    expect(names()).toEqual(['far-10', 'near-1', 'mid-4', 'mid-6']);
    // Finishing one lane refills immediately (0ms cooldown) with the urgent visible job first.
    const finishedId = posted.find(task => task.url.endsWith('/far-10'))!.id;
    reply(finishedId);
    expect(active.size).toBe(4);
    expect(names().at(-1)).toBe('visible');
    const nextId = posted.find(task => task.url.endsWith('/mid-6'))!.id;
    reply(nextId);
    expect(active.size).toBe(4);
    expect(names().at(-1)).toBe('over-budget');
    for (const id of [...active.keys()]) reply(id);
    expect(names()).toContain('extra-12');
    for (const id of [...active.keys()]) reply(id);
  } finally {
    for (const cancel of cancels) cancel();
    release(); vi.advanceTimersByTime(65000); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  }
});

it('commits an already prepared offscreen bitmap during inertia without waiting for priority promotion', () => {
  vi.useFakeTimers();
  vi.stubGlobal('createImageBitmap', vi.fn());
  const { posted, reply } = samplingWorkerHarness();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) { this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    disconnect() {}
  });
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) { this.callback([{ target, contentRect: new DOMRectReadOnly(0, 0, 400, 600) } as ResizeObserverEntry], this as unknown as ResizeObserver); }
    disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 600));
  const draw = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: draw } as any);
  function Harness({ priority }: { priority: boolean }) {
    const host = useRef<HTMLDivElement>(null);
    const sampled = useReaderDisplaySampling(host, 'promote-fit', true, false, undefined,
      { width: 1400, height: 2000, directUrl: 'omicomic-image://page/promote-fit', allowOffscreenMotion: true, priorityRank: 1 },
      'pano', priority, true);
    return <div className="reader-stage"><div className="reader-page-spread is-panorama-strip"><div ref={host} data-ready={sampled.ready}><canvas ref={sampled.canvas} width={0} height={0}/></div></div></div>;
  }
  const release = holdDisplayInertia(), view = render(<Harness priority={false}/>);
  try {
    act(() => vi.advanceTimersByTime(0)); expect(posted).toHaveLength(1);
    let bitmap: ReturnType<typeof reply>;
    act(() => { bitmap = reply(); vi.advanceTimersToNextFrame(); });
    expect(posted).toHaveLength(1); expect(draw).toHaveBeenCalledWith(bitmap!, 0, 0);
    expect(bitmap!.close).toHaveBeenCalledOnce();
    expect(view.container.querySelector('canvas')!.parentElement!.dataset.ready).toBe('true');
  } finally {
    view.unmount(); release(); vi.advanceTimersByTime(65000); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  }
});

it('unlocks 3-4 desktop lanes via wideParallel while keeping default non-panorama jobs at 2 lanes', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const coresSpy = vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockReturnValue(8);
  const { posted, active, reply } = samplingWorkerHarness();
  const cancels: Array<() => void> = [];
  const queue = (name: string, wideParallel: boolean, pixels = 24_000_000) => {
    cancels.push(
      queueDisplaySampling(
        { url: `omicomic-image://page/${name}`, width: 4000, height: 6000 },
        400, 600, vi.fn(), true, undefined, true, pixels, false, false, 0, wideParallel,
      ),
    );
  };
  try {
    queue('std-1', false);
    queue('std-2', false);
    queue('std-3', false);
    expect(active.size).toBe(2);
    for (const id of [...active.keys()]) reply(id);
    for (const id of [...active.keys()]) reply(id);
    posted.length = 0;

    queue('wide-1', true);
    queue('wide-2', true);
    queue('wide-3', true);
    queue('wide-4', true);
    queue('wide-5', true);
    expect(active.size).toBe(4);
    expect(posted).toHaveLength(4);
    for (const id of [...active.keys()]) reply(id);
    for (const id of [...active.keys()]) reply(id);
    posted.length = 0;

    coresSpy.mockReturnValue(6);
    queue('six-1', true);
    queue('six-2', true);
    queue('six-3', true);
    queue('six-4', true);
    expect(active.size).toBe(3);
    expect(posted).toHaveLength(3);
    for (const id of [...active.keys()]) reply(id);
    for (const id of [...active.keys()]) reply(id);
  } finally {
    for (const cancel of cancels) cancel();
    vi.advanceTimersByTime(65000);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

it('runs three desktop panorama lanes up to 72MP on 6-core hosts during motion with zero cooldown',()=>{
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']});
  vi.spyOn(navigator,'hardwareConcurrency','get').mockReturnValue(6);
  const {posted,active,reply}=samplingWorkerHarness();
  const release=holdDisplaySampling(),cancels:Array<()=>void>=[];
  const queue=(name:string,rank:number,urgent=false,pixels=24_000_000)=>{
    cancels.push(queueDisplaySampling({url:'omicomic-image://page/'+name,width:4000,height:6000},400,600,vi.fn(),urgent,undefined,true,pixels,false,true,rank));
  };
  const names=()=>posted.map(task=>task.url.split('/').pop());
  try{
    queue('visible',0,true);queue('ahead-1',1);queue('ahead-6',6);queue('behind-101',101);
    expect(active.size).toBe(3);expect(names()).toEqual(['visible','ahead-1','ahead-6']);
    reply();expect(active.size).toBe(3);expect(names()).toEqual(['visible','ahead-1','ahead-6','behind-101']);
    for(const id of [...active.keys()])reply(id);
  }finally{
    for(const cancel of cancels)cancel();release();vi.advanceTimersByTime(65000);vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();
  }
});

it('caps four desktop panorama lanes at 96MP during motion without serializing heavy jobs',()=>{
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']});
  vi.spyOn(navigator,'hardwareConcurrency','get').mockReturnValue(8);
  const {posted,active,reply}=samplingWorkerHarness();
  const release=holdDisplaySampling(),cancels:Array<()=>void>=[];
  const queue=(name:string,pixels:number)=>{
    cancels.push(queueDisplaySampling({url:'omicomic-image://page/'+name,width:4000,height:6000},400,600,vi.fn(),true,undefined,true,pixels,false,true,0));
  };
  try{
    queue('a',30_000_000);queue('b',30_000_000);queue('c',30_000_000);queue('d',30_000_000);
    expect(active.size).toBe(3);expect(posted).toHaveLength(3);
    reply();
    expect(active.size).toBe(3);expect(posted.at(-1)?.url).toContain('/d');
    for(const id of [...active.keys()])reply(id);
  }finally{
    for(const cancel of cancels)cancel();release();vi.advanceTimersByTime(65000);vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();
  }
});
it('commits a moving panorama raster without layout reads and snaps its alignment once at rest',()=>{
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','requestAnimationFrame','cancelAnimationFrame','performance']});
  vi.stubGlobal('devicePixelRatio',1.25);
  vi.stubGlobal('createImageBitmap',vi.fn());
  const {posted,reply}=samplingWorkerHarness();
  vi.stubGlobal('IntersectionObserver',class{
    constructor(private callback:IntersectionObserverCallback){}
    observe(target:Element){this.callback([{target,isIntersecting:true} as IntersectionObserverEntry],this as unknown as IntersectionObserver);}
    disconnect(){}
  });
  vi.stubGlobal('ResizeObserver',class{
    constructor(private callback:ResizeObserverCallback){}
    observe(target:Element){this.callback([{target,contentRect:new DOMRectReadOnly(0,0,400.3,600.2)} as ResizeObserverEntry],this as unknown as ResizeObserver);}
    disconnect(){}
  });
  const bounds=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockReturnValue(new DOMRect(.3,.4,400.3,600.2));
  const layout=vi.spyOn(window,'getComputedStyle');
  const draw=vi.fn();vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage:draw} as any);
  function Harness(){
    const host=useRef<HTMLDivElement>(null);
    const sampled=useReaderDisplaySampling(host,'motion-alignment',true,false,undefined,{width:1400,height:2000,directUrl:'omicomic-image://page/motion-alignment',allowOffscreenMotion:true},'pano',true,true);
    return <div className="reader-stage"><div className="reader-page-spread is-panorama-strip" style={{scale:1}}><div ref={host} className="reader-effects" data-ready={sampled.ready} style={{width:'400.3px',height:'600.2px'}}><canvas ref={sampled.canvas} width={0} height={0}/></div></div></div>;
  }
  const release=holdDisplaySampling(),view=render(<Harness/>);
  try{
    act(()=>vi.advanceTimersByTime(0));expect(posted).toHaveLength(1);
    bounds.mockClear();layout.mockClear();
    let bitmap:ReturnType<typeof reply>|undefined;
    act(()=>{bitmap=reply();vi.advanceTimersToNextFrame();});
    const surface=view.container.querySelector('canvas')!;
    expect(draw).toHaveBeenCalledWith(bitmap!,0,0);expect(bitmap!.close).toHaveBeenCalledOnce();
    expect(surface.width).toBe(500);expect(surface.height).toBe(750);
    expect(surface.style.transform).toMatch(/^scale\(/);
    expect(surface.parentElement?.dataset.ready).toBe('true');
    expect(bounds).not.toHaveBeenCalled();expect(layout).not.toHaveBeenCalled();
    act(()=>{release();vi.advanceTimersByTime(159);});
    expect(bounds).not.toHaveBeenCalled();expect(layout).not.toHaveBeenCalled();
    act(()=>vi.advanceTimersByTime(1));
    expect(bounds).toHaveBeenCalledOnce();expect(layout).toHaveBeenCalledOnce();
    expect(surface.style.transform).toMatch(/^translate\(/);
    act(()=>vi.advanceTimersByTime(160));expect(bounds).toHaveBeenCalledOnce();
  }finally{
    view.unmount();release();vi.advanceTimersByTime(65000);vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();
  }
});

it('starts moving panorama sampling from inline image dimensions without layout reads', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  vi.stubGlobal('devicePixelRatio', 1);
  vi.stubGlobal('createImageBitmap', vi.fn());
  const { posted } = samplingWorkerHarness();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) { this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    disconnect() {}
  });
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 0, 0));
  const layout = vi.spyOn(window, 'getComputedStyle');
  function Harness() {
    const host = useRef<HTMLDivElement>(null);
    const sampled = useReaderDisplaySampling(host, 'inline-box-motion', true, false, undefined,
      { width: 1400, height: 2000, directUrl: 'omicomic-image://page/inline-box-motion', allowOffscreenMotion: true, priorityRank: 1 },
      'pano', false, true);
    return (
      <div className="reader-stage">
        <div className="reader-page-spread is-panorama-strip" style={{ scale: 1 }}>
          <div ref={host} className="reader-effects" data-ready={sampled.ready}>
            <div className="reader-effects-original">
              <span className="reader-image" style={{ width: '400px', height: '600px' }} />
            </div>
            <canvas ref={sampled.canvas} width={0} height={0}/>
          </div>
        </div>
      </div>
    );
  }
  const release = holdDisplaySampling(), view = render(<Harness/>);
  try {
    act(() => vi.advanceTimersByTime(0));
    expect(posted).toHaveLength(1);
    expect(bounds).not.toHaveBeenCalled();
    expect(layout).not.toHaveBeenCalled();
  } finally {
    view.unmount(); release(); vi.advanceTimersByTime(65000); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  }
});
