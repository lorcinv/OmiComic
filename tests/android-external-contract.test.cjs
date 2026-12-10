const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { verifySource } = require('../scripts/verify-android-external-open.cjs');
test('Android external-open declarations and handlers ship together', () => verifySource());
test('external opens must reuse the OmiComic task', () => {
  const xml = fs.readFileSync(path.join(__dirname, '../android/AndroidManifest.xml'), 'utf8');
  assert.throws(() => verifySource(xml.replace('android:launchMode="singleTask"', 'android:launchMode="singleTop"')), /must use singleTask/);
  assert.throws(() => verifySource(xml.replace(' android:documentLaunchMode="never"', '')), /must refuse separate document tasks/);
});
test('a launcher-only manifest cannot pass the release gate', () => {
  const xml = fs.readFileSync(path.join(__dirname, '../android/AndroidManifest.xml'), 'utf8');
  assert.throws(() => verifySource(xml.replace(/<intent-filter>[\s\S]*?<\/intent-filter>/g, '')), /Missing Android VIEW/);
});
test('losing the generic file-manager MIME is a release failure', () => {
  const xml = fs.readFileSync(path.join(__dirname, '../android/AndroidManifest.xml'), 'utf8');
  assert.throws(() => verifySource(xml.replaceAll('<data android:mimeType="application/octet-stream"/>', '')), /Missing VIEW MIME/);
});
test('AZW3 requires both intent actions and case-sensitive filename associations', () => {
  const xml = fs.readFileSync(path.join(__dirname, '../android/AndroidManifest.xml'), 'utf8');
  const mime = '<data android:mimeType="application/x-mobi8-ebook"/>';
  assert.throws(() => verifySource(xml.replace(mime, '')), /Missing VIEW MIME: application\/x-mobi8-ebook/);
  assert.throws(() => verifySource(xml.replace(/(android.intent.action.SEND[\s\S]*)<data android:mimeType="application\/x-mobi8-ebook"\/>/, '$1')), /Missing SEND MIME: application\/x-mobi8-ebook/);
  assert.throws(() => verifySource(xml.replace('<data android:pathSuffix=".AZW3"/>', '')), /Missing filename association: AZW3/);
  assert.throws(() => verifySource(xml.replace(' android:pathSuffix=".azw3"', '')), /Missing legacy and suffix associations for \.azw3/);
});
