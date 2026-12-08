const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {_electron,expect}=require('@playwright/test');
const {zip}=require('./helpers/documentFixtures.cjs');

test('large JPEG spreads prepare both neighbours and reveal their finished display surfaces', {timeout:90000}, async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'omicomic-quality-turn-'));
 const profile=path.join(root,'profile'),file=path.join(root,'Large.cbz');
 let app;
 t.after(async()=>{if(app)await app.close();assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('omicomic-quality-turn-'));await fs.rm(root,{recursive:true,force:true});});
 const env={...process.env,OMICOMIC_TEST_HEADLESS:'1',OMICOMIC_TEST_PROFILE:profile};
 delete env.ELECTRON_RUN_AS_NODE;delete env.VITE_DEV_SERVER_URL;
 const executable=process.env.OMICOMIC_PACKAGED_EXE;
 app=await _electron.launch({executablePath:executable||require('electron'),args:executable?[]:['.'],env});
 await app.evaluate(({BrowserWindow,screen})=>{
 const win=BrowserWindow.getAllWindows()[0],area=screen.getPrimaryDisplay().workArea;
 win.webContents.setBackgroundThrottling(false);win.setSize(Math.min(area.width,1440),Math.min(area.height,960));
 win.setPosition(area.x,area.y);win.setOpacity(.01);win.setIgnoreMouseEvents(true);win.setAlwaysOnTop(true);win.showInactive();
 });
 const page=await app.firstWindow();await page.emulateMedia({reducedMotion:'reduce'});
 await page.waitForFunction(()=>!!window.omicomic);
 const jpeg=await page.evaluate(()=>{
 const canvas=document.createElement('canvas');canvas.width=3840;canvas.height=5495;
 const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
 for(let i=0;i<2000;i++){ctx.fillStyle=i%2?'#303030':'#909090';ctx.fillRect((i*317)%3700,(i*179)%5300,20+i%190,8+i%120);}
 return canvas.toDataURL('image/jpeg',.9).split(',')[1];
 });
 await fs.writeFile(file,zip(Array.from({length:10},(_,i)=>[String(i+1).padStart(3,'0')+'.jpg',Buffer.from(jpeg,'base64')])));
 await page.evaluate(async root=>{
 const add=await window.omicomic.addLibraryRoot({path:root,name:'Quality regression'});
 const settings=await window.omicomic.updateSettings({startupPage:'directory',showHomePage:false,readerPageMode:'double',doublePageFirstSingle:false,readerMemoryCacheSizeMb:1024,readerPreloadPages:20,readerImageLoadConcurrency:10,desktopPerformanceProfile:'custom'});
 if(!add.ok||!settings.ok)throw Error(JSON.stringify({add,settings}));
 },root);
 await page.reload();
 await page.locator('.resource-card[data-selection-key]').filter({hasText:'Large.cbz'}).evaluate(n=>n.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,detail:2})));
 const visible='.page-panel.is-visible .reader-page-spread > figure:not([aria-hidden="true"])';
 await expect.poll(()=>page.locator(visible).evaluateAll(rows=>rows.length===2&&rows.every(row=>row.querySelector('img.reader-image')?.naturalWidth===3840))).toBe(true);
 for(const index of [2,3]){
 const effects=page.locator('.page-panel.is-visible [data-reader-page-index="'+index+'"] .reader-effects');
 await expect(effects).toHaveAttribute('data-display-sampling','ready',{timeout:25000});
 }
 await page.evaluate(()=>{
 window.turnQualitySamples=[];
 const observer=new MutationObserver(()=>{
 const rows=[...document.querySelectorAll('.page-panel.is-visible .reader-page-spread > figure:not([aria-hidden="true"])')];
 if(rows.length!==2||!rows.some(row=>row.dataset.readerPageIndex==='2'))return;
 window.turnQualitySamples.push(rows.map(row=>({index:Number(row.dataset.readerPageIndex),sampling:row.querySelector('.reader-effects')?.dataset.displaySampling})));
 });
 observer.observe(document.body,{subtree:true,childList:true,attributes:true});
 window.turnQualityObserver=observer;
 });
 await page.getByRole('button',{name:'下一页',exact:true}).evaluate(n=>n.click());
 await expect.poll(()=>page.locator(visible).evaluateAll(rows=>rows.map(row=>Number(row.dataset.readerPageIndex)).sort())).toEqual([2,3]);
 await page.waitForTimeout(200);
 const samples=await page.evaluate(()=>{window.turnQualityObserver.disconnect();return window.turnQualitySamples;});
 assert.ok(samples.length>0);
 assert.ok(samples.every(rows=>rows.every(row=>row.sampling==='ready')),JSON.stringify(samples));
 await page.getByRole('button',{name:'上一页',exact:true}).evaluate(n=>n.click());
 await expect.poll(()=>page.locator(visible).evaluateAll(rows=>rows.map(row=>Number(row.dataset.readerPageIndex)).sort())).toEqual([0,1]);
});

