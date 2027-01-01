const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');

const TEMP_BASE = path.join(__dirname, '..', '.cache', 'local-workspace', 'tmp');

async function makeTempDir(t, prefix) {
  await fs.mkdir(TEMP_BASE, { recursive: true });
  const dir = await fs.mkdtemp(path.join(TEMP_BASE, prefix));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  return dir;
}

function pngHeader(width, height, bytes = 48, animated = false) {
  const ihdrLen = 13;
  const actl = animated ? Buffer.concat([Buffer.from([0, 0, 0, 8]), Buffer.from('acTL'), Buffer.alloc(8), Buffer.alloc(4)]) : Buffer.alloc(0);
  const idat = Buffer.concat([Buffer.from([0, 0, 0, 0]), Buffer.from('IDAT'), Buffer.alloc(4)]);
  const minLen = 8 + 8 + ihdrLen + 4 + actl.length + idat.length;
  const buf = Buffer.alloc(Math.max(bytes, minLen));
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buf, 0);
  buf.writeUInt32BE(ihdrLen, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 2;
  let offset = 33;
  if (animated) {
    actl.copy(buf, offset);
    offset += actl.length;
  }
  idat.copy(buf, offset);
  return buf;
}

function jpegHeader(width, height, bytes = 64) {
  const buf = Buffer.alloc(Math.max(bytes, 32));
  buf[0] = 0xff; buf[1] = 0xd8;
  buf[2] = 0xff; buf[3] = 0xc2; // SOF2 progressive
  buf.writeUInt16BE(17, 4);
  buf[6] = 8;
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[11] = 3;
  return buf;
}

function loadThumbnailService(archiveMock, decoderMock, nativeImageMock) {
  const original = Module._load;
  Module._load = function (id, ...args) {
    if (id === 'electron') return { nativeImage: nativeImageMock, app: { getPath: () => TEMP_BASE } };
    if (id === './thumbnailDecoder') return decoderMock;
    if (id === './archiveService') {
      return {
        是压缩包服务错误: error => Boolean(error && error.code),
        读取压缩包封面列表: archiveMock.list,
        读取压缩包单张图片: archiveMock.read,
      };
    }
    return original.call(this, id, ...args);
  };
  try {
    for (const rel of ['../dist-electron/services/thumbnailService', '../dist-electron/services/pagePreviewService']) {
      delete require.cache[require.resolve(rel)];
    }
    return {
      thumbnailService: require('../dist-electron/services/thumbnailService'),
      pagePreviewService: require('../dist-electron/services/pagePreviewService'),
    };
  } finally {
    Module._load = original;
  }
}

function rasterDimensions(data) {
  if (data.length >= 24 && data[0] === 0x89 && data[1] === 0x50) {
    return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  }
  if (data.length >= 12 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff && data[3] === 0xc2) {
    return { width: data.readUInt16BE(9), height: data.readUInt16BE(7) };
  }
  return null;
}

