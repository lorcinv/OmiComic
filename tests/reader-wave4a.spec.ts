import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectReaderPixels } from './readerPixels';
import { installMock } from './mock';

const sample = 'data:image/webp;base64,' + readFileSync(resolve(__dirname,'../src/assets/home-omi.webp')).toString('base64');

async function reader(page: Page, android = false) {
  await page.emulateMedia({ reducedMotion:'reduce' });
  await page.addInitScript(installMock, {count:20});
  await page.addInitScript(url => {
    void window.omicomic.updateSettings({readerDefaultFitMode:'fit-window', mobileReaderAutoHide:false, colorTheme:'mist'});
    window.omicomic.getPageImage = async () => ({ok:true, data:{url,width:1159,height:1567}});
  },sample);
  await page.goto('/');
  if (android) await page.evaluate(() => { document.documentElement.dataset.platform = 'android'; });
  await page.getByRole('button',{name:'继续上次阅读',exact:true}).click();
  await expectReaderPixels(page.locator('.reader-page-frame:not([aria-hidden]) img').first());
}

test('all desktop adjustment subtitles use the same muted text', async ({page}, testInfo) => {
  await page.setViewportSize({width:1280,height:1080});
  await reader(page);
  await page.getByRole('button',{name:'阅读设置',exact:true}).click();
  const panel = page.locator('.reader-display-sidebar');
  const subtitles = panel.locator('.reader-tool-subtitle');
  await expect(subtitles).toHaveText(['基础调整','滤镜','图像处理']);
  const colors = await subtitles.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).color));
  expect(new Set(colors).size).toBe(1);
  await expect(panel.locator('.reader-tool-group-title')).not.toHaveCSS('color',colors[0]);
  await panel.screenshot({path:testInfo.outputPath('pc-sidebar.png'), animations:'disabled'});
});

test.describe('Android reader', () => {
  test.use({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
  test('six rows in the settings sheet are 44px high with 12px gaps', async ({page}, testInfo) => {
    await reader(page,true);
    await page.locator('.reader-stage').tap();
    await page.getByRole('button',{name:'阅读设置',exact:true}).click();
    const toggles = page.locator('.mobile-sheet .mobile-volume-settings > .settings-toggle');
    await expect(toggles).toHaveText(['双击放大画面','音量键翻页','反转音量键翻页方向','全景点击翻页','拖动进度时显示页面预览','点击进度条时不显示页面预览']);
    await toggles.last().scrollIntoViewIfNeeded();
    await expect.poll(() => toggles.evaluateAll(rows => {
      const rects = rows.map(row => row.getBoundingClientRect());
      return rects.map((r,i) => [r.height,i ? r.top-rects[i-1].bottom : 0]);
    })).toEqual([[44,0],[44,12],[44,12],[44,12],[44,12],[44,12]]);
    await page.screenshot({path:testInfo.outputPath('android-sheet-playwright.png'),animations:'disabled'});
  });
});

test('only completed home, library and detail progress bars use each desktop green', async ({page}, testInfo) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(installMock,{count:20});
  await page.addInitScript(url => {
    const api=window.omicomic, get=api.getAppData;
    api.getAppData=async()=>{
      const data=await get();
      if(data.ok){
        data.data.recentOpened[0].currentPageIndex=19;
        for (const [name,index] of [['Book',19],['Parent',11]] as const) {
          const resourceKey='folder:/comics/'+name;
          data.data.readingProgress[resourceKey]={resourceKey,sourcePath:'/comics/'+name,sourceType:'folder',currentPageIndex:index,
            totalPages:20,hasStartedReading:true,updatedAt:1} as typeof data.data.readingProgress[string];
        }
      }
      return data;
    };
    api.getThumbnail=async()=>({ok:true,data:{url}});
  },sample);
  const themes = [
    ['mist','#76b593','#9aadca'],['nord','#6ea88b','#7e94b6'],
    ['sand','#86aa74','#b59a7d'],['night','#95b887','#81a1c1'],
  ];
  const rgb = (hex:string) => 'rgb(' + hex.slice(1).match(/../g)!.map(n=>parseInt(n,16)).join(', ') + ')';
  const setTheme = async (theme:string) => {
    await page.evaluate(theme => { document.documentElement.dataset.colorTheme=theme; },theme);
  };
  await page.goto('/');
  const home = page.locator('.omi-home__progress-track.is-completed > span').first();
  await expect(home).toBeVisible();
  for(const [theme,green,accent] of themes){
    await setTheme(theme);
    await expect(home).toHaveCSS('background-color',rgb(green));
    await expect(page.locator('.omi-home__progress-track:not(.is-completed) > span').first()).toHaveCSS('background-color',rgb(accent));
  }
  await page.getByRole('button',{name:'打开资源库',exact:true}).click();
  const done = page.locator('.resource-card.progress-completed');
  const partial = page.locator('.resource-card.progress-reading');
  await expect(done).toBeVisible();
  await expect(partial).toBeVisible();
  await expect(done.locator('.resource-progress-fill')).toHaveAttribute('style',/width: 100%/);
  await expect(partial.locator('.resource-progress-fill')).toHaveAttribute('style',/width: 60%/);
  await expect(done.locator('img').first()).toBeVisible();
  const shots=[];
  for(const [theme,green,accent] of themes){
    await setTheme(theme);
    await expect(done.locator('.resource-progress-fill')).toHaveCSS('background-color',rgb(green));
    await expect(partial.locator('.resource-progress-fill')).toHaveCSS('background-color',rgb(accent));
    const a=(await done.boundingBox())!, b=(await partial.boundingBox())!;
    const clip={x:Math.min(a.x,b.x)-6,y:a.y-6,width:Math.abs(a.x-b.x)+a.width+12,height:a.height+12};
    shots.push({theme,green,src:'data:image/png;base64,'+(await page.screenshot({clip,animations:'disabled'})).toString('base64')});
  }
  await done.getByRole('button',{name:'打开资源信息'}).click();
  for(const [theme,green] of themes){
    await setTheme(theme);
    await expect(page.locator('.resource-detail-progress-fill.is-completed')).toHaveCSS('background-color',rgb(green));
  }
  // Arrange unscaled screenshots of the two real cards, with labels outside each capture.
  const sheet=await page.context().newPage();
  await sheet.setContent('<style>body{margin:0}main{width:max-content;display:grid;grid-template-columns:auto auto;gap:18px 24px;padding:24px;background:#f2f4f8;font:600 17px Segoe UI;color:#283346}img{display:block;margin-top:9px}small{float:right;font:14px Consolas}</style><main>'+
    shots.map(({theme,green,src})=>'<section>'+theme+'<small>'+green+'</small><img src="'+src+'"></section>').join('')+'</main>');
  await sheet.locator('main').screenshot({path:testInfo.outputPath('desktop-progress-themes.png')});
  await sheet.close();
});

test('zoom skips retained neighbour surfaces and draws the incoming page', async ({page}) => {
  await reader(page);
  const stage=page.locator('.reader-stage');
  const neighbour=page.locator('[data-reader-page-index="1"]');
  await expect(neighbour.locator('.has-display-raster')).toHaveCount(1);
  const fit=neighbour.locator('.reader-display-raster');
  const width=await fit.evaluate((canvas:HTMLCanvasElement)=>canvas.width);
  expect(width).toBeGreaterThan(0);
  await stage.hover();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0,-600);
  await page.keyboard.up('Control');
  await expect(page.locator('[data-reader-page-index="0"] [data-viewport-ready]')).toHaveCount(1);
  await expect(neighbour).toHaveAttribute('aria-hidden','true');
  await expect(neighbour.locator('.reader-viewport-raster')).toHaveCount(0);
  expect(await fit.evaluate((canvas:HTMLCanvasElement)=>canvas.width)).toBe(width);
  await page.keyboard.press('ArrowRight');
  await expect(neighbour).not.toHaveAttribute('aria-hidden','true');
  await expect(neighbour.locator('[data-viewport-ready]')).toHaveCount(1);
  await expect(page.locator('[aria-hidden="true"] .reader-viewport-raster')).toHaveCount(0);
});

