import { test, expect } from '@playwright/test';
import { installMock } from './mock';

// A blurred image can pass a black/white extrema check and suppress every
// screentone. Read thin strokes and edge spread at the actual output density.
test('fit-size sampling keeps thin ink strokes, text edges and white page margins on GPU and software', async ({page},info) => {
  test.setTimeout(60000);
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const source = document.createElement('canvas'); source.width=1200; source.height=1800;
    const ctx=source.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,1200,1800);ctx.fillStyle='black';
    for(let i=0;i<12;i++)for(let n=1;n<=3;n++)ctx.fillRect(80+i*90,100+n*120,n,80);
    ctx.fillRect(600,600,500,160);ctx.font='28px sans-serif';ctx.fillText('清晰文字 Omi Comic 123 ABC',80,950);
    const module=new URL('/src/reader/displaySampling.worker.ts',location.href).href;
    const code=`const pending=[];self.onmessage=e=>pending.push(e);const get=OffscreenCanvas.prototype.getContext;OffscreenCanvas.prototype.getContext=function(kind,...args){return kind==='webgl2'?null:get.call(this,kind,...args)};await import(${JSON.stringify(module)});for(const e of pending)self.onmessage(e);`;
    const softwareUrl=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
    const workers={gpu:new Worker(module,{type:'module'}),software:new Worker(softwareUrl,{type:'module'})};
    const rows=[];let sequence=0;
    try{for(const ratio of [.5,.8,.95]){
      const width=Math.round(1200*ratio),height=Math.round(1800*ratio),outputs:Record<string,Uint8ClampedArray>={},metrics:Record<string,any>={};
      for(const [name,worker] of Object.entries(workers)){
        const bitmap=await createImageBitmap(source),start=performance.now();
        const sampled=await new Promise<ImageBitmap>((resolve,reject)=>{
          const timer=setTimeout(()=>reject(Error('Sampling timeout: '+name)),15000);
          worker.onmessage=e=>{clearTimeout(timer);if(e.data.bitmap)resolve(e.data.bitmap);else reject(Error('Sampling failed: '+name));};
          worker.onerror=error=>{clearTimeout(timer);reject(Error(error.message));};
          worker.postMessage({id:++sequence,bitmap,width,height},[bitmap]);
        });
        const c=new OffscreenCanvas(width,height),read=c.getContext('2d')!;read.drawImage(sampled,0,0);sampled.close();
        const pixels=read.getImageData(0,0,width,height).data;outputs[name]=pixels;
        const value=(x:number,y:number)=>pixels[(Math.floor(y)*width+Math.floor(x))*4];
        const contrast=[1,2,3].map(n=>Array.from({length:12},(_,i)=>{
          const x=(80+i*90)*ratio,y=(100+n*120+40)*ratio;let low=255;
          for(let dx=-3;dx<=5;dx++)low=Math.min(low,value(x+dx,y));return 255-low;
        }).reduce((a,b)=>a+b)/12);
        const edge=[-2,-1,0,1,2].map(dx=>value(600*ratio+dx,650*ratio));
        const margins=[value(20,0),value(20,Math.round(30*ratio)),value(20,height-1),value(width-1,height-1)];
        metrics[name]={contrast,edge,margins,elapsed:performance.now()-start};
      }
      let sum=0;for(let i=0;i<outputs.gpu.length;i+=4)sum+=Math.abs(outputs.gpu[i]-outputs.software[i]);
      rows.push({ratio,metrics,meanPixelDifference:sum/(width*height)});
    }}finally{Object.values(workers).forEach(worker=>worker.terminate());URL.revokeObjectURL(softwareUrl);}
    return rows;
  });
  await info.attach('clarity-metrics',{body:JSON.stringify(result,null,2),contentType:'application/json'});
  for(const row of result){
    for(const values of Object.values(row.metrics)){
      expect(values.contrast[0]).toBeGreaterThan(row.ratio===.5?90:165);
      expect(values.contrast[1]).toBeGreaterThan(row.ratio===.5?195:240);
      expect(values.edge[1]).toBeGreaterThan(220);expect(values.edge[2]).toBeLessThan(35);
      expect(values.margins).toEqual([255,255,255,255]);
    }
    expect(row.meanPixelDifference).toBeLessThan(.5);
  }
});

