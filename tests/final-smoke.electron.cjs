const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { _electron, expect } = require('@playwright/test');

(async () => {
  const base = path.resolve('.cache/panorama-clarity');
  const output = path.resolve('test-results/panorama-clarity/pc/final-smoke');
  await fs.mkdir(output, { recursive: true });
  const profile = path.join(base, 'pc-profiles/final-smoke');
  const executable = path.resolve('release/panorama-clarity-win/win-unpacked/OmiComic.exe');
  const samples = JSON.parse((await fs.readFile(path.join(base, 'samples.json'), 'utf8')).replace(/^\uFEFF/, ''));
  const source = await fs.readFile('tests/panorama-clarity.electron.cjs', 'utf8');
  const monitor = new Function(source.slice(source.indexOf('function installMonitor()'), source.indexOf('async function begin(')) + '\nreturn installMonitor;')();
  const env = { ...process.env, OMICOMIC_TEST_HEADLESS: '1', OMICOMIC_TEST_PROFILE: profile };
  delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL;
  let app;
  const report = { executable, version: null, pixelCases: [], openings: [], errors: [] };
  try {
    app = await _electron.launch({ executablePath: executable, env });
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.webContents.setBackgroundThrottling(false); win.setBounds({ x: 0, y: 0, width: 1320, height: 940 }); win.setFocusable(false); win.setSkipTaskbar(true); win.showInactive(); });
    await page.addInitScript(monitor);
    await page.waitForFunction(() => !!window.omicomic);
    await page.evaluate(() => window.omicomic.updateSettings({ showHomePage: false, desktopReaderAutoHide: false,
      readerDefaultFitMode:'fit-window', readerPageMode:'single', readerDefaultPanorama:false, readerDefaultImmersive:false,
      readerImageAdjustments:{enabled:false}, readerAutoRead:{intervalSeconds:5,scrollPixelsPerSecond:80} }));
    await page.reload(); await page.emulateMedia({ reducedMotion:'reduce' });
    page.on('pageerror', error => report.errors.push(error.message));
    await expect(page.locator('.page-panel.is-visible .library-layout')).toBeVisible();
    report.version = (await page.evaluate(() => window.omicomic.getAppInfo())).version;
    assert.equal(report.version,'1.2.19.1');
    await page.evaluate(() => window.dispatchEvent(new Event('omi-open-settings')));
    await page.locator('#settings-category-reader').click();
    const slider = page.getByRole('slider',{name:'滚动速度',exact:true});
    await expect(slider).toBeEnabled();
    await slider.evaluate(node => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(node,'160');
      node.dispatchEvent(new Event('input',{bubbles:true})); node.dispatchEvent(new Event('change',{bubbles:true}));
      node.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));
    });
    await expect.poll(() => page.evaluate(async () => (await window.omicomic.getAppData()).data.settings.readerAutoRead.scrollPixelsPerSecond)).toBe(160);
    await page.getByRole('button',{name:'关闭设置',exact:true}).click();
    const open = async sample => {
      await app.evaluate(({app},file) => app.emit('open-file',{preventDefault(){}},file),sample.FullName);
      await expect(page.locator('.page-panel.is-visible .reader-layout')).toBeVisible({timeout:30000});
      await page.waitForFunction(() => [...document.querySelectorAll('.page-panel.is-visible .reader-effects canvas')].some(node => getComputedStyle(node).visibility==='visible' && node.width>0),{timeout:30000});
      await expect.poll(() => page.evaluate(async file => {
        const data=(await window.omicomic.getAppData()).data;
        return Object.values(data.readingProgress).find(progress=>progress.sourcePath===file)?.readerViewState?.autoRead?.scrollPixelsPerSecond;
      },sample.FullName),{timeout:10000}).toBe(160);
      report.openings.push({name:sample.Name,speed:160});
    };
    const startPixels = name => page.evaluate(name => { window.__clarity={name,pixels:true,processing:false,active:true,started:performance.now(),frames:[],last:0,readerRenders:0,emptyFrames:0,pages:{}}; },name);
    const finishPixels = async () => {
      await page.waitForTimeout(500);
      const result=await page.evaluate(()=>{window.__clarity.active=false;return window.__clarity;});
      const rows=Object.values(result.pages);
      assert(rows.some(row=>row.frames>2),'Missing actual pixel frames');
      const summary={name:result.name,frames:rows.reduce((sum,row)=>sum+row.frames,0),rawFrames:rows.reduce((sum,row)=>sum+row.rawFrames,0),changedFrames:rows.reduce((sum,row)=>sum+row.changedFrames,0)};
      report.pixelCases.push(summary); assert.equal(summary.rawFrames,0); assert.equal(summary.changedFrames,0);
    };
    const c108=samples.find(sample=>sample.Name.includes('C108')),c103=samples.find(sample=>sample.Name.includes('C103'));
    await startPixels('final-first-open'); await open(c108); await finishPixels();
    await startPixels('final-ordinary-turn'); await page.getByRole('button',{name:'下一页',exact:true}).evaluate(node=>node.click()); await finishPixels();
    await page.keyboard.press('Escape'); await expect(page.locator('.page-panel.is-visible .reader-layout')).toHaveCount(0);
    await open(c103); await page.keyboard.press('Escape'); await expect(page.locator('.page-panel.is-visible .reader-layout')).toHaveCount(0);
    await open(c108); await page.keyboard.press('Escape'); await expect(page.locator('.page-panel.is-visible .reader-layout')).toHaveCount(0);
    const persisted=JSON.parse(await fs.readFile(path.join(profile,'omicomic-data.json'),'utf8'));
    assert.equal(persisted.settings.readerAutoRead.scrollPixelsPerSecond,160);
    const speeds=Object.values(persisted.readingProgress).map(progress=>progress.readerViewState.autoRead.scrollPixelsPerSecond);
    assert.deepEqual(speeds,[160,160]); assert.deepEqual(report.errors,[]);
    report.persistedSpeed=160; report.ok=true;
    await page.screenshot({path:path.join(output,'final-smoke.png')});
  } catch(error) { report.ok=false; report.error=error.stack; throw error; }
  finally {
    if(app) await app.close();
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
