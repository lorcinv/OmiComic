const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { _electron, expect } = require('@playwright/test');

function longPdf() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Count 2 /Kids [3 0 R 5 0 R] >>'];
  for (const height of [2400, 1800]) {
    const contents = objects.length + 2;
    const paint = '1 1 1 rg 0 0 480 ' + height + ' re f\n1 0 0 rg 0 ' + (height - 160) + ' 480 160 re f\n0 0 1 rg 0 0 480 160 re f\n';
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 ' + height + '] /Resources << >> /Contents ' + contents + ' 0 R >>',
      '<< /Length ' + Buffer.byteLength(paint) + ' >>\nstream\n' + paint + 'endstream',
    );
  }
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (const [i, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const xref = Buffer.byteLength(pdf);
  pdf += 'xref\n0 ' + (offsets.length + 1) + '\n0000000000 65535 f \n';
  for (const offset of offsets) pdf += String(offset).padStart(10, '0') + ' 00000 n \n';
  return Buffer.from(pdf + 'trailer\n<< /Size ' + (offsets.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
}

test('a long PDF opens at the top of its selected page in vertical panorama', { timeout: 120000 }, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'omicomic-pdf-entry-'));
  const profile = path.join(directory, 'profile');
  await fs.mkdir(profile);
  await fs.writeFile(path.join(profile, 'omicomic-data.json'), JSON.stringify({
    version: 1,
    settings: { readerDefaultPanorama: true, readerDefaultFlow: 'vertical', readerDefaultImmersive: false },
  }));
  const first = path.join(directory, 'First chapter.pdf');
  const second = path.join(directory, 'Second chapter.pdf');
  await Promise.all([first, second].map(file => fs.writeFile(file, longPdf())));
  const env = { ...process.env, OMICOMIC_TEST_HEADLESS: '1', OMICOMIC_TEST_PROFILE: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.VITE_DEV_SERVER_URL;
  let app;
  t.after(async () => {
    if (app) await app.close();
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
    await fs.rm(directory, { recursive: true, force: true });
  });
  const executablePath = path.resolve(process.env.OMICOMIC_PACKAGED_EXE || 'release/win-unpacked/OmiComic.exe');
  const open = async file => {
    if (app) await app.close();
    app = await _electron.launch({ executablePath, args: [file], env });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1160, 800));
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.locator('.reader-layout')).toHaveClass(/is-flow-vertical/);
    await expect(page.locator('.reader-layout')).toHaveClass(/is-panorama/);
    return page;
  };
  const getTopOffset = (page, index) => page.locator('.reader-stage [data-reader-page-index="' + index + '"]').evaluate(frame => {
    const stage = frame.closest('.reader-stage');
    return frame.getBoundingClientRect().top - stage.getBoundingClientRect().top - stage.clientTop - parseFloat(getComputedStyle(stage).paddingTop);
  });
  const expectTop = async (page, index) => {
    const canvas = page.locator('.reader-stage [data-reader-page-index="' + index + '"] canvas').first();
    await expect(canvas).toBeVisible({ timeout: 20000 });
    expect(await canvas.evaluate(node => node.closest('figure').clientHeight > node.closest('.reader-stage').clientHeight * 2)).toBe(true);
    await expect.poll(async () => Math.abs(await getTopOffset(page, index)), { timeout: 6000 }).toBeLessThanOrEqual(2);
  };

  let page = await open(first);
  await expectTop(page, 0);
  const bounds = await page.locator('.reader-stage').boundingBox();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.wheel(0, 320);
  await expect.poll(() => getTopOffset(page, 0)).toBeLessThan(-80);

  const input = page.getByRole('textbox', { name: '跳转到页码' });
  await input.fill('2');
  await input.press('Enter');
  await expect.poll(() => page.evaluate(async () => {
    const data = await window.omicomic.getAppData();
    return data.ok && Object.values(data.data.readingProgress).some(item => item.sourceType === 'pdf' && item.currentPageIndex === 1);
  })).toBe(true);

  page = await open(first);
  await expect(page.getByRole('textbox', { name: '跳转到页码' })).toHaveValue('2');
  await expectTop(page, 1);

  page = await open(second);
  await expectTop(page, 0);
});