test('reader fit-size and zoom present original detail without an extra blurry processing stage', async ({page},info) => {
  await page.emulateMedia({reducedMotion:'reduce'});await page.addInitScript(installMock,{count:1});
  await page.addInitScript(()=>{
    const c=document.createElement('canvas');c.width=1200;c.height=1800;const ctx=c.getContext('2d')!;
    ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='black';
    for(let x=80;x<1150;x+=90)ctx.fillRect(x,500,2,500);
    ctx.font='28px sans-serif';ctx.fillText('清晰文字 Aa 123',80,350);
    const url=c.toDataURL();window.omicomic.getPageImage=async()=>({ok:true,data:{url,width:1200,height:1800,encodedBytes:100000}});
  });
  await page.goto('/');await page.getByRole('button',{name:'继续上次阅读',exact:true}).click();
  const current=page.locator('.reader-page-frame:not([aria-hidden="true"])').first();
  await expect(current.locator('.has-display-raster')).toHaveCount(1);
  const fit=await current.locator('.reader-display-raster').evaluate((canvas:HTMLCanvasElement)=>{
    const ratio=canvas.width/1200,ctx=canvas.getContext('2d')!;let contrast=0,count=0;
    for(let x=80;x<1150;x+=90){let low=255;for(let dx=-3;dx<=4;dx++)low=Math.min(low,ctx.getImageData(Math.floor(x*ratio)+dx,Math.floor(700*ratio),1,1).data[0]);contrast+=255-low;count++;}
    return {ratio,contrast:contrast/count};
  });
  expect(fit.ratio).toBeGreaterThan(.35);expect(fit.contrast).toBeGreaterThan(160);
  const image=current.locator('img.reader-image'),box=(await image.boundingBox())!,stage=(await page.locator('.reader-stage').boundingBox())!;
  const zoom=1200/(box.width*await page.evaluate(()=>devicePixelRatio));
  await page.mouse.move(stage.x+stage.width/2,stage.y+stage.height/2);await page.keyboard.down('Control');await page.mouse.wheel(0,-Math.log(zoom)/.002);await page.keyboard.up('Control');
  await expect(current.locator('.reader-viewport-raster')).toBeVisible();
  await expect(current.locator('.reader-effects')).toHaveAttribute('data-display-sampling','original');
  expect(await image.evaluate((img:HTMLImageElement)=>[img.naturalWidth,img.naturalHeight])).toEqual([1200,1800]);
  await page.screenshot({path:info.outputPath('neutral-native-zoom.png')});
  await info.attach('reader-fit-clarity',{body:JSON.stringify(fit),contentType:'application/json'});
});

