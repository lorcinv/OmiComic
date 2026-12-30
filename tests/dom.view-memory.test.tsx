import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

it('retains positions within the session and ignores old persisted positions on a new launch when disabled', async () => {
  localStorage.setItem('omi-view-memory-v1', JSON.stringify([['list:folder', { index: 30, fraction: .5 }]]));
  localStorage.setItem('omi-view-memory-v2', JSON.stringify({
    version: 2,
    entries: [
      ['list:folder', { index: 40, fraction: .2 }],
      ['directory:desktop:/comics', '/comics/sub'],
      ['scroll:desktop:settings:appearance', { top: 200, left: 0 }],
    ],
  }));
  vi.resetModules();
  let memory = await import('../src/library/viewMemory');
  memory.startViewMemorySession();
  await memory.setViewMemoryPersistence(false, { hydrate: true });
  expect(memory.readViewMemory('list:folder')).toBeUndefined();
  expect(memory.readViewMemory('directory:desktop:/comics')).toBeUndefined();
  memory.saveViewMemory('list:folder', { index: 55, fraction: .25 }, { persist: true });
  memory.saveViewMemory('navigation:mobile:bookshelf', { view: 'virtual-folder', folderId: 's20' }, { persist: true });
  window.dispatchEvent(new Event('omi-app-pause'));
  expect(memory.readViewMemory('list:folder')).toEqual({ index: 55, fraction: .25 });
  expect((await import('../src/library/viewMemory')).readViewMemory('navigation:mobile:bookshelf')).toEqual({ view: 'virtual-folder', folderId: 's20' });
  // Disabled mode must not overwrite or write persisted storage.
  expect(JSON.parse(localStorage.getItem('omi-view-memory-v2') ?? '{}').entries[0]).toEqual(['list:folder', { index: 40, fraction: .2 }]);
  vi.resetModules();
  memory = await import('../src/library/viewMemory');
  memory.startViewMemorySession();
  await memory.setViewMemoryPersistence(false, { hydrate: true });
  expect(memory.readViewMemory('list:folder')).toBeUndefined();
  expect(memory.readViewMemory('navigation:mobile:bookshelf')).toBeUndefined();
});

it('persists only allowlisted primary view entries when enabled and never persists scroll panels', async () => {
  vi.useFakeTimers();
  vi.resetModules();
  let memory = await import('../src/library/viewMemory');
  memory.startViewMemorySession();
  await memory.setViewMemoryPersistence(true, { hydrate: true });

  memory.saveViewMemory('list:primary', { index: 12, fraction: .4, id: 'a.png' }, { persist: true });
  memory.saveViewMemory('list:search', { index: 9, fraction: .1 }, { persist: false });
  memory.saveViewMemory('scroll:desktop:settings:appearance', { top: 180, left: 0 }, { persist: true });
  memory.saveViewMemory('directory:desktop:/comics', '/comics/part1', { persist: true });
  memory.saveViewMemory('navigation:desktop:bookshelf', { view: 'virtual-folder', bookshelfId: 'c1', folderId: 's5' }, { persist: true });
  vi.advanceTimersByTime(200);
  await memory.flushViewMemory();

  const stored = JSON.parse(localStorage.getItem('omi-view-memory-v2') ?? '{}');
  expect(stored.version).toBe(2);
  expect(stored.entries).toEqual([
    ['list:primary', { index: 12, fraction: .4, id: 'a.png' }],
    ['directory:desktop:/comics', '/comics/part1'],
    ['navigation:desktop:bookshelf', { view: 'virtual-folder', bookshelfId: 'c1', folderId: 's5' }],
  ]);

  vi.resetModules();
  memory = await import('../src/library/viewMemory');
  memory.startViewMemorySession();
  await memory.setViewMemoryPersistence(true, { hydrate: true });
  expect(memory.readViewMemory('list:primary')).toEqual({ index: 12, fraction: .4, id: 'a.png' });
  expect(memory.readViewMemory('directory:desktop:/comics')).toBe('/comics/part1');
  expect(memory.readViewMemory('navigation:desktop:bookshelf')).toEqual({ view: 'virtual-folder', bookshelfId: 'c1', folderId: 's5' });
  expect(memory.readViewMemory('list:search')).toBeUndefined();
  expect(memory.readViewMemory('scroll:desktop:settings:appearance')).toBeUndefined();
});

