const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');

const {
  normalizeCoverPath,
  parentCoverPath,
  isDirectChildPath,
  isSameOrAncestorPath,
  normalizeFolderCovers,
  getFolderCoverTarget,
  setFolderCoverEntry,
  subtreeFolderCovers,
  subtreeCoverSignature,
} = require('../dist-electron/shared/folderCovers');
const { updateResourceRecords } = require('../dist-electron/services/resourceRecords');
const { createDataBackup, parseDataBackup, remapBackup, mergeBackup } = require('../dist-electron/shared/dataBackup');

function png(width, height) {
  const data = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(data);
  data.writeUInt32BE(width, 16);
  data.writeUInt32BE(height, 20);
  return data;
}

function loadThumbnailService(archiveOverrides = {}) {
  const original = Module._load;
  const nativeImage = {
    createFromBuffer(data) {
      const w = data.readUInt32BE(16);
      const h = data.readUInt32BE(20);
      return {
        isEmpty: () => false,
        getSize: () => ({ width: w, height: h }),
        resize: () => ({ toDataURL: () => `data:image/png;base64,img-${w}x${h}` }),
        toDataURL: () => `data:image/png;base64,img-${w}x${h}`,
      };
    },
    async createThumbnailFromPath(file) {
      const data = await fs.readFile(file);
      const w = data.readUInt32BE(16);
      const h = data.readUInt32BE(20);
      return { isEmpty: () => false, toDataURL: () => `data:image/png;base64,file-${w}x${h}` };
    },
  };
  Module._load = function (id, ...args) {
    if (id === 'electron') return { nativeImage, app: { getPath: () => os.tmpdir() } };
    if (id === './thumbnailDecoder') {
      return {
        thumbnailConcurrency: () => 1,
        decodeThumbnail: async (file, load) => {
          const data = load ? await load() : await fs.readFile(file);
          const w = data.readUInt32BE(16);
          const h = data.readUInt32BE(20);
          return { url: `data:image/png;base64,dec-${w}x${h}`, width: Math.min(360, w), height: Math.min(360, h) };
        },
      };
    }
    if (id === './archiveService') {
      return {
        是压缩包服务错误: err => Boolean(err.code),
        读取压缩包图片列表: async () => [{ virtualPath: '001.png', size: 24 }],
        读取压缩包封面列表: async () => [{ virtualPath: '001.png', size: 24 }],
        读取压缩包单张图片: async () => png(555, 777),
        ...archiveOverrides,
      };
    }
    return original.call(this, id, ...args);
  };
  try {
    const file = require.resolve('../dist-electron/services/thumbnailService');
    delete require.cache[file];
    delete require.cache[require.resolve('../dist-electron/services/pagePreviewService')];
    return require(file);
  } finally {
    Module._load = original;
  }
}

function makeBaseData(overrides = {}) {
  return {
    version: 1,
    library: {
      roots: [{ path: 'D:\\Lib', name: 'Lib', addedAt: 1, lastOpenedAt: 1 }],
      lastActiveRootPath: 'D:\\Lib',
      lastCurrentPath: 'D:\\Lib',
      folderCovers: {},
      ...overrides.library,
    },
    settings: {
      language: 'zh-CN',
      colorTheme: 'mist',
      cardSize: 'medium',
      cardScale: 100,
      detailThumbnailScale: 100,
      pageSize: 50,
      sortMode: 'name-asc',
      sortDirection: 'asc',
      folderFirst: true,
      hideBookshelfItemsInLibrary: true,
      showProgressBar: true,
      showProgressText: true,
      progressTextMode: 'page',
      progressBarThickness: 'normal',
      readerDefaultFitMode: 'fit-window',
      readerPageMode: 'single',
      readerDefaultFlow: 'horizontal',
      readerDefaultPanorama: false,
      readerDefaultImmersive: false,
      doublePageFirstSingle: true,
      doublePageDirection: 'left-to-right',
      smartDetectSpreadPage: true,
      wheelPageTurn: false,
      immersiveAutoHide: false,
      immersiveAutoHideDelay: 3000,
      readerHideFooterControls: false,
      readerHideImmersiveProgress: false,
      readerMemoryCacheSizeMb: 256,
      readerPreloadPages: 2,
      readerImageLoadConcurrency: 2,
      bookSwitchButtonOpacity: 40,
      organizeDrawerOpacity: 90,
      bookshelfNoteHoverDelayMs: 1000,
      recentOpenedLimit: 50,
      tagSearchMode: 'fuzzy',
      confirmBeforeDeleteTags: true,
      confirmBeforeBatchDelete: { favorites: true, bookmarks: true, recent: true },
    },
    readingProgress: {},
    recentOpened: [],
    temporaryOpened: [],
    removedRecentResourceKeys: [],
    favorites: [],
    bookmarks: [],
    resourceMeta: {},
    tagOrder: [],
    bookshelves: [{ id: 'shelf-1', name: 'Default', createdAt: 1, updatedAt: 1, sortIndex: 0 }],
    virtualFolders: [],
    ...overrides,
  };
}

