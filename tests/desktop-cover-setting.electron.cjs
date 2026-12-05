const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Resvg } = require('@resvg/resvg-js');
const { _electron, expect } = require('@playwright/test');
const { zip } = require('./helpers/documentFixtures.cjs');

test('desktop cover setting defaults off and updates new double-page books after restart', { timeout: 120000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'omicomic-desktop-cover-'));
  const profile = path.join(root, 'profile');
  await fs.mkdir(profile);
  await fs.writeFile(path.join(profile, 'omicomic-data.json'), JSON.stringify({
    version: 1,
    settings: { showHomePage: false, startupPage: 'directory', readerPageMode: 'double', readerDefaultFitMode: 'fit-window' },
  }));

  const cover = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="480"><rect width="320" height="480" fill="#bed5e7"/></svg>').render().asPng();
  const book = zip([['01.png', cover], ['02.png', cover], ['03.png', cover]]);
  const books = ['Default.cbz', 'Enabled.cbz', 'Disabled.cbz'].map(name => path.join(root, name));
  await Promise.all(books.map(file => fs.writeFile(file, book)));

  const executable = path.resolve(process.env.OMICOMIC_PACKAGED_EXE || 'release/win-unpacked/OmiComic.exe');
  const env = { ...process.env, OMICOMIC_TEST_PROFILE: profile, OMICOMIC_TEST_HEADLESS: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.VITE_DEV_SERVER_URL;

  let app;
  const close = async () => {
    if (!app) return;
    await app.close();
    app = undefined;
  };
  t.after(async () => {
    await close();
    await fs.rm(root, { recursive: true, force: true });
  });

  const launch = async (...args) => {
    await close();
    app = await _electron.launch({ executablePath: executable, args, env });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    return page;
  };
  const settings = async page => {
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.locator('#settings-category-reader-default').click();
    return page.getByRole('checkbox', { name: '封面单独显示', exact: true });
  };
  const readSetting = page => page.evaluate(async () => {
    const data = await window.omicomic.getAppData();
    if (!data.ok) throw Error(data.error.message);
    return data.data.settings.doublePageFirstSingle;
  });
  const expectPages = async (page, expected) => {
    const figures = page.locator('.reader-page-spread > figure:not([aria-hidden="true"])');
    await expect.poll(() => figures.evaluateAll(items => items.map(item => Number(item.dataset.readerPageIndex) + 1))).toEqual(expected);
    await expect.poll(() => figures.locator('img.reader-image').evaluateAll(images =>
      images.filter(image => image.complete && image.naturalWidth > 0).length)).toBe(expected.length);
  };

  let page = await launch();
  await expect(await settings(page)).not.toBeChecked();
  await expect.poll(() => readSetting(page)).toBe(false);

  page = await launch(books[0]);
  await expectPages(page, [1, 2]);

  page = await launch();
  await (await settings(page)).check();
  await expect.poll(() => readSetting(page)).toBe(true);

  page = await launch(books[1]);
  await expectPages(page, [1]);
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  await expectPages(page, [2, 3]);

  page = await launch();
  const separate = await settings(page);
  await expect(separate).toBeChecked();
  await separate.uncheck();
  await expect.poll(() => readSetting(page)).toBe(false);

  page = await launch(books[2]);
  await expectPages(page, [1, 2]);
});
