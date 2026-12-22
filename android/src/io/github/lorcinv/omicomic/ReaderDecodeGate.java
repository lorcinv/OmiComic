package io.github.lorcinv.omicomic;

import java.io.IOException;
import java.util.function.BooleanSupplier;

/** Share the configured decode budget and give visible waiters the next available lane. */
final class ReaderDecodeGate {
  interface Check { void run() throws IOException; }
  private int active, activeForeground, waitingForeground;
  private volatile int concurrency = 2;
  private volatile long foregroundGraceUntilNanos;
  private volatile long wakeEpoch;

  synchronized void setConcurrency(int value) {
    concurrency = Math.max(2, Math.min(8, value));
    wakeEpoch++;
    notifyAll();
  }

  int concurrency() { return concurrency; }

  synchronized void wake() {
    wakeEpoch++;
    notifyAll();
  }

  void setForegroundGraceMs(long ms) {
    long until = System.nanoTime() + Math.max(0L, ms) * 1_000_000L;
    synchronized (this) {
      if (foregroundGraceUntilNanos == 0L || until - foregroundGraceUntilNanos > 0L) {
        foregroundGraceUntilNanos = until;
      }
    }
  }

  void clearForegroundGrace() {
    if (foregroundGraceUntilNanos != 0L) {
      synchronized (this) {
        foregroundGraceUntilNanos = 0L;
        notifyAll();
      }
    }
  }

  final class Permit implements AutoCloseable {
    private final boolean foreground;
    private boolean closed;
    Permit(boolean foreground) { this.foreground = foreground; }
    public void close() {
      synchronized (ReaderDecodeGate.this) {
        if (closed) return;
        closed = true;
        active--;
        if (foreground) activeForeground--;
        ReaderDecodeGate.this.notifyAll();
      }
    }
  }

  Permit enter(BooleanSupplier speculative, Check check) throws IOException {
    boolean queued = false;
    try {
      for (;;) {
        long seenWake = wakeEpoch;
        check.run();
        boolean foreground = !speculative.getAsBoolean();
        synchronized (this) {
          if (foreground != queued) {
            waitingForeground += foreground ? 1 : -1;
            queued = foreground;
            notifyAll();
          }
          long waitMs;
          if (foreground) {
            if (active < concurrency || (activeForeground == 0 && active < concurrency + 1)) {
              active++;
              activeForeground++;
              return new Permit(true);
            }
            waitMs = 25L;
          } else if (active < concurrency && waitingForeground == 0 && activeForeground == 0) {
            long until = foregroundGraceUntilNanos;
            long remainingNanos = until == 0L ? 0L : until - System.nanoTime();
            if (remainingNanos <= 0L) {
              if (until != 0L) foregroundGraceUntilNanos = 0L;
              active++;
              return new Permit(false);
            }
            waitMs = Math.max(1L, Math.min(25L, (remainingNanos + 999_999L) / 1_000_000L));
          } else {
            waitMs = 25L;
          }
          if (seenWake != wakeEpoch) continue;
          try { wait(waitMs); }
          catch (InterruptedException cancelled) {
            Thread.currentThread().interrupt();
            throw new ReaderCancelledException(cancelled);
          }
        }
      }
    } finally {
      if (queued) {
        synchronized (this) { waitingForeground--; notifyAll(); }
      }
    }
  }
}
