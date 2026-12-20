import { t, tr } from '../i18n';
import MobileIcon, { type MobileIconName } from './MobileIcon';
export interface MobileAction { label: string; icon: string; onClick: () => void; disabled?: boolean; active?: boolean }
const iconFor = (label: string): MobileIconName => /标签/.test(label) ? 'tag' : /打开路径/.test(label) ? 'open-folder' : /重命名/.test(label) ? 'rename' : /删除/.test(label) ? 'delete' : /信息/.test(label) ? 'info' : /重置/.test(label) ? 'reset' : /封面/.test(label) ? 'cover' : /选择|全选/.test(label) ? 'select' : /置顶/.test(label) ? 'pin' : /排序/.test(label) ? 'sort' : /移入/.test(label) ? 'move' : /移出/.test(label) ? 'remove' : 'shelf';
export default function MobileActionBar({ actions, floating, selected, onDismiss }: { actions: MobileAction[]; floating?: MobileAction[]; selected?: number; onDismiss?: () => void }) {
  const showCount = selected !== undefined && selected > 0;
  return <>{onDismiss && <div className="mobile-action-backdrop" onClick={event => { event.preventDefault(); event.stopPropagation(); onDismiss(); }}/>}<nav className="mobile-action-bar" aria-label={t("资源操作")}>{actions.map(action => <button key={t(action.label)} disabled={action.disabled} className={action.active ? 'is-active' : ''} onClick={action.onClick}><MobileIcon name={iconFor(action.label)}/>{t(action.label)}</button>)}</nav>
    {!!floating?.length && <div className="mobile-floating-actions" aria-label={t("整理资源")}>{floating.map(action => {
      const label = t(action.label);
      const item = <div className={`mobile-floating-item${action.disabled ? ' is-disabled' : ''}`} key={label}>
        <span className="mobile-floating-label" aria-hidden="true">{label}</span>
        <button type="button" aria-label={label} disabled={action.disabled} className={action.active ? 'is-active' : ''} onClick={action.onClick}>
          <i><MobileIcon name={iconFor(action.label)}/></i>
        </button>
      </div>;
      if (showCount && (action.label === '全选' || action.label === '取消全选')) {
        return <div className="mobile-floating-select-row" key={label}>
          <span className="mobile-selection-count" role="status" aria-live="polite" aria-label={tr`已选 ${selected} 项`}>{tr`已选 ${selected} 项`}</span>
          <span className="mobile-floating-dot" aria-hidden="true" />
          {item}
        </div>;
      }
      return item;
    })}</div>}</>;
}
