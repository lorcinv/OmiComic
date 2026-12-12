const { test } = require('node:test');
const assert = require('node:assert/strict');
const { compareWindowsNatural } = require('../dist-electron/shared/windowsNaturalSort.js');
const { createComicPagePathComparator } = require('../dist-electron/shared/comicPageSort.js');

test('matches Windows Explorer default script order: symbols < digits < Latin < Kana < Hangul < Hanzi (Pinyin)', () => {
  const expected = [
    '(a)',
    '001',
    '01',
    '1',
    '2',
    '10',
    'a',
    'abc',
    'abあ',
    'b',
    'あ',
    'ヤ',
    'ン',
    '가',
    '啊',
    '波',
    '测',
    '夏のヤリなおし1 -田舎と離れと美人姉妹- [中国翻訳].zip',
    '夏のヤリなおし2 -田舎と離れと美人姉妹- [中国翻訳].zip',
    '夏のヤリなおし6 -夏と田舎と幼馴染の妹- [中国翻訳].zip',
    '夏の息ヌキ 6.5【水蓮編】-夏と田舎と幼馴染の姉 [中国翻訳].zip',
    '中文',
  ];
  const shuffled = [...expected].reverse();
  shuffled.sort(compareWindowsNatural);
  assert.deepEqual(shuffled, expected);
  // Strict anti-symmetry and transitivity check across all pairs.
  for (let i = 0; i < expected.length; i++) {
    assert.equal(compareWindowsNatural(expected[i], expected[i]), 0);
    for (let j = i + 1; j < expected.length; j++) {
      assert.ok(compareWindowsNatural(expected[i], expected[j]) < 0, `${expected[i]} should precede ${expected[j]}`);
      assert.ok(compareWindowsNatural(expected[j], expected[i]) > 0, `${expected[j]} should follow ${expected[i]}`);
    }
  }
});

test('nested chapter archives with different Kana vs Hanzi titles follow Windows default order', () => {
  const chapters = [
    '夏の息ヌキ 6.5【水蓮編】-夏と田舎と幼馴染の姉 [中国翻訳].zip',
    '夏のヤリなおし6 -夏と田舎と幼馴染の妹- [中国翻訳] [不咕鸟汉化组].zip',
    '夏のヤリなおし2 -田舎と離れと美人姉妹- [中国翻訳] [鬼畜王汉化组] [DL版] [2151966].zip',
    '夏のヤリなおし1 -田舎と離れと美人姉妹- [中国翻訳] [鬼畜王汉化组] [2151965].zip',
  ];
  const paths = chapters.map(ch => `${ch}/p0001.png`);
  const sorted = [...paths].sort(createComicPagePathComparator(paths)).map(p => p.split('/')[0]);
  assert.deepEqual(sorted, [
    '夏のヤリなおし1 -田舎と離れと美人姉妹- [中国翻訳] [鬼畜王汉化组] [2151965].zip',
    '夏のヤリなおし2 -田舎と離れと美人姉妹- [中国翻訳] [鬼畜王汉化组] [DL版] [2151966].zip',
    '夏のヤリなおし6 -夏と田舎と幼馴染の妹- [中国翻訳] [不咕鸟汉化组].zip',
    '夏の息ヌキ 6.5【水蓮編】-夏と田舎と幼馴染の姉 [中国翻訳].zip',
  ]);
});

test('Explorer punctuation, empty names, case, padding ties before suffixes, and decimal chapters', () => {
  const names = ["", "'", "-", " ", "!", "(", ")", ".", "[", "]", "_", "+", "00", "0", "001", "01b", "1", "1.2", "1.5", "1.9", "2", "005.jpg", "005_.jpg", "005-scan.jpg", "10", "a2", "A10", "b", "あ", "ヤ", "ン", "가", "啊", "波", "测", "夏のヤリなおし1", "夏のヤリなおし2", "夏のヤリなおし3", "夏のヤリなおし4", "夏のヤリなおし5", "夏のヤリなおし6", "夏の息ヌキ 6.5", "中文"];
  assert.deepEqual([...names].reverse().sort(compareWindowsNatural), names);
  for (const [i,a] of names.entries()) for (const [j,b] of names.entries()) {
    assert.equal(Math.sign(compareWindowsNatural(a,b)), Math.sign(i-j), a+' vs '+b);
  }
  assert.equal(compareWindowsNatural('ABC2','abc2'), 0);
  assert.ok(compareWindowsNatural('９','10') < 0);
  assert.ok(compareWindowsNatural('99999999999999999999','100000000000000000000') < 0);
  const paths = ['a2/1.jpg','A10/1.jpg'];
  assert.deepEqual([...paths].reverse().sort(createComicPagePathComparator(paths)), paths);
});
