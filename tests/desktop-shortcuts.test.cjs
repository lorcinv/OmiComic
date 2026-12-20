const test = require('node:test');
const assert = require('node:assert/strict');
const shortcuts = require('../dist-electron/shared/desktopShortcuts.js');
const backup = require('../dist-electron/shared/dataBackup.js');

test('desktopShortcuts keeps built-in defaults and leaves unassigned actions empty', () => {
  const resolved = shortcuts.resolveDesktopShortcuts(undefined);
  assert.equal(resolved.readerToggleImmersive, 'F');
  assert.equal(resolved.readerPrevBook, 'ArrowUp');
  assert.equal(resolved.readerNextBook, 'ArrowDown');
  assert.equal(resolved.readerFirstPage, 'Home');
  assert.equal(resolved.readerLastPage, 'End');
  assert.equal(resolved.libraryFocusSearch, 'Mod+K');
  assert.equal(resolved.libraryPrevPage, 'PageUp');
  assert.equal(resolved.libraryNextPage, 'PageDown');

  const unassigned = [
    'readerToggleBookmark',
    'readerTogglePanorama',
    'libraryToggleRandom',
    'detailToggleFavorite',
    'detailStartReading',
    'detailOpenPath',
    'detailAddToBookshelf',
  ];
  for (const action of unassigned) {
    assert.equal(resolved[action], '', `${action} should default to empty`);
  }
});

test('desktopShortcuts normalizes, clears, and matches custom combos across platforms', () => {
  assert.equal(shortcuts.normalizeShortcutCombo(' ctrl + shift + p '), 'Mod+Shift+P');
  assert.equal(shortcuts.normalizeShortcutCombo('  '), '');
  assert.equal(shortcuts.normalizeShortcutCombo('unknown+key+bad'), null);

  const normalized = shortcuts.normalizeDesktopShortcuts({
    readerToggleBookmark: 'ctrl+b',
    libraryRefresh: 'f5',
    libraryFocusSearch: '',
    notAnAction: 'Mod+K',
  });
  assert.deepEqual(normalized, {
    readerToggleBookmark: 'Mod+B',
    libraryRefresh: 'F5',
    libraryFocusSearch: '',
  });

  const resolved = shortcuts.resolveDesktopShortcuts(normalized);
  assert.equal(resolved.libraryFocusSearch, '');
  assert.equal(
    shortcuts.matchesShortcut({ key: 'b', code: 'KeyB', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }, resolved.readerToggleBookmark, false),
    true,
  );
  assert.equal(
    shortcuts.matchesShortcut({ key: 'k', code: 'KeyK', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }, resolved.libraryFocusSearch, false),
    false,
  );
});

test('dataBackup preserves normalized desktopShortcuts overrides', () => {
  const exported = backup.createDataBackup({
    version: 1,
    bookshelves: [],
    virtualFolders: [],
    library: { roots: [], lastActiveRootPath: null, lastCurrentPath: null },
    settings: {
      desktopShortcuts: {
        readerToggleBookmark: 'ctrl+b',
        detailAddToBookshelf: 'Shift+S',
        libraryFocusSearch: '',
      },
    },
    readingProgress: {},
    resourceMeta: {},
    favorites: [],
    bookmarks: [],
    tagOrder: [],
    recentOpened: [],
    temporaryOpened: [],
    removedRecentResourceKeys: [],
  }, 'win32', '1.2.24');
  const imported = backup.parseDataBackup(JSON.stringify(exported));
  assert.deepEqual(imported.data.settings.desktopShortcuts, {
    readerToggleBookmark: 'Mod+B',
    detailAddToBookshelf: 'Shift+S',
    libraryFocusSearch: '',
  });
});
