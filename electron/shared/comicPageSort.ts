const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
const ordinal = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const natural = (a: string, b: string) => collator.compare(a, b) || ordinal(a, b);

const chapterPageName = /^(.+?)\s*[-_－–—]\s*([0-9]+)\.[^./\\]+$/u;
const chapterDigits = '[0-9]+|[〇零一二两兩三四五六七八九十百千万萬]+';
const numberedChapterTitle = new RegExp(`^(?:第\\s*(${chapterDigits})\\s*([话話章卷回])|(Chapter|Episode)\\s+([0-9]+))$`, 'iu');
const extraTitle = new RegExp(`^番外(?:篇)?(?:\\s*[-_－–—]?\\s*(${chapterDigits}))?$`, 'u');
const trimZeros = (value: string) => value.replace(/^0+(?=\d)/, '');
const compareNumbers = (a: string, b: string) => a.length - b.length || ordinal(a, b);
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
  page: string;
  usesExtendedTitle: boolean;
}

export function folderChapterPage(name: string): FolderChapterPage | undefined {
  const match = chapterPageName.exec(name);
  if (!match) return undefined;
  const title = match[1];
  const page = trimZeros(match[2]);
  const numbered = numberedChapterTitle.exec(title);
  if (numbered) {
    const digits = numbered[1] ?? numbered[4];
    const kind = numbered[2]?.replace('話', '话') ?? numbered[3].toLowerCase();
    const usesExtendedTitle = kind === '卷' || kind === '回';
    const number = chapterNumber(digits);
    const id = `${kind}:${usesExtendedTitle ? number : trimZeros(digits)}`;
    return { title, id, sectionOrder: 1, number, page, usesExtendedTitle };
  }
  if (title === '序章') return { title, id: '序章', sectionOrder: 0, number: '0', page, usesExtendedTitle: true };
  if (/^[终終]章$/u.test(title)) return { title, id: '终章', sectionOrder: 2, number: '0', page, usesExtendedTitle: true };
  const extra = extraTitle.exec(title);
  if (extra) {
    const number = chapterNumber(extra[1] ?? '0');
    return { title, id: `番外:${number}`, sectionOrder: 3, number, page, usesExtendedTitle: true };
  }
  return undefined;
}

export function compareFolderChapterPages(a: FolderChapterPage | undefined, b: FolderChapterPage | undefined): number {
  // Covers and other unlabelled pages keep their relative order before the named sections.
  if (!a || !b) return Number(Boolean(a)) - Number(Boolean(b));
  return a.sectionOrder - b.sectionOrder || compareNumbers(a.number, b.number)
    || ordinal(a.id, b.id) || compareNumbers(a.page, b.page);
}

function leafKey(name: string) {
  const stem = name.replace(/\.[^.]+$/, '').normalize('NFKC');
  // Scans may label the format in the stem: 00016-GIF.gif / 00021- GIF.gif.
  // Ignore only this trailing format label, preserving the original identity
  // and the rule against guessing page numbers in multi-number names.
  const pageStem = stem.replace(/[-_ ]+(?:gif|jpe?g|png|apng|webp|bmp)$/i, '');
  const numbered = /^[^\d]*?(\d+)([a-z]?)$/i.exec(pageStem);
  if (/^(?:_?c|cover|front[-_ ]?cover|folder|封面)$/i.test(stem)) return { rank: 0, number: '', suffix: '' };
  // Only a single page-number group is unambiguous. Multi-number chapter/page
  // names retain their usual natural order; do not guess which number is a page.
  return numbered ? { rank: 1, number: numbered[1].replace(/^0+(?=\d)/, ''), suffix: numbered[2] }
    : { rank: 2, number: '', suffix: '' };
}

/** Keep directories together, then calibrate mixed scan prefixes by page number.
 * This is a total order: cover / numbered / other names have explicit ranks. */
export function compareComicPagePaths(left: string, right: string): number {
  const a = left.replace(/\\/g, '/').split('/'), b = right.replace(/\\/g, '/').split('/');
  const ap = a.slice(0, -1), bp = b.slice(0, -1);
  for (let i = 0; i < Math.min(ap.length, bp.length); i++) {
    const order = natural(ap[i], bp[i]); if (order) return order;
  }
  if (ap.length !== bp.length) return ap.length - bp.length;
  const an = a.at(-1)!, bn = b.at(-1)!, ak = leafKey(an), bk = leafKey(bn);
  return ak.rank - bk.rank || (ak.rank === 1
    ? compareNumbers(ak.number, bk.number) || natural(ak.suffix, bk.suffix)
    : 0) || natural(an, bn) || ordinal(left, right);
}
