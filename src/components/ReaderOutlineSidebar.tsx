import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import MobileSheet, { dismissMobileSheet } from './MobileSheet';
import { consumeDismissGesture } from '../hooks/consumeDismissGesture';
import { t, tr } from '../i18n';
import type { DocumentSource } from '../reader/documentSource';
import { folderFilenameOutline, imageOutline, readerPageCode, type ReaderOutlineEntry } from '../reader/readerOutline';
import { isAndroid } from '../platform';
import { requestMobilePagePreview } from '../reader/mobilePagePreviews';
import { queuePagePreview, readDesktopPreview } from '../reader/pagePreviewQueue';
import type { 阅读页面项, 阅读资源结果 } from '../types';

interface Props {
  mobile: boolean;
  resource: 阅读资源结果;
  source?: DocumentSource;
  currentPage: number;
  onClose: () => void;
  onJump: (page: number, entry?: ReaderOutlineEntry) => void;
}

const thumbnails = new Map<string, string>();
const scrollerSelector = '.reader-sidebar-content, .mobile-sheet-content';

// One callback batches the visible rows before the priority queue starts.
function createVisibilityWatcher() {
  const rows = new Map<Element, (visible: boolean) => void>();
  let observer: IntersectionObserver | undefined;
  return (node: Element, visible: (show: boolean) => void) => {
    if (typeof IntersectionObserver !== 'function') {
      visible(true);
      return;
    }
    observer ??= new IntersectionObserver(entries => {
      for (const entry of entries) rows.get(entry.target)?.(entry.isIntersecting);
    }, { root: node.closest(scrollerSelector), rootMargin: '160px' });
    rows.set(node, visible);
    observer.observe(node);
    return () => {
      observer?.unobserve?.(node);
      rows.delete(node);
      if (!rows.size) { observer?.disconnect(); observer = undefined; }
    };
  };
}

