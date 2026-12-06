const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { Resvg } = require('@resvg/resvg-js');
const { _electron, expect } = require('@playwright/test');
const { path7z } = require('7zip-bin-full');

test('nested stored ZIP opens and sharpening preserves a high-density viewport', { timeout: 90000 }, async t => {
  const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'omicomic-effects-'));
  t.after(() => fs.rm(fixture, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const width = 4800, height = 3200;
  const image = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><pattern id="lines" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="8" height="16" fill="#555"/></pattern></defs>
    <rect width="100%" height="100%" fill="#eee"/><rect width="100%" height="100%" fill="url(#lines)"/></svg>`).render().asPng();
  await fs.writeFile(path.join(fixture, '001.png'), image);
  const zip = (name, entry) => promisify(execFile)(path7z, ['a', '-tzip', '-mx=0', name, entry], { cwd: fixture });
  await zip('Volume 1.cbz', '001.png');
  await zip('Nested.zip', 'Volume 1.cbz');

  const executablePath = process.env.OMICOMIC_PACKAGED_EXE || require('electron');
  const env = { ...process.env, OMICOMIC_TEST_PROFILE: path.join(fixture, 'profile'), OMICOMIC_TEST_HEADLESS: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.VITE_DEV_SERVER_URL;
  const app = await _electron.launch({ executablePath, env, args: process.env.OMICOMIC_PACKAGED_EXE ? [] : [process.cwd()] });
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => !!window.omicomic);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1050, deviceScaleFactor: 2, mobile: false });
    await page.evaluate(() => window.omicomic.updateSettings({ readerDefaultFitMode: 'fit-window', readerPageMode: 'single', readerDefaultPanorama: false }));
    await app.evaluate(({ app }, file) => app.emit('open-file', { preventDefault() {} }, file), path.join(fixture, 'Nested.zip'));

    const current = page.locator('.reader-page-frame:not([aria-hidden="true"]) .reader-effects').first();
    const viewport = current.locator('.reader-viewport-raster');
    await expect(viewport).toHaveAttribute('data-source-width', String(width));
    await expect(viewport).toHaveAttribute('data-source-height', String(height));
    const pixels = () => viewport.evaluate(canvas => {
      const data = canvas.getContext('2d').getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 32, 1).data;
      return { width: canvas.width, height: canvas.height, line: Array.from(data) };
    });
    const before = await pixels();
    assert.ok(before.width * before.height > 4_000_000, 'fixture must exceed the whole-page preview budget');
    await page.getByRole('button', { name: '阅读设置', exact: true }).click();
    const slider = page.getByRole('slider', { name: '锐化', exact: true });
    await slider.fill('70');
    await expect(viewport).toHaveAttribute('data-processing', 'ready', { timeout: 20000 });
    const first = await pixels();
    assert.deepEqual([first.width, first.height], [before.width, before.height]);
    assert.notDeepEqual(first.line, before.line);

    await slider.fill('85');
    await expect(viewport).toHaveAttribute('data-processing', 'pending');
    assert.deepEqual(await pixels(), first, 'the last completed pixels should stay visible while dragging');
    await expect(viewport).toHaveAttribute('data-processing', 'ready', { timeout: 20000 });
    const settled = await pixels();
    assert.deepEqual([settled.width, settled.height], [before.width, before.height]);
    assert.notDeepEqual(settled.line, first.line);
    await expect(current.locator('.reader-processed-image')).toHaveCount(0);
  } finally { await app.close(); }
});
