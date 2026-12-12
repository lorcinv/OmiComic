const test = require('node:test');
const assert = require('node:assert/strict');
const { sortReaderPages, pageIdentity, resolvePageIndex, normalizeAdjustments, normalizeAutoRead, bookmarkMatches } = require('../dist-electron/shared/readerPreferences.js');
const {compareComicPagePaths, createComicPagePathComparator}=require('../dist-electron/shared/comicPageSort.js');
const orderCases = require('./helpers/pageOrderCases.cjs');
const pages = [10, 2, 1, 20, 3].map((n, index) => ({ index, type: 'archive-image', name: `${n}.png`, archiveInnerPath: `chapter/${n}.png`, sourcePath: 'book.cbz', modifiedAt: n === 20 ? undefined : n === 10 ? 100 : 200 }));
const names = mode => sortReaderPages(pages, mode).map(p => p.name);

test('mixed scan prefixes calibrate page numbers while preserving cover, suffixes and directories',()=>{
  const input=['书名100.png','P010.png','书名090.png','P002.png','P001.png','P000C.jpg','_c.png','P000A.jpg','[0.jpg','P000B.jpg'];
  const expected=orderCases.scans;
  const rows=input.map((name,index)=>({name,index,type:'archive-image',sourcePath:'book.cbz',archiveInnerPath:name}));
  assert.deepEqual(sortReaderPages(rows,'name-asc').map(p=>p.name),expected);
  assert.deepEqual(sortReaderPages(rows,'name-desc').map(p=>p.name),[...expected].reverse());
  const nested=['chapter10/P001.png','chapter2/书名090.png','chapter2/P001.png','cover.png'];
  assert.deepEqual([...nested].sort(createComicPagePathComparator(nested)),['cover.png','chapter2/P001.png','chapter2/书名090.png','chapter10/P001.png']);
  assert.equal(resolvePageIndex(sortReaderPages(rows,'name-asc'),'archive-image:书名090.png',undefined,0),8);
});

test('calibrated filename order remains transitive and independent of ZIP entry order',()=>{
  const names=['cover.png','P000A.jpg','[0.jpg','P002.png','书名010.png','foo3.jpg','bar20.jpg','baz.jpg','chapter1/01.png','chapter2/P001.png','1-02.png','1-10.png','00016-GIF.gif','00021- GIF.gif','001a-PNG.png','001b.jpg'];
  const sorted=[...names].sort(compareComicPagePaths);
  assert.deepEqual([...names].reverse().sort(compareComicPagePaths),sorted);
  for(let i=0;i<sorted.length;i++)for(let j=i+1;j<sorted.length;j++)assert.ok(compareComicPagePaths(sorted[i],sorted[j])<0);
});

test('natural order keeps spreads in place and breaks equal format stems by full filename', () => {
  const expected = [
    'cover.png', '002.jpg', '002_003_.jpg', '003.jpg', '004.jpg', '005_.jpg', '005-scan_.jpg',
    '005a__.jpg', '005b.jpg', '006-GIF.gif', '00016-GIF.gif', '00016.jpg', 'IMG_0001.jpg',
  ];
  assert.deepEqual([...expected].reverse().sort(compareComicPagePaths), expected);
  assert.deepEqual([...expected].reverse().sort(createComicPagePathComparator(expected)), expected);
  assert.ok(compareComicPagePaths('004.jpg', 'IMG_0001.jpg') < 0);
  assert.ok(createComicPagePathComparator()('004.jpg', 'IMG_0001.jpg') < 0);
});

for (const [label, expected] of Object.entries(orderCases)) {
  test('folder order and sibling calibration are deterministic and transitive: ' + label, () => {
    const input = [...expected].reverse();
    const rows = input.map((name, index) => ({ name, index, type: 'folder-image', sourcePath: 'book' }));
    assert.deepEqual(sortReaderPages(rows, 'name-asc').map(page => page.name), expected);
    assert.deepEqual(sortReaderPages(rows, 'name-desc').map(page => page.name), input);
    for (const paths of [input, expected]) {
      const compare = createComicPagePathComparator(paths);
      assert.deepEqual([...input].sort(compare), expected);
      expected.forEach((a, i) => expected.forEach((b, j) => assert.equal(Math.sign(compare(a, b)), Math.sign(i - j))));
    }
  });
}

