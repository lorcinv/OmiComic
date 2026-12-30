import type { NativeCall } from '../android/bridge';

// Browsing positions always live in memory for the current app session.
// Disk persistence is opt-in (AppSettings.rememberBrowsePosition) and limited
// to the primary navigation views (list:, directory:, navigation:). Panel
// scroll positions (scroll:*) are intentionally never persisted.
const legacyStorageKey = 'omi-view-memory-v1';
const storageKey = 'omi-view-memory-v2';
const storageVersion = 2;
const limit = 512;
const maxKeyLength = 2048;
const maxIdLength = 2048;
const maxPathLength = 4096;
const maxNavIdLength = 256;
const pathTraversalPattern = /(?:^|[\\/])\.\.(?:$|[\\/])/;
const persistablePrefixes = ['list:', 'directory:', 'navigation:'] as const;

const records = new Map<string, unknown>();
const persistableKeys = new Set<string>();
let persistenceEnabled = false;
let hydrated = false;
let pending: ReturnType<typeof setTimeout> | undefined;
let nativeStorage: NativeCall | undefined;

function isPersistableKey(key: string): boolean {
  return key.length > 0 && key.length <= maxKeyLength && persistablePrefixes.some(prefix => key.startsWith(prefix));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function sanitizePersistedValue(key: string, value: unknown): unknown | undefined {
  if (!isPersistableKey(key)) return undefined;
  if (key.startsWith('list:')) {
    if (!isPlainObject(value)) return undefined;
    if (typeof value.index !== 'number' || !Number.isFinite(value.index) || value.index < 0) return undefined;
    if (typeof value.fraction !== 'number' || !Number.isFinite(value.fraction)) return undefined;
    const clean: { index: number; fraction: number; id?: string } = {
      index: Math.floor(value.index),
      fraction: Math.max(0, Math.min(1, value.fraction)),
    };
    if (value.id !== undefined) {
      if (typeof value.id !== 'string' || value.id.length > maxIdLength) return undefined;
      clean.id = value.id;
    }
    return clean;
  }
  if (key.startsWith('directory:')) {
    if (typeof value !== 'string' || value.length === 0 || value.length > maxPathLength) return undefined;
    if (value.includes('\0') || pathTraversalPattern.test(value)) return undefined;
    return value;
  }
  if (key.startsWith('navigation:')) {
    if (!isPlainObject(value)) return undefined;
    if (value.view !== 'bookshelf' && value.view !== 'virtual-folder') return undefined;
    const bookshelfId = value.bookshelfId;
    const folderId = value.folderId;
    if (bookshelfId !== null && (typeof bookshelfId !== 'string' || bookshelfId.length > maxNavIdLength)) return undefined;
    if (folderId !== null && (typeof folderId !== 'string' || folderId.length > maxNavIdLength)) return undefined;
    return { view: value.view, bookshelfId, folderId };
  }
  return undefined;
}

function clearPendingFlush(): void {
  if (pending !== undefined) {
    clearTimeout(pending);
    pending = undefined;
  }
}

function setRecord(key: string, value: unknown, persist: boolean): void {
  records.delete(key);
  records.set(key, value);
  if (persist && isPersistableKey(key)) persistableKeys.add(key);
  else persistableKeys.delete(key);
  if (records.size > limit) {
    const oldest = records.keys().next().value;
    if (oldest !== undefined) {
      records.delete(oldest);
      persistableKeys.delete(oldest);
    }
  }
}

function parsePersistedEntries(raw: unknown): Array<[string, unknown]> | null {
  if (!isPlainObject(raw)) return null;
  if (raw.version !== storageVersion || !Array.isArray(raw.entries)) return null;
  const entries: Array<[string, unknown]> = [];
  for (const entry of raw.entries.slice(-limit)) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue;
    const cleanValue = sanitizePersistedValue(entry[0], entry[1]);
    if (cleanValue !== undefined) entries.push([entry[0], cleanValue]);
  }
  return entries;
}

function readLocalPersistedEntries(): Array<[string, unknown]> | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    return parsePersistedEntries(JSON.parse(raw));
  } catch {
    return null;
  }
}

function clearLocalPersistedEntries(): void {
  try {
    localStorage.removeItem(storageKey);
    localStorage.removeItem(legacyStorageKey);
  } catch { /* Ignore unavailable browser storage. */ }
}

export function startViewMemorySession(): void {
  clearPendingFlush();
  records.clear();
  persistableKeys.clear();
  persistenceEnabled = false;
  hydrated = false;
}

export function bindNativeViewMemory(native: NativeCall | undefined): void {
  nativeStorage = native;
}

export function isViewMemoryPersistenceEnabled(): boolean {
  return persistenceEnabled;
}

export async function setViewMemoryPersistence(
  enabled: boolean,
  options?: { hydrate?: boolean; clearPersisted?: boolean },
): Promise<void> {
  if (!enabled) {
    persistenceEnabled = false;
    clearPendingFlush();
    if (options?.hydrate) hydrated = true;
    if (options?.clearPersisted) {
      clearLocalPersistedEntries();
      if (nativeStorage) await nativeStorage('clearViewMemory').catch(() => undefined);
    }
    return;
  }

  persistenceEnabled = true;
  if (options?.hydrate) {
    if (hydrated) return;
    hydrated = true;
    let loaded: Array<[string, unknown]> | null = null;
    let fromNative = false;
    if (nativeStorage) {
      try {
        const saved = await nativeStorage<unknown>('loadViewMemory');
        loaded = parsePersistedEntries(saved);
        fromNative = loaded !== null;
      } catch {
        loaded = null;
      }
    }
    if (!loaded) loaded = readLocalPersistedEntries();
    if (loaded) {
      for (const [key, value] of loaded) {
        if (!records.has(key)) setRecord(key, value, true);
      }
      if (nativeStorage && !fromNative) await flushViewMemory();
    }
    return;
  }

  await flushViewMemory();
}

export function readViewMemory<T>(key: string): T | undefined {
  return records.get(key) as T | undefined;
}

export function flushViewMemory(): Promise<void> {
  clearPendingFlush();
  if (!persistenceEnabled) return Promise.resolve();
  const entries = [...records.entries()].filter(([key]) => persistableKeys.has(key) && isPersistableKey(key));
  const payload = { version: storageVersion, entries };
  try {
    localStorage.setItem(storageKey, JSON.stringify(payload));
  } catch { /* Navigation still works if browser storage is unavailable. */ }
  return nativeStorage
    ? nativeStorage('saveViewMemory', payload).then(() => undefined).catch(() => undefined)
    : Promise.resolve();
}

export function saveViewMemory(
  key: string,
  value: unknown,
  options?: { persist?: boolean; immediate?: boolean },
): void {
  const persist = options?.persist === true && isPersistableKey(key);
  setRecord(key, value, persist);
  if (!persistenceEnabled || !persist) return;
  if (options?.immediate || key.startsWith('navigation:') || key.startsWith('directory:')) {
    void flushViewMemory();
  } else {
    pending ??= setTimeout(() => { void flushViewMemory(); }, 180);
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { void flushViewMemory(); });
  window.addEventListener('beforeunload', () => { void flushViewMemory(); });
  window.addEventListener('omi-app-pause', () => { void flushViewMemory(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) void flushViewMemory(); });
}
