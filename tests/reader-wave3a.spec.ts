import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectReaderPixels } from './readerPixels';
import { installMock } from './mock';

const sample = 'data:image/webp;base64,' + readFileSync(resolve(__dirname, '../src/assets/home-omi.webp')).toString('base64');

async function openSettings(page: Page, mobile: boolean, theme: 'mist' | 'night') {
  await page.addInitScript(installMock, {count: 20});
  await page.addInitScript(({url, theme, mobile}) => {
    void window.omicomic.updateSettings({colorTheme: theme, readerDefaultFitMode: mobile ? 'fit-height' : 'fit-window', mobileReaderAutoHide: false});
    window.omicomic.getPageImage = async () => ({ok:true, data:{url, width:1159, height:1567}});
  }, {url:sample, theme, mobile});
  await page.goto('/');
  if (mobile) await page.evaluate(() => { document.documentElement.dataset.platform = 'android'; });
  await page.getByRole('button', {name:'继续上次阅读', exact:true}).click();
  await expectReaderPixels(page.locator('.reader-image').first());
  if (mobile) await page.locator('.reader-stage').tap();
  await page.getByRole('button', {name:'阅读设置', exact:true}).click();
  await expect(page.getByRole('button', {name:'翻页设置'})).toBeVisible();
}

for (const theme of ['mist', 'night'] as const) {
  test('desktop paging icon stays aligned and only the chevron rotates in ' + theme, async ({page}, testInfo) => {
    await openSettings(page, false, theme);
    const toggle = page.locator('.reader-sidebar-collapse-toggle');
    const icon = toggle.locator('.reader-paging-icon');
    const chevron = toggle.locator('.reader-sidebar-collapse-chevron');
    await expect(icon).toHaveCSS('width','20px');
    await expect(icon).toHaveCSS('height','20px');
    expect((await icon.boundingBox())!.x).toBeCloseTo((await page.locator('.reader-split-toggle svg').boundingBox())!.x, 0);
    await expect(toggle.locator('.reader-sidebar-collapse-label')).toHaveCSS('gap','7px');
    const lead = page.locator('.reader-tool-adjustments-lead');
    await expect(lead.locator('.reader-tool-group-title')).toHaveText('全局画面调整');
    await expect(lead.locator('.reader-tool-subtitle')).toHaveText('基础调整');
    await expect(lead.locator('.reader-tool-subtitle')).toHaveCSS('border-top-width','0px');
    await expect(lead.getByRole('slider')).toHaveCount(3);
    if (theme === 'mist') await page.screenshot({path:testInfo.outputPath('pc-sidebar.png')});
    await expect(chevron).toHaveCSS('transform','none');
    await toggle.click();
    await expect(chevron).toHaveCSS('transform','matrix(-1, 0, 0, -1, 0, 0)');
    await expect(icon).toHaveCSS('transform','none');
  });

  test.describe('Android reader in ' + theme, () => {
    test.use({viewport:{width:390,height:844}, isMobile:true, hasTouch:true, deviceScaleFactor:2});
    test('only the sheet contents blur, and a tap dismisses just the active panel', async ({page}, testInfo) => {
      await openSettings(page, true, theme);
      const sheet = page.locator('.mobile-sheet');
      const content = sheet.locator('.mobile-sheet-content');
      const icon = sheet.locator('.reader-paging-icon');
      await expect(icon).toHaveCSS('width','16px');
      await expect(icon).toHaveCSS('height','16px');
      await expect(sheet).not.toHaveCSS('will-change','transform');
      await expect.poll(() => page.locator('.mobile-screen-dimmer').evaluate(el => el.getAnimations().length)).toBe(0);
      await expect(page.locator('.mobile-screen-dimmer')).toHaveCSS('opacity','1');
      if (theme === 'mist') await page.screenshot({path:testInfo.outputPath('android-sheet.png')});
      const top = (await sheet.boundingBox())!.y;
      const clip = {x:10, y:65, width:370, height:Math.floor(top - 103)};
      const before = await page.screenshot({clip});
      for (const name of ['翻页设置','画面调整']) {
        await sheet.getByRole('button',{name,exact:true}).tap();
        const popup = page.getByRole('dialog',{name});
        await expect(popup).toBeVisible();
        await expect(content).toHaveCSS('filter','blur(5px)');
        await expect(content).toHaveCSS('pointer-events','none');
        for (const selector of ['.reader-stage','.mobile-screen-dimmer','.mobile-sheet-overlay','.mobile-sheet']) {
          await expect(page.locator(selector)).toHaveCSS('filter','none');
          await expect(page.locator(selector)).toHaveCSS('backdrop-filter','none');
        }
        if (name === '翻页设置') {
          const after = await page.screenshot({clip});
          // Compositing translucent surfaces can round a channel up or down by one.
          const maxDelta = await page.evaluate(async images => {
            const pixels = await Promise.all(images.map(async data => {
              const image = new Image();
              image.src = 'data:image/png;base64,' + data;
              await image.decode();
              const canvas = document.createElement('canvas');
              canvas.width = image.width;
              canvas.height = image.height;
              const ctx = canvas.getContext('2d')!;
              ctx.drawImage(image, 0, 0);
              return ctx.getImageData(0,0,image.width,image.height).data;
            }));
            return pixels[0].reduce((max, value, i) => Math.max(max, Math.abs(value - pixels[1][i])), 0);
          }, [before.toString('base64'), after.toString('base64')]);
          expect(maxDelta).toBeLessThanOrEqual(1);
          if (theme === 'mist') await page.screenshot({path:testInfo.outputPath('android-blur.png')});
        }
        const y = Math.min(top + 65, (await popup.boundingBox())!.y - 12);
        if (name === '翻页设置') {
          expect(await page.evaluate(y => document.elementFromPoint(195, y)?.classList.contains('mobile-sheet'), y)).toBe(true);
        }
        await page.touchscreen.tap(195, y);
        await expect(popup).toHaveCount(0);
        await expect(sheet).toBeVisible();
        await expect(content).toHaveCSS('filter','none');
        await expect(page.locator('.mobile-sheet-overlay')).not.toHaveClass(/is-subpanel-open/);
      }
    });
  });
}
