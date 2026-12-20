export type DesktopShortcutScope = 'reader' | 'library' | 'detail';

export type DesktopShortcutAction =
  | 'readerToggleImmersive'
  | 'readerPrevBook'
  | 'readerNextBook'
  | 'readerFirstPage'
  | 'readerLastPage'
  | 'readerPrevPage'
  | 'readerNextPage'
  | 'readerToggleBookmark'
  | 'readerToggleOutline'
  | 'readerToggleFlow'
  | 'readerTogglePageMode'
  | 'readerToggleDirection'
  | 'readerTogglePanorama'
  | 'readerToggleSplitWide'
  | 'readerToggleAutoRead'
  | 'readerZoomIn'
  | 'readerZoomOut'
  | 'readerZoomReset'
  | 'readerRotateLeft'
  | 'readerRotateRight'
  | 'readerRotateReset'
  | 'readerFitWindow'
  | 'readerFitWidth'
  | 'readerFitHeight'
  | 'readerFitOriginal'
  | 'readerToggleSettings'
  | 'readerBackToLibrary'
  | 'libraryFocusSearch'
  | 'libraryPrevPage'
  | 'libraryNextPage'
  | 'libraryRefresh'
  | 'libraryToggleTagFilter'
  | 'libraryToggleRandom'
  | 'libraryOpenSettings'
  | 'libraryGoLibrary'
  | 'libraryGoBookshelf'
  | 'libraryGoFavorites'
  | 'libraryGoBookmarks'
  | 'libraryGoRecent'
  | 'libraryGoHome'
  | 'detailToggleFavorite'
  | 'detailStartReading'
  | 'detailOpenPath'
  | 'detailAddToBookshelf';

export interface DesktopShortcutDefinition {
  id: DesktopShortcutAction;
  scope: DesktopShortcutScope;
  label: string;
  defaultCombo: string;
}

export type DesktopShortcutOverrides = Partial<Record<DesktopShortcutAction, string>>;

