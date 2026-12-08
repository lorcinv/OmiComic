const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const ensure = (ok, message) => { if (!ok) throw Error(message); };
async function until(check, label) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) { const value = await check(); if (value) return value; await pause(30); }
  throw Error(label + ': ' + document.body.innerText.slice(-1600));
}
const api = window.omicomic;
async function value(promise) { const result = await promise; ensure(result.ok, JSON.stringify(result)); return result.data; }
const root = await value(api.addLibraryRoot({path:window.__omiClarityRoot, name:'OmiSmoke'}));
const base = root.path + '/OmiSeekPrivate';
const books = {};
for (const name of ['C108.cbz', 'C103.cbz']) books[name] = await value(api.getResourcePages({path:base + '/' + name, type:'archive'}));
const names = books['C108.cbz'].pages.map(page => page.name.split('/').at(-1));
const index = names.indexOf('004.jpg');
ensure(index >= 0 && names.slice(index, index + 3).join(' -> ') === '004.jpg -> 005_.jpg -> 006.jpg', 'Underscore page order');
await value(api.updateSettings({mobileReaderAutoHide:false, mobileReaderPreviews:false, readerPageMode:'single',
  readerDefaultPanorama:false, readerDefaultImmersive:false, readerAutoRead:{intervalSeconds:5,scrollPixelsPerSecond:80}}));
await value(api.updateLibraryState({lastActiveRootPath:root.path,lastCurrentPath:base}));
async function tap(node) {
  ensure(node, 'Missing tap target'); const rect = node.getBoundingClientRect();
  window.__omiTap = {x:rect.x + rect.width / 2,y:rect.y + rect.height / 2,viewport:innerWidth};
  await until(() => !window.__omiTap, 'Tap completed');
}
const active = selector => document.querySelector('.page-panel.is-visible ' + selector);
const card = name => [...document.querySelectorAll('.page-panel.is-visible .mobile-resource-card')].find(node => node.querySelector('strong')?.textContent.trim() === name);
const home = document.querySelector('.mobile-home-nav .is-primary'); if (home) await tap(home);
const entry = await until(() => card('C108.cbz') || card('OmiSeekPrivate'), 'Sample directory');
if (entry === card('OmiSeekPrivate')) await tap(entry);
await until(() => card('C108.cbz'), 'C108 card');
window.dispatchEvent(new Event('omi-open-settings'));
const category = await until(() => [...document.querySelectorAll('.mobile-setting-category')].find(node => node.textContent.includes('漫画阅读设置')), 'Book settings category');
await tap(category);
const slider = await until(() => document.querySelector('input[aria-label="全景滚动速度"]:not(:disabled)'), 'Global speed slider');
Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,'160');
slider.dispatchEvent(new Event('input',{bubbles:true})); slider.dispatchEvent(new Event('change',{bubbles:true}));
slider.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));
await until(async () => (await value(api.getAppData())).settings.readerAutoRead?.scrollPixelsPerSecond === 160, 'Speed saved at 160');
await tap(document.querySelector('button[aria-label="返回设置"]'));
await tap(await until(() => document.querySelector('button[aria-label="关闭设置"]'), 'Close settings'));
await until(() => !document.querySelector('.mobile-settings-page'), 'Settings closed');
const openings = [];
for (const name of ['C108.cbz','C103.cbz','C108.cbz']) {
  const start = Date.now(); const book = books[name];
  (await until(() => card(name), 'Book card ' + name)).querySelector('strong').click();
  await until(() => active('.reader-layout') && active('[data-native-image]'), 'Reader ' + name);
  const saved = await until(async () => {
    const data = await value(api.getAppData()); const progress = data.readingProgress[book.resourceKey];
    ensure(data.settings.readerAutoRead.scrollPixelsPerSecond === 160, 'Global speed reverted');
    return progress?.updatedAt >= start && progress.readerViewState?.autoRead?.scrollPixelsPerSecond === 160 && progress;
  }, 'Autosaved reader speed ' + name);
  openings.push({name,speed:saved.readerViewState.autoRead.scrollPixelsPerSecond});
  window.dispatchEvent(new Event('omi-reader-back',{cancelable:true}));
  await until(() => !active('.reader-layout') && card(name), 'Return to library');
}
return {version:(await api.getAppInfo()).version,pageOrder:names.slice(index,index+3),speed:160,openings};
