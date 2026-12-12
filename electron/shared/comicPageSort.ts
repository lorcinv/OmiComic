import { compareScanName, compareWindowsNatural } from './windowsNaturalSort';

const ordinal = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const natural = (a: string, b: string) => compareWindowsNatural(a, b) || ordinal(a, b);

const chapterPageName = /^(.+?)\s*[-_－–—]\s*([0-9]+)\.[^./\\]+$/u;
const decimalChapter = '[0-9]+(?:\\.[0-9]+)?';
const chapterDigits = decimalChapter + '|[〇零一二两兩三四五六七八九十百千万萬]+';
const chapterNumberToken = new RegExp('(' + decimalChapter + ')', 'u');
const numberedChapterTitle = new RegExp(`^(?:第\\s*(${chapterDigits})\\s*([话話章卷回])|(Chapter|Episode)\\s+([0-9]+))$`, 'iu');
const extraTitle = new RegExp(`^番外(?:篇)?(?:\\s*[-_－–—]?\\s*(${chapterDigits}))?$`, 'u');
const trimZeros = (value: string) => value.replace(/^0+(?=\d)/, '');
const compareNumbers = (a: string, b: string) => a.length - b.length || ordinal(a, b);

function compareChapterNumbers(a: string, b: string): number {
  const [aWhole, aFraction = ''] = a.split('.');
  const [bWhole, bFraction = ''] = b.split('.');
  return compareNumbers(trimZeros(aWhole), trimZeros(bWhole))
    || ordinal(aFraction.replace(/0+$/, ''), bFraction.replace(/0+$/, ''));
}

function compareChapterBases(a: string, b: string): number {
  if (a === b) return 0;
  const left = a.split(chapterNumberToken), right = b.split(chapterNumberToken);
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    // Keep punctuation before a number in its original sort position, e.g. 卷 [1] before 卷2.
    const order = i % 2 ? compareChapterNumbers(left[i], right[i])
      : compareWindowsNatural(left[i] + (i + 1 < left.length ? '0' : ''), right[i] + (i + 1 < right.length ? '0' : ''));
    if (order) return order;
  }
  return left.length - right.length;
}
const archiveExtension = /\.(?:zip|cbz|rar|cbr|7z|cb7)$/i;
const writtenPart = '(?:[前中后後上下](?:半部|半篇|半|篇|编|編|部|集|卷|册|冊)|Part\\s+[0-9]+)';
const partToken = '(?:' + writtenPart + '|[上中下])';
const bracketedPart = new RegExp('^(.*?)\\s*(?:\\((' + partToken + ')\\)|\\[(' + partToken + ')\\]|【(' + partToken + ')】)$', 'iu');
const suffixPart = new RegExp('^(.*?)[\\s_・·-]+(' + partToken + ')$', 'iu');
const attachedPart = new RegExp('^(.*[0-9话話章回卷」』])(' + partToken + ')$', 'iu');
const orderPrefix = '(?:[0-9]+(?:[._-][0-9]+)*|第\\s*(?:' + chapterDigits + ')\\s*[话話章卷回]|(?:Chapter|Episode)\\s+' + decimalChapter + ')';
const prefixPart = new RegExp('^((?:' + orderPrefix + '[\\s_.-]+)?)(' + writtenPart + ')(?:[\\s_・·-]+(.*))?$', 'iu');
const trailingRemark = /\s*(?:\([^()]*\)|\[[^[\]]*\]|【[^【】]*】)$/u;
const partOrder: Record<string, string> = { 前: '1', 上: '1', 中: '2', 后: '3', 後: '3', 下: '3' };

function partNumber(part: string): string {
  return partOrder[part[0]] ?? trimZeros(part.replace(/^Part\s+/i, ''));
}