test('thumbnailService routes >40MP static images to isolated ultraLarge decoder without touching main nativeImage', async t => {
  const dir = await makeTempDir(t, 'ultra-thumb-');
  const file101 = path.join(dir, '101mp.jpg');
  const file400 = path.join(dir, '400mp.png');
  const file401 = path.join(dir, '401mp.png');
  const fileEdge = path.join(dir, 'edge65537.png');
  const fileAnim = path.join(dir, 'anim121mp.png');
  const fileNormal = path.join(dir, 'normal.png');
  await fs.writeFile(file101, jpegHeader(8742, 11656));
  await fs.writeFile(file400, pngHeader(20000, 20000));
  await fs.writeFile(file401, pngHeader(20001, 20000));
  await fs.writeFile(fileEdge, pngHeader(65537, 100));
  await fs.writeFile(fileAnim, pngHeader(11000, 11000, 64, true));
  await fs.writeFile(fileNormal, pngHeader(2000, 3000));

  const calls = [];
  let mainNativeCalls = 0;
  const { thumbnailService } = loadThumbnailService(
    { list: async () => [], read: async () => Buffer.alloc(0) },
    {
      thumbnailConcurrency: () => 2,
      decodeThumbnail: async (file, load, _signal, options) => {
        if (load) await load();
        calls.push({ file: path.basename(file), options });
        return { url: 'data:image/jpeg;base64,OK', width: 540, height: 720 };
      },
    },
    {
      createFromBuffer() {
        mainNativeCalls++;
        throw Error('Main-process nativeImage must not be called');
      },
    },
  );

  // 101.9 MP static -> ultraLarge isolated path
  assert.equal((await thumbnailService.获取缩略图({ path: file101, type: 'image' })).url, 'data:image/jpeg;base64,OK');
  // 400 MP exact boundary static -> ultraLarge isolated path
  assert.equal((await thumbnailService.获取缩略图({ path: file400, type: 'image' })).url, 'data:image/jpeg;base64,OK');
  // > 400 MP, edge > 65536, animated > 100 MP -> rejected cleanly
  assert.equal((await thumbnailService.获取缩略图({ path: file401, type: 'image' })).url, null);
  assert.equal((await thumbnailService.获取缩略图({ path: fileEdge, type: 'image' })).url, null);
  assert.equal((await thumbnailService.获取缩略图({ path: fileAnim, type: 'image' })).url, null);
  // Normal image stays on normal path (no ultraLarge flag)
  assert.equal((await thumbnailService.获取缩略图({ path: fileNormal, type: 'image' })).url, 'data:image/jpeg;base64,OK');

  assert.equal(mainNativeCalls, 0);
  const byFile = Object.fromEntries(calls.map(c => [c.file, c.options]));
  assert.equal(byFile['101mp.jpg'].ultraLarge, true);
  assert.equal(byFile['101mp.jpg'].sourceWidth, 8742);
  assert.equal(byFile['101mp.jpg'].sourceHeight, 11656);
  assert.equal(byFile['400mp.png'].ultraLarge, true);
  assert.equal(byFile['normal.png'].ultraLarge, undefined);
  assert.equal(byFile['401mp.png'], undefined);
  assert.equal(byFile['edge65537.png'], undefined);
  assert.equal(byFile['anim121mp.png'], undefined);
});

test('thumbnailService rejects >256 MiB file and never falls back to main nativeImage when isolated ultraLarge fails', async t => {
  const dir = await makeTempDir(t, 'ultra-fail-');
  const over256 = path.join(dir, 'over256.jpg');
  const failing101 = path.join(dir, 'failing101.jpg');
  await fs.writeFile(over256, jpegHeader(8742, 11656));
  await fs.truncate(over256, 256 * 1024 * 1024 + 1);
  await fs.writeFile(failing101, jpegHeader(8742, 11656));

  let mainNativeCalls = 0;
  const { thumbnailService } = loadThumbnailService(
    { list: async () => [], read: async () => Buffer.alloc(0) },
    {
      thumbnailConcurrency: () => 1,
      decodeThumbnail: async () => { throw Error('Isolated decoder failed'); },
    },
    {
      createFromBuffer() {
        mainNativeCalls++;
        return { isEmpty: () => false, getSize: () => ({ width: 100, height: 100 }), toDataURL: () => 'BAD' };
      },
    },
  );

  assert.equal((await thumbnailService.获取缩略图({ path: over256, type: 'image' })).url, null);
  assert.equal((await thumbnailService.获取缩略图({ path: failing101, type: 'image' })).url, null);
  assert.equal(mainNativeCalls, 0);
});

