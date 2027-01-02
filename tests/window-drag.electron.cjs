const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');
const {_electron,expect}=require('@playwright/test');
const run=promisify(execFile);

test('detail top strip is a native caption while title and window buttons remain client controls', {timeout:60000},async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'omicomic-window-drag-')),profile=path.join(root,'profile'),library=path.join(root,'Library'),book=path.join(library,'Book');
  const collection=path.join(library,'Selected folder');
  let app;
  t.after(async()=>{if(app)await app.close();assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('omicomic-window-drag-'));await fs.rm(root,{recursive:true,force:true});});
  await fs.mkdir(profile);await fs.mkdir(book,{recursive:true});await fs.copyFile('tests/fixtures/images/pixel.png',path.join(book,'01.png'));
  for(let index=1;index<=24;index++){
    const sampleBook=path.join(collection,'Sample '+String(index).padStart(2,'0'));
    await fs.mkdir(sampleBook,{recursive:true});
    await fs.copyFile('tests/fixtures/images/pixel.png',path.join(sampleBook,'01.png'));
  }
  const virtualFolders=Array.from({length:16},(_,index)=>({
    id:'vf-'+index,bookshelfId:'shelf-1',name:'Shelf '+String(index+1).padStart(2,'0'),note:'',tags:[],
    items:[],createdAt:1000+index,updatedAt:1000+index,sortIndex:index,
  }));
  await fs.writeFile(path.join(profile,'omicomic-data.json'),JSON.stringify({
    version:1,
    library:{roots:[{path:library,name:'Library',addedAt:1,lastOpenedAt:1}],lastActiveRootPath:library,lastCurrentPath:library},
    bookshelves:[{id:'shelf-1',name:'分级',createdAt:1,updatedAt:1,sortIndex:0}],
    virtualFolders,
  }));
  const env={...process.env,OMICOMIC_TEST_PROFILE:profile,OMICOMIC_TEST_HEADLESS:'1'};delete env.ELECTRON_RUN_AS_NODE;delete env.VITE_DEV_SERVER_URL;
  const executable=path.resolve(process.env.OMICOMIC_PACKAGED_EXE||'release/win-unpacked/OmiComic.exe');
  app=await _electron.launch({executablePath:executable,args:[],env});
  const page=await app.firstWindow();await page.emulateMedia({reducedMotion:'reduce'});
  await expect(page.locator('.omi-home__library')).toBeVisible();
  const handle=await app.evaluate(({BrowserWindow})=>{
    const win=BrowserWindow.getAllWindows().find(w=>/\/index\.html(?:$|[?#])/.test(w.webContents.getURL()))||BrowserWindow.getAllWindows()[0];
    const b=win.getNativeWindowHandle();return b.length===8?b.readBigUInt64LE().toString():String(b.readUInt32LE());
  });
  async function hits(points){
    const dpr=await page.evaluate(()=>devicePixelRatio),file=path.join(root,'hit-points.json');
    await fs.writeFile(file,JSON.stringify({handle,points:points.map(p=>({...p,x:Math.round(p.x*dpr),y:Math.round(p.y*dpr)}))}));
    const result=await run('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.resolve('tests/helpers/windowHitTest.ps1'),'-InputPath',file],{windowsHide:true,timeout:10000});
    return JSON.parse(result.stdout.trim());
  }
  async function rightToolbarSweep(){
    const geo=await page.evaluate(()=>{
      const refresh=document.querySelector('.library-refresh-button').getBoundingClientRect();
      const winCtrl=document.querySelector('.window-controls').getBoundingClientRect();
      return {refreshRight:refresh.right,refreshCenterX:refresh.x+refresh.width/2,winCtrlLeft:winCtrl.left};
    });
    const points=[{name:'refresh',x:Math.round(geo.refreshCenterX),y:22}];
    for(let x=Math.ceil(geo.refreshRight+12);x<Math.floor(geo.winCtrlLeft-8);x+=25){
      points.push({name:'blank-'+x,x,y:22});
    }
    assert.ok(points.length>2,'Expected multiple blank toolbar points to sample');
    const results=await hits(points);
    assert.equal(results[0].result,1,`Refresh button must remain HTCLIENT: ${JSON.stringify(results[0])}`);
    const bad=results.slice(1).filter(entry=>entry.result!==2);
    assert.equal(bad.length,0,`All right-side toolbar blank points must produce HTCAPTION: ${JSON.stringify(results)}`);
    return results;
  }
  await page.locator('.omi-home__library').click();
  await expect(page.locator('.library-controls')).toBeVisible();
  const sidebarBox=await page.locator('.library-sidebar').boundingBox();
  const brandBox=await page.locator('.omi-page-brand').boundingBox();
  const sidebarNav=await page.locator('.sidebar-primary-nav .sidebar-item').first().boundingBox();
  const toolbar=await hits([
    {name:'library-blank',x:1100,y:22},
    {name:'sidebar-brand-blank',x:brandBox.x+brandBox.width-8,y:brandBox.y+brandBox.height/2},
    {name:'sidebar-blank',x:sidebarBox.x+sidebarBox.width/2,y:sidebarBox.y+sidebarBox.height*0.65},
    {name:'sidebar-nav',x:sidebarNav.x+sidebarNav.width/2,y:sidebarNav.y+sidebarNav.height/2},
  ]);
  assert.equal(toolbar[0].result,2,'Existing library drag area must produce HTCAPTION');
  assert.equal(toolbar[1].result,2,'Brand blank area must produce HTCAPTION');
  assert.equal(toolbar[2].result,2,'Sidebar blank area must produce HTCAPTION');
  assert.equal(toolbar[3].result,1,'Sidebar nav button must remain HTCLIENT');
  await page.locator('.resource-card').filter({hasText:'Book'}).getByRole('button',{name:'打开资源信息'}).click();
  const title=page.locator('#resource-detail-title');await expect(title).toHaveText('Book');
  const rect=await title.boundingBox(),close=await page.getByRole('button',{name:'关闭窗口',exact:true}).boundingBox();
  const detail=await hits([{name:'detail-blank',x:500,y:22},{name:'detail-title',x:rect.x+20,y:rect.y+rect.height/2},{name:'window-close',x:close.x+close.width/2,y:close.y+close.height/2}]);
  const expected=process.env.OMICOMIC_EXPECT_DETAIL_DRAG==='0'?1:2;
  assert.equal(detail[0].result,expected,`Detail blank area native hit test: ${JSON.stringify(detail)}`);
  assert.equal(detail[1].result,1,'Title must remain selectable HTCLIENT');assert.equal(detail[2].result,1,'Window controls must remain HTCLIENT');
  // Collapse detail header via downward wheel and test collapsed drag strip + compact header bar.
  const detailPage=page.locator('.resource-detail-page');
  await detailPage.dispatchEvent('wheel',{deltaY:160,bubbles:true,cancelable:true});
  await expect(detailPage).toHaveClass(/is-header-collapsed/);
  const compactBar=await page.locator('.resource-detail-compact-bar').boundingBox();
  const compactCopy=await page.locator('.resource-detail-compact-copy').boundingBox();
  const expandBtn=await page.locator('.resource-detail-compact-expand-button').boundingBox();
  const collapsed=await hits([
    {name:'detail-collapsed-top',x:500,y:22},
    {name:'detail-collapsed-bar-blank',x:compactCopy.x+compactCopy.width-20,y:compactBar.y+compactBar.height/2},
    {name:'detail-collapsed-expand',x:expandBtn.x+expandBtn.width/2,y:expandBtn.y+expandBtn.height/2},
  ]);
  assert.equal(collapsed[0].result,2,`Collapsed detail top strip must produce HTCAPTION: ${JSON.stringify(collapsed)}`);
  assert.equal(collapsed[1].result,2,`Collapsed compact bar blank space must produce HTCAPTION: ${JSON.stringify(collapsed)}`);
  assert.equal(collapsed[2].result,1,`Collapsed expand button must remain HTCLIENT: ${JSON.stringify(collapsed)}`);
  // Scrolled directory and bookshelf views must keep the entire right toolbar blank area draggable.
  let scrolledDirectoryToolbar,scrolledBookshelfToolbar;
  if(expected===2){
    await page.getByRole('button',{name:'返回资源列表',exact:true}).click();
    await page.locator('.resource-card').filter({hasText:'Selected folder'}).dblclick();
    await expect(page.locator('.resource-card').filter({hasText:'Sample 01'})).toBeVisible();
    const scroll=page.getByLabel('当前目录文件列表',{exact:true});
    await scroll.evaluate(element=>{element.scrollTop=180;});
    await page.waitForFunction(()=>
      document.elementFromPoint(1100,22)?.matches('.library-controls')&&
      [...document.querySelectorAll('.resource-list-scroll .resource-card')].some(card=>{
        const r=card.getBoundingClientRect();
        return 1100>=r.left&&1100<r.right&&22>=r.top&&22<r.bottom;
      }));
    scrolledDirectoryToolbar=await rightToolbarSweep();
    await page.locator('.sidebar-primary-nav').getByRole('button',{name:/^书架/}).click();
    await expect(page.locator('.bookshelf-folder-card').first()).toBeVisible();
    await page.locator('.bookshelf-root-view').evaluate(element=>{element.scrollTop=200;});
    await page.waitForFunction(()=>
      document.elementFromPoint(1100,22)?.matches('.library-controls')&&
      document.querySelector('.bookshelf-root-view').scrollTop>=180);
    scrolledBookshelfToolbar=await rightToolbarSweep();
  }
  const result={version:await app.evaluate(({app})=>app.getVersion()),executable,baseline:expected===1,toolbar,detail,collapsed,scrolledDirectoryToolbar,scrolledBookshelfToolbar};
  await fs.mkdir('test-results',{recursive:true});
  await fs.writeFile(`test-results/window-drag-${result.version}.json`,JSON.stringify(result,null,2));
  t.diagnostic(JSON.stringify(result));
});