function chapterPart(title: string): { base: string; number: string } | undefined {
  let candidate = title.normalize('NFKC').trim();
  while (candidate) {
    const bracketed = bracketedPart.exec(candidate);
    if (bracketed) return { base: bracketed[1], number: partNumber(bracketed[2] ?? bracketed[3] ?? bracketed[4]) };
    const withoutRemark = candidate.replace(trailingRemark, '');
    if (withoutRemark !== candidate) {
      candidate = withoutRemark;
      continue;
    }
    const suffix = suffixPart.exec(candidate) ?? attachedPart.exec(candidate);
    if (suffix) return { base: suffix[1], number: partNumber(suffix[2]) };
    const prefix = prefixPart.exec(candidate);
    if (prefix) return { base: [prefix[1].trimEnd(), prefix[3]].filter(Boolean).join(' '), number: partNumber(prefix[2]) };
    if (/^[上中下]$/u.test(candidate)) return { base: '', number: partNumber(candidate) };
    return undefined;
  }
  return undefined;
}

function compareChapterNames(a: string, b: string): number {
  if (a === b) return 0;
  const aStem = a.replace(archiveExtension, ''), bStem = b.replace(archiveExtension, '');
  const aPart = chapterPart(aStem), bPart = chapterPart(bStem);
  return compareChapterBases(aPart?.base ?? aStem, bPart?.base ?? bStem)
    || compareNumbers(aPart?.number ?? '0', bPart?.number ?? '0')
    || natural(a, b);
}
const chineseDigits: Record<string, string> = {
  〇: '0', 零: '0', 一: '1', 二: '2', 两: '2', 兩: '2', 三: '3', 四: '4',
  五: '5', 六: '6', 七: '7', 八: '8', 九: '9',
};
const chineseUnits: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

function chapterNumber(value: string): string {
  if (!/[十百千万萬]/u.test(value)) {
    return trimZeros(Array.from(value, char => chineseDigits[char] ?? char).join(''));
  }

  let total = 0;
  let section = 0;
  let digit: number | undefined;
  for (const char of value) {
    if (char === '万' || char === '萬') {
      total += (section + (digit ?? 0) || 1) * 10000;
      section = 0;
      digit = undefined;
    } else if (chineseUnits[char] !== undefined) {
      section += (digit ?? 1) * chineseUnits[char];
      digit = undefined;
    } else {
      digit = Number(chineseDigits[char]);
    }
  }
  return String(total + section + (digit ?? 0));
}

export interface FolderChapterPage {
  title: string;
  id: string;
  sectionOrder: number;
  number: string;
  part: string;
  page: string;
  usesExtendedTitle: boolean;
}

export function folderChapterPage(name: string): FolderChapterPage | undefined {
  const match = chapterPageName.exec(name);
  if (!match) return undefined;
  const title = match[1];
  const page = trimZeros(match[2]);
  const subdivision = chapterPart(title);
  const part = subdivision?.number ?? '0';
  const numbered = numberedChapterTitle.exec(subdivision?.base ?? title);
  if (numbered) {
    const digits = numbered[1] ?? numbered[4];
    const kind = numbered[2]?.replace('話', '话') ?? numbered[3].toLowerCase();
    const usesExtendedTitle = kind === '卷' || kind === '回' || Boolean(subdivision) || digits.includes('.');
    const number = chapterNumber(digits);
    const id = `${kind}:${kind === '卷' || kind === '回' ? number : trimZeros(digits)}:${part}`;
    return { title, id, sectionOrder: 1, number, part, page, usesExtendedTitle };
  }
  if (title === '序章') return { title, id: '序章', sectionOrder: 0, number: '0', part, page, usesExtendedTitle: true };
  if (/^[终終]章$/u.test(title)) return { title, id: '终章', sectionOrder: 2, number: '0', part, page, usesExtendedTitle: true };
  const extra = extraTitle.exec(title);
  if (extra) {
    const number = chapterNumber(extra[1] ?? '0');
    return { title, id: `番外:${number}`, sectionOrder: 3, number, part, page, usesExtendedTitle: true };
  }
  return undefined;
}

