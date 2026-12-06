// Supply OmiSmoke/VerifiedNested/{folders.zip,nested.zip} plus Native112/Large.
const api = window.omicomic;
const assert = (condition, label) => { if (!condition) throw new Error(label); };
const value = async input => { const result = await input; assert(result.ok, JSON.stringify(result)); return result.data; };
const wait = async (read, label) => {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 35));
  }
  throw new Error('Timed out: ' + label);
};
const probe = async () => {
  window.__omiNativeProbe = true;
  await wait(() => !window.__omiNativeProbe, 'native reader probe');
  return window.__omiNativeStats;
};
const baseline = window.__omiFixture === 'baseline';
const root = (await value(api.getAppData())).library.roots.find(item => item.name === 'OmiSmoke');
assert(root, 'OmiSmoke grant');
const archives = [];
for (const name of ['folders.zip', 'nested.zip']) {
  const start = performance.now();
  const book = await value(api.getResourcePages({ path: root.path + '/VerifiedNested/' + name, type: 'archive' }));
  const indexMs = Math.round(performance.now() - start);
  const image = await value(api.getPageImage(book.pages[0]));
  const response = await fetch(image.url);
  assert(response.ok, 'Read the first archive page');
  const bytes = await response.arrayBuffer();
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
  const { nestedTemporaryBytes } = await probe();
  archives.push({ name, pages: book.total, indexMs, firstImageMs: Math.round(performance.now() - start), sha256, nestedTemporaryBytes });
}
assert(archives[0].pages === archives[1].pages && archives[0].sha256 === archives[1].sha256, 'Archive pages or first image differ');
if (baseline) {
  assert(archives[1].nestedTemporaryBytes > 0, 'Expected temporary volumes in the baseline');
  return { archives };
}
assert(archives[1].nestedTemporaryBytes === 0, 'Stored inner ZIPs were copied');

await value(api.updateSettings({ readerDefaultPanorama: false, readerPageMode: 'single', readerDefaultFitMode: 'fit-window', mobileReaderAutoHide: false, mobileImageAdjustments: { enabled: true, brightness: 100, contrast: 100, gamma: 1, warmth: 0, grayscale: false, invert: false, sharpen: 0, denoise: 0 } }));
const card = name => [...document.querySelectorAll('.page-panel.is-visible .resource-card')]
  .find(element => element.querySelector('strong')?.textContent === name);
const button = name => [...document.querySelectorAll('button')]
  .find(element => element.getClientRects().length && element.getAttribute('aria-label') === name);
const settled = () => !document.documentElement.hasAttribute('data-mobile-navigation');
button('打开资源库')?.click();
const destination = await wait(() => settled() && (card('Large') || card('Native112')), 'large image folder');
if (destination === card('Native112')) destination.click();
(await wait(() => settled() && card('Large'), 'large image card')).click();
const stage = await wait(() => settled() && document.querySelector('.page-panel.is-visible .reader-stage'), 'native reader stage');
await wait(async () => (await probe()).rasters[0]?.width === 8000, 'large original loaded');
const box = stage.getBoundingClientRect();
window.__omiPinch = { x: box.x + box.width / 2, y: box.y + box.height / 2, from: 30, to: 140, viewport: innerWidth };
await wait(() => !window.__omiPinch, 'zoom gesture');
await wait(async () => { const s = await probe(); return s.drawSharp && s.tileStrengths.length; }, 'full-resolution zoom region');

if (!button('阅读设置')) stage.click();
(await wait(() => button('阅读设置'), 'reader settings')).click();
(await wait(() => button('画面调整'), 'image adjustments')).click();
const slider = await wait(() => document.querySelector('input[aria-label="锐化"]'), 'sharpen control');
const setSharpen = strength => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, String(strength));
  slider.dispatchEvent(new Event('input', { bubbles: true }));
};
const hasStrength = (sample, strength) => sample.tileStrengths.length && sample.tileStrengths.every(value => value === strength);
setSharpen(35);
await wait(async () => { const s = await probe(); return s.drawSharp && hasStrength(s, 35); }, 'first sharpened detail');
const gate = async action => { window.__omiDetailGate = action; await wait(() => !window.__omiDetailGate, 'processing ' + action); };
await gate('hold');
try {
  setSharpen(80);
  const pending = await wait(async () => { const s = await probe(); return s.requestedSharpen === 80 && s; }, 'sharpen request');
  assert(pending.drawSharp && hasStrength(pending, 35), 'Dragging replaced the last sharp detail with the base image');
} finally { await gate('release'); }
await wait(async () => { const s = await probe(); return s.drawSharp && hasStrength(s, 80); }, 'updated detail at the same quality');
return { archives, priorSharpDetailRetained: true, completedSharpDetail: true };