test('plain page numbers match natural stem order across padding, NFKC and long digits', () => {
  const expected = ['0.jpg', '0001.png', '01.png', '1.jpg', '２.jpg', '3.gif', '10.jpg',
    '999999999999999.jpg', '1000000000000000.jpg', '1000000000000001.jpg'];
  assert.deepEqual([...expected].reverse().sort(createComicPagePathComparator(expected)), expected);
});

test('an ambiguous sibling disables calibration only for its own directory', () => {
  const expected = [
    'A/004.jpg', 'A/IMG_0001.jpg', 'A/notes.jpg',
    'B/004.jpg', 'B/IMG_0001.jpg', 'B/vol1-02.jpg',
    'C/a_010A.jpg', 'C/a_012.jpg', 'C/e_10a.jpg',
    'D/a_010a.jpg', 'D/a_011a.jpg', 'D/e_010b.jpg', 'D/e_011b.jpg',
    'E/IMG_0001.jpg', 'E/004.jpg',
  ];
  const paths = expected.map(path => ({ path, archive: false }));
  paths.push({ path: 'E/notes.zip', archive: true });
  assert.deepEqual([...expected].reverse().sort(createComicPagePathComparator(paths)), expected);
});

test('chapter order uses decimal values and written parts, with numeric prefixes first', () => {
  const expected = [
    '作品 1.zip', '作品 1.2.zip', '作品 1.5 前編 [DL版].zip', '中篇 作品 1.5 [2026].zip',
    '作品 1.5（後編）[翻訳].zip', '作品 1.9.zip', '作品 2.zip',
    '作品 3 (上).zip', '作品 3 中部.zip', '作品 3 下篇.zip',
    '作品 4 Part 2.zip', '作品 4 Part 10.zip',
  ];
  const pages = [...expected].reverse().map((chapter, index) => ({
    index, name: chapter + ' / 001.jpg', archiveInnerPath: chapter + '/001.jpg', type: 'archive-image', sourcePath: 'book.cbz',
  }));
  for (const mode of ['name-asc', 'name-desc']) {
    const sorted = sortReaderPages(pages, mode);
    const names = mode === 'name-asc' ? expected : [...expected].reverse();
    assert.deepEqual(sorted.map(page => page.name), names.map(chapter => chapter + ' / 001.jpg'));
    assert.deepEqual(sorted.map(page => page.pageId), names.map(chapter => 'archive-image:' + chapter + '/001.jpg'));
  }
  assert.ok(compareComicPagePaths('01 第7话 後編/001.jpg', '02 第7话 前編/001.jpg') < 0);
  assert.ok(compareComicPagePaths('第7话 前编 異世界召甘 [DL版].zip / 001.jpg', '第7话 后编 異世界召甘  [中国翻訳].zip / 001.jpg') < 0);
  assert.ok(compareComicPagePaths('作品 1.05/001.jpg', '作品 1.2/001.jpg') < 0);
  assert.ok(compareComicPagePaths('作品 1.10/001.jpg', '作品 1.2/001.jpg') < 0);
  assert.ok(compareComicPagePaths('Chapter 3 附注 [v2]/001.jpg', 'Chapter 3 附注 [v10]/001.jpg') < 0);
});

test('decimal chapters and written parts keep repeated image numbers within each section', () => {
  const chapters = ['第1话', '第1.2话', '第1.5话 前篇', '第1.5话 后篇', '第1.9话', '第2话'];
  const expected = chapters.flatMap(chapter => [chapter + '-001.jpg', chapter + '-002.jpg']);
  const pages = [...expected].reverse().map((name, index) => ({ index, name, type: 'folder-image', sourcePath: 'book' }));
  assert.deepEqual(sortReaderPages(pages, 'name-asc').map(page => page.name), expected);
  assert.deepEqual(sortReaderPages(pages, 'name-desc').map(page => page.name), [...expected].reverse());
});