for (const mode of ['double','panorama']) test(mode + ' only draws the viewport of intersecting pages at rapid zoom', async ({page}) => {
  await reader(page);
  const stage=page.locator('.reader-stage');
  if (mode==='double') {
    await page.getByRole('button',{name:'当前单页，点击切换双页'}).click();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.reader-page-frame:not([aria-hidden])')).toHaveCount(2);
  } else {
    await page.locator('.reader-panorama-toggle').click();
    await expect(stage).toHaveClass(/is-panorama/);
    await expect.poll(()=>stage.locator('.reader-page-frame').count()).toBeGreaterThan(2);
  }
  await stage.evaluate(stage=>{
    const original=CanvasRenderingContext2D.prototype.drawImage;
    const draws:boolean[]=[];
    (window as any).viewportDraws=draws;
    CanvasRenderingContext2D.prototype.drawImage=function(...args:Parameters<typeof original>){
      if (this.canvas.matches('.reader-viewport-raster')) {
        const frame=this.canvas.closest('figure')!, box=frame.getBoundingClientRect(), clip=stage.getBoundingClientRect();
        draws.push(frame.getAttribute('aria-hidden')!=='true' && box.left<clip.right && box.right>clip.left &&
          box.top<clip.bottom && box.bottom>clip.top);
      }
      return original.apply(this,args);
    };
  });
  await stage.hover();
  await page.keyboard.down('Control');
  for (let i=0;i<4;i++) await page.mouse.wheel(0,-160);
  await page.keyboard.up('Control');
  await expect.poll(()=>stage.evaluate(el=>Number(el.getAttribute('data-reader-zoom')))).toBeGreaterThan(2);
  await expect.poll(()=>stage.evaluate(el=>[...el.querySelectorAll<HTMLCanvasElement>('.reader-viewport-raster')]
    .some(canvas=>canvas.width && canvas.dataset.zoom===el.getAttribute('data-reader-zoom')))).toBe(true);
  const draws=await page.evaluate(()=>(window as any).viewportDraws as boolean[]);
  expect(draws.length).toBeGreaterThan(0);
  expect(draws.every(Boolean)).toBe(true);
});
