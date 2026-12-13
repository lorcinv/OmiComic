import { t } from '../i18n';
import ModalOverlay from './ModalOverlay';

interface Props {
  count: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function InvalidRecordsDialog({ count, busy, onCancel, onConfirm }: Props) {
  return <ModalOverlay className="root-delete-overlay" role="dialog" aria-modal="true"
    aria-labelledby="global-invalid-resource-clear-title" onClick={() => { if (!busy) onCancel(); }}>
    <div className="root-delete-dialog" onClick={event => event.stopPropagation()}>
      <h2 id="global-invalid-resource-clear-title">{t("清空无效资源记录")}</h2>
      <p>{t("检测到")}{count}{t("个路径失效资源。清空只会移除 OmiComic 内部 omicomic-data.json 中的相关记录， 不会删除真实漫画文件，不会移动真实漫画文件，也不会复制真实漫画文件。")}</p>
      <strong>{t("包含最近阅读、收藏、书签、阅读进度、资源信息和书架引用。")}</strong>
      <div className="root-delete-actions">
        <button type="button" disabled={busy} onClick={onCancel}>{t("取消")}</button>
        <button type="button" className="danger-action" disabled={busy} onClick={onConfirm}>{t("确认清空")}</button>
      </div>
    </div>
  </ModalOverlay>;
}
