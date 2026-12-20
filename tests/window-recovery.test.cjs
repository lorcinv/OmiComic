const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  isRecoverableRenderGone,
  createCrashRecoveryTracker,
  appendCrashDiagnostic,
} = require('../dist-electron/services/windowRecovery');

test('isRecoverableRenderGone ignores clean-exit and recovers unexpected terminations', () => {
  assert.equal(isRecoverableRenderGone('clean-exit'), false);
  for (const reason of ['crashed', 'oom', 'killed', 'launch-failed', 'abnormal-exit']) {
    assert.equal(isRecoverableRenderGone(reason), true);
  }
});

test('createCrashRecoveryTracker throttles crash loops inside window and recovers after cooldown or reset', () => {
  const tracker = createCrashRecoveryTracker({ windowMs: 30_000, maxAutoReloads: 2 });
  assert.deepEqual(tracker.recordCrash(1_000), { shouldReload: true, recentCount: 1 });
  assert.deepEqual(tracker.recordCrash(5_000), { shouldReload: true, recentCount: 2 });
  assert.deepEqual(tracker.recordCrash(10_000), { shouldReload: false, recentCount: 3 });

  // After entries age past windowMs, auto-reload becomes allowed again.
  assert.deepEqual(tracker.recordCrash(45_000), { shouldReload: true, recentCount: 1 });

  tracker.recordCrash(46_000);
  assert.equal(tracker.recordCrash(47_000).shouldReload, false);
  tracker.reset();
  assert.deepEqual(tracker.recordCrash(47_500), { shouldReload: true, recentCount: 1 });
});

test('appendCrashDiagnostic writes JSON lines and trims bounded diagnostic logs', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'omicomic-recovery-'));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  await appendCrashDiagnostic(dir, { kind: 'render-process-gone', reason: 'crashed', exitCode: -1073741819 });
  const logPath = path.join(dir, 'crash-log.jsonl');
  const firstContent = await fs.readFile(logPath, 'utf8');
  const firstEntry = JSON.parse(firstContent.trim());
  assert.equal(firstEntry.kind, 'render-process-gone');
  assert.equal(firstEntry.reason, 'crashed');
  assert.equal(firstEntry.exitCode, -1073741819);
  assert.ok(typeof firstEntry.ts === 'string');

  // Seed a file larger than maxBytes=2048 and confirm trimming keeps newest entries valid.
  for (let i = 0; i < 40; i++) {
    await appendCrashDiagnostic(dir, { kind: 'child-process-gone', seq: i, detail: 'x'.repeat(80) }, 2048);
  }
  const stat = await fs.stat(logPath);
  assert.ok(stat.size <= 2560, `Expected bounded crash log, got ${stat.size} bytes`);
  const lines = (await fs.readFile(logPath, 'utf8')).trim().split(/\r?\n/);
  const parsed = lines.map((line) => JSON.parse(line));
  assert.equal(parsed.at(-1).seq, 39);
});
