const { _electron, expect } = require('@playwright/test');
const { zip } = require('./helpers/documentFixtures.cjs');
const path = require('node:path'), fs = require('node:fs/promises');
const assert = require('node:assert/strict');

function parseFlags(arg) {
  return arg === 'NONE' || arg === 'A' ? [] : arg.split('+').filter(Boolean);
}

async function run(flagArg, size, gate, extra = '') {
  const flags = parseFlags(flagArg);
  const root = await fs.mkdtemp(path.join(process.env.TEMP, 'pano-entry-'));
  const env = { ...process.env, OMICOMIC_TEST_HEADLESS: '1', OMICOMIC_TEST_PROFILE: path.join(root, 'profile') };
  delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL;
  const app = await _electron.launch({ args: ['.', '--disable-features=CalculateNativeWinOcclusion', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'], env });
  try {
    const page = await app.firstWindow();
    await expect(page.locator('.omi-home')).toBeVisible();
    const display = await app.evaluate(({ BrowserWindow, screen, ipcMain }, gate) => {
      const win = BrowserWindow.getAllWindows()[0], d = screen.getAllDisplays().sort((a, b) => b.displayFrequency - a.displayFrequency)[0];
      win.unmaximize(); win.setMinimumSize(900, 700); win.setBounds({ x: d.workArea.x + 8, y: d.workArea.y + 8, width: 1040, height: 760 });
      win.setFocusable(false); win.showInactive(); win.webContents.setBackgroundThrottling(false);
      const handlers = ipcMain._invokeHandlers, key = '阅读:获取页面图片', read = handlers.get(key);
      const blocks = { p7: null, p9: null };
      global.releasePage = target => {
        if (!target || target === 'p9') blocks.p9?.();
        if (!target || target === 'p7') blocks.p7?.();
      };
      global.held = { p7: false, p9: false };
      handlers.set(key, async (event, args) => {
        const result = await read(event, args);
        if ((gate === 'io' || gate === 'vertical' || gate === 'rtl' || gate === 'both-cold') && args.archiveInnerPath === '009.png') {
          global.held.p9 = true;
          await new Promise(resolve => { blocks.p9 = resolve; });
        } else if ((gate === 'worker' || gate === 'both-cold') && args.archiveInnerPath === '007.png') {
          global.held.p7 = true;
          await new Promise(resolve => { blocks.p7 = resolve; });
        }
        return result;
      });
      return [d.displayFrequency, d.scaleFactor, d.bounds, screen.getDisplayMatching(win.getBounds()).displayFrequency];
    }, gate);
    if (gate === 'worker' || gate === 'viewport-filter' || process.env.OMI_REDUCED_MOTION === '1') {
      await page.emulateMedia({ reducedMotion: 'reduce' });
    }
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 840, deviceScaleFactor: 1.25, mobile: false });
    const images = await page.evaluate(({ size, flags, gate }) => {
      if (!flags.includes('W0')) localStorage.setItem('omi.panorama.W0', '0');
      for (const flag of flags) if (flag !== 'W0') localStorage.setItem('omi.panorama.' + flag, '1');
      if (gate === 'viewport-filter') {
        const c = document.createElement('canvas'); c.width = 4096; c.height = 6144;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#20c080'; ctx.fillRect(0, 0, 4096, 3072);
        ctx.fillStyle = '#3070e0'; ctx.fillRect(0, 3072, 4096, 6144);
        const big = c.toDataURL().split(',')[1];
        const send = Worker.prototype.postMessage;
        window.procJobs = [];
        window.holdProcWorker = () => {
          Worker.prototype.postMessage = function (...args) {
            if (args[0] && 'denoise' in args[0] && document.querySelector('.is-panorama-strip')) {
              window.procJobs.push({ run: () => send.apply(this, args), id: args[0].id });
            } else send.apply(this, args);
          };
        };
        window.releaseProcJob = idx => {
          const item = idx === undefined ? window.procJobs.shift() : window.procJobs.splice(idx, 1)[0];
          item?.run();
        };
        window.restoreProcWorker = () => {
          Worker.prototype.postMessage = send;
          while (window.procJobs.length) window.procJobs.shift().run();
        };
        return [big, big, big];
      }
      const c = document.createElement('canvas');
      const setSize = (w, h) => { c.width = w; c.height = h; };
      if (gate === 'vertical') setSize(640, 160);
      else setSize(size, size === 2160 ? 3840 : size * 1.5);
      const ctx = c.getContext('2d');
      const make = color => { ctx.fillStyle = color; ctx.fillRect(0, 0, c.width, c.height); return c.toDataURL().split(',')[1]; };
      if (gate === 'worker') {
        const origSetTimeout = window.setTimeout.bind(window);
        const origClearTimeout = window.clearTimeout.bind(window);
        const deferredTimeouts = new Map();
        let nextFakeId = -1;
        let released = false;
        window.setTimeout = (fn, ms, ...rest) => {
          if (!released && ms === 3000 && typeof fn === 'function') {
            const id = nextFakeId--;
            deferredTimeouts.set(id, () => origSetTimeout(fn, ms, ...rest));
            return id;
          }
          return origSetTimeout(fn, ms, ...rest);
        };
        window.clearTimeout = id => {
          if (typeof id === 'number' && id < 0) { deferredTimeouts.delete(id); return; }
          origClearTimeout(id);
        };
        const send = Worker.prototype.postMessage;
        window.jobs = [];
        window.jobLog = [];
        Worker.prototype.postMessage = function (...args) {
          const target = document.querySelector('.is-panorama-strip [data-reader-page-index="7"] .reader-effects-original :is(img, span.reader-image)');
          const url = target && (target.currentSrc || target.src || target.dataset.directUrl);
          if (args[0]?.desktop && target && args[0].url === url) {
            window.jobLog.push({ id: args[0].id, width: args[0].width, height: args[0].height });
            window.jobs.push({ worker: this, args });
          } else send.apply(this, args);
        };
        window.releaseJobs = () => {
          released = true;
          window.setTimeout = origSetTimeout;
          window.clearTimeout = origClearTimeout;
          Worker.prototype.postMessage = send;
          for (const startTimer of deferredTimeouts.values()) startTimer();
          deferredTimeouts.clear();
          for (const job of window.jobs) send.apply(job.worker, job.args);
        };
        const green = make('#20c080');
        setSize(320, 480);
        return [make('#f03050'), green, make('#4080f0')];
      }
      return [make('#f03050'), make('#20c080'), make('#4080f0')];
    }, { size, flags, gate });
    const book = path.join(root, 'test.cbz');
    await fs.writeFile(book, zip(Array.from({ length: 16 }, (_, i) => [String(i).padStart(3, '0') + '.png', Buffer.from(images[i === 7 ? 1 : i === 9 ? 2 : 0], 'base64')])));
    const flow = gate === 'vertical' ? 'vertical' : 'horizontal';
    const dir = gate === 'rtl' ? 'right-to-left' : 'left-to-right';
    await page.evaluate(async ({ book, root, flow, dir, gate }) => {
      const api = window.omicomic;
      await api.updateSettings({
        desktopReaderAutoHide: false,
        readerPreloadPages: gate === 'worker' ? 1 : 4,
        readerImageAdjustments: gate === 'viewport-filter'
          ? { enabled: true, denoise: 20, sharpen: 60 }
          : { enabled: false },
      });
      await api.addLibraryRoot({ path: root, name: 'entry' });
      const { data: r } = await api.getResourcePages({ path: book, type: 'archive' });
      await api.saveReadingProgress({
        resourceKey: r.resourceKey, sourcePath: book, sourceType: 'archive', title: r.title,
        currentPageIndex: 8, currentPageName: r.pages[8].name, totalPages: 16, percent: 56, completed: false, updatedAt: Date.now(),
        readerViewState: { fitMode: 'fit-window', pageMode: 'single', pageDirection: dir, flow, panorama: false, immersive: false, pairingAnchor: 8 },
      });
    }, { book, root, flow, dir, gate });
    await app.evaluate(({ dialog }, book) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [book] }); }, book);
    await page.evaluate(() => window.omicomic.chooseExternalFiles());
    await expect(page.locator('.reader-stage:not(.is-panorama)')).toBeVisible();
    await expect(page.locator('.reader-page-frame[data-reader-page-index="8"] .reader-effects-original img')).toBeAttached();
    await page.waitForFunction(() => document.querySelector('.reader-page-frame[data-reader-page-index="8"] .reader-effects:not(.is-display-pending)'));
    await page.waitForTimeout(800);

    if (gate === 'viewport-filter') {
      await page.getByRole('button', { name: '开启全景连环画', exact: true }).click({ timeout: 3500 });
      await expect(page.locator('.is-panorama-strip')).toBeAttached();
      await page.mouse.move(640, 420);
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, -600);
      await page.keyboard.up('Control');
      await expect.poll(async () => Number(await page.locator('.reader-stage').getAttribute('data-reader-zoom'))).toBeGreaterThan(1.5);
      // Wait for initial viewport filtered crop to publish on page 8 before intercepting pan jobs.
      await page.waitForFunction(() => {
        const eff = document.querySelector('.is-panorama-strip [data-reader-page-index="8"] .reader-effects');
        const c = eff?.querySelector('.reader-viewport-raster');
        return eff?.dataset.viewportReady === 'true' && c && c.dataset.processing === 'ready';
      }, undefined, { timeout: 10000 });
      await page.evaluate(() => window.holdProcWorker());
      // Pan vertically to move from top green half into bottom blue half while holding worker jobs.
      await page.mouse.move(640, 600);
      await page.mouse.down();
      for (let i = 1; i <= 12; i++) {
        await page.mouse.move(640, 600 - i * 32);
        await page.waitForTimeout(16);
      }
      await page.mouse.up();
      await page.waitForFunction(() => window.procJobs.length >= 1, undefined, { timeout: 4000 });
      // Pan even further down while the earlier crop job is still queued, then release the stale job first.
      await page.mouse.move(640, 620);
      await page.mouse.down();
      for (let i = 1; i <= 12; i++) {
        await page.mouse.move(640, 620 - i * 32);
        await page.waitForTimeout(16);
      }
      await page.mouse.up();
      await page.waitForTimeout(120);
      const queuedCount = await page.evaluate(() => window.procJobs.length);
      if (queuedCount >= 2) await page.evaluate(() => window.releaseProcJob(0));
      await page.waitForTimeout(200);
      await page.evaluate(() => window.restoreProcWorker());
      await page.waitForFunction(() => {
        const eff = document.querySelector('.is-panorama-strip [data-reader-page-index="8"] .reader-effects');
        const c = eff?.querySelector('.reader-viewport-raster');
        return eff?.dataset.viewportReady === 'true' && c && c.dataset.processing === 'ready';
      }, undefined, { timeout: 6000 });
      const { PNG } = require('playwright-core/lib/utilsBundle');
      const shot = PNG.sync.read(Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      const cx = Math.floor(shot.width / 2), cy = Math.floor(shot.height * 0.7);
      const idx = (cy * shot.width + cx) * 4;
      const sample = [shot.data[idx], shot.data[idx + 1], shot.data[idx + 2], shot.data[idx + 3]];
      const ready = await page.evaluate(() => {
        const eff = document.querySelector('.is-panorama-strip [data-reader-page-index="8"] .reader-effects');
        const c = eff?.querySelector('.reader-viewport-raster');
        return { viewportReady: eff?.dataset.viewportReady, processing: c?.dataset.processing, queuedCount: window.procJobs.length };
      });
      console.log(JSON.stringify({ flag: flagArg, size, gate, queuedCount, ready, sample }));
      assert.equal(ready.viewportReady, 'true');
      assert.equal(ready.processing, 'ready');
      // Bottom quadrant is #3070e0 (blue > green and blue > 180)
      assert(sample[2] > 180 && sample[2] > sample[1], `expected blue bottom quadrant, got ${JSON.stringify(sample)}`);
      return;
    }

    if (gate === 'repeat') {
      const cycles = [];
      for (let round = 0; round < 3; round++) {
        await page.getByRole('button', { name: '开启全景连环画', exact: true }).click({ timeout: 3500 });
        await expect(page.locator('.is-panorama-strip')).toBeAttached();
        await page.waitForTimeout(350);
        const pRect = await page.locator('.is-panorama-strip [data-reader-page-index="8"] img').evaluate(img => {
          const r = img.getBoundingClientRect();
          return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), img.closest('figure').style.visibility];
        });
        await page.getByRole('button', { name: '关闭全景连环画', exact: true }).click({ timeout: 3500 });
        await expect(page.locator('.reader-stage:not(.is-panorama)')).toBeVisible();
        await page.waitForTimeout(350);
        const oRect = await page.locator('.reader-page-frame[data-reader-page-index="8"] img').evaluate(img => {
          const r = img.getBoundingClientRect();
          return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
        });
        cycles.push({ round, pRect, oRect });
      }
      await app.evaluate(() => global.releasePage());
      console.log(JSON.stringify({ flag: flagArg, size, gate, cycles }));
      for (const c of cycles) {
        assert.notEqual(c.pRect[4], 'hidden');
        assert(Math.abs(c.pRect[2] - cycles[0].pRect[2]) <= 1);
        assert(Math.abs(c.pRect[3] - cycles[0].pRect[3]) <= 1);
      }
      return;
    }

    await page.getByRole('button', { name: '开启全景连环画', exact: true }).click({ timeout: 3500 });
    await expect(page.locator('.is-panorama-strip')).toBeAttached();
    const targetIdx = gate === 'rtl' ? 9 : 7;
    if (gate === 'worker') {
      // Move pointer and hold p7 IO until panorama opens, then release p7 and hold ONLY its worker postMessage.
      await page.mouse.move(640, 420);
      await app.evaluate(() => global.releasePage('p7'));
      await page.waitForFunction(() => window.jobs.length > 0, undefined, { timeout: 3000 });
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => r())));
    } else if (gate === 'both-cold') {
      await page.waitForTimeout(450);
      await app.evaluate(() => global.releasePage('p7'));
    }

    const left = page.locator(`.is-panorama-strip [data-reader-page-index="7"] .reader-effects-original :is(img, span.reader-image)`);
    if (gate !== 'worker') {
      await left.waitFor({ state: 'attached', timeout: 4000 });
      await left.evaluate(el => el instanceof HTMLImageElement ? el.decode() : Promise.resolve());
      await page.mouse.move(640, 420);
      await page.waitForTimeout(gate === 'both-cold' ? 700 : 1800);
    }

    const capture = async () => {
      const { rect, vw, vh } = await left.evaluate(img => {
        const r = img.getBoundingClientRect();
        return {
          vw: window.innerWidth,
          vh: window.innerHeight,
          rect: [
            r.x, r.right, r.y, r.bottom, devicePixelRatio,
            img.closest('.reader-effects').dataset.displaySampling,
            img.closest('figure').style.visibility,
            getComputedStyle(img).visibility,
            !!img.closest('[data-reader-entry-pending]'),
          ],
        };
      });
      const { PNG } = require('playwright-core/lib/utilsBundle');
      const pngBase64 = (await cdp.send('Page.captureScreenshot', { format: 'png' })).data;
      const { width, height, data: buf } = PNG.sync.read(Buffer.from(pngBase64, 'base64'));
      const postSampling = await left.evaluate(img => img.closest('.reader-effects').dataset.displaySampling);
      let green = 0, total = 0, background = 0;
      const mismatch = [vw, vh, 0, 0];
      const fixed = size === 320 && gate !== 'vertical' && gate !== 'rtl' && rect[1] >= 398 && rect[0] < 0;
      const y0 = fixed ? 86 : Math.max(86, Math.ceil(rect[2] + 5));
      const y1 = fixed ? 774 : Math.min(vh - 66, Math.floor(rect[3] - 5));
      const x0 = fixed ? 0 : Math.max(0, Math.ceil(rect[0] + 5));
      const x1 = fixed ? 398 : Math.min(vw, Math.floor(rect[1] - 5));
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const offset = (Math.floor(y * height / vh) * width + Math.floor(x * width / vw)) * 4;
          if (Math.abs(buf[offset + 1] - 192) < 5 && buf[offset] < 40 && Math.abs(buf[offset + 2] - 128) < 5) green++;
          else {
            if (buf[offset] === 238 && buf[offset + 1] === 240 && buf[offset + 2] === 243) background++;
            mismatch[0] = Math.min(mismatch[0], x); mismatch[1] = Math.min(mismatch[1], y);
            mismatch[2] = Math.max(mismatch[2], x); mismatch[3] = Math.max(mismatch[3], y);
          }
          total++;
        }
      }
      return { green, total, background, mismatch: green === total ? null : mismatch, rect, postSampling, width, height };
    };

    const before = await capture();
    const held = gate === 'worker'
      ? await page.evaluate(() => window.jobs.length)
      : await app.evaluate(() => ({ ...global.held }));
    if (gate === 'worker') await page.evaluate(() => window.releaseJobs());
    await app.evaluate(() => global.releasePage());
    if (gate === 'worker' && size >= 800) {
      await page.waitForFunction(() => {
        const eff = document.querySelector('.is-panorama-strip [data-reader-page-index="7"] .reader-effects');
        return eff && eff.dataset.displaySampling !== 'pending';
      }, undefined, { timeout: 5000 });
      await page.waitForTimeout(150);
    } else {
      await page.waitForTimeout(1400);
    }
    const after = await capture();
    const jobLog = gate === 'worker' ? await page.evaluate(() => window.jobLog) : undefined;
    console.log(JSON.stringify({ flag: flagArg, size, gate, extra, display, held, jobLog, before, after }));
    assert(before.rect[4] === 1.25 && after.rect[4] === 1.25);
    assert(!before.rect[8], 'ordinary first page had not settled');
    if (gate === 'worker') {
      assert.equal(before.rect[5], 'pending', 'target worker gate missed');
      assert.equal(before.postSampling, 'pending', 'worker 3000ms fallback fired during screenshot');
      if (size >= 800) assert.equal(after.rect[5], 'ready', 'worker timed out or did not finish sampling');
    }
    assert((typeof held === 'number' ? held > 0 : (held.p7 || held.p9)) || gate === 'warm');
    assert(after.total > 1000 && after.green === after.total, `after green ${after.green}/${after.total}`);
    if ((flags.includes('W0') && !(gate === 'worker' && size >= 800)) || gate === 'warm') {
      assert.equal(before.green, before.total, `before green ${before.green}/${before.total}`);
    }
    if (gate === 'worker' && size >= 800) {
      assert.equal(before.green, 0, 'direct-sampled panorama page must not mount/leak an un-sampled <img> before worker completes');
    }
    if (flags.includes('W1a') && gate === 'worker' && size === 320) {
      assert.equal(before.green, before.total, 'W1a should show 320x480 decoded original immediately');
    }
    if (flags.includes('W1a') && gate === 'worker' && size >= 800) {
      assert.equal(before.green, 0, 'W1a must NOT leak un-sampled downscaled image before worker completes');
    }
    if (size === 320 && gate === 'io') {
      assert.equal(before.total, 273824);
      assert.equal(after.total, 273824);
    }
    void targetIdx;
  } finally { await app.close(); }
}

(async () => {
  const flags = (process.argv[2] || 'A').split(',');
  const size = Number(process.argv[3] || 320);
  const gate = process.argv[4] || 'io';
  const extra = process.argv[5] || '';
  for (const flag of flags) await run(flag, size, gate, extra);
})().catch(e => { console.error(e); process.exitCode = 1; });
