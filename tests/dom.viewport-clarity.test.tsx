import { useRef } from 'react';
import { act, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import useReaderViewportRaster from '../src/hooks/useReaderViewportRaster';

const jobs = vi.hoisted(() => [] as Array<(result: { blob: Blob }) => void>);
vi.mock('../src/reader/processingClient', () => ({ queueImageProcessing: (_prepare: unknown, _denoise: number, _sharpen: number, finish: (result: { blob: Blob }) => void) => { jobs.push(finish); return vi.fn(); } }));
vi.mock('../src/reader/displaySampling', () => ({ queueDisplayRasterCommit: (run: () => void) => run() }));
function Viewport({ sharpen = 60 }: { sharpen?: number }) {
  const host = useRef<HTMLDivElement>(null);
  const viewport = useReaderViewportRaster(host, 'viewport-page', true, undefined, 20, sharpen);
  return <div className="reader-stage"><div className="reader-page-spread"><figure data-reader-page-index="0"><div ref={host} data-ready={viewport.ready}><div className="reader-effects-original"><img src="data:image/png;base64,AA=="/></div><canvas ref={viewport.canvas} width={0} height={0}/></div></figure></div></div>;
}
it('publishes only processed viewport pixels and retains the completed crop during adjustment', async () => {
  const originalBitmap = globalThis.createImageBitmap;
  vi.useFakeTimers();
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(8000);
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(10000);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 400, bottom: 600, x: 0, y: 0, width: 400, height: 600, toJSON() {} });
  const draw = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: draw, clearRect() {} } as any);
  const bitmap = { close: vi.fn() };
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
  const start = jobs.length, view = render(<Viewport/>);
  try {
    await act(async () => { await Promise.resolve(); });
    const canvas = view.container.querySelector('canvas')!;
    expect(jobs).toHaveLength(start + 1);
    expect(canvas.width).toBe(0); expect(draw).not.toHaveBeenCalled();
    await act(async () => { jobs[start]({ blob: new Blob(['filtered']) }); await Promise.resolve(); });
    expect(draw).toHaveBeenCalledOnce(); expect(draw).toHaveBeenLastCalledWith(bitmap, 0, 0);
    expect(canvas.parentElement?.dataset.ready).toBe('true');
    const width = canvas.width;
    view.rerender(<Viewport sharpen={85}/>);
    await act(async () => { vi.advanceTimersByTime(32); });
    expect(canvas.width).toBe(width); expect(draw).toHaveBeenCalledOnce();
    expect(canvas.parentElement?.dataset.viewportReady).toBe('true');
    await act(async () => { jobs.at(-1)!({ blob: new Blob(['new-filter']) }); await Promise.resolve(); });
    expect(draw).toHaveBeenCalledTimes(2);
  } finally { view.unmount(); vi.useRealTimers(); vi.stubGlobal('createImageBitmap', originalBitmap); }
});

it('performs no layout reads for panorama translations while the viewport page is offscreen', async () => {
  const observer = globalThis.IntersectionObserver;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) { this.callback([{ target, isIntersecting: false } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    disconnect() {}
  });
  const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
  const view = render(<Viewport/>);
  try {
    bounds.mockClear();
    const spread = view.container.querySelector<HTMLElement>('.reader-page-spread')!;
    await act(async () => {
      for (let frame = 0; frame < 20; frame++) spread.style.setProperty('--reader-panorama-translate', String(frame) + 'px');
      await Promise.resolve();
    });
    expect(bounds).not.toHaveBeenCalled();
  } finally { view.unmount(); vi.stubGlobal('IntersectionObserver', observer); }
});