test('format labels after page numbers do not move GIF pages behind JPG pages',()=>{
  const expected=require('./helpers/mixedImageNames.cjs');
  const rows=[...expected].reverse().map((name,index)=>({name,index,type:'archive-image',sourcePath:'mixed.cbz',archiveInnerPath:name,modifiedAt:123}));
  const ordered=sortReaderPages(rows,'name-asc');
  assert.deepEqual(ordered.map(p=>p.name),expected);
  assert.deepEqual(sortReaderPages(rows,'name-desc').map(p=>p.name),[...expected].reverse());
  assert.deepEqual(sortReaderPages(rows,'time-desc').map(p=>p.name),expected);
  const id='archive-image:00016-GIF.gif';
  assert.equal(resolvePageIndex(ordered,id,undefined,12),3);
  assert.ok(bookmarkMatches({pageIndex:12,pageId:id,sourceType:'archive'},3,ordered[3].pageId));
  assert.deepEqual(['0003.webp','0002-APNG.apng','0001a_PNG.png','0001b.jpg'].sort(compareComicPagePaths),['0001a_PNG.png','0001b.jpg','0002-APNG.apng','0003.webp']);
});
test('natural sort, time ties and missing times are deterministic in either direction', () => {
  assert.deepEqual(names('name-asc'), ['1.png','2.png','3.png','10.png','20.png']);
  assert.deepEqual(names('name-desc'), ['20.png','10.png','3.png','2.png','1.png']);
  assert.deepEqual(names('time-asc'), ['10.png','1.png','2.png','3.png','20.png']);
  assert.deepEqual(names('time-desc'), ['1.png','2.png','3.png','10.png','20.png']);
  for (const mode of ['name-asc','name-desc','time-asc','time-desc']) assert.deepEqual(sortReaderPages([...pages].reverse(), mode), sortReaderPages(pages, mode));
  assert.equal(pages[0].index, 0);
});
test('physical identity survives sorting and path rename; legacy bookmarks migrate by image name', () => {
  const id = pageIdentity(pages[1]);
  assert.equal(pageIdentity({ ...pages[1], sourcePath: 'renamed.cbz', index: 90 }), id);
  const ordered = sortReaderPages(pages, 'name-desc');
  assert.equal(resolvePageIndex(ordered, id, undefined, 0), 3);
  assert.equal(bookmarkMatches({ pageIndex: 0, pageName: 'chapter/2.png', sourceType: 'archive' }, 3, id), true);
  assert.equal(bookmarkMatches({ pageIndex: 3, pageId: 'another', sourceType: 'archive' }, 3, id), false);
  assert.notEqual(pageIdentity({ ...pages[0], type: 'epub-chapter', name: '重复章节', index: 0 }), pageIdentity({ ...pages[0], type: 'epub-chapter', name: '重复章节', index: 1 }));
});
test('malformed persisted adjustments and automation remain bounded and originally disabled', () => {
  assert.equal(normalizeAdjustments({}).enabled, false);
  const settings = normalizeAdjustments({ gamma: 0, brightness: Infinity, sharpen: 300, denoise: -1 });
  assert.equal(settings.gamma, .5); assert.equal(settings.brightness, 100); assert.equal(settings.sharpen, 100); assert.equal(settings.denoise, 0);
  assert.deepEqual(normalizeAutoRead({ intervalSeconds: 0, scrollPixelsPerSecond: 9999 }), { intervalSeconds: 1, scrollPixelsPerSecond: 400 });
});

test('panorama steps clamp, round to quarters and reject invalid values',()=>{
  const {normalizePanoramaPageStep}=require('../dist-electron/shared/readerPreferences.js');
  assert.deepEqual([undefined,NaN,Infinity,'1.5',0,.37,.38,1.19,1.875,9].map(normalizePanoramaPageStep),[1,1,1,1,.25,.25,.5,1.25,2,2]);
});
