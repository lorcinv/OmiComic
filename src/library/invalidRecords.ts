import type { OmiComicAppData, VirtualFolderItemInput } from '../types';

export type InvalidRecords = { sourcePaths: string[]; resourceKeys: string[]; count: number };
type RecordSources = Pick<OmiComicAppData, 'recentOpened' | 'temporaryOpened' | 'favorites' | 'bookmarks'
  | 'readingProgress' | 'resourceMeta' | 'virtualFolders'>;

const CHECK_CONCURRENCY = 6;

// Explicit refresh only. Check each recorded path once, including books outside the visible list.
export async function findInvalidRecords(data: RecordSources, options?: { signal: AbortSignal; failOnCheckError: boolean }): Promise<InvalidRecords | null> {
  const seen = new Set<string>();
  const paths = new Map<string, VirtualFolderItemInput[]>();
  function add(items: VirtualFolderItemInput[]) {
    for (const item of items) {
      if (!item.resourceKey || !item.sourcePath || seen.has(item.resourceKey)) continue;
      seen.add(item.resourceKey);
      const group = paths.get(item.sourcePath);
      if (group) group.push(item);
      else paths.set(item.sourcePath, [item]);
    }
  }
  add(data.recentOpened);
  add(data.temporaryOpened ?? []);
  add(data.favorites);
  add(data.bookmarks);
  add(Object.values(data.readingProgress));
  add(Object.values(data.resourceMeta));
  for (const folder of data.virtualFolders) add(folder.items);

  const entries = [...paths.entries()];
  const invalid: Array<readonly [string, VirtualFolderItemInput[]] | null> = new Array(entries.length).fill(null);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(CHECK_CONCURRENCY, entries.length) }, async () => {
    while (!options?.signal.aborted) {
      const index = cursor++;
      if (index >= entries.length) return;
      const entry = entries[index];
      const [path, items] = entry;
      const result = await window.omicomic.checkResourcePath({ path, type: items[0].sourceType });
      // Preserve the library's existing classification. Home must not offer cleanup on an API failure.
      if (!result.ok && options?.failOnCheckError) throw new Error(result.error.message);
      if (!result.ok || !result.data.exists || !result.data.readable) invalid[index] = entry;
    }
  });
  await Promise.all(workers);
  if (options?.signal.aborted) return null;

  const sourcePaths: string[] = [], resourceKeys: string[] = [];
  for (const entry of invalid) {
    if (!entry) continue;
    sourcePaths.push(entry[0]);
    for (const item of entry[1]) resourceKeys.push(item.resourceKey);
  }
  return resourceKeys.length ? { sourcePaths, resourceKeys, count: resourceKeys.length } : null;
}