test('WebGL2 screentone denoiser suppresses halftone moiré while preserving ink lines and color edges', async ({ page }, info) => {
  test.setTimeout(60000);
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const srcW = 512, srcH = 512;
    const makeDots = (period: number, angleDeg = 45, duty = 0.45, width = srcW, height = srcH) => {
      const c = document.createElement('canvas'); c.width = width; c.height = height;
      const ctx = c.getContext('2d')!;
      const img = ctx.createImageData(width, height);
      const rad = angleDeg * Math.PI / 180;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const u = (x * cos + y * sin) / period;
          const v = (-x * sin + y * cos) / period;
          const du = u - Math.floor(u) - 0.5;
          const dv = v - Math.floor(v) - 0.5;
          const val = (du * du + dv * dv < duty / Math.PI) ? 0 : 255;
          const i = (y * width + x) * 4;
          img.data[i] = val; img.data[i + 1] = val; img.data[i + 2] = val; img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      return c;
    };
    const makePlaidGrid = (width = 256, height = 256) => {
      const c = document.createElement('canvas'); c.width = width; c.height = height;
      const ctx = c.getContext('2d')!;
      const img = ctx.createImageData(width, height);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const fine = Math.sin(2 * Math.PI * x / 3.16) + Math.sin(2 * Math.PI * y / 3.16);
          const coarse = Math.sin(2 * Math.PI * x / 7.5) + Math.sin(2 * Math.PI * y / 7.5);
          const val = Math.max(0, Math.min(255, Math.round(190 + 6 * fine + 6 * coarse)));
          const i = (y * width + x) * 4;
          img.data[i] = val; img.data[i + 1] = val; img.data[i + 2] = val; img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      return c;
    };
    const makeInkOverTone = () => {
      const c = makeDots(4.2, 45, 0.30, 256, 256);
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#000000';
      ctx.fillRect(20, 127, 216, 2);
      return c;
    };
    const makeLineart = () => {
      const c = document.createElement('canvas'); c.width = srcW; c.height = srcH;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, srcW, srcH);
      ctx.fillStyle = '#000000';
      ctx.fillRect(20, 60, srcW - 40, 2); // 2px H ink line
      ctx.fillRect(100, 20, 2, srcH - 40); // 2px V ink line
      for (let k = 0; k < 5; k++) ctx.fillRect(200, 180 + k * 7, 60, 3); // dense text strokes
      ctx.fillStyle = 'rgb(15,15,15)'; ctx.fillRect(200, 260, 120, 80); // dark hair
      ctx.fillStyle = '#ffffff'; ctx.fillRect(210, 298, 100, 2); // white highlight
      ctx.fillStyle = 'rgb(216,80,80)'; ctx.fillRect(40, 360, 100, 100); // isoluminant red
      ctx.fillStyle = 'rgb(72,164,72)'; ctx.fillRect(140, 360, 100, 100); // isoluminant green
      return c;
    };
    const tones: Record<string, HTMLCanvasElement> = {
      'p3.1': makeDots(3.1),
      'p4.2': makeDots(4.2),
      'p5.3': makeDots(5.3),
    };
    const zoomTones: Record<string, HTMLCanvasElement> = {
      'p3.1': makeDots(3.1, 45, 0.45, 192, 192),
      'p4.2': makeDots(4.2, 45, 0.45, 192, 192),
      'p5.3': makeDots(5.3, 45, 0.45, 192, 192),
      '0d_p4.0': makeDots(4.0, 0, 0.45, 192, 192),
    };
    const plaid = makePlaidGrid(256, 256);
    const inkOverTone = makeInkOverTone();
    const lineart = makeLineart();
    const moduleUrl = new URL('/src/reader/imageProcessing.worker.ts', location.href).href;
    const worker = new Worker(moduleUrl, { type: 'module' });
    let seq = 0;
    const run = async (canvas: HTMLCanvasElement, dstW: number, dstH: number, denoise: number, sharpen: number) => {
      const bitmap = await createImageBitmap(canvas, { premultiplyAlpha: 'premultiply' });
      const out = await new Promise<ImageBitmap>((resolve, reject) => {
        const id = ++seq;
        const timer = setTimeout(() => reject(Error('imageProcessing timeout')), 15000);
        worker.onmessage = e => {
          if (e.data.id !== id) return;
          clearTimeout(timer);
          if (e.data.bitmap) resolve(e.data.bitmap);
          else reject(Error(e.data.error || 'imageProcessing failed'));
        };
        worker.onerror = err => { clearTimeout(timer); reject(Error(err.message)); };
        worker.postMessage({ id, bitmap, width: dstW, height: dstH, denoise, sharpen }, [bitmap]);
      });
      const oc = new OffscreenCanvas(dstW, dstH);
      const ctx = oc.getContext('2d')!;
      ctx.drawImage(out, 0, 0); out.close();
      return ctx.getImageData(0, 0, dstW, dstH).data;
    };
    const stdRect = (data: Uint8ClampedArray, w: number, x0: number, y0: number, x1: number, y1: number) => {
      let n = 0, s = 0, sq = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const v = data[(y * w + x) * 4];
        s += v; sq += v * v; n++;
      }
      const m = s / n;
      return Math.sqrt(Math.max(0, sq / n - m * m));
    };
    const stdInner = (data: Uint8ClampedArray, w: number, h: number) => stdRect(data, w, 16, 16, w - 16, h - 16);
    const rows: any[] = [];
    const zoomRows: any[] = [];
    const plaidRows: any[] = [];
    let inkOver: any = null;
    try {
      for (const ratio of [0.57, 0.72]) {
        const dst = Math.round(srcW * ratio);
        const ly = Math.round(61 * ratio);
        const cx = Math.round(140 * ratio);
        const cy0 = Math.round(375 * ratio), cy1 = Math.round(445 * ratio);
        const row: any = { ratio, dst, tones: {}, lines: {} };
        for (const [label, d, sh] of [['d0', 0, 0], ['d25', 25, 0], ['d50', 50, 0], ['d50s60', 50, 60], ['d100', 100, 0]] as const) {
          row.tones[label] = {};
          for (const [name, c] of Object.entries(tones)) {
            const px = await run(c, dst, dst, d, sh);
            row.tones[label][name] = Number(stdInner(px, dst, dst).toFixed(2));
          }
          const lp = await run(lineart, dst, dst, d, sh);
          let bMin = 255;
          for (let y = Math.max(0, ly - 2); y <= Math.min(dst - 1, ly + 2); y++) {
            for (let x = Math.round(30 * ratio); x < Math.round(80 * ratio); x++) {
              bMin = Math.min(bMin, lp[(y * dst + x) * 4]);
            }
          }
          let redSum = 0, greenSideRedSum = 0, cnt = 0;
          for (let y = cy0; y < cy1; y++) {
            redSum += lp[(y * dst + (cx - 2)) * 4];
            greenSideRedSum += lp[(y * dst + (cx + 2)) * 4];
            cnt++;
          }
          row.lines[label] = { bMin, redR: Number((redSum / cnt).toFixed(1)), greenR: Number((greenSideRedSum / cnt).toFixed(1)) };
        }
        rows.push(row);
      }
      for (const ratio of [1.0, 1.3]) {
        const dst = Math.round(192 * ratio);
        const zrow: any = { ratio, dst, tones: {} };
        for (const [name, c] of Object.entries(zoomTones)) {
          const px100 = await run(c, dst, dst, 100, 0);
          zrow.tones[name] = Number(stdInner(px100, dst, dst).toFixed(2));
        }
        zoomRows.push(zrow);

        const pDst = Math.round(256 * ratio);
        const p0 = await run(plaid, pDst, pDst, 0, 0);
        const p25 = await run(plaid, pDst, pDst, 25, 0);
        const p50 = await run(plaid, pDst, pDst, 50, 0);
        const p100 = await run(plaid, pDst, pDst, 100, 0);
        plaidRows.push({
          ratio,
          d0: Number(stdInner(p0, pDst, pDst).toFixed(2)),
          d25: Number(stdInner(p25, pDst, pDst).toFixed(2)),
          d50: Number(stdInner(p50, pDst, pDst).toFixed(2)),
          d100: Number(stdInner(p100, pDst, pDst).toFixed(2)),
        });
      }
      const oRatio = 0.72;
      const oDst = Math.round(256 * oRatio);
      const oLy = Math.round(128 * oRatio);
      const oX0 = Math.round(20 * oRatio), oX1 = Math.round(140 * oRatio);
      const oY0 = Math.round(20 * oRatio), oY1 = Math.round(80 * oRatio);
      inkOver = {};
      for (const [label, d] of [['d0', 0], ['d50', 50], ['d100', 100]] as const) {
        const op = await run(inkOverTone, oDst, oDst, d, 0);
        let bMin = 255;
        for (let y = Math.max(0, oLy - 2); y <= Math.min(oDst - 1, oLy + 2); y++) {
          for (let x = 40; x < 140; x++) bMin = Math.min(bMin, op[(y * oDst + x) * 4]);
        }
        inkOver[label] = { bMin, toneStd: Number(stdRect(op, oDst, oX0, oY0, oX1, oY1).toFixed(2)) };
      }
    } finally {
      worker.terminate();
    }
    return { rows, zoomRows, plaidRows, inkOver };
  });
  await info.attach('screentone-denoise-metrics', { body: JSON.stringify(result, null, 2), contentType: 'application/json' });
  for (const row of result.rows) {
    for (const key of ['p3.1', 'p4.2', 'p5.3']) {
      expect(row.tones.d25[key], `${row.ratio} d25 > d50 ${key}`).toBeGreaterThan(row.tones.d50[key]);
      expect(row.tones.d50[key], `${row.ratio} d50 > d100 ${key}`).toBeGreaterThan(row.tones.d100[key]);
      expect(row.tones.d50[key], `${row.ratio} d50 ${key}`).toBeLessThan(row.tones.d0[key] * 0.58);
      expect(row.tones.d100[key], `${row.ratio} d100 ${key}`).toBeLessThan(8);
      expect(row.tones.d50s60[key] - row.tones.d50[key], `${row.ratio} s60 delta ${key}`).toBeLessThanOrEqual(2.5);
    }
    expect(row.lines.d50.bMin - row.lines.d0.bMin, `${row.ratio} d50 2px line loss`).toBeLessThanOrEqual(8);
    expect(row.lines.d100.bMin - row.lines.d0.bMin, `${row.ratio} d100 2px line loss`).toBeLessThanOrEqual(12);
    expect(row.lines.d50s60.bMin, `${row.ratio} d50s60 sharpens 2px line`).toBeLessThan(row.lines.d50.bMin);
    expect(row.lines.d50.redR, `${row.ratio} d50 red side`).toBeGreaterThan(200);
    expect(row.lines.d50.greenR, `${row.ratio} d50 green side`).toBeLessThan(90);
  }
  for (const zrow of result.zoomRows) {
    for (const key of ['p3.1', 'p4.2', 'p5.3', '0d_p4.0']) {
      expect(zrow.tones[key], `zoom ${zrow.ratio} d100 ${key}`).toBeLessThan(8);
    }
  }
  for (const prow of result.plaidRows) {
    expect(prow.d25, `plaid ${prow.ratio} d25 > d50`).toBeGreaterThan(prow.d50);
    expect(prow.d50, `plaid ${prow.ratio} d50 >50% drop`).toBeLessThan(prow.d0 * 0.50);
    expect(prow.d100, `plaid ${prow.ratio} d100 >65% drop`).toBeLessThan(prow.d0 * 0.35);
  }
  expect(result.inkOver.d50.bMin, 'ink-over-tone d50 bMin').toBeLessThan(55);
  expect(result.inkOver.d100.bMin, 'ink-over-tone d100 bMin').toBeLessThan(70);
  expect(result.inkOver.d100.toneStd, 'ink-over-tone d100 surrounding tone').toBeLessThan(18);
});
