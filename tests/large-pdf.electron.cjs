// Run against a built Windows client. The fixtures use NTFS sparse files.
const { test } = require('node:test');
const { deflateSync } = require('node:zlib');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { _electron, expect } = require('@playwright/test');
const GiB = 1024 ** 3;

async function makePdf(file, size, xrefStream) {
  await fs.writeFile(file, '');
  execFileSync('fsutil.exe', ['sparse', 'setflag', file], {windowsHide: true});
  const output = await fs.open(file, 'r+');
  let pos = 0;
  const offsets = [0];
  async function write(bytes) {
    const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, 'latin1');
    assert.equal((await output.write(data, 0, data.length, pos)).bytesWritten, data.length);
    pos += data.length;
  }
  async function object(id, body) {
    offsets[id] = pos;
    await write(id + ' 0 obj\n' + body + '\nendobj\n');
  }
  const page = (content) => '<</Type /Page /Parent 2 0 R /MediaBox [0 0 120 140] /Resources <<>> /Contents ' + content + ' 0 R>>';
  const stream = (contents) => '<</Length ' + contents.length + '>>\nstream\n' + contents + '\nendstream';
  try {
    await write('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n');
    await object(1, '<</Type /Catalog /Pages 2 0 R>>');
    await object(2, '<</Type /Pages /Count 2 /Kids [3 0 R 6 0 R]>>');
    await object(3, page(4));
    await object(4, stream('1 0 0 rg 0 0 120 140 re f'));
    offsets[5] = pos;
    // Keep the second page and its cross-reference data near the end of the file.
    const streamLength = size - pos - 512 * 1024;
    await write('5 0 obj\n<</Length ' + streamLength + '>>\nstream\n');
    pos += streamLength;
    await write('\nendstream\nendobj\n');
    await object(6, page(7));
    await object(7, stream('% Pad across multiple read chunks.\n'.repeat(9000) + '0 0 1 rg 0 0 120 140 re f'));
    const xref = pos;
    if (xrefStream) {
      offsets[8] = pos;
      const data = Buffer.alloc(offsets.length * 7);
      data.writeUInt16BE(65535, 5);
      for (let id = 1; id < offsets.length; id++) {
        data[id * 7] = 1;
        data.writeUInt32BE(offsets[id], id * 7 + 1);
      }
      const compressed = deflateSync(data);
      await write('8 0 obj\n<</Type /XRef /Size 9 /Root 1 0 R /W [1 4 2] /Filter /FlateDecode /Length ' + compressed.length + '>>\nstream\n');
      await write(compressed);
      await write('\nendstream\nendobj\n');
    } else {
      await write('xref\n0 8\n0000000000 65535 f \n');
      for (const offset of offsets.slice(1)) await write(String(offset).padStart(10, '0') + ' 00000 n \n');
      await write('trailer\n<</Size 8 /Root 1 0 R>>\n');
    }
    const tail = '\nstartxref\n' + xref + '\n%%EOF\n';
    await write('%' + ' '.repeat(size - pos - tail.length - 1));
    await write(tail);
    assert.equal(pos, size);
    assert.equal((await output.stat()).size, size);
    return {file, secondPageOffset: offsets[6]};
  } finally {
    await output.close();
  }
}


async function verify(fixture, profile, isOverLimit) {
  const executable = process.env.OMICOMIC_PACKAGED_EXE;
  const env = { ...process.env, OMICOMIC_TEST_HEADLESS: '1', OMICOMIC_TEST_PROFILE: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.VITE_DEV_SERVER_URL;
  const app = await _electron.launch({
    executablePath: executable || require('electron'),
    args: [...(executable ? [] : ['.']), fixture.file],
    env,
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    if (isOverLimit) {
      await expect(page.getByText('PDF 文件超过 4 GB 安全上限。', { exact: true })).toBeVisible();
      return;
    }

    assert.ok(fixture.secondPageOffset > 2 * GiB);
    const counter = page.getByRole('textbox', { name: '跳转到页码' });
    for (const [index, expected] of [[0, [255, 0, 0, 255]], [1, [0, 0, 255, 255]]]) {
      await expect(counter).toHaveValue(String(index + 1));
      const frame = page.locator(`.reader-stage [data-reader-page-index="${index}"] canvas`);
      await expect.poll(() => frame.evaluate(canvas => {
        const centerX = Math.floor(canvas.width / 2), centerY = Math.floor(canvas.height / 2);
        return Array.from(canvas.getContext('2d').getImageData(centerX, centerY, 1, 1).data);
      })).toEqual(expected);
      if (!index) await page.getByRole('button', { name: '下一页', exact: true }).click();
    }
  } finally {
    await app.close();
  }
}

test('Windows PDF reader renders pages at offsets above 2 GiB up to the 4 GiB limit',
  { skip: process.platform !== 'win32', timeout: 90000 }, async t => {
    const scratch = path.resolve('.cache');
    await fs.mkdir(scratch, { recursive: true });
    const dir = await fs.mkdtemp(path.join(scratch, 'large-pdf-test-'));
    t.after(async () => {
      assert.equal(path.dirname(dir), scratch);
      assert.ok(path.basename(dir).startsWith('large-pdf-test-'));
      await fs.rm(dir, { recursive: true, force: true });
    });
    for (const [name, size, xrefStream] of [
      ['classic xref at 2 GiB plus 1 MiB', 2 * GiB + 2 ** 20, false],
      ['compressed xref at 3 GiB', 3 * GiB, true],
      ['compressed xref at exactly 4 GiB', 4 * GiB, true],
      ['4 GiB plus one byte is rejected', 4 * GiB + 1, false],
    ]) {
      await t.test(name, async () => {
        const fixture = await makePdf(path.join(dir, size + '.pdf'), size, xrefStream);
        await verify(fixture, path.join(dir, 'profile-' + size), size > 4 * GiB);
      });
    }
  });
