import { expect, test } from '@playwright/test';
import { installMock } from './mock';

test.use({ isMobile: true, hasTouch: true, viewport: { width: 412, height: 820 } });

test('home refresh checks saved records before the first library visit and requires confirmation', async ({ page }) => {
  await page.addInitScript(installMock, { count: 12 });
  await page.addInitScript(() => {
    const api = window.omicomic;
    const checks: string[] = [], cleared: string[][] = [];
    Object.assign(window, { checks, cleared });
    const getData = api.getAppData;
    let seeded = false;
    api.getAppData = async () => {
      const result = await getData();
      if (result.ok && !seeded) {
        const data = result.data;
        const favorite = { ...data.recentOpened[0], addedAt: 1, sortIndex: 0 };
        data.favorites = [favorite, { ...favorite, resourceKey: 'folder:/lost', sourcePath: '/lost' }];
        seeded = true;
      }
      return result;
    };
    api.checkResourcePath = async ({ path }) => {
      checks.push(path);
      return { ok: true, data: { path, exists: path !== '/lost', readable: path !== '/lost' } };
    };
    api.clearInvalidResourceRecords = async ({ sourcePaths }) => {
      cleared.push(sourcePaths);
      const result = await getData();
      if (result.ok) result.data.favorites = result.data.favorites.filter(item => !sourcePaths.includes(item.sourcePath));
      return result;
    };
  });
  await page.goto('/');
  const refresh = page.getByRole('button', { name: '刷新', exact: true });
  const prompt = page.getByRole('dialog', { name: '清空无效资源记录' });
  await expect(page.locator('.omi-home__book')).toHaveCount(4);
  await expect(page.locator('.library-layout')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).checks)).toEqual([]);
  await refresh.tap();
  await expect(prompt).toContainText('检测到1个');
  expect(await page.evaluate(() => (window as any).checks)).toHaveLength(5);
  await page.evaluate(() => {
    window.omicomic.minimizeWindow = async () => { (window as any).minimized = true; };
    window.dispatchEvent(new Event('omi-back'));
  });
  await expect(prompt).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).minimized)).toBeUndefined();
  await refresh.tap();
  await prompt.getByText('取消').tap();
  await expect(prompt).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).cleared)).toEqual([]);
  await refresh.tap();
  await prompt.getByText('确认清空').tap();
  await expect(prompt).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).cleared)).toEqual([['/lost']]);
  await refresh.tap();
  await expect(refresh).toBeEnabled();
  await expect(prompt).toHaveCount(0);
  await expect(page.locator('.library-layout')).toHaveCount(0);
});
