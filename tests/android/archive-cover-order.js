// OmiSmoke/ArchiveCoverOrder contains folders.zip, nested.zip, chapters.7z and the two reference ZIPs.
const api = window.omicomic;
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const value = async request => { const result = await request; assert(result.ok, JSON.stringify(result)); return result.data; };
const root = (await value(api.getAppData())).library.roots.find(entry => entry.name === 'OmiSmoke');
assert(root, 'Missing OmiSmoke grant');
const base = root.path + '/ArchiveCoverOrder';
const baseline = window.__omiFixture === 'baseline';
async function color(url) {
  assert(url, 'Missing archive cover URL');
  const image = new Image(); image.src = url; await image.decode();
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 4;
  const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0, 4, 4);
  const pixels = ctx.getImageData(0, 0, 4, 4).data;
  return [0, 1, 2].map(channel => pixels.filter((_, index) => index % 4 === channel).reduce((a, b) => a + b, 0) / 16);
}
const checks = [];
const urls = new Map();
for (const name of ['folders.zip', 'nested.zip', 'chapters.7z', 'chapters.cbr', 'nested-rar.zip', 'reference-folders.zip', 'reference-nested.zip']) {
  const path = base + '/' + name;
  const cover = await value(api.getThumbnail({ path, type: 'archive' }));
  const book = await value(api.getResourcePages({ path, type: 'archive' }));
  const expected = await value(api.getPageImage(book.pages[0]));
  const first = await color(expected.url), actual = await color(cover.url);
  const matchedFirstPage = first.every((value, i) => Math.abs(value - actual[i]) <= 12);
  if (!baseline) assert(matchedFirstPage, 'Archive cover differs from the first reader page: ' + name);
  assert((await value(api.getThumbnail({ path, type: 'archive' }))).url === cover.url, 'Warm archive cover changed');
  urls.set(name, cover.url);
  checks.push({ name, pages: book.total, matchedFirstPage });
}
if (baseline) {
  assert(checks.some(check => !check.matchedFirstPage), 'The original build never reproduced the wrong cover');
  return { checks };
}
const card = name => [...document.querySelectorAll('.page-panel.is-visible .resource-card')]
  .find(element => element.querySelector('strong')?.textContent === name);
async function waitFor(read, label) {
  const end = Date.now() + 12000;
  while (Date.now() < end) {
    const result = read(); if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  throw new Error('Timed out: ' + label);
}
document.querySelector('button[aria-label="打开资源库"]')?.click();
const directory = await waitFor(() => !document.documentElement.hasAttribute('data-mobile-navigation') && (card('folders.zip') || card('ArchiveCoverOrder')), 'archive tests directory');
if (directory === card('ArchiveCoverOrder')) directory.click();
for (const name of ['folders.zip', 'nested.zip']) await waitFor(() => {
  const image = card(name)?.querySelector('img');
  return image?.src === urls.get(name) && image.complete && image.naturalWidth > 0;
}, 'library cover ' + name);
return { checks, visibleCards: true };
