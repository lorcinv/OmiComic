import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

interface MarqueeTitleProps {
  text: string;
  enabled: boolean;
  className?: string;
  gapPx?: number;
  speedPxPerSec?: number;
}

export default function MarqueeTitle({
  text,
  enabled,
  className,
  gapPx = 36,
  speedPxPerSec = 32,
}: MarqueeTitleProps) {
  const hostRef = useRef<HTMLElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [metrics, setMetrics] = useState<{ overflow: number; width: number }>({ overflow: 0, width: 0 });
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(query.matches);
    sync();
    query.addEventListener?.('change', sync);
    return () => query.removeEventListener?.('change', sync);
  }, []);

  const isOverflowing = enabled && metrics.overflow > 2 && !reducedMotion;

  useLayoutEffect(() => {
    let rafId = 0;
    const cancelRaf = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    if (!enabled) {
      setMetrics((prev) => (prev.overflow === 0 && prev.width === 0 ? prev : { overflow: 0, width: 0 }));
      return cancelRaf;
    }

    const measure = () => {
      const host = hostRef.current;
      if (!host) return;
      const hostWidth = host.getBoundingClientRect().width || host.clientWidth;
      if (hostWidth <= 0) {
        setMetrics((prev) => (prev.overflow === 0 && prev.width === 0 ? prev : { overflow: 0, width: 0 }));
        return;
      }
      const measuredNode = measureRef.current;
      const measuredWidth = measuredNode
        ? (measuredNode.getBoundingClientRect().width || measuredNode.scrollWidth)
        : 0;
      const textWidth = measuredWidth > 0 ? measuredWidth : host.scrollWidth;
      const overflow = Math.max(0, Math.ceil(textWidth - hostWidth));
      setMetrics((prev) => {
        const active = prev.overflow > 0 ? overflow > 1 : overflow > 2;
        const next = active ? { overflow, width: textWidth } : { overflow: 0, width: 0 };
        return prev.overflow === next.overflow && Math.abs(prev.width - next.width) < 1 ? prev : next;
      });
    };

    measure();
    const observer = typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          cancelRaf();
          rafId = requestAnimationFrame(() => {
            rafId = 0;
            measure();
          });
        })
      : null;
    if (observer && hostRef.current) observer.observe(hostRef.current);
    return () => {
      cancelRaf();
      observer?.disconnect();
    };
  }, [text, enabled, reducedMotion]);

  const cyclePx = Math.max(1, metrics.width + gapPx);
  const durationSec = Math.max(4, cyclePx / Math.max(1, speedPxPerSec));
  const marqueeStyle = isOverflowing
    ? ({
        '--marquee-gap': `${gapPx}px`,
        '--marquee-duration': `${durationSec.toFixed(2)}s`,
      } as CSSProperties)
    : undefined;

  const classes = [
    enabled ? 'omi-marquee-host' : '',
    isOverflowing ? 'is-marquee-overflow' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <strong ref={hostRef} className={classes || undefined} style={marqueeStyle}>
      {isOverflowing ? (
        <span className="omi-marquee-track">
          <span className="omi-marquee-copy">
            <span ref={measureRef}>{text}</span>
          </span>
          <span className="omi-marquee-copy" aria-hidden="true">
            {text}
          </span>
        </span>
      ) : (
        <span ref={measureRef}>{text}</span>
      )}
    </strong>
  );
}