test('folderCovers helpers handle Windows/POSIX paths, direct children, traversal rejection, and subtree signatures', () => {
  assert.equal(normalizeCoverPath('D:\\Comics\\A\\'), 'd:/comics/a');
  assert.equal(normalizeCoverPath('/local/abc/A/'), '/local/abc/A');
  assert.equal(parentCoverPath('D:\\Comics\\A\\D'), 'D:\\Comics\\A');
  assert.equal(parentCoverPath('/local/abc/A/D'), '/local/abc/A');
  assert.equal(parentCoverPath('D:\\'), null);
  assert.equal(parentCoverPath('/'), null);

  assert.equal(isDirectChildPath('D:\\Comics\\A', 'd:/comics/a/D'), true);
  assert.equal(isDirectChildPath('D:\\Comics\\A', 'D:\\Comics\\A\\D\\1'), false);
  assert.equal(isDirectChildPath('D:\\Comics\\A', 'D:\\Comics\\A\\..\\B'), false);
  assert.equal(isDirectChildPath('/local/abc/A', '/local/abc/A/D'), true);
  assert.equal(isDirectChildPath('/local/abc/A', '/local/abc/a/D'), false);
  assert.equal(isSameOrAncestorPath('D:\\Comics\\A', 'd:/comics/a/D/3'), true);
  assert.equal(isSameOrAncestorPath('D:\\Comics\\A', 'D:\\Comics\\AB'), false);

  const covers = normalizeFolderCovers({
    'D:\\Comics\\A': 'D:\\Comics\\A\\D',
    'D:\\Comics\\A\\D': 'D:\\Comics\\A\\D\\3',
    'D:\\Comics\\B': 'D:\\Comics\\B\\C',
    'D:\\Comics\\Bad': 'D:\\Comics\\Other\\X',
  });
  assert.equal(Object.keys(covers).length, 3);
  assert.equal(getFolderCoverTarget(covers, 'd:/comics/a/'), 'D:\\Comics\\A\\D');

  const updated = setFolderCoverEntry(covers, 'd:/comics/a', 'd:/comics/a/E');
  assert.equal(getFolderCoverTarget(updated, 'D:\\Comics\\A'), 'd:/comics/a/E');
  const cleared = setFolderCoverEntry(updated, 'D:\\Comics\\A', null);
  assert.equal(getFolderCoverTarget(cleared, 'D:\\Comics\\A'), undefined);
  assert.throws(() => setFolderCoverEntry(covers, 'D:\\Comics\\A', 'D:\\Comics\\A\\D\\3'));

  const sub = subtreeFolderCovers(covers, 'D:\\Comics\\A');
  assert.deepEqual(Object.keys(sub).sort(), ['D:\\Comics\\A', 'D:\\Comics\\A\\D']);
  const sigA1 = subtreeCoverSignature(covers, 'D:\\Comics\\A');
  const sigB1 = subtreeCoverSignature(covers, 'D:\\Comics\\B');
  const coversChangedD = setFolderCoverEntry(covers, 'D:\\Comics\\A\\D', 'D:\\Comics\\A\\D\\4');
  assert.notEqual(subtreeCoverSignature(coversChangedD, 'D:\\Comics\\A'), sigA1);
  assert.equal(subtreeCoverSignature(coversChangedD, 'D:\\Comics\\B'), sigB1);
});