export function compareFolderChapterPages(a: FolderChapterPage | undefined, b: FolderChapterPage | undefined): number {
  // Covers and other unlabelled pages keep their relative order before the named sections.
  if (!a || !b) return Number(Boolean(a)) - Number(Boolean(b));
  return a.sectionOrder - b.sectionOrder || compareChapterNumbers(a.number, b.number)
    || compareNumbers(a.part, b.part) || ordinal(a.id, b.id) || compareNumbers(a.page, b.page);
}

const stripFormatLabel = (stem: string) => stem.replace(/[-_ ]+(?:gif|jpe?g|png|apng|webp|bmp)$/i, '');
const isCover = (stem: string) => /^(?:_?c|cover|front[-_ ]?cover|folder|封面)$/i.test(stem);

function leafKey(name: string) {
  // Common scans have just an ASCII page number. Up to 15 digits are exact
  // as a JS number, so we can skip normalization and numeric collation.
  const plain = /^(\d{1,15})\.[a-z]+$/i.exec(name);
  if (plain) {
    const plainNumber = Number(plain[1]);
    return { coverRank: 1, normalizedStem: plain[1], prefix: '', number: String(plainNumber), suffix: '', calibrated: false, plainNumber };
  }
  const stem = name.replace(/\.[^.]+$/, '').normalize('NFKC');
  const normalizedStem = stripFormatLabel(stem);
  const numbered = /^([^\d]*?)(\d+)([a-z]?)_*$/i.exec(normalizedStem);
  return {
    coverRank: isCover(stem) ? 0 : 1, normalizedStem,
    prefix: numbered ? numbered[1].trim().toLowerCase() : '',
    number: numbered ? trimZeros(numbered[2]) : '',
    suffix: numbered ? numbered[3].toLowerCase() : '',
    calibrated: false, plainNumber: undefined,
  };
}

type Leaf = ReturnType<typeof leafKey>;

// Decide once per sibling group. Pairwise guesses can form cycles when a
// directory mixes scan names with spreads, unnumbered extras or new sections.
function calibrateScans(leaves: Leaf[]) {
  if (leaves.length < 2 || !leaves.some(leaf => leaf.prefix !== leaves[0].prefix)) return;
  const prefixes = new Map<string, { count: number; startsEarly: boolean }>();
  const pageOwners = new Map<string, string>();
  const numberOwners = new Map<string, string>();
  let boundary: string | undefined;
  for (const { prefix, number, suffix } of leaves) {
    if (!number) return;
    const page = number + suffix;
    if (pageOwners.has(page) && pageOwners.get(page) !== prefix) return;
    pageOwners.set(page, prefix);
    // Allow a single transition such as [0, P000A, P000B.
    if (numberOwners.has(number) && numberOwners.get(number) !== prefix) {
      if (boundary !== undefined && boundary !== number) return;
      boundary = number;
    }
    numberOwners.set(number, prefix);
    const section = prefixes.get(prefix) ?? { count: 0, startsEarly: false };
    section.count++;
    section.startsEarly ||= number === '0' || number === '1';
    prefixes.set(prefix, section);
  }
  let starts = 0;
  for (const [prefix, section] of prefixes) {
    if (prefix && section.count >= 2 && section.startsEarly && ++starts > 1) return;
  }
  for (const leaf of leaves) leaf.calibrated = true;
}

const pagePathSeparator = / \/ |[\\/]/;

function pagePathKey(path: string, archive: boolean) {
  const parts = path.includes('/') || path.includes('\\') ? path.split(pagePathSeparator) : [path];
  const name = parts.at(-1)!;
  return { path, parts, name, parentCount: parts.length - Number(!archive), archive, leaf: archive ? undefined : leafKey(name) };
}

type PagePathKey = ReturnType<typeof pagePathKey>;

