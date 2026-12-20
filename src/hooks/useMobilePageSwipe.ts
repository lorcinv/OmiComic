import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { animateReaderMotion, pageSettleDuration, pageSettleProgress, pageTurnMotion } from '../reader/transitionAnimation';
import { estimateReleaseVelocity, recordMotionSample, type MotionSample } from '../reader/motion';
import { noteDisplaySamplingMotion } from '../reader/displaySampling';
import { isAndroid } from '../platform';

type Target = { index: number; key: string };
const resting = { offset: 0, direction: 0 as -1 | 0 | 1, target: null as Target | null, settling: false };
const resistance = (distance: number, extent: number) => distance * .35 / (1 + Math.abs(distance) / (extent * .45));
const unresist = (offset: number, extent: number) => offset / Math.max(.01, .35 - Math.abs(offset) / (extent * .45));

/** A bounded two-group transition. The incoming group stays until the actual
 * reader confirms that its decoded replacement is visible. */
export default function useMobilePageSwipe(stage: RefObject<HTMLDivElement>, enabled: boolean, rtl: boolean, shownKey: string, getTarget: (direction: 1 | -1) => Target | null, prepare: (index: number) => void, navigate: (index: number) => void, onBoundary?: (direction: 1 | -1) => void) {
  const [view, setView] = useState(resting), current = useRef(resting), ready = useRef(''), pending = useRef('');
  const pendingTimer = useRef<number>();
  const clearPending = () => {
    window.clearTimeout(pendingTimer.current);
    pendingTimer.current = undefined;
    pending.current = '';
  };
  const animation = useRef(() => {});
  const waiting = useRef<{ key: string; run: () => void; timer: number } | null>(null);
  const point = useRef<{ id: number; x: number; y: number; origin: number; slop: number; dragging: boolean; overflow?: number; samples: MotionSample[] } | null>(null);
  const config = useRef({ enabled, rtl, getTarget, prepare, navigate, onBoundary }); config.current = { enabled, rtl, getTarget, prepare, navigate, onBoundary };
  const extent = () => Math.max(1, stage.current?.clientWidth ?? 1);
  const update = (next: typeof resting) => { current.current = next; setView(next); };
  const stopWaiting = () => { if (waiting.current) clearTimeout(waiting.current.timer); waiting.current = null; };
  const clear = () => { stopWaiting(); animation.current(); point.current = null; ready.current = ''; clearPending(); update(resting); };
  useLayoutEffect(clear, [shownKey, rtl]);
  useEffect(() => { if (!enabled) clear(); return () => { stopWaiting(); clearPending(); animation.current(); }; }, [enabled]);

  const sample = (event: PointerEvent<HTMLDivElement>) => {
    recordMotionSample(point.current!.samples, event, event.timeStamp);
  };
  const settle = (destination: number, velocity: number, complete: () => void) => {
    animation.current();
    const snapshot = current.current, distance = Math.abs(destination - snapshot.offset), width = extent();
    if (distance < .5) { update({ ...snapshot, offset: destination, settling: true }); complete(); return; }
    const motion = isAndroid()
      ? pageTurnMotion(destination - snapshot.offset, width, velocity)
      : { duration: pageSettleDuration(snapshot.offset / width, destination / width, width, velocity), progress: pageSettleProgress };
    update({ ...snapshot, settling: true });
    animation.current = animateReaderMotion(motion.duration, progress => {
      update({ ...snapshot, offset: snapshot.offset + (destination - snapshot.offset) * motion.progress(progress), settling: true });
    }, complete);
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (!config.current.enabled || event.pointerType !== 'touch' || !event.isPrimary || (event.target as Element).closest('button,input,a,select,textarea')) return false;
    if (pending.current) { event.preventDefault(); return true; }
    stopWaiting();
    const snapshot = current.current, resuming = snapshot.settling && Math.abs(snapshot.offset) > .5;
    animation.current();
    point.current = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: snapshot.target ? snapshot.offset : unresist(snapshot.offset, extent()), slop: 0, dragging: resuming, samples: [{ x: event.clientX, y: event.clientY, time: event.timeStamp }] };
    if (resuming) { update({ ...snapshot, settling: false }); event.currentTarget.setPointerCapture(event.pointerId); event.preventDefault(); }
    return resuming;
  };
  const move = (event: PointerEvent<HTMLDivElement>, overflow?: number) => {
    const start = point.current; if (!start || event.pointerId !== start.id) return false;
    const dx = overflow ?? event.clientX - start.x, dy = event.clientY - start.y;
    if (overflow !== undefined) start.overflow = overflow;
    sample(event);
    if (overflow !== undefined && Math.abs(overflow) <= 0.5) {
      if (start.dragging || Math.abs(current.current.offset) > 0) {
        start.dragging = false;
        start.slop = 0;
        start.origin = 0;
        ready.current = '';
        update(resting);
      }
      return false;
    }
    const threshold = overflow !== undefined ? 18 : 6;
    if (!start.dragging) {
      if (Math.abs(dx) < threshold) return false;
      // A small diagonal start is undecided, not a rejected page gesture. Keep
      // listening until either axis clearly wins; real thumbs rarely start flat.
      if (Math.abs(dy) > Math.max(16, Math.abs(dx) * 1.5)) { point.current = null; return false; }
      if (overflow !== undefined ? Math.abs(dx) < Math.abs(dy) * 1.5 : Math.abs(dx) < Math.abs(dy)) return false;
      start.slop = Math.sign(dx) * threshold;
      start.dragging = true; event.currentTarget.setPointerCapture(event.pointerId);
    } else if (overflow !== undefined && Math.sign(overflow) !== Math.sign(start.slop)) {
      start.slop = Math.sign(overflow) * threshold;
      start.origin = 0;
    }
    noteDisplaySamplingMotion();
    const raw = overflow !== undefined ? (Math.abs(overflow) <= threshold ? 0 : overflow - start.slop) : start.origin + dx - start.slop;
    if (overflow !== undefined && Math.abs(raw) <= 0.5) {
      start.dragging = false;
      start.slop = 0;
      start.origin = 0;
      ready.current = '';
      update(resting);
      return false;
    }
    const direction = (raw < 0 ? 1 : -1) * (config.current.rtl ? -1 : 1) as 1 | -1;
    const target = config.current.getTarget(direction);
    if (target?.key !== current.current.target?.key) {
      ready.current = ''; if (target) config.current.prepare(target.index);
    }
    // The current group tracks the finger even while the neighbour decodes.
    // Readiness controls the final handoff, never the drag distance.
    update({ offset: target ? Math.max(-extent(), Math.min(extent(), raw)) : resistance(raw, extent()), direction, target, settling: false });
    event.preventDefault(); return true;
  };
  const up = (event: PointerEvent<HTMLDivElement>) => {
    const start = point.current; if (!start || event.pointerId !== start.id) return false;
    // Android can coalesce the last move into pointer-up. Its final coordinate
    // still belongs to this drag and must count toward the turn distance.
    const last = start.samples.at(-1);
    if (start.dragging && start.overflow === undefined && last && (last.x !== event.clientX || last.y !== event.clientY)) move(event);
    sample(event); point.current = null; if (!start.dragging) return false;
    const snapshot = current.current, velocity = estimateReleaseVelocity(start.samples, false).x;
    const travel = snapshot.target ? snapshot.offset : unresist(snapshot.offset, extent());
    const fling = Math.abs(velocity) > .3 && Math.abs(travel) > 18;
    const commit = fling ? velocity * travel > 0 : Math.abs(travel) > extent() * .22;
    const target = snapshot.target;
    if (commit && target) {
      const finish = () => settle(snapshot.direction * (config.current.rtl ? 1 : -1) * extent(), velocity, () => {
        pending.current = target.key;
        // Re-pairing may land on the same shownKey and skip the layout effect.
        pendingTimer.current = window.setTimeout(clear, 450);
        config.current.navigate(target.index);
      });
      if (ready.current === target.key) finish();
      else {
        // A fast release can precede the second page's decode. Keep the finger's
        // final pose until the complete neighbour is ready, then finish once.
        // A new gesture cancels this wait and immediately resumes tracking.
        waiting.current = { key: target.key, run: finish, timer: window.setTimeout(() => { waiting.current = null; settle(0, 0, clear); }, 1500) };
      }
    } else settle(0, velocity, () => {
      clear();
      if (commit && snapshot.direction) config.current.onBoundary?.(snapshot.direction);
    });
    event.preventDefault(); return true;
  };
  const cancel = (event?: PointerEvent<HTMLDivElement>) => {
    if (event && !pending.current && point.current?.id !== event.pointerId) return;
    clearPending();
    const dragging = point.current?.dragging; point.current = null;
    if (event && dragging) settle(0, 0, clear);
    else clear();
  };
  return { ...view, down, move, up, cancel, onPrepared: (key: string) => { if (key !== current.current.target?.key) return; ready.current = key; const queued = waiting.current; if (queued?.key === key) { stopWaiting(); queued.run(); } }, screenDirection: view.direction * (rtl ? -1 : 1) };
}
