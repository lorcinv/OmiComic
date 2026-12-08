const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { _electron, expect } = require('@playwright/test');

const base = path.resolve('.cache/panorama-clarity');
const label = process.env.OMICOMIC_COMPARE_LABEL || 'candidate';
const executable = path.resolve(process.env.OMICOMIC_PACKAGED_EXE || 'release/panorama-clarity-win/win-unpacked/OmiComic.exe');
const output = path.resolve('test-results/panorama-clarity/pc', label);
const strict = !label.startsWith('baseline');

function installMonitor() {
  window.__clarity = null;
  let renderer = 0;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, renderers: new Map(),
    inject(value) { const id = ++renderer; this.renderers.set(id, value); return id; },
    onCommitFiberUnmount() {},
    onCommitFiberRoot(_id, root) {
      const monitor = window.__clarity;
      if (!monitor?.active) return;
      const pending = [root.current];
      while (pending.length) {
        const fiber = pending.pop();
        const props = fiber.memoizedProps;
        if (props?.onProgressSaved && props?.onSwitchResource && props?.resource) {
          if (!fiber.alternate || fiber.memoizedState !== fiber.alternate.memoizedState || fiber.memoizedProps !== fiber.alternate.memoizedProps) monitor.readerRenders++;
          break;
        }
        if (fiber.sibling) pending.push(fiber.sibling);
        if (fiber.child) pending.push(fiber.child);
      }
    },
  };
  const scratch = document.createElement('canvas');
  const context = scratch.getContext('2d', { willReadFrequently: true });
  const hashPixels = (surface, original, host) => {
    const box = host.getBoundingClientRect();
    const width = Math.max(1, Math.round(box.width * devicePixelRatio));
    const height = Math.max(1, Math.round(box.height * devicePixelRatio));
    if (width * height > 4_000_000) return null;
    scratch.width = width; scratch.height = height;
    const sourceBox = surface.getBoundingClientRect();
    const originalBox = original.getBoundingClientRect();
    const inputWidth = surface instanceof HTMLImageElement ? surface.naturalWidth : surface.width;
    const inputHeight = surface instanceof HTMLImageElement ? surface.naturalHeight : surface.height;
    if (!inputWidth || !inputHeight || !sourceBox.width || !sourceBox.height) return null;
    context.clearRect(0, 0, width, height);
    context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
    context.drawImage(surface, (originalBox.left - sourceBox.left) * inputWidth / sourceBox.width, (originalBox.top - sourceBox.top) * inputHeight / sourceBox.height,
      originalBox.width * inputWidth / sourceBox.width, originalBox.height * inputHeight / sourceBox.height, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height).data;
    let hash = 2166136261;
    for (let index = 0; index < pixels.length; index++) hash = Math.imul(hash ^ pixels[index], 16777619);
    return { hash: (hash >>> 0).toString(16), width, height };
  };
  const scan = now => {
    const monitor = window.__clarity;
    if (monitor?.active) {
      if (monitor.last) monitor.frames.push(now - monitor.last);
      monitor.last = now;
      const stage = document.querySelector('.page-panel.is-visible .reader-stage');
      if (stage && Math.abs(Number(stage.dataset.readerZoom || 1) - 1) < .001) {
        const clip = stage.getBoundingClientRect();
        let visible = 0, painted = 0;
        for (const figure of stage.querySelectorAll('.reader-page-frame:not([aria-hidden="true"])')) {
          const rect = figure.getBoundingClientRect();
          if (rect.right <= clip.left || rect.left >= clip.right || rect.bottom <= clip.top || rect.top >= clip.bottom) continue;
          visible++;
          const index = figure.dataset.readerPageIndex;
          const host = figure.querySelector('.reader-effects');
          const original = host?.querySelector('.reader-effects-original img');
          const row = monitor.pages[index] ||= { index: Number(index), intersectAt: now, firstAt: null, clearAt: null, frames: 0, changedFrames: 0, rawFrames: 0, surfaces: [] };
          if (!host || !original) continue;
          const surface = [...host.querySelectorAll('canvas,img')].find(node => {
            const style = getComputedStyle(node);
            return style.visibility === 'visible' && style.display !== 'none' && (node instanceof HTMLImageElement ? node.complete && node.naturalWidth : node.width && node.height);
          });
          if (!surface) continue;
          painted++;
          row.firstAt ??= now;
          const isOriginal = surface === original;
          const downscaled = original.naturalWidth > rect.width * devicePixelRatio + 1 && original.naturalHeight > rect.height * devicePixelRatio + 1;
          const raw = isOriginal && (monitor.processing || downscaled);
          if (!raw) row.clearAt ??= now;
          if (raw) row.rawFrames++;
          if (monitor.pixels) {
            const pixels = hashPixels(surface, original, host);
            if (!pixels) continue;
            const geometry = pixels.width + 'x' + pixels.height;
            if (row.geometry && row.geometry !== geometry) { row.geometryChanges = (row.geometryChanges || 0) + 1; row.lastHash = null; }
            if (row.lastHash && row.lastHash !== pixels.hash) row.changedFrames++;
            row.firstHash ??= pixels.hash; row.lastHash = pixels.hash; row.geometry = geometry;
            const name = surface.className;
            if (!row.surfaces.includes(name)) row.surfaces.push(name);
            row.frames++;
          }
        }
        if (visible && !painted) monitor.emptyFrames++;
      }
    }
    requestAnimationFrame(scan);
  };
  requestAnimationFrame(scan);
}

