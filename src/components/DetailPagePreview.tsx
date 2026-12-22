import { queuePagePreview, readDesktopPreview } from '../reader/pagePreviewQueue';
import { t, tr } from '../i18n';
import { useEffect, useRef, useState } from "react";
import { isAndroid, singleTapNavigation } from "../platform";
import { getCachedMobilePagePreview, requestMobilePagePreview, type MobilePagePreviewRequest } from "../reader/mobilePagePreviews";
import type { 阅读页面项 } from "../types";
import type { DocumentSource } from '../reader/documentSource';
type 缩略图状态 = { status: "idle" | "loading" | "loaded" | "error"; url: string | null };

interface 资源详情缩略图Props {
  page: 阅读页面项;
  selected: boolean;
  selectable?: boolean;
  onSelect: () => void;
  onOpen: () => void;
  previewPriority?: number;
  eager?: boolean;
  nativeImage?: string | null;
  fallbackPreviewUrl?: string | null;
  deferColdLoad?: boolean;
  documentSource?: DocumentSource;
}

export default function 资源详情缩略图({ page, selected, selectable = true, onSelect, onOpen, previewPriority, eager = false, nativeImage, fallbackPreviewUrl, deferColdLoad = false, documentSource }: 资源详情缩略图Props) {
  const 容器 = useRef<HTMLButtonElement>(null);
  const [状态, 设置状态] = useState<缩略图状态>({ status: "idle", url: null });
  const 手机请求 = useRef<MobilePagePreviewRequest>();
  const 优先级 = useRef(16);
  const 手机模式 = isAndroid();
  优先级.current = previewPriority ?? (selected ? 0 : 16);

  useEffect(() => { 手机请求.current?.setPriority(优先级.current); }, [previewPriority, selected]);

  useEffect(() => {
    const 元素 = 容器.current;
    if (!元素) return;
    let 已取消 = false;
    let 已开始 = false;
    let 已完成 = false;
    let 取消排队: (() => void) | null = null;

    function 加载(): void {
      if (已开始) return;
      已开始 = true;
      设置状态({ status: "loading", url: null });
      const documentPage = documentSource && (page.type === 'pdf-page' || page.type === 'epub-chapter');
      if (手机模式 && !documentPage) {
        const cached = getCachedMobilePagePreview(page);
        if (cached) {
          已完成 = true;
          设置状态({ status: "loaded", url: cached });
          return;
        }
        if (deferColdLoad) return;
        const 请求 = requestMobilePagePreview(page, 优先级.current);
        手机请求.current = 请求;
        取消排队 = () => { 请求.cancel(); if (手机请求.current === 请求) 手机请求.current = undefined; };
        void 请求.promise.then(url => {
          if (!已取消 && 手机请求.current === 请求) { 已完成 = true; 设置状态({ status: "loaded", url }); }
        }, () => {
          if (!已取消 && 手机请求.current === 请求) 设置状态({ status: "error", url: null });
        });
        return;
      }
      取消排队 = queuePagePreview(async signal => {
        try {
          const url = documentPage
            ? await documentSource.readPreview(page.index, signal)
            : await readDesktopPreview(page, signal);
          if (!signal.aborted) {
            已完成 = true;
            设置状态({ status: "loaded", url });
          }
        } catch {
          if (!signal.aborted) 设置状态({ status: "error", url: null });
        }
      }, () => 优先级.current);
    }

    if (eager || typeof IntersectionObserver !== "function") {
      if (手机模式 && deferColdLoad && !(documentSource && (page.type === 'pdf-page' || page.type === 'epub-chapter'))) {
        const cached = getCachedMobilePagePreview(page);
        if (cached) { 已完成 = true; 设置状态({ status: "loaded", url: cached }); }
        return;
      }
      加载();
      return () => {
        已取消 = true;
        取消排队?.();
      };
    }

    const 观察器 = new IntersectionObserver((记录) => {
      if (!记录.some((项目) => 项目.isIntersecting)) {
        if (手机模式 && 已开始 && !已完成) {
          取消排队?.(); 取消排队 = null; 已开始 = false;
        }
        return;
      }
      if (!手机模式) 观察器.disconnect();
      加载();
    }, { rootMargin: "280px" });
    观察器.observe(元素);
    return () => {
      已取消 = true;
      取消排队?.();
      观察器.disconnect();
    };
  }, [page.archiveInnerPath, page.sourcePath, page.type, page.virtualPath, 手机模式 ? page.modifiedAt : undefined, 手机模式 ? page.pageId : undefined, documentSource ? page.index : undefined, documentSource, eager, deferColdLoad]);

  const 展示图 = 状态.status === "loaded" && 状态.url ? 状态.url : (fallbackPreviewUrl || null);
  return (
    <button
      ref={容器}
      type="button"
      className={`resource-detail-thumbnail ${selected ? "is-selected" : ""}`}
      aria-pressed={selectable ? selected : undefined}
      aria-label={tr`第 ${page.index + 1} 页：${page.name}`}
      onClick={event => {
        if (selectable) onSelect();
        if (singleTapNavigation() || (!selectable && event.detail === 0)) onOpen();
      }}
      onDoubleClick={() => { if (!singleTapNavigation()) onOpen(); }}
    >
      <span className={`resource-detail-thumbnail-image thumbnail-${展示图 ? 'loaded' : nativeImage ? 'native' : 状态.status}`} data-native-preview={展示图 ? undefined : nativeImage || undefined}>
        {展示图 ? (
          <img src={展示图} alt="" draggable={false} decoding={状态.status === "loaded" ? "async" : "sync"} />
        ) : 状态.status === "error" ? (
          <span title={tr`预览不可用，${t(singleTapNavigation() ? "点击" : "双击")}仍可尝试阅读`} aria-hidden="true">!</span>
        ) : (
          <span className="resource-detail-thumbnail-skeleton" aria-hidden="true" />
        )}
      </span>
      <span className="resource-detail-thumbnail-caption">
        <strong>{page.index + 1}</strong>
        <span className="resource-detail-thumbnail-name" title={page.name}>{page.name}</span>
      </span>
    </button>
  );
}
