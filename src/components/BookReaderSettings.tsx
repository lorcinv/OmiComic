import { uiOptions, t } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import GlassSelect from '../GlassSelect';
import useMobileLayout from '../hooks/useMobileLayout';
import type { AppSettings, ReadingProgress, 阅读资源结果 } from '../types';
import { DEFAULT_AUTO_READ, normalizeAutoRead, normalizeGlobalAutoRead, normalizePageSort, pageIdentity, resolvePageIndex, PAGE_SORT_OPTIONS, type AutoReadOptions, type PageSort } from '../../electron/shared/readerPreferences';
import { flushReaderAutoRead, saveReaderAutoRead } from '../reader/autoReadSettings';

type Book = Pick<阅读资源结果, 'resourceKey' | 'sourcePath' | 'sourceType' | 'title'>;
export default function BookReaderSettings({ preferred, onSaved, onSettingsSaved }: {
  preferred: Book | null;
  onSaved: (progress: ReadingProgress, resource?: 阅读资源结果) => void;
  onSettingsSaved?: (settings: AppSettings) => void;
}) {
  const mobile = useMobileLayout();
  const [books, setBooks] = useState<Book[]>([]), [key, setKey] = useState('');
  const [resource, setResource] = useState<阅读资源结果 | null>(null);
  const [sort, setSort] = useState<PageSort>('name-asc');
  const [auto, setAuto] = useState({ ...DEFAULT_AUTO_READ });
  const latestAuto = useRef(auto), editedAuto = useRef(false);
  const [loading, setLoading] = useState(true), [pending, setPending] = useState(0), [error, setError] = useState('');
  const queue = useRef(Promise.resolve()), alive = useRef(true);
  const notify = useRef(onSaved), notifySettings = useRef(onSettingsSaved);
  const autoTask = useRef<Promise<AppSettings> | null>(null);
  notify.current = onSaved;
  notifySettings.current = onSettingsSaved;

  function reportError(reason: unknown) {
    if (alive.current) setError(reason instanceof Error ? reason.message : '保存失败，请重试。');
  }
  function flushAuto() {
    void flushReaderAutoRead().catch(reportError);
  }

  useEffect(() => {
    alive.current = true;
    let cancelled = false;
    void flushReaderAutoRead().then(() => window.omicomic.getAppData()).then(result => {
      if (cancelled) return;
      if (!result.ok) { setError(result.error.message); setLoading(false); return; }
      if (!editedAuto.current) {
        latestAuto.current = normalizeGlobalAutoRead(result.data.settings.readerAutoRead, Object.values(result.data.readingProgress));
        setAuto(latestAuto.current);
      }
      const recent = [...Object.values(result.data.readingProgress), ...(mobile ? result.data.recentOpened : [])].sort((a, b) => b.updatedAt - a.updatedAt);
      const list = [...new Map([...(preferred ? [preferred] : []), ...recent].map(book => [book.resourceKey, book])).values()];
      setBooks(list);
      setKey(preferred?.resourceKey ?? list[0]?.resourceKey ?? '');
      if (!list.length) setLoading(false);
    }).catch(reason => { if (!cancelled) { reportError(reason); setLoading(false); } });
    window.addEventListener('pagehide', flushAuto);
    window.addEventListener('omi-pause', flushAuto);
    return () => {
      cancelled = true;
      alive.current = false;
      window.removeEventListener('pagehide', flushAuto);
      window.removeEventListener('omi-pause', flushAuto);
      flushAuto();
    };
  }, [preferred?.resourceKey]);

  useEffect(() => {
    const book = books.find(book => book.resourceKey === key);
    if (!book) return;
    let cancelled = false;
    setLoading(true); setResource(null); setError('');
    void Promise.all([window.omicomic.getResourcePages({ path: book.sourcePath, type: book.sourceType }), window.omicomic.getReadingProgress(key)]).then(([pages, progress]) => {
      if (cancelled) return;
      if (!pages.ok || !progress.ok) { setError(!pages.ok ? pages.error.message : !progress.ok ? progress.error.message : '读取失败'); return; }
      setResource(pages.data);
      setSort(normalizePageSort(progress.data?.readerViewState?.pageSort));
    }).catch(() => { if (!cancelled) setError('此漫画读取失败，请确认文件仍然存在。'); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [key, books]);

  function changeAuto(field: keyof AutoReadOptions, value: number) {
    editedAuto.current = true;
    latestAuto.current = normalizeAutoRead({ ...latestAuto.current, [field]: value });
    setAuto(latestAuto.current);
    setError('');
    const task = saveReaderAutoRead(latestAuto.current);
    if (autoTask.current === task) return;
    autoTask.current = task;
    setPending(count => count + 1);
    void task.then(settings => notifySettings.current?.(settings)).catch(reportError).finally(() => {
      if (alive.current) setPending(count => count - 1);
    });
  }

  function saveSort(mode: PageSort) {
    if (!resource) return;
    const book = resource;
    setPending(count => count + 1); setError('');
    queue.current = queue.current.then(async () => {
      const result = await window.omicomic.getReadingProgress(book.resourceKey);
      if (!result.ok) throw new Error(result.error.message);
      const old = result.data;
      const index = resolvePageIndex(book.pages, old?.currentPageId, old?.currentPageName, old?.currentPageIndex ?? 0);
      const current = book.pages[index];
      if (!current) throw new Error('当前漫画没有可排序的图片。');
      const sorted = await window.omicomic.setReaderPageSort({ path: book.sourcePath, type: book.sourceType, mode, currentPageId: pageIdentity(current) });
      if (!sorted.ok) throw new Error(sorted.error.message);
      if (alive.current) { setResource(sorted.data.resource); setSort(mode); }
      notify.current(sorted.data.progress, sorted.data.resource);
    }).catch(reportError).finally(() => { if (alive.current) setPending(count => count - 1); });
  }

  const document = resource?.sourceType === 'pdf' || resource?.sourceType === 'epub' || resource?.sourceType === 'mobi';
  const noTimes = window.document.documentElement.dataset.platform === 'android' && !resource?.pages.some(page => typeof page.modifiedAt === 'number' && Number.isFinite(page.modifiedAt));
  return <div className="book-reader-settings" aria-busy={loading || pending > 0}>
    {loading ? (mobile ? null : <p role="status">{t("正在读取阅读设置…")}</p>) : resource && (document
      ? !mobile && <p className="settings-help">{t("PDF / EPUB 保持文档原有顺序。")}</p>
      : <div className="settings-row"><span>{t("页面排序")}</span><GlassSelect ariaLabel={t("页面排序")} value={sort} options={uiOptions(PAGE_SORT_OPTIONS.map(option => ({ ...option, disabled: noTimes && option.value.startsWith('time') })))} disabled={pending > 0 || !resource.pages.length} onChange={saveSort} className="settings-glass-select" /></div>)}
    {(['intervalSeconds', 'scrollPixelsPerSecond'] as const).map(field => <label className="settings-row book-reader-slider" key={field}>
      <span>{field === 'intervalSeconds' ? t("翻页间隔") : mobile ? t("全景滚动速度") : t("滚动速度")}</span><span><input type="range" aria-label={field === 'intervalSeconds' ? t("翻页间隔") : mobile ? t("全景滚动速度") : t("滚动速度")} min={field === 'intervalSeconds' ? 1 : 10} max={field === 'intervalSeconds' ? 60 : 400} step={field === 'intervalSeconds' ? 1 : 10} value={auto[field]} disabled={loading} onChange={event => changeAuto(field, Number(event.target.value))} onPointerUp={flushAuto} onKeyUp={flushAuto} onBlur={flushAuto} /><output>{auto[field]} {field === 'intervalSeconds' ? t("秒") : t("像素/秒")}</output></span>
    </label>)}
    {!mobile && pending > 0 && <p role="status">{t("正在保存…")}</p>}{error && <p role="alert">{t(error ?? '')}</p>}
  </div>;
}
