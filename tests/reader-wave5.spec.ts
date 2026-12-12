import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectReaderPixels } from './readerPixels';
import { installMock } from './mock';

const sample = 'data:image/webp;base64,' + readFileSync(resolve(__dirname, '../src/assets/home-omi.webp')).toString('base64');

for (const hide of [false, true]) {
  test(`desktop rail click ${hide ? 'hides' : 'opens'} previews and drag opens a 50% translucent strip`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(installMock, { count: 20 });
    await page.addInitScript(({url, hide}) => {
      void window.omicomic.updateSettings({ readerDefaultFitMode: 'fit-window', desktopReaderPreviews: true, desktopHidePreviewOnRailClick: hide, colorTheme: 'mist' });
      window.omicomic.getPageImage = async () => ({ ok: true, data: { url, width: 1159, height: 1567 } });
      window.omicomic.getPagePreview = async () => ({ ok: true, data: { url, width: 240, height: 324 } });
    }, {url: sample, hide});
    await page.goto('/');
    await page.getByRole('button', { name: '继续上次阅读', exact: true }).click();
    await expectReaderPixels(page.locator('.reader-page-frame:not([aria-hidden]) img').first());

    const rail = page.getByRole('slider', { name: '阅读进度' });
    const box = (await rail.boundingBox())!;
    await expect(rail).toHaveAttribute('aria-valuenow', '1');
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2);
    const strip = page.locator('.mobile-reader-previews');
    await expect(rail).toHaveAttribute('aria-valuenow', '9');
    if (hide) {
      await expect(strip).toHaveCount(0);
      await page.mouse.down();
      await expect(strip).toHaveCount(0);
      await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2, {steps: 5});
      await expect(strip).toBeVisible();
      await page.mouse.up();
      await expect(rail).toHaveAttribute('aria-valuenow', '14');
    }
    await expect(strip).toBeVisible();
    const styles = await strip.evaluate(el => {
      const cs = getComputedStyle(el);
      return { bg: cs.backgroundColor, backdrop: cs.backdropFilter, borderTop: cs.borderTopWidth };
    });
    expect(styles.bg).toContain('0.5');
    expect(styles.backdrop).toBe('none');
    expect(styles.borderTop).toBe('0px');
    await page.screenshot({ path: testInfo.outputPath('desktop-preview.png'), animations: 'disabled' });
  });
}