test('updateResourceRecords remaps folderCovers on rename and prunes on delete', () => {
  const data = makeBaseData({
    library: {
      roots: [{ path: 'D:\\Lib', name: 'Lib', addedAt: 1, lastOpenedAt: 1 }],
      folderCovers: {
        'D:\\Lib\\A': 'D:\\Lib\\A\\D',
        'D:\\Lib\\A\\D': 'D:\\Lib\\A\\D\\3',
        'D:\\Lib\\B': 'D:\\Lib\\B\\X',
      },
    },
  });
  const renamed = updateResourceRecords(data, 'D:\\Lib\\A\\D', 'D:\\Lib\\A\\D_new');
  assert.equal(renamed.library.folderCovers['D:\\Lib\\A'], 'D:\\Lib\\A\\D_new');
  assert.equal(renamed.library.folderCovers['D:\\Lib\\A\\D_new'], 'D:\\Lib\\A\\D_new\\3');
  assert.equal(renamed.library.folderCovers['D:\\Lib\\B'], 'D:\\Lib\\B\\X');

  const deleted = updateResourceRecords(renamed, 'D:\\Lib\\A\\D_new');
  assert.equal(deleted.library.folderCovers['D:\\Lib\\A'], undefined);
  assert.equal(deleted.library.folderCovers['D:\\Lib\\A\\D_new'], undefined);
  assert.equal(deleted.library.folderCovers['D:\\Lib\\B'], 'D:\\Lib\\B\\X');
});

test('dataBackup parses, remaps, and merges library.folderCovers', () => {
  const local = makeBaseData({
    library: {
      roots: [{ path: 'E:\\Local', name: 'Local', addedAt: 1, lastOpenedAt: 1 }],
      folderCovers: { 'E:\\Local\\A': 'E:\\Local\\A\\Old' },
    },
  });
  const backupSrc = makeBaseData({
    library: {
      roots: [{ path: 'D:\\Lib', name: 'Lib', addedAt: 1, lastOpenedAt: 1 }],
      folderCovers: {
        'D:\\Lib\\A': 'D:\\Lib\\A\\D',
        'D:\\Lib\\A\\D': 'D:\\Lib\\A\\D\\3',
      },
    },
  });
  const raw = JSON.stringify(createDataBackup(backupSrc, 'win32', '1.2.24', new Date('2026-01-01T00:00:00Z')));
  const parsed = parseDataBackup(raw);
  const opts = { mappings: [{ from: 'D:\\Lib', to: 'E:\\Local' }], mode: 'merge', prefer: 'imported', includeSettings: false };
  const remapped = remapBackup(parsed, opts, 'win32');
  assert.equal(remapped.library.folderCovers['E:\\Local\\A'], 'E:\\Local\\A\\D');
  assert.equal(remapped.library.folderCovers['E:\\Local\\A\\D'], 'E:\\Local\\A\\D\\3');

  const mergedImported = mergeBackup(local, parsed, opts, 'win32');
  assert.equal(mergedImported.library.folderCovers['E:\\Local\\A'], 'E:\\Local\\A\\D');
  const mergedLocal = mergeBackup(local, parsed, { ...opts, prefer: 'local' }, 'win32');
  assert.equal(mergedLocal.library.folderCovers['E:\\Local\\A'], 'E:\\Local\\A\\Old');
  assert.equal(mergedLocal.library.folderCovers['E:\\Local\\A\\D'], 'E:\\Local\\A\\D\\3');
  const replaced = mergeBackup(local, parsed, { ...opts, mode: 'replace' }, 'win32');
  assert.equal(replaced.library.folderCovers['E:\\Local\\A'], 'E:\\Local\\A\\D');
});

test('thumbnailService resolves explicit, chained, implicit-parent, file targets, preserves counts, falls back, and invalidates cleanly', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'omicomic-fc-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const A = path.join(root, 'A');
  const B = path.join(root, 'B');
  const C = path.join(A, 'C');
  const D = path.join(A, 'D');
  const D1 = path.join(D, '1');
  const D3 = path.join(D, '3');
  const Empty = path.join(A, 'Empty');
  for (const dir of [A, B, C, D, D1, D3, Empty]) await fs.mkdir(dir, { recursive: true });

  await fs.writeFile(path.join(C, '001.png'), png(101, 200));
  await fs.writeFile(path.join(D1, '001.png'), png(202, 200));
  await fs.writeFile(path.join(D3, '001.png'), png(303, 200));
  await fs.writeFile(path.join(B, '001.png'), png(404, 200));
  const looseImg = path.join(A, 'pick.png');
  await fs.writeFile(looseImg, png(505, 200));
  await fs.writeFile(path.join(A, '000.png'), png(123, 200));
  const cbz = path.join(A, 'book.cbz');
  await fs.writeFile(cbz, 'zip');

  const svc = loadThumbnailService();

  // Default A picks 000.png ahead of pick.png and subdirs.
  const defA = await svc.获取缩略图({ path: A, type: 'folder', folderCovers: {} });
  assert.equal(defA.url, 'data:image/png;base64,dec-123x200');
  assert.equal(defA.itemCount, 4); // C, D, Empty + book.cbz
  assert.deepEqual(defA.folderSummary, { folders: 3, books: 1, images: 2, unsupported: 0 });

  // Custom non-folder loose image target overrides default 000.png.
  const pickedA = await svc.获取缩略图({ path: A, type: 'folder', folderCovers: { [A]: looseImg } });
  assert.equal(pickedA.url, 'data:image/png;base64,dec-505x200');
  assert.equal(pickedA.itemCount, 4);
  assert.deepEqual(pickedA.folderSummary, { folders: 3, books: 1, images: 2, unsupported: 0 });
});

