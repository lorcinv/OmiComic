import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { alignDisplayRaster, alignSpreadDisplayRasters } from '../src/reader/displayGeometry';
import ReaderImageEffects from '../src/components/ReaderImageEffects';
import useReaderDisplaySampling from '../src/hooks/useReaderDisplaySampling';
import useReaderViewportRaster from '../src/hooks/useReaderViewportRaster';
import { DEFAULT_ADJUSTMENTS } from '../electron/shared/readerPreferences';

vi.mock('../src/hooks/useReaderDisplaySampling', () => ({ default: vi.fn() }));
vi.mock('../src/hooks/useReaderViewportRaster', () => ({ default: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('aligns adjacent desktop non-panorama double-page canvases to the exact same physical edge pixel', () => {
  vi.stubGlobal('devicePixelRatio', 1.25);
  document.body.innerHTML = `
    <div class="reader-stage is-flow-horizontal">
      <div class="reader-page-spread is-double-page">
        <div class="reader-page-frame"><div class="reader-effects"><canvas id="c1"></canvas></div></div>
        <div class="reader-page-frame"><div class="reader-effects"><canvas id="c2"></canvas></div></div>
      </div>
    </div>
  `;

  const c1 = document.getElementById('c1') as HTMLCanvasElement;
  const c2 = document.getElementById('c2') as HTMLCanvasElement;
  c1.width = 500;
  c1.height = 700;
  c2.width = 500;
  c2.height = 700;

  const eff1 = c1.parentElement as HTMLElement;
  const eff2 = c2.parentElement as HTMLElement;
  const box = (left: number, top: number, width: number, height: number) => ({
    left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON() {},
  } as DOMRect);

  // Fractional layout meeting at x = 400.39 -> Math.round(400.39 * 1.25) = 500px on both sides
  vi.spyOn(eff1, 'getBoundingClientRect').mockReturnValue(box(100.39, 20.1, 300, 420.3));
  vi.spyOn(eff2, 'getBoundingClientRect').mockReturnValue(box(400.39, 20.1, 300, 420.3));

  alignDisplayRaster(c1, eff1);
  alignDisplayRaster(c2, eff2);

  const parse = (transform: string) => {
    const m = /translate\(([-\d.]+)px,([-\d.]+)px\)\s*scale\(([-\d.]+),([-\d.]+)\)/.exec(transform);
    if (!m) throw new Error(`unexpected transform: ${transform}`);
    return { tx: Number(m[1]), ty: Number(m[2]), sx: Number(m[3]), sy: Number(m[4]) };
  };

  const t1 = parse(c1.style.transform);
  const t2 = parse(c2.style.transform);
  const c1LeftPx = Math.round((100.39 + t1.tx) * 1.25);
  const c1RightPx = Math.round((100.39 + t1.tx + c1.width * t1.sx) * 1.25);
  const c2LeftPx = Math.round((400.39 + t2.tx) * 1.25);

  expect(c1LeftPx).toBe(Math.round(100.39 * 1.25));
  expect(c1RightPx).toBe(c2LeftPx);
  expect(c1RightPx).toBe(Math.round(400.39 * 1.25));
});

const rasterTransform = (canvas: HTMLCanvasElement) => {
  const match = /translate\(([-\d.e+]+)px,([-\d.e+]+)px\)\s*scale\(([-\d.e+]+),([-\d.e+]+)\)/.exec(canvas.style.transform);
  if (!match) throw new Error(`Unexpected raster transform: ${canvas.style.transform}`);
  return { tx: Number(match[1]), ty: Number(match[2]), sx: Number(match[3]), sy: Number(match[4]) };
};

it.each([1.25, 1.5])('snaps adjacent panorama canvases to the same physical edge at DPR %s with individual and batched alignment', dpr => {
  vi.stubGlobal('devicePixelRatio', dpr);
  const zoom = 1.4;
  document.body.innerHTML = `
    <div class="reader-stage"><div class="reader-page-spread is-panorama-strip">
      <div class="reader-effects has-display-raster"><canvas id="pan-left" class="reader-display-raster"></canvas></div>
      <div class="reader-effects has-display-raster"><canvas id="pan-right" class="reader-display-raster"></canvas></div>
    </div></div>`;
  const spread = document.querySelector<HTMLElement>('.reader-page-spread')!;
  spread.style.scale = String(zoom);
  const c1 = document.getElementById('pan-left') as HTMLCanvasElement;
  const c2 = document.getElementById('pan-right') as HTMLCanvasElement;
  c1.width = c2.width = 500; c1.height = c2.height = 700;
  const first = new DOMRect(100.2, 20.1, 300.2, 420.3);
  const second = new DOMRect(first.right, 20.1, 300.2, 420.3);
  vi.spyOn(c1.parentElement!, 'getBoundingClientRect').mockReturnValue(first);
  vi.spyOn(c2.parentElement!, 'getBoundingClientRect').mockReturnValue(second);
  for (const align of [
    () => { alignDisplayRaster(c1, c1.parentElement!); alignDisplayRaster(c2, c2.parentElement!); },
    () => alignSpreadDisplayRasters(spread),
  ]) {
    c1.style.transform = c2.style.transform = '';
    align();
    const t1 = rasterTransform(c1), t2 = rasterTransform(c2);
    const c1RightPx = (first.left + zoom * (t1.tx + c1.width * t1.sx)) * dpr;
    const c2LeftPx = (second.left + zoom * t2.tx) * dpr;
    expect(c1RightPx).toBeCloseTo(c2LeftPx, 10);
    expect(Math.round(c1RightPx)).toBe(Math.round(c2LeftPx));
    expect(c1RightPx).toBeCloseTo(Math.round(first.right * dpr), 10);
  }
});

it('realigns a retained fit canvas on zoom changes while the viewport is still preparing', () => {
  vi.stubGlobal('devicePixelRatio', 1.25);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.mocked(useReaderDisplaySampling).mockImplementation(() => {
    const canvas = React.useRef<HTMLCanvasElement>(null);
    React.useLayoutEffect(() => { canvas.current!.width = 500; canvas.current!.height = 700; }, []);
    return { canvas, ready: false, retained: true, needOriginal: false, pending: true, prepared: false, revision: 'fit' };
  });
  vi.mocked(useReaderViewportRaster).mockImplementation(() => ({ canvas: React.useRef<HTMLCanvasElement>(null), ready: false }));
  const scaleRef = { value: 1 };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
    const scale = scaleRef.value;
    return new DOMRect(100.2, 20.1, 300.2 * scale, 420.3 * scale);
  });
  function Harness({ scale }: { scale: number }) {
    return <div className="reader-stage"><div className="reader-page-spread is-panorama-strip">
      <ReaderImageEffects settings={{ ...DEFAULT_ADJUSTMENTS, enabled: false }} gammaId="retained-fit"
        sourceKey="retained-fit" alignmentKey={String(scale)} nativeZoom sourceWidth={8000} sourceHeight={10000}>
        <img src="data:image/png;base64,AA=="/>
      </ReaderImageEffects>
    </div></div>;
  }
  const view = render(<Harness scale={1}/>);
  try {
    const canvas = view.container.querySelector<HTMLCanvasElement>('.reader-display-raster')!;
    expect(canvas.parentElement!.classList.contains('has-display-raster')).toBe(true);
    let previous = canvas.style.transform;
    expect(previous).not.toBe('');
    for (const scale of [1.5, 2.125, 1.25]) {
      scaleRef.value = scale;
      view.rerender(<Harness scale={scale}/>);
      expect(view.container.querySelector('.reader-display-raster')).toBe(canvas);
      expect(canvas.style.transform).not.toBe(previous);
      const t = rasterTransform(canvas), box = canvas.parentElement!.getBoundingClientRect();
      expect((box.left + t.tx) * 1.25).toBeCloseTo(Math.round(box.left * 1.25), 10);
      expect((box.left + t.tx + canvas.width * t.sx) * 1.25).toBeCloseTo(Math.round(box.right * 1.25), 10);
      previous = canvas.style.transform;
    }
  } finally { view.unmount(); }
});
