import { test, expect } from '@playwright/test';
import { installMock } from './mock';

for (const mode of ['normal', 'compact', 'immersive']) {
  test('desktop filmstrip clears footer, navigates and dismisses in ' + mode, async ({page}) => {
    await page.addInitScript(installMock, {count: 200});
    await page.addInitScript(mode => {
      void window.omicomic.updateSettings({readerHideFooterControls: mode === 'compact', desktopReaderAutoHide: mode === 'compact',
        readerDefaultImmersive: mode === 'immersive', immersiveAutoHideDelay: 1000});
    }, mode);
    await page.goto('/');
    await page.getByRole('button', {name:'继续上次阅读',exact:true}).click();
    const rail = page.locator('.reader-progress-rail');
    await expect(page.locator('.reader-page-spread img').first()).toBeVisible();
    await page.mouse.move(600,958);
    await expect(page.locator('.reader-layout')).not.toHaveClass(/is-bottom-ui-hidden/);
    await rail.hover({trial:true});
    const rect = (await rail.boundingBox())!;
    await page.mouse.move(rect.x + rect.width * .3, rect.y + rect.height/2);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.width * .5, rect.y + rect.height/2,{steps:5});
    await page.mouse.up();
    const strip = page.locator('.mobile-reader-filmstrip');
    await expect(strip).toBeVisible();
    await expect(page.locator('.reader-progress-label')).toHaveCount(0);
    await expect(strip.locator('img').first()).toBeVisible();
    const box = (await strip.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await rail.boundingBox())!.y);
    expect(await strip.locator('button').count()).toBeLessThan(20);
    await strip.hover();
    const current = async () => Number(await rail.getAttribute('aria-valuenow'));
    const initial = await current();
    await page.mouse.wheel(0, 240);
    await expect.poll(current).toBe(initial + 2);
    await strip.getByRole('button', { name: new RegExp('第 ' + initial + ' 页') }).click();
    await expect.poll(current).toBe(initial);
    await page.mouse.move(720, box.y+50);
    await page.mouse.down();
    await page.mouse.move(480, box.y+50, {steps:8});
    await page.waitForTimeout(150);
    const held = await strip.evaluate(el => el.scrollLeft);
    await page.mouse.up();
    await page.waitForTimeout(200);
    expect(Math.abs(await strip.evaluate(el => el.scrollLeft) - held)).toBeLessThanOrEqual(1);
    await expect.poll(current).toBe(initial + 2);
    if (mode !== 'normal') {
      await page.mouse.move(720, 200);
      await page.waitForTimeout(1500);
      await expect(strip).toBeVisible();
    }
    await page.keyboard.press('Escape');
    await expect(strip).toHaveCount(0);
    if (mode === 'immersive') await expect(page.locator('.reader-layout')).toHaveClass(/is-immersive/);
    await rail.click();
    await expect(strip).toBeVisible();
    const before = await current();
    await page.mouse.click(40, 300);
    await expect(strip).toHaveCount(0);
    expect(await current()).toBe(before);
    await page.mouse.move(720,1);
    await page.locator('[data-reader-outline]').click();
    const active = page.locator('.reader-outline-list button[aria-current]');
    await expect(active.locator('img')).toBeVisible();
    expect(Math.abs((await active.boundingBox())!.y + 33 - 480)).toBeLessThan(45);
    expect(await page.locator('.reader-outline-list button').count()).toBeLessThan(32);
  });
}

test('a fast desktop mouse fling coasts beyond the drag and commits the actual final offset', async ({page}) => {
  await page.addInitScript(installMock, {count: 200});
  await page.goto('/');
  await page.getByRole('button', {name:'继续上次阅读',exact:true}).click();
  await expect(page.locator('.reader-page-spread img').first()).toBeVisible();
  const rail = page.locator('.reader-progress-rail');
  await rail.click();
  const strip = page.locator('.mobile-reader-filmstrip');
  await expect(strip).toBeVisible();
  await expect(rail).not.toHaveClass(/is-dragging/);
  const left = () => strip.evaluate(el => el.scrollLeft);
  const before = await left(), box = (await strip.boundingBox())!;
  await page.mouse.move(880, box.y + 50);
  await page.mouse.down();
  await page.mouse.move(587, box.y + 50, {steps: 5});
  await page.mouse.up();
  await expect.poll(left).toBeGreaterThan(before + 293 + 100);
  await expect.poll(async () => {
    const previous = await left();
    await page.waitForTimeout(180);
    return await left() === previous;
  }).toBe(true);
  const stopped = await left();
  await expect(rail).toHaveAttribute('aria-valuenow', String(1 + Math.round(stopped / 120)));
  await page.waitForTimeout(200);
  expect(Math.abs(await left() - stopped)).toBeLessThanOrEqual(1);
});