async function begin(page, name, pixels, processing = false) {
  await page.evaluate(({ name, pixels, processing }) => {
    window.__clarity = { name, pixels, processing, active: true, started: performance.now(), frames: [], last: 0, readerRenders: 0, emptyFrames: 0, pages: {} };
  }, { name, pixels, processing });
}
function percentile(values, amount) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * amount))] || 0;
}
async function end(page) {
  const result = await page.evaluate(() => { window.__clarity.active = false; return window.__clarity; });
  const latencies = Object.values(result.pages).filter(row => row.clearAt !== null).map(row => row.clearAt - row.intersectAt);
  return { ...result, median: percentile(result.frames, .5), p95: percentile(result.frames, .95), maxFrame: Math.max(0, ...result.frames), over50: result.frames.filter(ms => ms > 50).length,
    pageLatencyMedian: percentile(latencies, .5), pageLatencyP95: percentile(latencies, .95), finalPixelsAfterFirst: Object.values(result.pages).reduce((sum, row) => sum + row.changedFrames, 0), rawFrames: Object.values(result.pages).reduce((sum, row) => sum + row.rawFrames, 0) };
}
async function open(app, page, file) {
  await app.evaluate(({ app }, file) => app.emit('open-file', { preventDefault() {} }, file), file);
  await expect(page.locator('.page-panel.is-visible .reader-layout')).toBeVisible({ timeout: 30000 });
  await page.waitForFunction(() => [...document.querySelectorAll('.page-panel.is-visible .reader-effects')].some(host => [...host.querySelectorAll('img,canvas')].some(node => getComputedStyle(node).visibility === 'visible' && (node instanceof HTMLImageElement ? node.complete && node.naturalWidth : node.width > 0))), { timeout: 30000 });
}
async function close(page) {
  await page.keyboard.press('Escape');
  await expect(page.locator('.page-panel.is-visible .reader-layout')).toHaveCount(0);
}
async function turn(page, direction = 'next') {
  await page.getByRole('button', { name: direction === 'next' ? '下一页' : '上一页', exact: true }).evaluate(node => node.click());
}
async function pixelCase(page, name, action, processing = false, settle = 900) {
  await begin(page, name, process.env.OMICOMIC_COMPARE_MODE !== 'open', processing);
  await action(); await page.waitForTimeout(settle);
  const result = await end(page);
  await fs.writeFile(path.join(output, name + '.json'), JSON.stringify(result, null, 2));
  await page.screenshot({ path: path.join(output, name + '.png') });
  return result;
}
async function setFlow(page, vertical) {
  const current = await page.locator('.reader-stage').evaluate(node => node.classList.contains('is-flow-vertical'));
  if (current !== vertical) await page.getByRole('button', { name: current ? '当前纵向阅读，点击切换横向阅读' : '当前横向阅读，点击切换纵向阅读', exact: true }).evaluate(node => node.click());
  await page.waitForTimeout(180);
}
async function goHome(page) {
  await page.locator('.page-panel.is-visible .reader-layout').getByRole('button', { name: '首页', exact: true }).evaluate(node => node.click());
  await expect.poll(() => page.evaluate(() => {
    const stage = document.querySelector('.page-panel.is-visible .reader-stage');
    const first = stage?.querySelector('[data-reader-page-index="0"]');
    if (!stage || !first) return false;
    const clip = stage.getBoundingClientRect(), box = first.getBoundingClientRect();
    return box.left <= clip.left + clip.width / 2 && box.right > clip.left + clip.width / 2 && box.top <= clip.top + clip.height / 2 && box.bottom > clip.top + clip.height / 2;
  }), { timeout: 20000 }).toBe(true);
  await page.waitForTimeout(400);
  const correct = await page.getByRole('slider', { name: '阅读进度', exact: true }).getAttribute('aria-valuenow') === '1';
  if (strict) assert.equal(correct, true, 'The reset picture and page progress must be committed together');
  return correct;
}
async function motion(page, name, vertical, wheel) {
  await setFlow(page, vertical); const resetProgressCorrect = await goHome(page);
  await begin(page, name, false);
  const box = await page.locator('.reader-stage').boundingBox();
  const x = box.x + box.width * .85, y = box.y + box.height * .8;
  if (wheel) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let tick = 0; tick < 18; tick++) { await page.mouse.wheel(0, 420); await page.waitForTimeout(16); }
  } else {
    for (let drag = 0; drag < 5; drag++) {
      await page.mouse.move(x, y); await page.mouse.down();
      for (let step = 1; step <= 16; step++) {
        await page.mouse.move(x - (vertical ? 0 : box.width * .65 * step / 16), y - (vertical ? box.height * .65 * step / 16 : 0));
        await page.waitForTimeout(8);
      }
      await page.mouse.up(); await page.waitForTimeout(45);
    }
  }
  await page.waitForTimeout(500);
  return { ...await end(page), resetProgressCorrect };
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  const samples = JSON.parse((await fs.readFile(path.join(base, 'samples.json'), 'utf8')).replace(/^\uFEFF/, '')).filter(sample => !process.env.OMICOMIC_COMPARE_BOOK || sample.Name.includes(process.env.OMICOMIC_COMPARE_BOOK));
  const results = { label, executable, capturedAt: new Date().toISOString(), pixelMethod: 'Every renderer animation frame, compare all RGBA bytes of the actually visible image/canvas mapped to the same physical page dimensions. Performance runs disable pixel readback.', renderMethod: 'React DevTools commit hook counts ReaderPage hook-state/props identity changes.', books: [] };
  for (const sample of samples) {
    const name = sample.Name.includes('C108') ? 'C108' : 'C103';
    const profile = path.join(base, 'pc-profiles', label + '-' + name + '-' + Date.now());
    const env = { ...process.env, OMICOMIC_TEST_HEADLESS: '1', OMICOMIC_TEST_PROFILE: profile };
    delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL;
    const app = await _electron.launch({ executablePath: executable, args: ['--disable-features=CalculateNativeWinOcclusion', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'], env });
    const book = { name, pixels: [], motions: [] }; results.books.push(book);
    try {
      const page = await app.firstWindow();
      const windowHandle = await app.browserWindow(page);
      await windowHandle.evaluate(win => { win.webContents.setBackgroundThrottling(false); win.setFocusable(false); win.setSkipTaskbar(true); win.setBounds({ x: 0, y: 0, width: 1320, height: 940 }); win.showInactive(); });
      await page.addInitScript(installMonitor);
      await page.reload(); await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.waitForFunction(() => !!window.omicomic);
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.evaluate(() => window.omicomic.updateSettings({ readerDefaultFitMode: 'fit-window', readerPageMode: 'single', readerDefaultPanorama: false, readerDefaultImmersive: false,
        readerMemoryCacheSizeMb: 1024, readerPreloadPages: 20, readerImageLoadConcurrency: 8, desktopPerformanceProfile: 'custom', readerImageAdjustments: { enabled: false }, desktopReaderAutoHide: false }));
      const first = await pixelCase(page, name + '-first-open', () => open(app, page, sample.FullName));
      book.pixels.push(first); book.openMs = Math.min(...Object.values(first.pages).filter(row => row.firstAt !== null).map(row => row.firstAt - first.started));
      book.firstClearMs = Math.min(...Object.values(first.pages).filter(row => row.clearAt !== null).map(row => row.clearAt - first.started));
      await close(page);
      const reopen = await pixelCase(page, name + '-reopen', () => open(app, page, sample.FullName));
      book.pixels.push(reopen); book.reopenMs = Math.min(...Object.values(reopen.pages).filter(row => row.firstAt !== null).map(row => row.firstAt - reopen.started));
      book.reopenClearMs = Math.min(...Object.values(reopen.pages).filter(row => row.clearAt !== null).map(row => row.clearAt - reopen.started));
      if (process.env.OMICOMIC_COMPARE_MODE === 'open') {
        console.log(JSON.stringify({ label, book: name, openMs: book.openMs, firstClearMs: book.firstClearMs, reopenMs: book.reopenMs, reopenClearMs: book.reopenClearMs }));
        continue;
      }
      book.pixels.push(await pixelCase(page, name + '-ordinary-turn', () => turn(page)));
      await close(page);
      await page.evaluate(() => window.omicomic.updateSettings({ readerImageAdjustments: { enabled: true, sharpen: 65, denoise: 0 } }));
      await open(app, page, sample.FullName); await page.waitForTimeout(400);
      book.pixels.push(await pixelCase(page, name + '-sharpen-turn', () => turn(page), true, 1200));
      await close(page);
      await page.evaluate(() => window.omicomic.updateSettings({ readerImageAdjustments: { enabled: true, sharpen: 60, denoise: 30 } }));
      await open(app, page, sample.FullName); await page.waitForTimeout(400);
      book.pixels.push(await pixelCase(page, name + '-denoise-sharpen-turn', () => turn(page), true, 1200));
      await close(page);
      await page.evaluate(() => window.omicomic.updateSettings({ readerImageAdjustments: { enabled: false } }));
      await open(app, page, sample.FullName); await page.waitForTimeout(350);
      const box = await page.locator('.reader-stage').boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.keyboard.down('Control'); await page.mouse.wheel(0, -600); await page.keyboard.up('Control');
      await expect.poll(async () => Number(await page.locator('.reader-stage').getAttribute('data-reader-zoom'))).toBeGreaterThan(2);
      await page.waitForTimeout(250);
      book.pixels.push(await pixelCase(page, name + '-zoom-return', async () => {
        await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
        await expect(page.locator('.reader-stage')).toHaveAttribute('data-reader-zoom', '1');
      }));
      await page.getByRole('button', { name: '开启全景连环画', exact: true }).evaluate(node => node.click());
      await page.waitForTimeout(350);
      book.pixels.push(await pixelCase(page, name + '-panorama-entry', async () => {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        for (let tick = 0; tick < 7; tick++) { await page.mouse.wheel(0, 230); await page.waitForTimeout(35); }
      }, false, 1000));
      for (const vertical of [false, true]) for (const wheel of [false, true]) {
        const result = await motion(page, name + '-' + (vertical ? 'vertical' : 'horizontal') + '-' + (wheel ? 'wheel' : 'drag'), vertical, wheel);
        book.motions.push(result);
      }
      book.errors = errors; assert.deepEqual(errors, []);
      console.log(JSON.stringify({ label, book: name, openMs: book.openMs, reopenMs: book.reopenMs,
        pixelCases: book.pixels.map(result => ({ name: result.name, changes: result.finalPixelsAfterFirst, rawFrames: result.rawFrames })),
        motions: book.motions.map(result => ({ name: result.name, median: result.median, p95: result.p95, max: result.maxFrame, over50: result.over50, renders: result.readerRenders, emptyFrames: result.emptyFrames })) }));
    } finally { await app.close(); await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2)); }
  }
  if (strict) {
    const failures = results.books.flatMap(book => book.pixels).filter(result => result.finalPixelsAfterFirst || result.rawFrames);
    assert.deepEqual(failures.map(result => ({ name: result.name, changes: result.finalPixelsAfterFirst, rawFrames: result.rawFrames })), [], 'A displayed page changed clarity after its first visible pixels');
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
