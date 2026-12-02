const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const expected = 'd0db4012bb12aafa182aace294431e4ea899d2ba';
const run = (exe, args) => execFileSync(exe, args, { stdio: 'inherit' });
const read = (exe, args) => execFileSync(exe, args, { encoding: 'utf8' }).trim();
const digest = async filename => createHash('sha256').update(await fs.readFile(filename)).digest('hex');

async function main() {
  assert.equal(process.platform, 'darwin');
  run('git', ['fetch', '--depth=1', 'origin', 'refs/tags/v1.2.10']);
  assert.equal(read('git', ['rev-parse', 'FETCH_HEAD^{commit}']), expected);
  run('git', ['checkout', '--detach', expected]);
  assert.equal(read('git', ['rev-parse', 'HEAD']), expected);
  if (process.arch === 'arm64') {
    run('npm', ['run', 'dist:mac']);
    return;
  }
  assert.equal(process.arch, 'x64');
  run(process.execPath, ['node_modules/electron/install.js']);
  run('npm', ['run', 'package:prepare']);
  const builder = 'node_modules/electron-builder/cli.js';
  run(process.execPath, [builder, '--config', 'electron-builder.mac.json', '--mac', 'zip', '--x64', '--publish', 'never']);

  const { downloadArtifact } = require('@electron/get');
  const dist = await downloadArtifact({
    version: require('electron/package.json').version,
    artifactName: 'electron',
    platform: 'darwin',
    arch: 'arm64',
    checksums: require('electron/checksums.json'),
  });
  const cross = path.resolve('.cache/mac-arm64-recovery');
  const output = path.join(cross, 'output');
  const config = path.join(cross, 'electron-builder.json');
  await fs.mkdir(cross, { recursive: true });
  await fs.writeFile(config, JSON.stringify({
    extends: path.resolve('electron-builder.mac.json'),
    electronDist: dist,
    directories: { output },
    mac: { identity: '-' },
  }));
  run(process.execPath, [builder, '--config', config, '--mac', 'zip', '--arm64', '--publish', 'never']);
  const application = path.join(output, 'mac-arm64', 'OmiComic.app');
  const contents = path.join(application, 'Contents');
  run('lipo', ['-verify_arch', 'arm64', path.join(contents, 'MacOS', 'OmiComic')]);
  run('lipo', ['-verify_arch', 'arm64', path.join(contents, 'Resources', '7zip', '7zz')]);
  run('codesign', ['--verify', '--strict', '--deep', application]);
  const zip = 'OmiComic-1.2.10-mac-arm64.zip';
  await fs.copyFile(path.join(output, zip), path.join('release', zip));
  console.log('ARM64_CROSS_BUILD', JSON.stringify({ source: expected, architecture: 'arm64', sha256: await digest(path.join('release', zip)) }));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