it('flushes current session primary entries immediately when switched on, and clears native/local records when switched off', async () => {
  vi.resetModules();
  let savedPayload: unknown = null;
  let cleared = 0;
  const native = vi.fn(async (method: string, args?: unknown) => {
    if (method === 'loadViewMemory') return savedPayload;
    if (method === 'saveViewMemory') { savedPayload = args; return null; }
    if (method === 'clearViewMemory') { cleared += 1; savedPayload = null; return null; }
    return null;
  });

  let memory = await import('../src/library/viewMemory');
  memory.startViewMemorySession();
  memory.bindNativeViewMemory(native);
  await memory.setViewMemoryPersistence(false, { hydrate: true });
  memory.saveViewMemory('list:recent', { index: 8, fraction: .5 }, { persist: true });
  memory.saveViewMemory('scroll:mobile:detail:1', { top: 300, left: 0 });
  expect(savedPayload).toBeNull();

  await memory.setViewMemoryPersistence(true);
  expect(native).toHaveBeenCalledWith('saveViewMemory', {
    version: 2,
    entries: [['list:recent', { index: 8, fraction: .5 }]],
  });

  // Simulate Android losing browser localStorage while native file survives.
  localStorage.clear();
  vi.resetModules();
  memory = await import('../src/library/viewMemory');
  memory.startViewMemorySession();
  memory.bindNativeViewMemory(native);
  await memory.setViewMemoryPersistence(true, { hydrate: true });
  expect(memory.readViewMemory('list:recent')).toEqual({ index: 8, fraction: .5 });

  localStorage.setItem('omi-view-memory-v1', JSON.stringify([['list:legacy', { index: 1, fraction: 0 }]]));
  await memory.setViewMemoryPersistence(false, { clearPersisted: true });
  expect(cleared).toBe(1);
  expect(savedPayload).toBeNull();
  expect(localStorage.getItem('omi-view-memory-v2')).toBeNull();
  expect(localStorage.getItem('omi-view-memory-v1')).toBeNull();
});

it('rejects malformed, traversal, oversized, and polluted persisted entries on hydrate', async () => {
  localStorage.setItem('omi-view-memory-v2', JSON.stringify({
    version: 2,
    entries: [
      ['directory:desktop:/comics', '/comics/../secret'],
      ['directory:desktop:/comics-nul', '/comics/a\0b'],
      ['directory:desktop:/comics-ok', '/comics/sub'],
      ['list:bad-negative', { index: -1, fraction: 0.2 }],
      ['list:bad-extra', { index: 4.9, fraction: 2.5, id: 'ok.png', __proto__: { polluted: true }, extra: 'drop' }],
      ['list:bad-id', { index: 1, fraction: 0.1, id: 'x'.repeat(2049) }],
      ['navigation:desktop:bad-view', { view: 'settings', bookshelfId: null, folderId: null }],
      ['navigation:desktop:bad-nav-id', { view: 'virtual-folder', bookshelfId: 'c1', folderId: 'f'.repeat(257) }],
      ['navigation:desktop:ok', { view: 'virtual-folder', bookshelfId: 'c1', folderId: 'f1', injected: 1 }],
      ['scroll:desktop:settings:appearance', { top: 99, left: 0 }],
    ],
  }));

  vi.resetModules();
  let memory = await import('../src/library/viewMemory');
  memory.startViewMemorySession();
  await memory.setViewMemoryPersistence(true, { hydrate: true });

  expect(memory.readViewMemory('directory:desktop:/comics')).toBeUndefined();
  expect(memory.readViewMemory('directory:desktop:/comics-nul')).toBeUndefined();
  expect(memory.readViewMemory('directory:desktop:/comics-ok')).toBe('/comics/sub');
  expect(memory.readViewMemory('list:bad-negative')).toBeUndefined();
  expect(memory.readViewMemory('list:bad-id')).toBeUndefined();
  const cleanList = memory.readViewMemory<Record<string, unknown>>('list:bad-extra');
  expect(cleanList).toEqual({ index: 4, fraction: 1, id: 'ok.png' });
  expect('extra' in cleanList!).toBe(false);
  expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  expect(memory.readViewMemory('navigation:desktop:bad-view')).toBeUndefined();
  expect(memory.readViewMemory('navigation:desktop:bad-nav-id')).toBeUndefined();
  expect(memory.readViewMemory('navigation:desktop:ok')).toEqual({ view: 'virtual-folder', bookshelfId: 'c1', folderId: 'f1' });
  expect(memory.readViewMemory('scroll:desktop:settings:appearance')).toBeUndefined();

  // Wrong version and corrupt JSON must be ignored without throwing.
  localStorage.setItem('omi-view-memory-v2', JSON.stringify({ version: 1, entries: [['directory:desktop:/comics', '/comics/old']] }));
  vi.resetModules();
  memory = await import('../src/library/viewMemory');
  memory.startViewMemorySession();
  await memory.setViewMemoryPersistence(true, { hydrate: true });
  expect(memory.readViewMemory('directory:desktop:/comics')).toBeUndefined();

  localStorage.setItem('omi-view-memory-v2', '{corrupt-json');
  vi.resetModules();
  memory = await import('../src/library/viewMemory');
  memory.startViewMemorySession();
  await memory.setViewMemoryPersistence(true, { hydrate: true });
  expect(memory.readViewMemory('directory:desktop:/comics')).toBeUndefined();
});
