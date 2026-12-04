import { documentRaster } from './documentRaster';
import type { inspectMobi } from './mobiLimits';
import type { MobiBuffer } from './mobiRangeBuffer';

const IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_KF8_MARKUP_BYTES = 256 * 1024;
export const MOBI_CHAPTER_BYTES = 4 * 1024 * 1024;
const decoder = new TextDecoder();
const imageTag = /^(?:[\w-]+:)?(?:img|image)$/i;
const kindleResource = /^kindle:(embed|flow):([0-9a-v]{1,8})(?:\?mime=([\w.+/-]+))?$/i;

// Match whole tags so quoted alt text cannot be mistaken for an attribute.
function markupTokens(html: string) {
  return html.matchAll(/<!--[\s\S]*?-->|<([a-z][\w:-]*)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi);
}

function attributes(tag: string, name: string) {
  return tag.slice(name.length + 1, -1).matchAll(/\s+([^\s=/"'<>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>]+))?/g);
}

function valueOf(value = '') {
  return /^["']/.test(value) ? value.slice(1, -1) : value.replace(/\/$/, '');
}

export function mobiRecord(source: MobiBuffer, offsets: number[], index: number, limit: number) {
  const begin = offsets[index], end = offsets[index + 1] ?? source.byteLength;
  if (begin === undefined || end - begin > limit) return;
  return source.slice(begin, end);
}

/** A RESC itemref identifies the original skeleton by its decimal skelid. */
export function kf8SpineOrder<T extends {id: string}>(spine: T[], record: ArrayBuffer): T[] {
  const payload = decoder.decode(new Uint8Array(record).subarray(16)).split('\0', 1)[0];
  const section = /<(?:[\w-]+:)?spine\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?spine\s*>/i.exec(payload)?.[1];
  if (!section) return spine;
  const byId = new Map(spine.map(entry => [entry.id, entry]));
  const ordered = new Map<string, T>();
  for (const [tag, name] of markupTokens(section)) {
    if (!name || !/^(?:[\w-]+:)?itemref$/i.test(name)) continue;
    const raw = [...attributes(tag, name)].find(([, attr]) => attr.toLowerCase() === 'skelid')?.[2];
    const value = valueOf(raw);
    if (!/^\d{1,8}$/.test(value)) continue;
    const id = String(Number(value)), entry = byId.get(id);
    if (!entry || ordered.has(id)) return spine;
    ordered.set(id, entry);
  }
  // Preserve any unlisted chapters in their original slots, e.g. a separate
  // cover. Reorder only entries whose positions are documented by this spine.
  const entries = ordered.values();
  return spine.map(entry => ordered.has(entry.id) ? entries.next().value! : entry);
}

export function extractMobiImages(html: string, source: MobiBuffer, format: ReturnType<typeof inspectMobi>, loadSvgFlow: (index: number) => string | undefined) {
  const text = html.replace(/<[^>]*>/g, '').replace(/&[^;]+;|\s/g, '');
  const maxPixels = text.length < 40 ? 100_000_000 : 16_000_000;
  const images: {name: string; type: string; data: ArrayBuffer}[] = [];
  const names = new Map<number, string>();
  let total = 0, attempts = 0, flowMarkup = 0;

  function raster(index: number) {
    const existing = names.get(index);
    if (existing !== undefined) return existing;
    if (index < 1 || attempts++ >= 150 || images.length >= 100) return '';
    for (const {start, end} of format.resources) {
      const record = start + index - 1;
      if (record >= end) continue;
      let data = mobiRecord(source, format.offsets, record, IMAGE_BYTES + 12);
      if (!data) continue;
      const bytes = new Uint8Array(data);
      if (bytes[0] === 67 && bytes[1] === 82 && bytes[2] === 69 && bytes[3] === 83) data = data.slice(12);
      if (data.byteLength > IMAGE_BYTES) continue;
      const type = documentRaster(new Uint8Array(data), maxPixels);
      if (!type) continue;
      total += data.byteLength;
      if (total > 16 * 1024 * 1024) throw Error('MOBI 章节图片过大。');
      const name = 'mobi-image-' + images.length + '.raster';
      names.set(index, name);
      images.push({name, type, data});
      return name;
    }
    names.set(index, '');
    return '';
  }

  function replace(tag: string, name: string, allowFlow: boolean): string {
    const attrs = new Map<string, string>();
    for (const [, key, raw] of attributes(tag, name)) {
      if (!attrs.has(key.toLowerCase())) attrs.set(key.toLowerCase(), raw ?? '');
    }
    const reference = valueOf(attrs.get('src') || attrs.get('href') || attrs.get('xlink:href'));
    const kindle = format.kf8 && kindleResource.exec(reference);
    const recindex = valueOf(attrs.get('recindex'));
    let resolved = '';
    if (kindle && kindle[1].toLowerCase() === 'embed') {
      resolved = raster(Number.parseInt(kindle[2], 32));
    } else if (/^\d{1,8}$/.test(recindex)) {
      resolved = raster(Number(recindex));
    } else if (allowFlow && kindle && kindle[1].toLowerCase() === 'flow' && kindle[3]?.toLowerCase() === 'image/svg+xml') {
      const flow = flowMarkup < MAX_KF8_MARKUP_BYTES ? loadSvgFlow(Number.parseInt(kindle[2], 32)) : undefined;
      flowMarkup += flow?.length ?? 0;
      if (flow && flowMarkup <= MAX_KF8_MARKUP_BYTES && /^\s*(?:<\?xml[^>]*>\s*)?<(?:[\w-]+:)?svg\b/i.test(flow)) {
        const children = [...markupTokens(flow)]
          .filter(([, child]) => child && imageTag.test(child))
          .map(([raw, child]) => replace(raw, child, false));
        if (children.length) return '<svg>' + children.join('') + '</svg>';
      }
    }
    // Retain a missing image for the sanitizer's normal page-error handling.
    // Only worker-generated raster names can become image sources.
    const safeAttrs = [...attrs].filter(([key]) => ['id','xml:id','alt','width','height'].includes(key));
    const suffix = safeAttrs.map(([key, raw]) => ' ' + key + '=' + (raw || '""')).join('');
    return '<' + name + ' src="' + resolved + '"' + suffix + '>';
  }

  let output = '', end = 0;
  for (const match of markupTokens(html)) {
    const [tag, name] = match;
    if (!name || !imageTag.test(name)) continue;
    output += html.slice(end, match.index) + replace(tag, name, true);
    end = match.index + tag.length;
  }
  return {html:output + html.slice(end), images};
}
