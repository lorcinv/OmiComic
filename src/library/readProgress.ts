import type { ReadingProgress, 文件条目 } from '../types';

export const READ_COMPLETE_THRESHOLDS = [80, 85, 90, 95, 100] as const;
export type ReadCompleteThreshold = (typeof READ_COMPLETE_THRESHOLDS)[number];
export type ReadStatusFilter = 'all' | 'read' | 'unread';

export interface FolderReadingStats {
  totalBooks: number;
  readBooks: number;
  averageProgress: number;
  hasDescendantBooks: boolean;
}

const READABLE_FILE_TYPES = new Set(['archive', 'pdf', 'epub', 'mobi']);

function normalizePathForMatch(value: string): string {
  const unified = /^[a-z]:/i.test(value) || value.startsWith('\\\\')
    ? value.replace(/\\/g, '/').toLowerCase()
    : value;
  const trimmed = unified.replace(/\/+$/, '');
  return trimmed || (unified.startsWith('/') ? '/' : '');
}

export function normalizeReadCompleteThreshold(value: unknown): ReadCompleteThreshold {
  const num = Number(value);
  return READ_COMPLETE_THRESHOLDS.includes(num as ReadCompleteThreshold)
    ? (num as ReadCompleteThreshold)
    : 100;
}

export function readingProgressPercent(progress: ReadingProgress | null | undefined): number {
  if (!progress) return 0;
  if (progress.completed) return 100;
  if (!progress.hasStartedReading && progress.currentPageIndex <= 0) return 0;
  if (Number.isFinite(progress.percent)) {
    return Math.max(0, Math.min(100, progress.percent));
  }
  const totalPages = Math.max(1, progress.totalPages);
  return Math.max(0, Math.min(100, Math.round(((progress.currentPageIndex + 1) / totalPages) * 100)));
}

export function isComicRead(progress: ReadingProgress | null | undefined, threshold: unknown = 100): boolean {
  if (!progress) return false;
  if (progress.completed) return true;
  return readingProgressPercent(progress) >= normalizeReadCompleteThreshold(threshold);
}

/** Aggregates nested readable comics into each immediate visible folder under currentDirPath. */
export function buildFolderReadingStats(
  currentDirPath: string,
  visibleFolders: 文件条目[],
  catalogItems: 文件条目[],
  readingProgress: Record<string, ReadingProgress>,
  threshold: unknown = 100,
): Map<string, FolderReadingStats> {
  const result = new Map<string, FolderReadingStats>();
  if (!visibleFolders.length) return result;

  const normalizedThreshold = normalizeReadCompleteThreshold(threshold);
  const baseNorm = normalizePathForMatch(currentDirPath);
  const basePrefix = baseNorm.endsWith('/') ? baseNorm : `${baseNorm}/`;

  type Bucket = {
    folder: 文件条目;
    normPath: string;
    hasDescendantBooks: boolean;
    selfImageFolder: boolean;
    descendantTotal: number;
    descendantRead: number;
    descendantProgressSum: number;
  };

  const folderMap = new Map<string, Bucket>();
  const buckets: Bucket[] = [];
  for (const folder of visibleFolders) {
    if (folder.type !== 'folder') continue;
    const normPath = normalizePathForMatch(folder.path);
    if (!folderMap.has(normPath)) {
      const bucket: Bucket = {
        folder,
        normPath,
        hasDescendantBooks: false,
        selfImageFolder: false,
        descendantTotal: 0,
        descendantRead: 0,
        descendantProgressSum: 0,
      };
      folderMap.set(normPath, bucket);
      buckets.push(bucket);
    }
  }
  if (!buckets.length) return result;

  const ownerFor = (normItemPath: string): Bucket | undefined => {
    const direct = folderMap.get(normItemPath);
    if (direct) return direct;
    if (!normItemPath.startsWith(basePrefix)) return undefined;
    const rest = normItemPath.slice(basePrefix.length);
    if (!rest) return undefined;
    const slash = rest.indexOf('/');
    const ownerPath = `${basePrefix}${slash >= 0 ? rest.slice(0, slash) : rest}`;
    return folderMap.get(ownerPath);
  };

  const progressByNormPath = new Map<string, ReadingProgress>();
  for (const prog of Object.values(readingProgress)) {
    if (!prog?.sourcePath) continue;
    const normSrc = normalizePathForMatch(prog.sourcePath);
    const existing = progressByNormPath.get(normSrc);
    if (!existing || (prog.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) {
      progressByNormPath.set(normSrc, prog);
    }
  }

  const seenPaths = new Set<string>();
  const nonBookFolderPaths = new Set<string>();

  for (const item of catalogItems) {
    const normItem = normalizePathForMatch(item.path);
    const owner = ownerFor(normItem);
    if (!owner) continue;

    if (item.type === 'folder') {
      if (normItem === owner.normPath) {
        if (item.containsImages) {
          owner.selfImageFolder = true;
          seenPaths.add(normItem);
        } else {
          nonBookFolderPaths.add(normItem);
        }
        continue;
      }
      if (!item.containsImages) {
        nonBookFolderPaths.add(normItem);
        continue;
      }
    } else if (!READABLE_FILE_TYPES.has(item.type)) {
      continue;
    }

    if (seenPaths.has(normItem)) continue;
    seenPaths.add(normItem);
    const prog = progressByNormPath.get(normItem);
    owner.hasDescendantBooks = true;
    owner.descendantTotal += 1;
    if (isComicRead(prog, normalizedThreshold)) owner.descendantRead += 1;
    owner.descendantProgressSum += readingProgressPercent(prog);
  }

  for (const [normSrc, prog] of progressByNormPath) {
    if (seenPaths.has(normSrc) || nonBookFolderPaths.has(normSrc)) continue;
    const owner = ownerFor(normSrc);
    if (!owner || normSrc === owner.normPath) continue;
    if (prog.sourceType && prog.sourceType !== 'folder' && !READABLE_FILE_TYPES.has(prog.sourceType)) continue;
    seenPaths.add(normSrc);
    owner.hasDescendantBooks = true;
    owner.descendantTotal += 1;
    if (isComicRead(prog, normalizedThreshold)) owner.descendantRead += 1;
    owner.descendantProgressSum += readingProgressPercent(prog);
  }

  for (const owner of buckets) {
    if (owner.hasDescendantBooks) {
      result.set(owner.folder.path, {
        totalBooks: owner.descendantTotal,
        readBooks: owner.descendantRead,
        averageProgress: owner.descendantProgressSum / owner.descendantTotal,
        hasDescendantBooks: true,
      });
    } else if (owner.selfImageFolder || owner.folder.containsImages || progressByNormPath.has(owner.normPath)) {
      const prog = progressByNormPath.get(owner.normPath);
      result.set(owner.folder.path, {
        totalBooks: 1,
        readBooks: isComicRead(prog, normalizedThreshold) ? 1 : 0,
        averageProgress: readingProgressPercent(prog),
        hasDescendantBooks: false,
      });
    } else {
      result.set(owner.folder.path, {
        totalBooks: 0,
        readBooks: 0,
        averageProgress: 0,
        hasDescendantBooks: false,
      });
    }
  }

  return result;
}