test('thumbnailService accepts 101.9 MP archive cover and passes 256 MiB limit only when needed', async t => {
  const dir = await makeTempDir(t, 'ultra-archive-');
  const archive = path.join(dir, 'big.cbz');
  await fs.writeFile(archive, 'stub');
  const img101 = jpegHeader(8742, 11656, 128);
  const requestedLimits = [];
  let ultraFlag = false;
  const { thumbnailService } = loadThumbnailService(
    {
      list: async () => [{ virtualPath: '01.jpg', size: img101.length }],
      read: async (_file, _name, limit) => { requestedLimits.push(limit); return img101; },
    },
    {
      thumbnailConcurrency: () => 1,
      decodeThumbnail: async (_file, load, _signal, options) => {
        if (load) await load();
        ultraFlag = options?.ultraLarge === true;
        return { url: 'data:image/jpeg;base64,ARC', width: 540, height: 720 };
      },
    },
    { createFromBuffer() { throw Error('Must not use main nativeImage'); } },
  );

  assert.equal((await thumbnailService.获取缩略图({ path: archive, type: 'archive' })).url, 'data:image/jpeg;base64,ARC');
  assert.equal(ultraFlag, true);
  assert.equal(requestedLimits[0], 64 * 1024 * 1024);

  const archiveOver = path.join(dir, 'over.cbz');
  await fs.writeFile(archiveOver, 'stub');
  const service2 = loadThumbnailService(
    {
      list: async () => [{ virtualPath: '01.jpg', size: 256 * 1024 * 1024 + 1 }],
      read: async () => { throw Error('Must not read >256 MiB cover'); },
    },
    { thumbnailConcurrency: () => 1, decodeThumbnail: async () => { throw Error('Must not decode'); } },
    { createFromBuffer() { throw Error('Must not use main nativeImage'); } },
  ).thumbnailService;
  assert.equal((await service2.获取缩略图({ path: archiveOver, type: 'archive' })).url, null);
});

test('pagePreviewService admits static 101.9MP/400MP archive previews and rejects >400MP, edge>65536, and animated >100MP', async t => {
  const { pagePreviewService } = loadThumbnailService(
    { list: async () => [], read: async () => Buffer.alloc(0) },
    {
      thumbnailConcurrency: () => 2,
      decodeThumbnail: async (_file, load) => {
        if (load) await load();
        return { url: 'data:image/jpeg;base64,PRV', width: 270, height: 360 };
      },
    },
    { createFromBuffer() { throw Error('No main nativeImage'); } },
  );

  // Archive 101.9 MP and 400 MP -> allowed
  const a1 = await pagePreviewService.pagePreview('a1', '01.jpg', rasterDimensions, async () => jpegHeader(8742, 11656));
  const a2 = await pagePreviewService.pagePreview('a2', '02.png', rasterDimensions, async () => pngHeader(20000, 20000));
  assert.equal(a1.url, 'data:image/jpeg;base64,PRV');
  assert.equal(a2.url, 'data:image/jpeg;base64,PRV');

  // Archive > 400 MP, edge > 65536, animated > 100 MP -> rejected
  await assert.rejects(() => pagePreviewService.pagePreview('a3', 'bad1.png', rasterDimensions, async () => pngHeader(20001, 20000)), /PREVIEW_TOO_LARGE/);
  await assert.rejects(() => pagePreviewService.pagePreview('a4', 'bad2.png', rasterDimensions, async () => pngHeader(65537, 100)), /PREVIEW_TOO_LARGE/);
  await assert.rejects(() => pagePreviewService.pagePreview('a5', 'bad3.png', rasterDimensions, async () => pngHeader(11000, 11000, 64, true)), /PREVIEW_TOO_LARGE/);
});

