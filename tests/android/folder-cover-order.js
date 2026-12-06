// OmiSmoke/FolderCoverOrder fixtures: Cover/{001.png,cover.png},
// Pages/{A002.png,B001.png}, Collection/{张三.cbz,阿一.cbz}.
const api = window.omicomic;
const value = async request => {
  const result = await request;
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.data;
};
const root = (await value(api.getAppData())).library.roots.find(entry => entry.name === 'OmiSmoke');
if (!root) throw new Error('Missing OmiSmoke grant');
const base = root.path + '/FolderCoverOrder';
const wait = async (read, label) => {
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  throw new Error('Timed out: ' + label);
};
const thumbnail = path => value(api.getThumbnail({ path }));
const expected = {};
const failures = [];
for (const [folder, firstPage] of [['Cover', 'cover.png'], ['Pages', 'B001.png'], ['Collection', '阿一.cbz']]) {
  const path = base + '/' + folder;
  if (folder !== 'Collection') {
    const book = await value(api.getResourcePages({ path, type: 'folder' }));
    if (book.pages[0].name !== firstPage) throw new Error('Unexpected first page: ' + book.pages[0].name);
  }
  const first = await thumbnail(path + '/' + firstPage);
  const readCover = async () => wait(async () => {
    const cover = await thumbnail(path);
    return !cover.pending && cover;
  }, folder);
  const actual = await readCover();
  const warm = await readCover();
  if (!first.url || actual.url !== first.url || warm.url !== first.url) failures.push(folder + ' did not use ' + firstPage);
  expected[folder] = first.url;
}
if (failures.length) throw new Error(failures.join('; '));

document.querySelector('button[aria-label="打开资源库"]').click();
const card = name => [...document.querySelectorAll('.page-panel.is-visible .resource-card')]
  .find(element => element.querySelector('strong')?.textContent === name);
const settled = () => !document.documentElement.hasAttribute('data-mobile-navigation');
const target = await wait(() => settled() && (card('Cover') || card('FolderCoverOrder')), 'fixture directory');
if (target === card('FolderCoverOrder')) target.click();
for (const [folder, url] of Object.entries(expected)) {
  await wait(() => {
    const image = card(folder)?.querySelector('img');
    return image?.src === url && image.complete && image.naturalWidth > 0;
  }, 'library card ' + folder);
}
return { firstImagesAndFirstBook: Object.keys(expected), warmCache: true, visibleCards: true };
