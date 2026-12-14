import { compareWindowsNatural } from '../../electron/shared/windowsNaturalSort';
import type { AppSettings, 文件条目, 资源类型 } from '../types';

export const compareDirectoryNames = (left: string, right: string): number => compareWindowsNatural(left, right);
const types: Record<资源类型, number> = { folder: 0, image: 1, archive: 2, pdf: 3, epub: 4, mobi: 5, unknown: 6 };
export function directoryOrder(
  settings: Pick<AppSettings, 'sortMode' | 'folderFirst'>,
  progressForItem?: (item: 文件条目) => number,
) {
  return (left: 文件条目, right: 文件条目): number => {
    if (settings.folderFirst && (left.type === 'folder') !== (right.type === 'folder')) return left.type === 'folder' ? -1 : 1;
    if (settings.sortMode === 'name-desc') return compareDirectoryNames(right.name, left.name);
    if (settings.sortMode === 'time-asc' || settings.sortMode === 'time-desc') {
      if (left.modifiedAt === undefined || right.modifiedAt === undefined) {
        if (left.modifiedAt !== right.modifiedAt) return left.modifiedAt === undefined ? 1 : -1;
      } else if (left.modifiedAt !== right.modifiedAt) return (settings.sortMode === 'time-asc' ? 1 : -1) * (left.modifiedAt - right.modifiedAt);
    }
    if ((settings.sortMode as string) === 'type' || settings.sortMode === 'type-asc' || settings.sortMode === 'type-desc') {
      if (left.type !== right.type) {
        return (settings.sortMode === 'type-desc' ? -1 : 1) * (types[left.type] - types[right.type]);
      }
    }
    if (settings.sortMode === 'progress-asc' || settings.sortMode === 'progress-desc') {
      const lp = progressForItem?.(left) ?? 0;
      const rp = progressForItem?.(right) ?? 0;
      if (Math.abs(lp - rp) > 0.001) {
        return (settings.sortMode === 'progress-asc' ? 1 : -1) * (lp - rp);
      }
    }
    return compareDirectoryNames(left.name, right.name);
  };
}
