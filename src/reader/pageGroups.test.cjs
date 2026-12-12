const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, 'pageGroups.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const api = {}; vm.runInNewContext(code.outputText, { exports: api });
const { groupIndices, nextGroup, previousGroup, normalizeGroup } = api;
const settings = anchor => ({ readerPageMode: 'double', smartDetectSpreadPage: true, pairingAnchor: anchor });
const indices = (...args) => Array.from(groupIndices(...args));

test('rail reuses only the live logical group, with the same pairing on either side of every anchor', () => {
 const spread = i => i === 2 || i === 7;
 for(const mode of ['single','double']) for(const first of [false,true]) for(const anchor of [0,3,9]){
  const config={...settings(anchor), readerPageMode:mode,doublePageFirstSingle:first,canPair:(a,b)=>a!==5&&b!==5};
  for(let i=0;i<11;i++){
   const current=groupIndices(i,11,config,spread);
   for(const display of current){
    const result=api.progressGroup(display,current,false,11,config,()=>assert.fail('recomputed a live spread'));
    assert.equal(result,current);
    assert.deepEqual([...result].reverse(),indices(normalizeGroup(display,11,config,spread),11,config,spread).reverse());
   }
   for(const target of [0,i,10]){
    const independent=api.progressGroup(target,current,true,11,config,spread);
    assert.notEqual(independent,current);
    assert.deepEqual([...independent],indices(normalizeGroup(target,11,config,spread),11,config,spread));
    assert.deepEqual([...api.progressGroup(target,current,false,11,config,spread)],[...independent]);
   }
  }
 }
});

test('viewport-rejected pairs keep complete reversible navigation from every entry page', () => {
  for (let anchor = 0; anchor < 10; anchor++) {
    const config = { ...settings(anchor), canPair: (a, b) => ![2, 5, 8].includes(a) && ![2, 5, 8].includes(b) };
    const groups = new Map();
    for (let page = 0; page < 10; page++) {
      const start = normalizeGroup(page, 10, config), group = indices(page, 10, config);
      assert.ok(group.includes(page));
      if (group.length === 2) assert.ok(config.canPair(...group));
      groups.set(start, group);
    }
    assert.deepEqual([...groups.values()].flat(), Array.from({ length: 10 }, (_, i) => i));
    const starts = [...groups.keys()];
    for (let i = 1; i < starts.length; i++) {
      assert.equal(nextGroup(starts[i - 1], 10, config), starts[i]);
      assert.equal(previousGroup(starts[i], 10, config), starts[i - 1]);
    }
  }
});

test('double-page starts with 1+2 and reaches complete final pairs for even and odd books', () => {
  for (const count of [1, 2, 7, 8, 79, 80]) {
    const seen = []; let at = 0;
    for (let turn = 0; turn < count; turn++) {
      const group = indices(at, count, settings(0)); seen.push(...group);
      if (group.includes(count - 1)) break;
      const next = nextGroup(at, count, settings(0), () => false);
      assert.equal(previousGroup(next, count, settings(0), () => false), at); at = next;
    }
    assert.deepEqual(seen, Array.from({ length: count }, (_, i) => i));
    assert.ok(indices(count - 1, count, settings(0)).includes(count - 1));
  }
});

test('entering at page 6 pairs 6+7, then 8+9, and walks backward without duplicate or skipped pages', () => {
  const config = settings(5);
  assert.deepEqual(indices(5, 10, config), [5, 6]);
  assert.deepEqual(indices(nextGroup(5, 10, config, () => false), 10, config), [7, 8]);
  assert.deepEqual(indices(9, 10, config), [9]);
  assert.deepEqual(indices(previousGroup(5, 10, config, () => false), 10, config), [3, 4]);
  assert.deepEqual(indices(0, 10, config), [0]);
  assert.deepEqual(indices(1, 10, config), [1, 2]);
});

test('single cover stays separate when opening at the start or resuming from a later anchor', () => {
  const fromCover = { ...settings(0), doublePageFirstSingle: true };
  assert.deepEqual(indices(0, 8, fromCover), [0]);
  assert.deepEqual(indices(nextGroup(0, 8, fromCover, () => false), 8, fromCover), [1, 2]);
  assert.equal(previousGroup(2, 8, fromCover, () => false), 0);
  for (let anchor = 1; anchor < 8; anchor++) {
    const resumed = { ...fromCover, pairingAnchor: anchor };
    assert.deepEqual(indices(0, 8, resumed), [0]);
    assert.equal(normalizeGroup(anchor, 8, resumed), anchor);
  }
});

test('spread boundaries stay single on either side of an arbitrary entry page', () => {
  for (let anchor = 0; anchor < 10; anchor++) {
    const config = settings(anchor), spread = i => i === 1 || i === 4 || i === 8;
    const groups = new Map();
    for (let page = 0; page < 10; page++) {
      const start = normalizeGroup(page, 10, config, spread);
      const group = indices(page, 10, config, spread);
      assert.ok(group.includes(page));
      if (group.some(spread)) assert.equal(group.length, 1);
      groups.set(start, group);
    }
    assert.deepEqual([...groups.values()].flat(), Array.from({ length: 10 }, (_, i) => i));
    assert.equal(normalizeGroup(anchor, 10, config, spread), anchor);
  }
});
