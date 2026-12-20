import { test, expect } from '@playwright/test';
import { expectReaderPixels } from './readerPixels';
import { installMock } from './mock';

for (const mode of ['single', 'double', 'rtl', 'vertical', 'vertical-double']) {
  test('panorama toggle holds the visible page group ' + mode, async ({page}) => {
    const vertical = mode.startsWith('vertical'), pair = mode === 'double' || mode === 'rtl';
    await page.addInitScript(installMock, { count: 20 });
    await page.addInitScript(({mode, vertical}) => {
      const api = window.omicomic, data = api.getAppData;
      api.getAppData = async () => {
        const result = await data();
        if (result.ok) {
          Object.assign(result.data.settings, {
            readerPageMode: mode === 'single' || mode === 'vertical' ? 'single' : 'double',
            doublePageDirection: mode === 'rtl' ? 'right-to-left' : 'left-to-right',
            doublePageFirstSingle: false, readerDefaultFlow: vertical ? 'vertical' : 'horizontal',
            readerDefaultFitMode: 'fit-window', readerPreloadPages: 5
          });
          result.data.recentOpened[0].currentPageIndex = 8;
        }
        return result;
      };
      const canvas = document.createElement('canvas');
      canvas.width = vertical ? 1200 : 500;
      canvas.height = vertical ? 420 : 900;
      const url = canvas.toDataURL();
      api.getPageImage = async () => ({ok:true, data:{url,width:canvas.width,height:canvas.height}});
      const animate = Element.prototype.animate;
      (window as any).gathers = [];
      Element.prototype.animate = function(frames, options) {
        if (this.matches('.reader-page-frame') && this.closest('[data-panorama-entry-phase]')) {
          (window as any).gathers.push([Number(this.getAttribute('data-reader-page-index')), (frames as Keyframe[])[0].transform]);
        }
        return animate.call(this, frames, options);
      };
    }, {mode, vertical});
    await page.goto('/');
    await page.getByRole('button',{name:'继续上次阅读',exact:true}).click();
    const stage=page.locator('.reader-stage');
    const centers=()=>stage.locator('.reader-page-frame:not([aria-hidden=true])').evaluateAll(nodes => nodes
      .filter(node => ['8','9'].includes(node.getAttribute('data-reader-page-index')!))
      .map(node => {const r=node.getBoundingClientRect();return [Number(node.getAttribute('data-reader-page-index')), r.x+r.width/2,r.y+r.height/2];})
      .sort((a,b)=>a[0]-b[0]));
    await expect.poll(async()=> (await centers()).length).toBe(pair?2:1);
    await expectReaderPixels(stage.locator('[data-reader-page-index="8"] img'));
    const before=await centers();
    await page.evaluate((fixed)=>{
      const samples:number[][]=[];
      (window as any).entrySamples=samples;
      const sample=()=>{
        const stage=document.querySelector('.reader-stage.is-panorama');
        if(stage)for(const [index,x,y] of fixed){
          const node=stage.querySelector('[data-reader-page-index="'+index+'"]');
          if(!node)continue;
          const r=node.getBoundingClientRect();
          samples.push([Math.abs(r.x+r.width/2-x),Math.abs(r.y+r.height/2-y)]);
        }
        if(!stage || stage.hasAttribute('data-panorama-entry-phase') || !(window as any).gathers.length) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    },before);
    await page.getByRole('button',{name:'开启全景连环画',exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>(window as any).gathers.length),{timeout:3000}).toBeGreaterThanOrEqual(2);
    const moves:[number,string][]=await page.evaluate(()=>(window as any).gathers);
    expect(moves.some(([i])=>i===8 || (pair && i===9))).toBe(false);
    const signs=moves.map(([,s])=>Math.sign(parseFloat(s.split('(')[1].split(',')[vertical?1:0])));
    expect(signs).toContain(-1);
    expect(signs).toContain(1);
    await expect(stage).not.toHaveAttribute('data-panorama-entry-phase','arriving');
    const samples:number[][]=await page.evaluate(()=>(window as any).entrySamples);
    expect(samples.length).toBeGreaterThan(0);
    expect(Math.max(...samples.flat())).toBeLessThanOrEqual(1);
    const after=await centers();
    for (const [i,x,y] of before) {
      const pos=after.find(p=>p[0]===i)!;
      expect(Math.abs(pos[1]-x)).toBeLessThanOrEqual(1);
      expect(Math.abs(pos[2]-y)).toBeLessThanOrEqual(1);
    }
  });
}