test('thumbnailDecoder serializes ultraLarge requests, classifies folder files, and rejects animated or >400MP inputs', async t => {
  const dir = await makeTempDir(t, 'ultra-dec-');
  const folder101 = path.join(dir, '101.jpg');
  const folder401 = path.join(dir, '401.png');
  const folderAnim = path.join(dir, 'anim121.png');
  await fs.writeFile(folder101, jpegHeader(8742, 11656));
  await fs.writeFile(folder401, pngHeader(20001, 20000));
  await fs.writeFile(folderAnim, pngHeader(11000, 11000, 64, true));

  const original = Module._load;
  const realOs = require('node:os');
  const events = [];
  const workers = [];
  const ipcHandlers = new Map();
  Module._load = function (id, ...args) {
    if (id === 'electron') {
      class FakeBrowserWindow {
        constructor() {
          this.destroyed = false;
          this.handlers = new Map();
          this.webContents = {
            on: () => {},
            send: (_ch, payload) => {
              events.push({ type: 'start', id: payload.id, file: payload.file, ultraLarge: Boolean(payload.ultraLarge), worker: this });
              const delay = payload.ultraLarge ? 40 : 15;
              setTimeout(() => {
                if (this.destroyed) return;
                events.push({ type: 'end', id: payload.id, ultraLarge: Boolean(payload.ultraLarge) });
                ipcHandlers.get('omi:thumbnail-result')?.({ sender: this.webContents }, {
                  id: payload.id,
                  url: 'data:image/jpeg;base64,OK',
                  width: 270,
                  height: 360,
                });
              }, delay);
            },
          };
          workers.push(this);
        }
        static getAllWindows() { return []; }
        loadURL() { return Promise.resolve(); }
        once() {}
        isDestroyed() { return this.destroyed; }
        destroy() { this.destroyed = true; }
      }
      return { BrowserWindow: FakeBrowserWindow, ipcMain: { on: (ch, fn) => ipcHandlers.set(ch, fn) } };
    }
    if (id === './foregroundWork') return { readerBodyBusy: () => false, onReaderIdle: () => {} };
    if (id === 'node:os') return { ...realOs, totalmem: () => 16 * 1024 ** 3 };
    return original.call(this, id, ...args);
  };
  let decoder;
  try {
    delete require.cache[require.resolve('../dist-electron/services/thumbnailDecoder')];
    decoder = require('../dist-electron/services/thumbnailDecoder');
  } finally {
    Module._load = original;
  }

  // Launch an ultraLarge task + normal task + another ultraLarge task concurrently
  const [r1, r2, r3, r4] = await Promise.all([
    decoder.decodeThumbnail('a.jpg', async () => jpegHeader(8742, 11656), undefined, { maxEdge: 720 }),
    decoder.decodeThumbnail('b.png', async () => pngHeader(1000, 1000), undefined, { maxEdge: 720 }),
    decoder.decodeThumbnail('c.png', async () => pngHeader(20000, 20000), undefined, { maxEdge: 720 }),
    decoder.decodeThumbnail(folder101, undefined, undefined, { maxEdge: 720 }),
  ]);
  assert.equal(r1.url, 'data:image/jpeg;base64,OK');
  assert.equal(r2.url, 'data:image/jpeg;base64,OK');
  assert.equal(r3.url, 'data:image/jpeg;base64,OK');
  assert.equal(r4.url, 'data:image/jpeg;base64,OK');

  // Verify folder101 was classified as ultraLarge
  const folderEvent = events.find(e => e.type === 'start' && e.file === folder101);
  assert.equal(folderEvent?.ultraLarge, true);

  // Verify no event overlaps with an active ultraLarge task
  let active = 0;
  let activeUltra = 0;
  for (const e of events) {
    if (e.type === 'start') {
      if (e.ultraLarge) assert.equal(active, 0, 'ultraLarge started while another decode was active');
      assert.equal(activeUltra, 0, 'another decode started while ultraLarge was active');
      active++;
      if (e.ultraLarge) activeUltra++;
    } else {
      active--;
      if (e.ultraLarge) activeUltra--;
    }
  }

  // Reject animated > 100 MP, > 400 MP, and folder violations directly in decodeThumbnail
  await assert.rejects(() => decoder.decodeThumbnail('anim.png', async () => pngHeader(11000, 11000, 64, true)), /PREVIEW_TOO_LARGE/);
  await assert.rejects(() => decoder.decodeThumbnail('bomb.png', async () => pngHeader(20001, 20000)), /PREVIEW_TOO_LARGE/);
  await assert.rejects(() => decoder.decodeThumbnail(folder401), /PREVIEW_TOO_LARGE/);
  await assert.rejects(() => decoder.decodeThumbnail(folderAnim), /PREVIEW_TOO_LARGE/);
});