for (const width of [320,390]) {
  test('Android paging layout at ' + width, async ({ page }, testInfo) => {
    await page.setViewportSize({width,height:720});
    await page.addInitScript(installMock,{count:12});
    await page.goto('/');
    await page.evaluate(() => { document.documentElement.dataset.platform = 'android'; });
    await page.getByRole('button',{name:'继续上次阅读',exact:true}).click();
    await expect(page.locator('.reader-page-spread img').first()).toBeVisible();
    await page.locator('.reader-stage').click();
    await page.getByRole('button',{name:'阅读设置',exact:true}).click();
    const toggle = page.getByRole('button',{name:'翻页设置'});
    await expect(toggle).toBeVisible();
    await toggle.click({trial:true});
    const adjustments = page.getByRole('button',{name:'画面调整'});
    await toggle.evaluate(async el => {
      await Promise.all(el.closest('.mobile-sheet-overlay')!.getAnimations({subtree:true})
        .filter(a=>a.effect?.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})));
    });
    const [a,p]=await Promise.all([adjustments.boundingBox(),toggle.boundingBox()]);
    if (!a || !p) throw Error('Missing paging or adjustment controls');
    expect(p.y-a.y-a.height).toBeGreaterThan(0);
    expect(p.y-a.y-a.height).toBeLessThanOrEqual(20);
    expect(p.height).toBe(a.height);
    expect(p.width).toBeGreaterThan(a.width);
    expect(await page.locator('.mobile-sheet-content').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.locator('.reader-fit-select .glass-select-label').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({path:testInfo.outputPath('w2-sheet-'+width+'.png')});
    await toggle.click();
    await expect(page.getByRole('dialog',{name:'翻页设置'}).getByRole('slider')).toHaveCount(3);
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded','false');
  });
}

test('short desktop sidebar scrolls in place and quarter turns reach both panorama edges', async ({page}, testInfo) => {
  await page.setViewportSize({width:1040,height:550});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(installMock,{count:3});
  await page.goto('/');
  await page.getByRole('button',{name:'继续上次阅读',exact:true}).click();
  await page.getByRole('button',{name:'开启全景连环画'}).click();
  await expect(page.locator('.reader-stage.is-panorama img').first()).toBeVisible();
  const settings = page.getByRole('button',{name:'阅读设置',exact:true});
  await settings.click();
  const toggle = page.getByRole('button',{name:'翻页设置'});
  await expect(toggle).toHaveAttribute('aria-expanded','false');
  await toggle.click();
  const content = page.locator('.reader-sidebar-content');
  await expect(content.locator('.reader-tool-slider').first()).toBeVisible();
  await page.getByRole('slider',{name:'全景翻页页数'}).press('Home');
  await expect(page.getByRole('slider',{name:'全景翻页页数'})).toHaveValue('0.25');
  await page.screenshot({path:testInfo.outputPath('w2-desktop-sidebar.png')});
  await content.hover();
  await page.mouse.wheel(0,500);
  await expect.poll(()=>content.evaluate(el=>el.scrollTop)).toBeGreaterThan(50);
  await page.keyboard.press('Escape');
  const position = () => page.locator('.reader-page-spread').evaluate(el=>parseFloat((el as HTMLElement).style.getPropertyValue('--reader-panorama-translate')));
  const first = await position();
  await page.keyboard.press('PageDown');
  await expect.poll(position).toBeLessThan(first);
  await page.getByRole('button',{name:'上一页',exact:true}).click();
  await expect.poll(position).toBe(first);
  await page.keyboard.press('End');
  await expect(page.locator('.reader-progress-rail')).toHaveAttribute('aria-valuenow','3');
  const last = await position();
  await page.keyboard.press('PageUp');
  await expect.poll(position).toBeGreaterThan(last);
  await page.getByRole('button',{name:'下一页',exact:true}).click();
  await expect.poll(position).toBe(last);
});