function comparePagePathKeys(a: PagePathKey, b: PagePathKey): number {
  for (let i = 0; i < Math.min(a.parentCount, b.parentCount); i++) {
    const order = compareChapterNames(a.parts[i], b.parts[i]);
    if (order) return order;
  }
  if (a.parentCount !== b.parentCount) return a.parentCount - b.parentCount;
  // An unopened child archive sorts before any possible page in that subtree.
  const ak = a.leaf, bk = b.leaf;
  if (!ak || !bk) return Number(b.archive) - Number(a.archive);
  return ak.coverRank - bk.coverRank
    || (ak.plainNumber !== undefined && bk.plainNumber !== undefined ? ak.plainNumber - bk.plainNumber : 0)
    || (ak.calibrated && bk.calibrated ? compareNumbers(ak.number, bk.number) || natural(ak.suffix, bk.suffix) : 0)
    || compareScanName(ak.normalizedStem, bk.normalizedStem)
    || (archiveExtension.test(a.name) && archiveExtension.test(b.name) ? compareChapterNames(a.name, b.name) : 0)
    || compareScanName(a.name, b.name) || ordinal(a.path, b.path);
}

/** Without sibling context, keep directories together and use natural leaf order. */
export function compareComicPagePaths(left: string, right: string, leftArchive = false, rightArchive = false): number {
  return comparePagePathKeys(pagePathKey(left, leftArchive), pagePathKey(right, rightArchive));
}

/** Reuse parsed names for the comparisons in one sort or archive traversal. */
export function createComicPagePathComparator(paths?: Iterable<string | { path: string; archive?: boolean }>): typeof compareComicPagePaths {
  const pages = new Map<string, PagePathKey>();
  const archives = new Map<string, PagePathKey>();
  function key(path: string, archive: boolean) {
    const keys = archive ? archives : pages;
    let parsed = keys.get(path);
    if (!parsed) {
      parsed = pagePathKey(path, archive);
      keys.set(path, parsed);
    }
    return parsed;
  }
  if (paths) {
    const groups = new Map<string, Leaf[]>();
    for (const item of paths) {
      const path = typeof item === 'string' ? item : item.path;
      const archive = typeof item === 'string' ? archiveExtension.test(path) : item.archive ?? archiveExtension.test(path);
      if (archive) continue;
      const { parts, leaf } = key(path, false);
      if (!leaf || leaf.coverRank === 0) continue;
      const parent = parts.length === 1 ? '' : parts.slice(0, -1).join('\0');
      const group = groups.get(parent);
      if (group) group.push(leaf);
      else groups.set(parent, [leaf]);
    }
    for (const leaves of groups.values()) calibrateScans(leaves);
  }
  return (left, right, leftArchive = false, rightArchive = false) =>
    comparePagePathKeys(key(left, leftArchive), key(right, rightArchive));
}

export type ComicArchivePage<T> = { chain: string[]; entry: T };

/** Resolve the same first page as the reader without indexing later volumes. */
export async function firstComicArchivePage<T>(entries: T[], name: (entry: T) => string,
  openChild: (entry: T) => Promise<ComicArchivePage<T> | undefined>): Promise<ComicArchivePage<T> | undefined> {
  const ordered = entries.map(entry => {
    const path = name(entry);
    return { entry, path, archive: archiveExtension.test(path) };
  });
  const comparePaths = createComicPagePathComparator(ordered);
  ordered.sort((a, b) => comparePaths(a.path, b.path, a.archive, b.archive));
  let first: ComicArchivePage<T> | undefined;
  let firstPath = '';
  let failure: unknown;
  for (const candidate of ordered) {
    if (first && comparePaths(candidate.path, firstPath, candidate.archive) > 0) break;
    let page: ComicArchivePage<T>;
    if (candidate.archive) {
      try {
        const child = await openChild(candidate.entry);
        if (!child) continue;
        page = { entry: child.entry, chain: [candidate.path, ...child.chain] };
      } catch (error) { failure ??= error; continue; }
    } else page = { entry: candidate.entry, chain: [candidate.path] };
    const path = page.chain.join('/');
    if (!first || comparePaths(path, firstPath) < 0) { first = page; firstPath = path; }
  }
  if (!first && failure) throw failure;
  return first;
}
