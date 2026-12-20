const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { _electron, expect } = require('@playwright/test');

test('1.2.24.1 PC polish checks: double-page 0px seam, narrow detail cover alignment, shortcuts, top popover click dismiss, bookmark cover and preview jump', { timeout: 120000 }, async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'omicomic-12241-'));
  const profile = path.join(root, 'profile');
  const library = path.join(root, 'Library');
  const book = path.join(library, 'Book');
  let app;

  t.after(async () => {
    if (app) await app.close();
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('omicomic-12241-'));
    await fs.rm(root, { recursive: true, force: true });
  });

  await fs.mkdir(profile, { recursive: true });
  await fs.mkdir(book, { recursive: true });
  const sampleImg = await fs.readFile('tests/fixtures/images/panorama-800x1200.jpg');
  const pageEntries = Array.from({ length: 60 }, (_, idx) => `${String(idx + 1).padStart(3, '0')}.jpg`);
  await Promise.all(pageEntries.map((name) => fs.writeFile(path.join(book, name), sampleImg)));

  const bookKey = `folder:${book}`;
  await fs.writeFile(
    path.join(profile, 'omicomic-data.json'),
    JSON.stringify({
      version: 1,
      library: {
        roots: [{ path: library, name: 'Library', addedAt: 1, lastOpenedAt: 1 }],
        lastActiveRootPath: library,
        lastCurrentPath: library,
      },
      bookmarks: [{
        id: `${bookKey}#050.jpg`,
        resourceKey: bookKey,
        sourcePath: book,
        sourceType: 'folder',
        title: 'Book',
        bookmarkTitle: 'Book · Page 50',
        pageIndex: 49,
        pageId: '050.jpg',
        pageName: '050.jpg',
        totalPages: 60,
        createdAt: 100,
        sortIndex: 0,
      }],
    }),
  );

  const env = { ...process.env, OMICOMIC_TEST_PROFILE: profile, OMICOMIC_TEST_HEADLESS: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.VITE_DEV_SERVER_URL;
  const executable = path.resolve(process.env.OMICOMIC_PACKAGED_EXE || 'release/win-unpacked/OmiComic.exe');
  app = await _electron.launch({ executablePath: executable, args: [], env });

  const page = await app.firstWindow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('.omi-home__library')).toBeVisible();
  await page.locator('.omi-home__library').click();
  await expect(page.locator('.library-controls')).toBeVisible();

  // PC-5: Sort dropdown and View menu dismiss when clicking top toolbar blank space
  const sortTrigger = page.locator('.library-controls .compact-sort-control .glass-select-trigger');
  await sortTrigger.click();
  await expect(page.locator('.glass-select-options.is-portal')).toBeVisible();
  await page.mouse.click(1100, 22);
  await expect(page.locator('.glass-select-options.is-portal')).toHaveCount(0);

  const viewSummary = page.locator('.view-options-menu summary');
  await viewSummary.click();
  await expect(page.locator('.view-options-menu[open]')).toBeVisible();
  await page.mouse.click(1100, 22);
  await expect(page.locator('.view-options-menu[open]')).toHaveCount(0);

  // PC-4: Shortcuts tab leaves unassigned empty and records custom shortcut + persists
  await page.locator('.sidebar-settings-button').click();
  await expect(page.locator('.settings-window')).toBeVisible();
  await page.getByRole('tab', { name: /快捷键/ }).click();
  const bookmarkShortcutBtn = page.getByRole('button', { name: '添加或取消书签快捷键' });
  await expect(bookmarkShortcutBtn).toContainText('未设置');
  await bookmarkShortcutBtn.click();
  await page.keyboard.press('Control+b');
  await expect.poll(async () => {
    const res = await page.evaluate(() => window.omicomic.getAppData());
    return res.data?.settings?.desktopShortcuts?.readerToggleBookmark;
  }).toBe('Mod+B');
  await page.getByRole('button', { name: '关闭设置' }).click().catch(async () => {
    await page.keyboard.press('Escape');
  });
  await expect(page.locator('.settings-window')).toHaveCount(0);

  // AND-5 (PC): Bookmark detail keeps real cover and highlights/jumps to bookmarked page in 缩略预览
  await page.getByRole('button', { name: /^书签/ }).click();
  const bmCard = page.locator('.resource-card').first();
  await expect(bmCard).toBeVisible();
  await bmCard.getByRole('button', { name: '打开资源信息' }).click();
  const detailPage = page.locator('.resource-detail-page');
  await expect(detailPage).toBeVisible();
  await expect(detailPage).toHaveClass(/is-header-collapsed/);
  await expect(detailPage.locator('.resource-detail-thumbnail.is-selected')).toContainText('50');
  await detailPage.locator('.resource-detail-compact-expand-button').click();
  await expect(detailPage).not.toHaveClass(/is-header-collapsed/);
  await expect.poll(() => detailPage.locator('.resource-detail-cover img').evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);

  // PC-2: Narrow window keeps detail cover bottom flush with intro/summary card bottom
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => /\/index\.html(?:$|[?#])/.test(w.webContents.getURL())) || BrowserWindow.getAllWindows()[0];
    win.setSize(880, 800);
  });
  await expect.poll(async () => {
    const boxes = await detailPage.evaluate(() => {
      const cover = document.querySelector('.resource-detail-cover')?.getBoundingClientRect();
      const editor = document.querySelector('.resource-detail-direct-editor')?.getBoundingClientRect();
      return cover && editor ? { coverW: cover.width, diff: Math.abs(cover.bottom - editor.bottom) } : null;
    });
    return boxes && boxes.coverW >= 180 && boxes.diff <= 2;
  }).toBe(true);

  // Restore comfortable desktop size before testing reader double-page seam
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => /\/index\.html(?:$|[?#])/.test(w.webContents.getURL())) || BrowserWindow.getAllWindows()[0];
    win.setSize(1280, 860);
  });

  // PC-1: Ordinary desktop double-page spread renders 0px seam between adjacent pages
  await detailPage.locator('.resource-detail-read-button').click();
  await expect(page.locator('.reader-layout')).toBeVisible();
  const pageModeBtn = page.getByRole('button', { name: /当前单页|当前双页/ });
  if (await pageModeBtn.getAttribute('aria-pressed') !== 'true') {
    await pageModeBtn.click();
  }
  const spread = page.locator('.reader-page-spread.is-double-page');
  await expect(spread).toBeVisible();
  await expect(spread.locator('.reader-page-frame:not([aria-hidden="true"])')).toHaveCount(2);

  await expect.poll(async () => {
    return spread.evaluate(() => {
      const frames = [...document.querySelectorAll('.reader-page-spread.is-double-page .reader-page-frame:not([aria-hidden="true"])')];
      if (frames.length !== 2) return 999;
      const [leftFrame, rightFrame] = frames.map((f) => f.getBoundingClientRect()).sort((x, y) => x.left - y.left);
      const gap = Math.abs(rightFrame.left - leftFrame.right);
      const canvases = frames.map((f) => f.querySelector('.reader-display-raster')?.getBoundingClientRect());
      if (canvases[0] && canvases[1] && canvases[0].width > 0 && canvases[1].width > 0) {
        const [leftCanvas, rightCanvas] = canvases.sort((x, y) => x.left - y.left);
        return Math.max(gap, Math.abs(rightCanvas.left - leftCanvas.right));
      }
      return gap;
    });
  }).toBeLessThanOrEqual(1);
});