test('thumbnailService full chain A->D->3, A(auto)->D->3, file targets, and fallback', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'omicomic-fc2-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const A = path.join(root, 'A');
  const B = path.join(root, 'B');
  const D = path.join(A, 'D');
  const E = path.join(A, 'E');
  const D1 = path.join(D, '1');
  const D3 = path.join(D, '3');
  const Empty = path.join(A, 'Empty');
  for (const dir of [A, B, D, E, D1, D3, Empty]) await fs.mkdir(dir, { recursive: true });

  await fs.writeFile(path.join(D1, '001.png'), png(111, 200));
  await fs.writeFile(path.join(D3, '001.png'), png(333, 200));
  await fs.writeFile(path.join(E, '001.png'), png(444, 200));
  await fs.writeFile(path.join(B, '001.png'), png(999, 200));
  const cbz = path.join(A, 'book.cbz');
  await fs.writeFile(cbz, 'zip');

  const svc = loadThumbnailService();

  // 1. Implicit A (auto) -> D -> 3 chained propagation (D is A's first subdir!)
  const coversD3 = { [D]: D3 };
  const autoA = await svc.获取缩略图({ path: A, type: 'folder', folderCovers: coversD3 });
  assert.equal(autoA.url, 'data:image/png;base64,dec-333x200');
  assert.equal(autoA.itemCount, 4); // D, E, Empty + book.cbz
  assert.equal(autoA.childFolderCount, 3);

  // 2. Explicit A -> D -> 3 chained propagation
  const coversAD3 = { [A]: D, [D]: D3 };
  const expA = await svc.获取缩略图({ path: A, type: 'folder', folderCovers: coversAD3 });
  assert.equal(expA.url, 'data:image/png;base64,dec-333x200');
  assert.equal(expA.itemCount, 4);

  // 3. Changing D -> D1 invalidates D and A cleanly without touching B
  const bFirst = await svc.获取缩略图({ path: B, type: 'folder', folderCovers: coversAD3 });
  assert.equal(bFirst.url, 'data:image/png;base64,dec-999x200');
  svc.invalidateFolderCoverCache(D);
  const coversAD1 = { [A]: D, [D]: D1 };
  const expA2 = await svc.获取缩略图({ path: A, type: 'folder', folderCovers: coversAD1 });
  assert.equal(expA2.url, 'data:image/png;base64,dec-111x200');
  assert.equal(expA2.itemCount, 4);
  const bSecond = await svc.获取缩略图({ path: B, type: 'folder', folderCovers: coversAD1 });
  assert.equal(bSecond.url, 'data:image/png;base64,dec-999x200');

  // 4. Non-folder archive target A -> book.cbz
  const coversCbz = { [A]: cbz };
  const cbzA = await svc.获取缩略图({ path: A, type: 'folder', folderCovers: coversCbz });
  assert.equal(cbzA.url, 'data:image/png;base64,dec-555x777');
  assert.equal(cbzA.itemCount, 4);

  // 5. Missing target falls back cleanly to default scan (D -> 1)
  const coversMissing = { [A]: path.join(A, 'DeletedFolder') };
  const fallbackA = await svc.获取缩略图({ path: A, type: 'folder', folderCovers: coversMissing });
  assert.equal(fallbackA.url, 'data:image/png;base64,dec-111x200');

  // 6. Empty custom target falls back cleanly to default scan (E)
  const coversEmpty = { [A]: Empty };
  const fallbackEmpty = await svc.获取缩略图({ path: A, type: 'folder', folderCovers: coversEmpty });
  assert.equal(fallbackEmpty.url, 'data:image/png;base64,dec-111x200');
});
