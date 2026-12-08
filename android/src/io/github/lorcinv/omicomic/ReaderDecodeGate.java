package io.github.lorcinv.omicomic;

import java.io.IOException;
import java.util.function.BooleanSupplier;

/** Share the configured decode budget and reserve a lane for visible content. */
final class ReaderDecodeGate {
  interface Check { void run() throws IOException; }
  private int active, background;
  private volatile int concurrency = 2;

  synchronized void setConcurrency(int value) {
    concurrency = Math.max(2, Math.min(8, value));
    notifyAll();
  }

  int concurrency() { return concurrency; }

  final class Permit implements AutoCloseable {
    private final boolean speculative;
    private boolean closed;
    Permit(boolean speculative) { this.speculative = speculative; }
    public void close() {
      synchronized (ReaderDecodeGate.this) {
        if (closed) return;
        closed = true;
        active--;
        if (speculative) background--;
        ReaderDecodeGate.this.notifyAll();
      }
    }
  }

  synchronized Permit enter(BooleanSupplier speculative, Check check) throws IOException {
    for (;;) {
      check.run();
      boolean ahead = speculative.getAsBoolean();
      if (active < concurrency && (!ahead || background < concurrency - 1)) {
        active++;
        if (ahead) background++;
        return new Permit(ahead);
      }
      try { wait(10); }
      catch (InterruptedException cancelled) {
        Thread.currentThread().interrupt();
        throw new ReaderCancelledException(cancelled);
      }
    }
  }
}
