import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cancelPanoramaBatch, schedulePanoramaBatch, type PanoramaBatch } from '../src/android/panoramaBatch';

const timer: { current: PanoramaBatch | null } = { current: null };
const flush = vi.fn();
const queue = (...pages: number[]) => schedulePanoramaBatch(timer, true, 10, pages, flush);
beforeEach(() => { vi.useFakeTimers(); flush.mockClear(); });
afterEach(() => { cancelPanoramaBatch(timer); vi.useRealTimers(); });

it.each([[8, 24], [70, 80]])('advances only a later deadline for a neighbour arriving at %i ms', (at, due) => {
  queue(20);
  vi.advanceTimersByTime(at);
  queue(20, 8);
  vi.advanceTimersByTime(due - at - 1);
  queue(12, 30);
  expect(flush).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(flush).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(100);
  expect(flush).toHaveBeenCalledTimes(1);
});

it('keeps far batches at 80 ms and cancels promoted work on reset', () => {
  queue(13);
  vi.advanceTimersByTime(79);
  expect(flush).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  queue(20);
  queue(10);
  cancelPanoramaBatch(timer);
  vi.advanceTimersByTime(100);
  expect(flush).toHaveBeenCalledTimes(1);
});

it('rechecks staged pages when the window reverses and isolates the next book', () => {
  queue(4);
  vi.advanceTimersByTime(8);
  schedulePanoramaBatch(timer, true, 6, [4], flush);
  vi.advanceTimersByTime(16);
  expect(flush).toHaveBeenCalledTimes(1);
  queue(12);
  cancelPanoramaBatch(timer);
  const nextBook = vi.fn();
  schedulePanoramaBatch(timer, true, 1, [20], nextBook);
  vi.advanceTimersByTime(16);
  expect(flush).toHaveBeenCalledTimes(1);
  expect(nextBook).not.toHaveBeenCalled();
  vi.advanceTimersByTime(64);
  expect(nextBook).toHaveBeenCalledTimes(1);
});

it('does not postpone a promoted neighbour when another far body finishes',()=>{
  queue(40);vi.advanceTimersByTime(3);queue(12);vi.advanceTimersByTime(15);queue(39);
  expect(flush).not.toHaveBeenCalled();vi.advanceTimersByTime(1);
  expect(flush).toHaveBeenCalledTimes(1);
});

it.each([9, 10, 11])('flushes moving visible page %i immediately even with a pending 16 ms batch', index => {
  queue(12);
  vi.advanceTimersByTime(3);
  queue(12, index);
  vi.advanceTimersByTime(0);
  expect(flush).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(80);
  expect(flush).toHaveBeenCalledTimes(1);
});

it('preserves desktop neighbour batching when instant visible publication is disabled', () => {
  schedulePanoramaBatch(timer, true, 10, [10], flush, false);
  vi.advanceTimersByTime(15);
  expect(flush).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(flush).toHaveBeenCalledTimes(1);
});
