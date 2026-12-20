import { promises as fs } from "node:fs";
import path from "node:path";

export function isRecoverableRenderGone(reason: string): boolean {
  return reason !== "clean-exit";
}

export interface CrashRecoveryOptions {
  windowMs?: number;
  maxAutoReloads?: number;
}

export function createCrashRecoveryTracker(options: CrashRecoveryOptions = {}) {
  const windowMs = options.windowMs ?? 30_000;
  const maxAutoReloads = options.maxAutoReloads ?? 2;
  let timestamps: number[] = [];

  return {
    recordCrash(now = Date.now()): { shouldReload: boolean; recentCount: number } {
      timestamps = timestamps.filter((t) => now - t <= windowMs);
      timestamps.push(now);
      return {
        shouldReload: timestamps.length <= maxAutoReloads,
        recentCount: timestamps.length,
      };
    },
    reset(): void {
      timestamps = [];
    },
  };
}

export async function appendCrashDiagnostic(
  userDataPath: string,
  entry: Record<string, unknown>,
  maxBytes = 256 * 1024,
): Promise<void> {
  try {
    await fs.mkdir(userDataPath, { recursive: true });
    const logPath = path.join(userDataPath, "crash-log.jsonl");
    const line = `${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`;
    const stat = await fs.stat(logPath).catch(() => null);
    if (stat && stat.size > maxBytes) {
      const existing = await fs.readFile(logPath, "utf8").catch(() => "");
      const keepBytes = Math.max(1024, Math.floor(maxBytes / 2));
      const lines = existing.split(/\r?\n/).filter(Boolean);
      const retained: string[] = [];
      let total = 0;
      for (let i = lines.length - 1; i >= 0; i--) {
        const next = `${lines[i]}\n`;
        if (retained.length > 0 && total + next.length > keepBytes) break;
        retained.unshift(lines[i]);
        total += next.length;
      }
      await fs.writeFile(logPath, `${retained.join("\n")}${retained.length ? "\n" : ""}${line}`, "utf8");
      return;
    }
    await fs.appendFile(logPath, line, "utf8");
  } catch {
    // Diagnostic logging is best-effort and must never crash the caller.
  }
}
