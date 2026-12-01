const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { MobiBinarySource } = require('../dist-electron/services/mobiBinarySource');
const { scanDirectory } = require('../dist-electron/services/directoryService');
const { scanLibraryCatalog } = require('../dist-electron/services/libraryCatalog');
const { 识别外部资源 } = require('../dist-electron/services/externalPaths');

function metadata(version, resourceStart, tags) {
  const length = version === 8 ? 264 : 232;
  const exth = 16 + length;
  const record = Buffer.alloc(exth + 12 + tags.length * 12);
  record.write('MOBI', 16);
  record.writeUInt32BE(length, 20);
  record.writeUInt32BE(version, 36);
  record.writeUInt32BE(resourceStart, 108);
  record.write('EXTH', exth);
  record.writeUInt32BE(12 + tags.length * 12, exth + 4);
  record.writeUInt32BE(tags.length, exth + 8);
  tags.forEach(([type, value], index) => {
    const at = exth + 12 + index * 12;
    record.writeUInt32BE(type, at);
    record.writeUInt32BE(12, at + 4);
    record.writeUInt32BE(value, at + 8);
  });
  return record;
}

function book(records) {
  const header = Buffer.alloc(78 + records.length * 8 + 2);
  header.write('BOOKMOBI', 60);
  header.writeUInt16BE(records.length, 76);
  let offset = header.length;
  records.forEach((record, index) => {
    header.writeUInt32BE(offset, 78 + index * 8);
    offset += record.length;
  });
  return Buffer.concat([header, ...records]);
}

async function coverRecords(file) {
  const source = await MobiBinarySource.open(file);
  try {
    const records = [];
    for await (const record of source.coverCandidates()) records.push(record);
    return records;
  } finally {
    await source.close();
  }
}

test('MOBI uses cover offset zero and tries the thumbnail when a cover is out of bounds', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'omi-mobi-covers-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'Book.mobi');
  const text = Buffer.from('Chapter'), cover = Buffer.from('Cover'), thumbnail = Buffer.from('Thumbnail');
  await fs.writeFile(file, book([metadata(6, 2, [[201, 0], [202, 1]]), text, cover, thumbnail]));
  assert.deepEqual(await coverRecords(file), [cover, thumbnail]);

  await fs.writeFile(file, book([metadata(6, 2, [[201, 99], [202, 1]]), text, cover, thumbnail]));
  assert.deepEqual(await coverRecords(file), [thumbnail]);

  const damaged = book([metadata(6, 2, [[201, 0]]), text, cover]);
  damaged.writeUInt32BE(damaged.readUInt32BE(86), 94);
  await fs.writeFile(file, damaged);
  assert.deepEqual(await coverRecords(file), []);
});

test('KF8 metadata supplies a hybrid cover and AZW3 is recognized by desktop entry points', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'omi-kf8-covers-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'Kindle.AZW3');
  const cover = Buffer.from('KF8 cover');
  const kf8 = metadata(8, 2, [[201, 0]]);
  await fs.writeFile(file, book([
    metadata(6, 5, [[121, 3]]), Buffer.from('Legacy chapter'), Buffer.from('BOUNDARY'),
    kf8, Buffer.from('KF8 chapter'), cover,
  ]));
  assert.deepEqual(await coverRecords(file), [cover]);
  assert.deepEqual((await scanDirectory(root, { authorizedRoot: root })).map(item => item.type), ['mobi']);
  assert.deepEqual((await scanLibraryCatalog(root, root)).items.map(item => item.type), ['mobi']);
  assert.equal((await 识别外部资源(file)).type, 'mobi');

  await fs.writeFile(file, book([kf8, Buffer.from('KF8 chapter'), cover]));
  assert.deepEqual(await coverRecords(file), [cover]);
});
