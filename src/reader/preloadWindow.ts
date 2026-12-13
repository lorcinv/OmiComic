/** A moving, byte-bounded window. The nearest page on either side comes first;
 * extra capacity follows the user's actual reading direction. */
export function nativePreloadWindow(group: readonly number[], total: number, direction: number, preload: number, memoryBytes: number, pageBytes: number, adjacent?: { next: readonly number[]; previous: readonly number[] }): number[] {
  if (!group.length || preload <= 0 || memoryBytes <= 0) return [];
  const leading = direction >= 0 ? adjacent?.next : adjacent?.previous;
  const trailing = direction >= 0 ? adjacent?.previous : adjacent?.next;
  const capacity = Math.max(leading?.length ?? 0, adjacent?.next.length ?? 0, Math.floor(memoryBytes / Math.max(1, pageBytes)) - group.length);
  // A paired turn consumes two bodies at once. Keep two extra complete
  // spreads as a buffer for slow JPEGs when the byte budget permits.
  const paired = group.length === 2 && leading?.length === 2;
  const ahead = Math.min(30, paired ? (preload + 2) * 2 : Math.max(preload + 2, Math.ceil(preload * 2)));
  const behind = Math.min(10, paired ? Math.max(2, Math.min(4, preload * 2)) : Math.min(preload, Math.max(2, Math.ceil(preload / 2))));
  const first = Math.min(...group), last = Math.max(...group), forward = direction >= 0;
  const result: number[] = [];
  const addIndex = (index: number) => {
    if (index >= 0 && index < total && result.length < capacity && !group.includes(index) && !result.includes(index)) result.push(index);
  };
  leading?.forEach(addIndex);
  trailing?.forEach(addIndex);
  const add = (distance: number, along: boolean) => {
    const next = (along === forward) ? last + distance : first - distance;
    addIndex(next);
  };
  add(1, true); add(1, false);
  if (paired) {
    if (ahead >= 4) { add(3, true); add(4, true); }
    if (behind >= 4) {
      if (forward) { add(4, false); add(3, false); }
      else { add(3, false); add(4, false); }
    }
    for (let distance = 2; distance <= ahead; distance++) add(distance, true);
    for (let distance = 2; distance <= behind; distance++) add(distance, false);
  } else {
    const symmetric = Math.min(2, ahead, behind);
    for (let distance = 2; distance <= symmetric; distance++) { add(distance, true); add(distance, false); }
    for (let distance = symmetric + 1; distance <= ahead; distance++) add(distance, true);
    for (let distance = symmetric + 1; distance <= behind; distance++) add(distance, false);
  }
  return result;
}

/** PC images keep their original resolution. Estimate both encoded and decoded
 * bytes, retaining a shorter trail and a longer lead in the reading direction. */
export function desktopPreloadWindow(group: readonly number[], total: number, direction: number, preload: number, memoryBytes: number, pageBytes: number, adjacent?: { next: readonly number[]; previous: readonly number[] }): number[] {
  if (!group.length || preload <= 0 || memoryBytes <= 0) return [];
  // Read-ahead must leave room for in-flight decoding and the visible GPU copy.
  // Keep complete neighbouring spreads when the user's cache can hold them.
  // A fixed 256 MiB cap left two 21 MP pages with no read-ahead capacity.
  const windowBytes = Math.min(memoryBytes * .6, 768 * 1024 * 1024);
  const capacity = Math.max(0, Math.floor(windowBytes / Math.max(1,pageBytes)) - group.length);
  const first = Math.min(...group), last = Math.max(...group), forward = direction >= 0;
  const result: number[] = [];
  const addIndex = (index: number) => {
    if (index >= 0 && index < total && !group.includes(index) && !result.includes(index) && result.length < capacity) result.push(index);
  };
  const add = (distance: number, along: boolean) => addIndex(along === forward ? last + distance : first - distance);
  // A spread is one navigation unit. Reserving only the nearest page on each
  // side lets distant look-ahead evict half of the previous spread, destroying
  // its prepared surface on every reverse turn. Prioritize both full adjacent
  // groups within the same byte cap; mixed landscape/portrait groups come from
  // the reader's existing pagination rather than guessing their widths here.
  const next = adjacent?.next ?? Array.from({length:Math.min(group.length,preload)},(_,i)=>last+i+1);
  const previous = adjacent?.previous ?? Array.from({length:Math.min(group.length,preload)},(_,i)=>first-i-1);
  for (const indices of forward ? [next,previous] : [previous,next]) for (const index of indices) addIndex(index);
  for (let n=2;n<=preload;n++) add(n,true);
  for (let n=2;n<=Math.max(2,Math.ceil(preload/3));n++) add(n,false);
  return result;
}

/** Evict stale pages first, then the reverse trail, measuring from the
 * nearest edge of the spread. Callers exclude visible and pinned pages. */
export function nativeEvictionOrder(group: readonly number[], direction: number, active: ReadonlySet<number>) {
  const first = Math.min(...group), last = Math.max(...group);
  const offset = (i: number) => i < first ? i - first : Math.max(0, i - last);
  return (a: number, b: number) => {
    const x = offset(a), y = offset(b);
    const distance = Math.abs(y) - Math.abs(x);
    if (active.has(a) !== active.has(b)) return active.has(a) ? 1 : -1;
    if (!active.has(a)) return distance;
    return Number(y * direction < 0) - Number(x * direction < 0) || distance;
  };
}