export const DESKTOP_SHORTCUT_DEFINITIONS: readonly DesktopShortcutDefinition[] = [
  // Reader
  { id: 'readerToggleImmersive', scope: 'reader', label: '切换沉浸模式', defaultCombo: 'F' },
  { id: 'readerPrevBook', scope: 'reader', label: '上一本漫画', defaultCombo: 'ArrowUp' },
  { id: 'readerNextBook', scope: 'reader', label: '下一本漫画', defaultCombo: 'ArrowDown' },
  { id: 'readerFirstPage', scope: 'reader', label: '跳到首页', defaultCombo: 'Home' },
  { id: 'readerLastPage', scope: 'reader', label: '跳到尾页', defaultCombo: 'End' },
  { id: 'readerPrevPage', scope: 'reader', label: '上一页（附加）', defaultCombo: '' },
  { id: 'readerNextPage', scope: 'reader', label: '下一页（附加）', defaultCombo: '' },
  { id: 'readerToggleBookmark', scope: 'reader', label: '添加或取消书签', defaultCombo: '' },
  { id: 'readerToggleOutline', scope: 'reader', label: '打开或关闭章节目录', defaultCombo: '' },
  { id: 'readerToggleFlow', scope: 'reader', label: '切换横向 / 纵向阅读', defaultCombo: '' },
  { id: 'readerTogglePageMode', scope: 'reader', label: '切换单页 / 双页', defaultCombo: '' },
  { id: 'readerToggleDirection', scope: 'reader', label: '切换阅读翻页方向', defaultCombo: '' },
  { id: 'readerTogglePanorama', scope: 'reader', label: '开启或关闭全景连环画', defaultCombo: '' },
  { id: 'readerToggleSplitWide', scope: 'reader', label: '开启或关闭跨页拆分', defaultCombo: '' },
  { id: 'readerToggleAutoRead', scope: 'reader', label: '开始或暂停自动阅读', defaultCombo: '' },
  { id: 'readerZoomIn', scope: 'reader', label: '放大画面', defaultCombo: '' },
  { id: 'readerZoomOut', scope: 'reader', label: '缩小画面', defaultCombo: '' },
  { id: 'readerZoomReset', scope: 'reader', label: '重置画面缩放', defaultCombo: '' },
  { id: 'readerRotateLeft', scope: 'reader', label: '向左旋转 90°', defaultCombo: '' },
  { id: 'readerRotateRight', scope: 'reader', label: '向右旋转 90°', defaultCombo: '' },
  { id: 'readerRotateReset', scope: 'reader', label: '重置旋转角度', defaultCombo: '' },
  { id: 'readerFitWindow', scope: 'reader', label: '缩放：适应窗口', defaultCombo: '' },
  { id: 'readerFitWidth', scope: 'reader', label: '缩放：适应宽度', defaultCombo: '' },
  { id: 'readerFitHeight', scope: 'reader', label: '缩放：适应高度', defaultCombo: '' },
  { id: 'readerFitOriginal', scope: 'reader', label: '缩放：原始尺寸', defaultCombo: '' },
  { id: 'readerToggleSettings', scope: 'reader', label: '打开或关闭阅读设置', defaultCombo: '' },
  { id: 'readerBackToLibrary', scope: 'reader', label: '返回资源库', defaultCombo: '' },

  // Library
  { id: 'libraryFocusSearch', scope: 'library', label: '聚焦搜索框', defaultCombo: 'Mod+K' },
  { id: 'libraryPrevPage', scope: 'library', label: '列表上一页', defaultCombo: 'PageUp' },
  { id: 'libraryNextPage', scope: 'library', label: '列表下一页', defaultCombo: 'PageDown' },
  { id: 'libraryRefresh', scope: 'library', label: '刷新资源库', defaultCombo: '' },
  { id: 'libraryToggleTagFilter', scope: 'library', label: '打开或关闭标签筛选', defaultCombo: '' },
  { id: 'libraryToggleRandom', scope: 'library', label: '开启或关闭随机浏览', defaultCombo: '' },
  { id: 'libraryOpenSettings', scope: 'library', label: '打开应用设置', defaultCombo: '' },
  { id: 'libraryGoLibrary', scope: 'library', label: '切换到资源库', defaultCombo: '' },
  { id: 'libraryGoBookshelf', scope: 'library', label: '切换到书架', defaultCombo: '' },
  { id: 'libraryGoFavorites', scope: 'library', label: '切换到收藏', defaultCombo: '' },
  { id: 'libraryGoBookmarks', scope: 'library', label: '切换到书签', defaultCombo: '' },
  { id: 'libraryGoRecent', scope: 'library', label: '切换到最近阅读', defaultCombo: '' },
  { id: 'libraryGoHome', scope: 'library', label: '返回首页', defaultCombo: '' },

  // Detail
  { id: 'detailToggleFavorite', scope: 'detail', label: '详情页收藏 / 取消收藏', defaultCombo: '' },
  { id: 'detailStartReading', scope: 'detail', label: '详情页开始 / 继续阅读', defaultCombo: '' },
  { id: 'detailOpenPath', scope: 'detail', label: '详情页打开所在目录', defaultCombo: '' },
  { id: 'detailAddToBookshelf', scope: 'detail', label: '详情页加入书架', defaultCombo: '' },
];

export const DEFAULT_DESKTOP_SHORTCUTS: Record<DesktopShortcutAction, string> = Object.fromEntries(
  DESKTOP_SHORTCUT_DEFINITIONS.map((item) => [item.id, item.defaultCombo]),
) as Record<DesktopShortcutAction, string>;

const ACTION_SET = new Set<string>(DESKTOP_SHORTCUT_DEFINITIONS.map((item) => item.id));

const MODIFIER_KEYS = new Set([
  'control', 'ctrl', 'shift', 'alt', 'option', 'meta', 'command', 'cmd', 'mod', 'os', 'super', 'capslock',
]);

const RESERVED_KEYS = new Set([
  'escape', 'esc', 'tab', 'enter', 'return', 'unidentified', 'dead', 'process',
]);

const KEY_ALIASES: Record<string, string> = {
  ' ': 'Space',
  spacebar: 'Space',
  space: 'Space',
  arrowup: 'ArrowUp',
  up: 'ArrowUp',
  arrowdown: 'ArrowDown',
  down: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  left: 'ArrowLeft',
  arrowright: 'ArrowRight',
  right: 'ArrowRight',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  plus: '+',
  add: '+',
  minus: '-',
  subtract: '-',
  equal: '=',
  comma: ',',
  period: '.',
  slash: '/',
  backslash: '\\',
  bracketleft: '[',
  bracketright: ']',
  semicolon: ';',
  quote: "'",
  backquote: '`',
};

const CODE_KEYS: Record<string, string> = {
  Space: 'Space',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Comma: ',',
  Period: '.',
  Slash: '/',
  NumpadAdd: '+',
  NumpadSubtract: '-',
  NumpadMultiply: '*',
  NumpadDivide: '/',
  NumpadDecimal: '.',
};

