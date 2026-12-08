import { act, fireEvent, render } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import ReaderImageEffects from '../src/components/ReaderImageEffects';
import { DEFAULT_ADJUSTMENTS } from '../electron/shared/readerPreferences';

const state = vi.hoisted(() => ({ sampled: false, viewport: false, jobs: [] as Array<(result: { blob: Blob }) => void> }));
const originalURL = globalThis.URL;
vi.mock('../src/hooks/useReaderDisplaySampling', () => ({ default: (_host: unknown, _key: string, enabled: boolean) => ({ canvas: { current: null }, ready: enabled && state.sampled, prepared: !enabled || state.sampled, pending: enabled && !state.sampled, revision: '' }) }));
vi.mock('../src/hooks/useReaderViewportRaster', () => ({ default: () => ({ canvas: { current: null }, ready: state.viewport }) }));
vi.mock('../src/reader/processingClient', async original => ({
  ...await original<typeof import('../src/reader/processingClient')>(),
  queueImageProcessing: (_prepare: unknown, _denoise: number, _sharpen: number, finish: (result: { blob: Blob }) => void) => { state.jobs.push(finish); return vi.fn(); },
}));
beforeEach(() => {
  state.sampled = false; state.viewport = false; state.jobs.length = 0;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 400, bottom: 600, x: 0, y: 0, width: 400, height: 600, toJSON() {} });
});

it('requires final sampling on first entry, panorama entry and every new source', () => {
  const ready = vi.fn();
  const content = (source: string) => <ReaderImageEffects sourceKey={source} gammaId="gamma" settings={DEFAULT_ADJUSTMENTS} onReadinessChange={ready}><img src="data:image/png;base64,AA=="/></ReaderImageEffects>;
  const view = render(content('first'));
  expect(ready).toHaveBeenLastCalledWith(false);
  expect(view.container.firstElementChild?.classList.contains('is-display-pending')).toBe(true);
  state.sampled = true; view.rerender(content('first'));
  expect(ready).toHaveBeenLastCalledWith(true);
  state.sampled = false; view.rerender(content('panorama-next'));
  expect(ready).toHaveBeenLastCalledWith(false);
});

it.each([{ denoise: 0, sharpen: 60 }, { denoise: 35, sharpen: 0 }, { denoise: 30, sharpen: 70 }])('starts new processed pages immediately and waits for processed image decode %j', async adjustments => {
  vi.useFakeTimers();
  vi.stubGlobal('URL', class extends URL { static createObjectURL() { return 'blob:processed-final'; } static revokeObjectURL() {} });
  Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: vi.fn(async () => {}) });
  const ready = vi.fn();
  const view = render(<ReaderImageEffects sourceKey="processed-page" gammaId="gamma" settings={{ ...DEFAULT_ADJUSTMENTS, ...adjustments, enabled: true }} onReadinessChange={ready}><img src="data:image/png;base64,AA=="/></ReaderImageEffects>);
  try {
    await act(async () => { await Promise.resolve(); });
    act(() => vi.advanceTimersByTime(0));
    expect(state.jobs).toHaveLength(1);
    expect(ready).toHaveBeenLastCalledWith(false);
    act(() => state.jobs[0]({ blob: new Blob(['pixels']) }));
    expect(ready).toHaveBeenLastCalledWith(false);
    await act(async () => { fireEvent.load(view.container.querySelector('.reader-processed-image')!); await Promise.resolve(); });
    expect(ready).toHaveBeenLastCalledWith(true);
    expect(view.container.firstElementChild?.classList.contains('is-display-pending')).toBe(false);
  } finally { view.unmount(); vi.useRealTimers(); vi.stubGlobal('URL', originalURL); }
});

it('uses viewport readiness while zoomed and retains it until the restored fit is prepared', () => {
  const ready = vi.fn();
  const content = (zoom: boolean) => <div className="reader-stage"><ReaderImageEffects sourceKey="zoom-page" gammaId="gamma" settings={DEFAULT_ADJUSTMENTS} nativeZoom={zoom} onReadinessChange={ready}><img src="data:image/png;base64,AA=="/></ReaderImageEffects></div>;
  const view = render(content(true));
  expect(ready).toHaveBeenLastCalledWith(false);
  state.viewport = true; view.rerender(content(true));
  expect(ready).toHaveBeenLastCalledWith(true);
  view.rerender(content(false));
  expect(ready).toHaveBeenLastCalledWith(false);
  expect(view.container.querySelector('.reader-viewport-raster')).not.toBeNull();
  state.sampled = true; view.rerender(content(false));
  expect(ready).toHaveBeenLastCalledWith(true);
  expect(view.container.querySelector('.reader-viewport-raster')).toBeNull();
});
