import { useEffect, useState } from 'react';
import {
  DEFAULT_DESKTOP_SHORTCUTS,
  DESKTOP_SHORTCUT_DEFINITIONS,
  eventToShortcutCombo,
  formatShortcutLabel,
  normalizeDesktopShortcuts,
  resolveDesktopShortcuts,
  type DesktopShortcutAction,
  type DesktopShortcutOverrides,
  type DesktopShortcutScope,
} from '../../electron/shared/desktopShortcuts';
import { t, tr } from '../i18n';

const SCOPE_LABELS: Array<{ id: DesktopShortcutScope; title: string; subtitle: string }> = [
  { id: 'reader', title: '阅读器快捷键', subtitle: '未指定的快捷键默认留空；方向键、空格、PageUp/PageDown 与 Esc 保留默认操作' },
  { id: 'library', title: '资源库快捷键', subtitle: '支持直接切换栏目、检索与刷新' },
  { id: 'detail', title: '详情页快捷键', subtitle: '在漫画详情页开启时生效' },
];

export default function DesktopShortcutSettings({
  value,
  onChange,
}: {
  value?: DesktopShortcutOverrides;
  onChange: (next: DesktopShortcutOverrides) => void;
}) {
  const [recordingId, setRecordingId] = useState<DesktopShortcutAction | null>(null);
  const [notice, setNotice] = useState('');
  const isMac = typeof document !== 'undefined' && document.documentElement.dataset.platform === 'darwin';
  const normalizedOverrides = normalizeDesktopShortcuts(value);
  const resolved = resolveDesktopShortcuts(normalizedOverrides);
  const hasCustomizations = Object.keys(normalizedOverrides).some(
    (key) => normalizedOverrides[key as DesktopShortcutAction] !== DEFAULT_DESKTOP_SHORTCUTS[key as DesktopShortcutAction],
  );

  function commitOverrides(overrides: DesktopShortcutOverrides): void {
    const cleaned: DesktopShortcutOverrides = {};
    for (const def of DESKTOP_SHORTCUT_DEFINITIONS) {
      const next = overrides[def.id];
      if (next !== undefined && next !== def.defaultCombo) cleaned[def.id] = next;
    }
    onChange(cleaned);
  }

  function assignCombo(actionId: DesktopShortcutAction, combo: string): void {
    const target = DESKTOP_SHORTCUT_DEFINITIONS.find((def) => def.id === actionId);
    if (!target) return;
    const nextOverrides: DesktopShortcutOverrides = { ...normalizedOverrides, [actionId]: combo };
    let clearedLabel = '';
    if (combo) {
      for (const item of DESKTOP_SHORTCUT_DEFINITIONS) {
        if (item.id === actionId || item.scope !== target.scope) continue;
        if (resolved[item.id] === combo) {
          nextOverrides[item.id] = '';
          clearedLabel = item.label;
        }
      }
    }
    commitOverrides(nextOverrides);
    setNotice(clearedLabel ? tr`已将快捷键从“${t(clearedLabel)}”移至“${t(target.label)}”` : '');
  }

  useEffect(() => {
    if (!recordingId) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (event.key === 'Escape') {
        setRecordingId(null);
        return;
      }
      if (event.key === 'Backspace' || event.key === 'Delete') {
        const currentId = recordingId;
        setRecordingId(null);
        assignCombo(currentId, '');
        return;
      }
      const combo = eventToShortcutCombo(event, isMac);
      if (!combo) return;
      const currentId = recordingId;
      setRecordingId(null);
      assignCombo(currentId, combo);
    };
    const onBlur = (): void => setRecordingId(null);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [recordingId, isMac, normalizedOverrides, resolved]);

  return (
    <div className="desktop-shortcuts-panel" data-shortcut-recording={recordingId ? 'true' : undefined}>
      <div className="desktop-shortcuts-header">
        <div>
          <h3>{t('快捷键')}</h3>
          <p className="settings-section-note">{t('点击按键框后按下目标快捷键即可绑定；按 Backspace / Delete 清空，按 Esc 取消录制。')}</p>
        </div>
        <button
          type="button"
          className="secondary-action desktop-shortcuts-reset"
          disabled={!hasCustomizations}
          onClick={() => {
            setRecordingId(null);
            setNotice('');
            onChange({});
          }}
        >{t('恢复默认')}</button>
      </div>
      {notice && <p className="desktop-shortcuts-notice" role="status">{notice}</p>}
      {SCOPE_LABELS.map((group) => (
        <div className="desktop-shortcuts-group" key={group.id}>
          <div className="desktop-shortcuts-group-title">
            <strong>{t(group.title)}</strong>
            <span>{t(group.subtitle)}</span>
          </div>
          {DESKTOP_SHORTCUT_DEFINITIONS.filter((item) => item.scope === group.id).map((item) => {
            const combo = resolved[item.id];
            const recording = recordingId === item.id;
            const formatted = combo ? formatShortcutLabel(combo, isMac) : '';
            return (
              <div className="settings-row desktop-shortcut-row" key={item.id}>
                <span>{t(item.label)}</span>
                <div className="desktop-shortcut-controls">
                  <button
                    type="button"
                    className={`desktop-shortcut-key ${recording ? 'is-recording' : ''} ${!formatted ? 'is-empty' : ''}`}
                    aria-label={tr`${t(item.label)}快捷键`}
                    aria-pressed={recording}
                    onClick={() => setRecordingId((current) => current === item.id ? null : item.id)}
                  >
                    {recording ? t('请按下按键…') : formatted || t('未设置')}
                  </button>
                  {combo && (
                    <button
                      type="button"
                      className="desktop-shortcut-clear"
                      aria-label={tr`清除${t(item.label)}快捷键`}
                      title={t('清空快捷键')}
                      onClick={() => {
                        setRecordingId(null);
                        assignCombo(item.id, '');
                      }}
                    >×</button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