function canonicalKeyName(rawKey: string, code?: string): string | null {
  if (code) {
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^Numpad[0-9]$/.test(code)) return code.slice(6);
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
    if (CODE_KEYS[code]) return CODE_KEYS[code];
  }
  const trimmed = rawKey === ' ' ? ' ' : rawKey.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (MODIFIER_KEYS.has(lower) || RESERVED_KEYS.has(lower)) return null;
  if (KEY_ALIASES[lower]) return KEY_ALIASES[lower];
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(trimmed)) return trimmed.toUpperCase();
  if (/^[a-z]$/i.test(trimmed)) return trimmed.toUpperCase();
  if (trimmed.length === 1 && !/\s/.test(trimmed)) return trimmed;
  return null;
}

export interface ParsedShortcut {
  mod: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

export function parseShortcutCombo(combo: string): ParsedShortcut | null {
  if (typeof combo !== 'string') return null;
  const trimmed = combo.trim();
  if (!trimmed) return null;
  const parts = trimmed.split('+').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  let mod = false;
  let alt = false;
  let shift = false;
  let key: string | null = null;
  for (let i = 0; i < parts.length; i += 1) {
    const token = parts[i].toLowerCase();
    const isLast = i === parts.length - 1;
    if (!isLast) {
      if (token === 'mod' || token === 'ctrl' || token === 'control' || token === 'cmd' || token === 'meta' || token === 'command') {
        mod = true;
      } else if (token === 'alt' || token === 'option') {
        alt = true;
      } else if (token === 'shift') {
        shift = true;
      } else {
        return null;
      }
      continue;
    }
    key = canonicalKeyName(parts[i]);
  }
  if (!key) return null;
  return { mod, alt, shift, key };
}

export function formatCanonicalCombo(parsed: ParsedShortcut): string {
  const tokens: string[] = [];
  if (parsed.mod) tokens.push('Mod');
  if (parsed.alt) tokens.push('Alt');
  if (parsed.shift) tokens.push('Shift');
  tokens.push(parsed.key);
  return tokens.join('+');
}

export function normalizeShortcutCombo(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (raw.trim() === '') return '';
  const parsed = parseShortcutCombo(raw);
  return parsed ? formatCanonicalCombo(parsed) : null;
}

export function normalizeDesktopShortcuts(raw: unknown): DesktopShortcutOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: DesktopShortcutOverrides = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!ACTION_SET.has(id)) continue;
    const normalized = normalizeShortcutCombo(value);
    if (normalized === null) continue;
    result[id as DesktopShortcutAction] = normalized;
  }
  return result;
}

export function resolveDesktopShortcuts(
  overrides?: DesktopShortcutOverrides | null,
): Record<DesktopShortcutAction, string> {
  return {
    ...DEFAULT_DESKTOP_SHORTCUTS,
    ...normalizeDesktopShortcuts(overrides),
  };
}

export interface ShortcutKeyEventLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

export function eventToShortcutCombo(
  event: ShortcutKeyEventLike,
  isMac = false,
): string | null {
  const key = canonicalKeyName(event.key, event.code);
  if (!key) return null;
  const mod = isMac ? Boolean(event.metaKey || event.ctrlKey) : Boolean(event.ctrlKey);
  if (!isMac && event.metaKey) return null;
  return formatCanonicalCombo({
    mod,
    alt: Boolean(event.altKey),
    shift: Boolean(event.shiftKey),
    key,
  });
}

export function matchesShortcut(
  event: ShortcutKeyEventLike,
  combo: string,
  isMac = false,
): boolean {
  const parsed = parseShortcutCombo(combo);
  if (!parsed) return false;
  const key = canonicalKeyName(event.key, event.code);
  if (!key || key !== parsed.key) return false;
  const mod = isMac ? Boolean(event.metaKey || event.ctrlKey) : Boolean(event.ctrlKey);
  if (!isMac && event.metaKey) return false;
  return (
    mod === parsed.mod
    && Boolean(event.altKey) === parsed.alt
    && Boolean(event.shiftKey) === parsed.shift
  );
}

const DISPLAY_KEY_LABELS: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Space: 'Space',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
};

export function formatShortcutLabel(combo: string, isMac = false): string {
  const parsed = parseShortcutCombo(combo);
  if (!parsed) return '';
  const parts: string[] = [];
  if (parsed.mod) parts.push(isMac ? '⌘' : 'Ctrl');
  if (parsed.alt) parts.push(isMac ? '⌥' : 'Alt');
  if (parsed.shift) parts.push('Shift');
  parts.push(DISPLAY_KEY_LABELS[parsed.key] ?? parsed.key);
  return parts.join(' + ');
}