function OutlineThumbnail({ page, source, currentPage, watch }: {
  page: 阅读页面项; source?: DocumentSource; currentPage: number; watch: ReturnType<typeof createVisibilityWatcher>;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string>();
  const distance = useRef(0);
  distance.current = Math.abs(page.index - currentPage);

  useEffect(() => {
    const node = element.current!;
    const android = isAndroid();
    const key = JSON.stringify([page.sourcePath, page.modifiedAt, page.type, page.archiveInnerPath, page.virtualPath, page.pageId, page.name]);
    let cancel: (() => void) | undefined;
    const visible = (show: boolean) => {
      if (!show) {
        cancel?.();
        cancel = undefined;
        setUrl(undefined);
        return;
      }
      if (cancel) return;
      if (android && !source) {
        const request = requestMobilePagePreview(page, 6 + Math.min(20, distance.current));
        cancel = request.cancel;
        void request.promise.then(value => {
          if (cancel === request.cancel) setUrl(value);
        }, () => undefined);
        return;
      }
      const saved = !source && thumbnails.get(key);
      if (saved) {
        thumbnails.delete(key);
        thumbnails.set(key, saved);
        setUrl(saved);
        return;
      }
      cancel = queuePagePreview(async signal => {
        const value = source ? await source.readPreview(page.index, signal) : await readDesktopPreview(page, signal);
        if (signal.aborted || !value) return;
        if (!source) {
          thumbnails.set(key, value);
          if (thumbnails.size > 128) thumbnails.delete(thumbnails.keys().next().value!);
        }
        setUrl(value);
      }, () => distance.current);
    };
    setUrl(undefined);
    const stop = watch(node, visible);
    return () => { stop?.(); cancel?.(); cancel = undefined; };
  }, [page, source, watch]);
  return <span ref={element} className="reader-outline-thumb" aria-hidden="true">
    {url && <img src={url} alt="" decoding="async" draggable={false} onError={() => setUrl(undefined)} />}
  </span>;
}

export default function ReaderOutlineSidebar({ mobile, resource, source, currentPage, onClose, onJump }: Props) {
  const [documentOutline, setDocumentOutline] = useState<{ source: DocumentSource; entries: ReaderOutlineEntry[] }>();
  const panel = useRef<HTMLElement>(null);
  const watch = useMemo(createVisibilityWatcher, [mobile]);
  const listRef = useRef<HTMLUListElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!source) return;
    let live = true;
    const applyOutline = (entries: ReaderOutlineEntry[]) => {
      if (live) setDocumentOutline({ source, entries });
    };
    void source.readOutline().then(applyOutline, () => applyOutline([]));
    return () => { live = false; };
  }, [source]);

  useEffect(() => {
    if (mobile) return;
    const previous = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || panel.current?.contains(target) || target.closest('[data-reader-outline]')) return;
      consumeDismissGesture(event, true);
      close.current();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close.current();
    };
    const back = () => close.current();
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('omi-reader-close-panel', back);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('omi-reader-close-panel', back);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [mobile]);

  const imageEntries = useMemo(() => {
    if (resource.sourceType === 'archive') return imageOutline(resource.pages);
    if (resource.sourceType === 'folder' || resource.sourceType === 'image') return folderFilenameOutline(resource.pages);
    return [];
  }, [resource.pages, resource.sourceType]);
  const outline = documentOutline?.source === source ? documentOutline?.entries : undefined;
  const loadingOutline = Boolean(source && !outline);
  const entries = outline ?? imageEntries;
  const rows = useMemo(() => entries.map(entry => ({
    entry, page: source?.outlinePage(entry.target) ?? ('page' in entry.target ? entry.target.page : 0),
  })), [entries, source, resource.pages]);
  const chapterList = rows.length > 0;
  const selected = useMemo(() => {
    if (!chapterList) return currentPage;
    let best = -1;
    rows.forEach(({ page }, index) => {
      if (page <= currentPage && (best < 0 || page >= rows[best].page)) best = index;
    });
    return best;
  }, [rows, chapterList, currentPage]);
  const showThumbs = resource.sourceType === 'pdf' ? Boolean(source)
    : resource.sourceType === 'folder' || resource.sourceType === 'archive' || resource.sourceType === 'image';
  const count = chapterList ? rows.length : resource.pages.length;
  const virtual = count > 60;
  const stride = showThumbs ? (mobile ? 76 : 70) : 52;
  const [range, setRange] = useState({ start: 0, end: 0 });
  useLayoutEffect(() => {
    const list = listRef.current;
    const scroller = list?.closest<HTMLElement>(scrollerSelector);
    if (!list || !scroller) return;
    const height = () => scroller.clientHeight || 600;
    const inset = mobile ? 4 : 8;
    scroller.scrollTop = Math.max(0, inset + (selected + 0.5) * stride - height() / 2);
    if (!virtual) return;
    const update = () => {
      const offset = Math.max(0, scroller.scrollTop - inset);
      const start = Math.max(0, Math.floor(offset / stride) - 6);
      const end = Math.min(count, Math.ceil((offset + height()) / stride) + 6);
      setRange(prev => prev.start === start && prev.end === end ? prev : { start, end });
    };
    update();
    scroller.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : undefined;
    observer?.observe(scroller);
    return () => { observer?.disconnect(); scroller.removeEventListener('scroll', update); };
  }, [loadingOutline, selected, stride, virtual, count, mobile, resource.resourceKey]);

  function jump(page: number, entry?: ReaderOutlineEntry) {
    if (mobile) dismissMobileSheet();
    else onClose();
    onJump(page, entry);
  }

  const title = t('章节');
  const start = virtual ? Math.min(range.start, count) : 0;
  const end = virtual ? Math.min(range.end, count) : count;
  const list = loadingOutline ? <div className="reader-outline-loading" role="status">{t('正在读取目录')}</div> :
    <ul className="reader-outline-list" ref={listRef} style={{ '--row-height': stride + 'px' } as CSSProperties}>
      {start > 0 && <li aria-hidden="true" style={{ height: start * stride }}/>}
      {Array.from({ length: end - start }, (_, offset) => {
        const index = start + offset;
        const entry = rows[index]?.entry;
        const page = rows[index]?.page ?? index;
        const target = resource.pages[page];
        return <li key={index} aria-posinset={index + 1} aria-setsize={count}>
          <button type="button" aria-current={selected === index ? (chapterList ? 'true' : 'page') : undefined}
            style={{ '--chapter-depth': Math.min(entry?.depth ?? 0, 5) } as CSSProperties} onClick={() => jump(page, entry)}>
            {showThumbs && target && <OutlineThumbnail watch={watch} page={target} currentPage={currentPage} source={resource.sourceType === 'pdf' ? source : undefined}/>}
            <span className="reader-outline-title">{entry?.title ?? readerPageCode(page, resource.total)}</span>
            <span className="reader-outline-page">{chapterList ? tr`第 ${page + 1} 页` : page + 1}</span>
          </button>
        </li>;
      })}
      {end < count && <li aria-hidden="true" style={{ height: (count - end) * stride }}/>}
    </ul>;

  if (mobile) return <MobileSheet title={title} side showHandle={false} overlayClassName="reader-outline-drawer" onClose={onClose}>{list}</MobileSheet>;
  return createPortal(
    <aside ref={panel} className="reader-tool-panel reader-display-sidebar reader-outline-sidebar" tabIndex={-1} role="dialog"
      aria-label={title} onKeyDown={event => event.stopPropagation()}>
      <div className="reader-sidebar-heading"><strong>{title}</strong></div>
      <div className="reader-sidebar-content">{list}</div>
    </aside>, document.body,
  );
}
