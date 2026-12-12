import { createComicPagePathComparator, compareFolderChapterPages, folderChapterPage, type FolderChapterPage } from './comicPageSort';
import { parseSplitIdentity, type SplitHalf } from './splitPages';
export type PageSort = "name-asc" | "name-desc" | "time-asc" | "time-desc";
export const FIT_MODE_OPTIONS = [
  { value: 'fit-window', label: '适应窗口' },
  { value: 'fit-height', label: '适应高度' },
  { value: 'fit-width', label: '适应宽度' },
  { value: 'original', label: '原始尺寸' },
] as const;
export interface ImageAdjustments {
  enabled: boolean; brightness: number; contrast: number; gamma: number;
  warmth: number; grayscale: boolean; invert: boolean; sharpen: number; denoise: number;
}
export interface AutoReadOptions { intervalSeconds: number; scrollPixelsPerSecond: number }
export interface ReaderPreferences {
  splitWidePages?: boolean;
  splitPageHalf?: SplitHalf;
  pageSort?: PageSort;
  adjustments?: ImageAdjustments;
  autoRead?: AutoReadOptions;
  pairingAnchorId?: string;
}
export const DEFAULT_ADJUSTMENTS: ImageAdjustments = { enabled: false, brightness: 100, contrast: 100, gamma: 1, warmth: 0, grayscale: false, invert: false, sharpen: 0, denoise: 0 };
export const DEFAULT_DESKTOP_PREVIEW_WIDTH = 112;
export const DEFAULT_MOBILE_PREVIEW_WIDTH = 120;
export const DEFAULT_AUTO_READ: AutoReadOptions = { intervalSeconds: 5, scrollPixelsPerSecond: 80 };
export const PAGE_SORT_OPTIONS = [
  { value: "name-asc" as const, label: "文件名自然升序" },
  { value: "name-desc" as const, label: "文件名自然降序" },
  { value: "time-asc" as const, label: "修改时间升序" },
  { value: "time-desc" as const, label: "修改时间降序" },
];
const number = (value: unknown, fallback: number, min: number, max: number) => typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
export function normalizeMobilePreviewWidth(value: unknown): number {
  return Math.round(number(value, DEFAULT_MOBILE_PREVIEW_WIDTH, 64, 144) / 8) * 8;
}
export function normalizeDesktopPreviewWidth(value: unknown): number {
  return Math.min(180, Math.round(number(value, DEFAULT_DESKTOP_PREVIEW_WIDTH, 64, 180) / 8) * 8);
}
export function normalizePageSort(value: unknown): PageSort { return PAGE_SORT_OPTIONS.some(o => o.value === value) ? value as PageSort : "name-asc"; }
export function normalizeAdjustments(value: unknown): ImageAdjustments {
  const v = (value && typeof value === "object" ? value : {}) as Partial<ImageAdjustments>;
  return { enabled: v.enabled === true, brightness: number(v.brightness, 100, 50, 150), contrast: number(v.contrast, 100, 50, 150), gamma: number(v.gamma, 1, .5, 2), warmth: number(v.warmth, 0, 0, 100), grayscale: v.grayscale === true, invert: v.invert === true, sharpen: number(v.sharpen, 0, 0, 100), denoise: number(v.denoise, 0, 0, 100) };
}
export function normalizePanoramaPageStep(value: unknown): number {
  return Math.round(number(value, 1, 0.25, 2) * 4) / 4;
}
export function normalizeAutoRead(value: unknown): AutoReadOptions {
  const v = (value && typeof value === "object" ? value : {}) as Partial<AutoReadOptions>;
  return { intervalSeconds: number(v.intervalSeconds, 5, 1, 60), scrollPixelsPerSecond: number(v.scrollPixelsPerSecond, 80, 10, 400) };
}
export function normalizeGlobalAutoRead(value: unknown, progress: Iterable<unknown> = []): AutoReadOptions {
  if (value !== undefined) return normalizeAutoRead(value);
  let latest = -Infinity;
  let saved: unknown;
  for (const item of progress) {
    if (!item || typeof item !== 'object') continue;
    const record = item as { updatedAt?: unknown; readerViewState?: { autoRead?: unknown } };
    const options = record.readerViewState?.autoRead;
    if (options && typeof options === 'object' && !Array.isArray(options)
      && typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt) && record.updatedAt > latest) {
      latest = record.updatedAt;
      saved = options;
    }
  }
  return normalizeAutoRead(saved);
}
export function normalizeReaderPreferences(value: ReaderPreferences): ReaderPreferences {
  return { splitWidePages: value.splitWidePages === true, splitPageHalf: value.splitPageHalf === 'L' || value.splitPageHalf === 'R' ? value.splitPageHalf : undefined, pageSort: normalizePageSort(value.pageSort), adjustments: normalizeAdjustments(value.adjustments), autoRead: normalizeAutoRead(value.autoRead), pairingAnchorId: typeof value.pairingAnchorId === "string" ? value.pairingAnchorId : undefined };
}
export interface IdentifiedPage { index: number; name: string; type: string; sourcePath: string; virtualPath?: string; archiveInnerPath?: string; pageId?: string; modifiedAt?: number }
export function pageIdentity(page: IdentifiedPage): string {
  if (page.type === 'pdf-page' || page.type === 'epub-chapter') return page.pageId ?? `${page.type}:${page.index}`;
  return page.pageId ?? `${page.type}:${(page.archiveInnerPath ?? page.virtualPath ?? page.name).replace(/\\/g, "/")}`;
}
const ordinal = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export function sortReaderPages<T extends IdentifiedPage>(pages: T[], mode: PageSort): T[] {
  const sortByTime = mode.startsWith("time");
  const chapterPages = new Map<T, FolderChapterPage>();
  let groupByChapter = false;
  if (!sortByTime) {
    for (const page of pages) {
      if (page.type !== 'folder-image') continue;
      const chapter = folderChapterPage(page.name);
      if (!chapter) continue;
      chapterPages.set(page, chapter);
      groupByChapter ||= chapter.usesExtendedTitle;
    }
  }
  const comparePaths = createComicPagePathComparator(pages.map(page => page.name));
  const named = (a: T, b: T) => (groupByChapter ? compareFolderChapterPages(chapterPages.get(a), chapterPages.get(b)) : 0)
    || comparePaths(a.name, b.name) || ordinal(pageIdentity(a), pageIdentity(b));
  return [...pages].sort((a, b) => {
    if (sortByTime) {
      const ta = typeof a.modifiedAt === "number" && Number.isFinite(a.modifiedAt) ? a.modifiedAt : null;
      const tb = typeof b.modifiedAt === "number" && Number.isFinite(b.modifiedAt) ? b.modifiedAt : null;
      if (ta === null || tb === null) return ta === tb ? named(a, b) : ta === null ? 1 : -1;
      return (ta - tb) * (mode === "time-desc" ? -1 : 1) || named(a, b);
    }
    return named(a, b) * (mode === "name-desc" ? -1 : 1);
  }).map((page, index) => ({ ...page, index, pageId: pageIdentity(page) }));
}
export function resolvePageIndex(pages: IdentifiedPage[], identity: string | undefined, name: string | undefined, fallback: number): number {
  identity = parseSplitIdentity(identity).identity;
  const found = identity ? pages.findIndex(page => pageIdentity(page) === identity) : name ? pages.findIndex(page => page.name === name || page.archiveInnerPath === name) : -1;
  return found >= 0 ? found : Math.max(0, Math.min(pages.length - 1, fallback));
}
export function bookmarkMatches(bookmark: { pageId?: string; pageName?: string; archiveInnerPath?: string; sourceType: string; pageIndex: number }, index: number, identity?: string): boolean {
  if (parseSplitIdentity(identity).half || parseSplitIdentity(bookmark.pageId).half) return Boolean(identity && identity === bookmark.pageId);
  if (!identity) return bookmark.pageIndex === index;
  if (!bookmark.pageId && (bookmark.sourceType === 'pdf' || (bookmark.sourceType === 'epub' || bookmark.sourceType==='mobi'))) return bookmark.pageIndex === index;
  const legacyName = bookmark.archiveInnerPath ?? bookmark.pageName;
  const legacyId = legacyName ? `${bookmark.sourceType === "archive" ? "archive-image" : bookmark.sourceType === "pdf" ? "pdf-page" : (bookmark.sourceType === "epub" || bookmark.sourceType==="mobi") ? "epub-chapter" : "folder-image"}:${legacyName.replace(/\\/g, "/")}` : undefined;
  return bookmark.pageId || legacyId ? (bookmark.pageId ?? legacyId) === identity : bookmark.pageIndex === index;
}
