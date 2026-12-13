package io.github.lorcinv.omicomic;

import java.io.IOException;
import java.util.function.BooleanSupplier;

/** Share the configured decode budget and give visible waiters the next available lane. */
final class ReaderDecodeGate {
  interface Check { void run() throws IOException; }
  private int active, waitingForeground;
  private volatile int concurrency = 2;

  synchronized void setConcurrency(int value) {
    concurrency = Math.max(2, Math.min(8, value));
    notifyAll();
  }

  int concurrency() { return concurrency; }

  final class Permit implements AutoCloseable {
    private boolean closed;
    public void close() {
      synchronized (ReaderDecodeGate.this) {
        if (closed) return;
        closed = true;
        active--;
        ReaderDecodeGate.this.notifyAll();
      }
    }
  }

  synchronized Permit enter(BooleanSupplier speculative, Check check) throws IOException {
    boolean queued = false;
    try {
      for (;;) {
        check.run();
        boolean foreground = !speculative.getAsBoolean();
        if (foreground != queued) {
          waitingForeground += foreground ? 1 : -1;
          queued = foreground;
          notifyAll();
        }
        if (active < concurrency && (foreground || waitingForeground == 0)) {
          active++;
          return new Permit();
        }
        try { wait(10); }
        catch (InterruptedException cancelled) {
          Thread.currentThread().interrupt();
          throw new ReaderCancelledException(cancelled);
        }
      }
    } finally {
      if (queued) { waitingForeground--; notifyAll(); }
    }
  }
}
