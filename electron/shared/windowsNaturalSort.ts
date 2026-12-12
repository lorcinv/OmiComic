// Windows Explorer (StrCmpLogicalW on zh-CN Windows) natural name comparator:
// Symbols (0) < Digits (1, numeric) < Latin (2) < Japanese Kana (3) < Other letters (4) < CJK Hanzi (5, Pinyin).
// Avoids ICU zh-CN placing Hanzi ahead of Latin and Japanese Kana.

// ASCII weights measured with StrCmpLogicalW. Apostrophes and hyphens
// have a secondary weight in word sorting. Comic scan labels use literal separators.
const punctuation = " !\"#$%&()*,./:;?@[\\]^_`{|}~+<=>'-";
const scanPunctuation = " _-'!\"#$%&()*,./:;?@[\\]^`{|}~+<=>";
let enChar: Intl.Collator | undefined, jaChar: Intl.Collator | undefined, zhChar: Intl.Collator | undefined;
const base = { sensitivity: 'base' } as const;

const hanRe = /\p{Script=Han}/u;
const latinRe = /\p{Script=Latin}/u;
const letterRe = /\p{L}/u;

const asciiDigit = (code: number): number => (code >= 48 && code <= 57 ? code - 48 : code >= 0xff10 && code <= 0xff19 ? code - 0xff10 : -1);

function scriptRank(code: number, ch: string): number {
  if (code < 128) {
    if (code >= 48 && code <= 57) return 1;
    if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) return 2;
    return 0;
  }
  if (code >= 0xff10 && code <= 0xff19) return 1;
  if ((code >= 0xff21 && code <= 0xff3a) || (code >= 0xff41 && code <= 0xff5a)) return 2;
  if ((code >= 0x3041 && code <= 0x30ff) || (code >= 0x31f0 && code <= 0x31ff) || (code >= 0xff66 && code <= 0xff9f)) return 3;
  if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf) || (code >= 0xf900 && code <= 0xfaff) || hanRe.test(ch)) return 5;
  if (latinRe.test(ch)) return 2;
  if (letterRe.test(ch)) return 4;
  return 0;
}

function compareSameRankUnit(rank: number, aCode: number, aCh: string, bCode: number, bCh: string, symbols: string): number {
  if (aCode === bCode) return 0;
  if (rank === 2 && aCode < 128 && bCode < 128) {
    const al = aCode >= 65 && aCode <= 90 ? aCode + 32 : aCode;
    const bl = bCode >= 65 && bCode <= 90 ? bCode + 32 : bCode;
    return al - bl;
  }
  if (rank === 0) {
    if (aCode < 128 && bCode < 128) return symbols.indexOf(aCh) - symbols.indexOf(bCh) || aCode - bCode;
    if (aCode < 128 || bCode < 128) return aCode - bCode;
  }
  if (rank === 5) return (zhChar ??= new Intl.Collator('zh-CN', base)).compare(aCh, bCh);
  if (rank === 3) return (jaChar ??= new Intl.Collator("ja", base)).compare(aCh, bCh);
  return (enChar ??= new Intl.Collator("en", base)).compare(aCh, bCh);
}

/** Windows-consistent natural string comparison (StrCmpLogicalW script & numeric order). */
export function compareWindowsNatural(left: string, right: string): number {
  return compareNames(left, right, false);
}

export function compareScanName(left: string, right: string): number {
  return compareNames(left, right, true);
}

function compareNames(left: string, right: string, literal: boolean): number {
  if (left === right) return 0;
  const lenA = left.length;
  const lenB = right.length;
  let i = 0;
  let j = 0;
  let punctuationTie = 0;

  while (true) {
    if (!literal) {
      const ai = i, bj = j;
      while (left[i] === '-' || left[i] === "'") i++;
      while (right[j] === '-' || right[j] === "'") j++;
      if (!punctuationTie && (ai !== i || bj !== j)) {
        punctuationTie = i - ai - (j - bj);
        for (let k = 0; !punctuationTie && k < i - ai; k++) punctuationTie = left.charCodeAt(ai + k) - right.charCodeAt(bj + k);
      }
    }
    if (i === lenA || j === lenB) break;
    const aCode = left.codePointAt(i)!;
    const bCode = right.codePointAt(j)!;
    const aDig = asciiDigit(aCode);
    const bDig = asciiDigit(bCode);

    if (aDig >= 0 && bDig >= 0) {
      const iStart = i;
      const jStart = j;
      while (i < lenA && asciiDigit(left.charCodeAt(i)) >= 0) i++;
      while (j < lenB && asciiDigit(right.charCodeAt(j)) >= 0) j++;

      let ia = iStart;
      while (ia < i && asciiDigit(left.charCodeAt(ia)) === 0) ia++;
      let jb = jStart;
      while (jb < j && asciiDigit(right.charCodeAt(jb)) === 0) jb++;

      const sigA = i - ia;
      const sigB = j - jb;
      if (sigA !== sigB) return sigA - sigB;
      for (let k = 0; k < sigA; k++) {
        const diff = asciiDigit(left.charCodeAt(ia + k)) - asciiDigit(right.charCodeAt(jb + k));
        if (diff !== 0) return diff;
      }
      // StrCmpLogicalW places more leading zeros first when numeric values match (001 < 01 < 1).
      if ((i - iStart) !== (j - jStart)) {
        return (j - jStart) - (i - iStart);
      }
      continue;
    }

    const aStep = aCode > 0xffff ? 2 : 1;
    const bStep = bCode > 0xffff ? 2 : 1;
    if (aCode === bCode) { i += aStep; j += bStep; continue; }
    const aCh = aStep === 1 ? left[i] : left.slice(i, i + 2);
    const bCh = bStep === 1 ? right[j] : right.slice(j, j + 2);
    const rankA = aDig >= 0 ? 1 : scriptRank(aCode, aCh);
    const rankB = bDig >= 0 ? 1 : scriptRank(bCode, bCh);
    if (rankA !== rankB) return rankA - rankB;

    const unit = compareSameRankUnit(rankA, aCode, aCh, bCode, bCh, literal ? scanPunctuation : punctuation);
    if (unit !== 0) return unit;

    i += aStep;
    j += bStep;
  }

  if (i < lenA || j < lenB) return i < lenA ? 1 : -1;
  return punctuationTie;
}
