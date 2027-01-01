import { cancelPanoramaBatch, schedulePanoramaBatch, type PanoramaBatch } from '../android/panoramaBatch';
import ReaderDisplaySidebar from '../components/ReaderDisplaySidebar';
import ReaderOutlineSidebar from '../components/ReaderOutlineSidebar';
import type { ReaderOutlineEntry } from '../reader/readerOutline';
import '../styles/readerSplit.css';
import ReaderPageCrop from '../components/ReaderPageCrop';
import { adjacentSplitPosition, splitHalf, splitPart, splitIdentity, parseSplitIdentity, SPLIT_WIDE_RATIO, type SplitPart } from '../../electron/shared/splitPages';
import { matchesShortcut, resolveDesktopShortcuts, type DesktopShortcutOverrides } from '../../electron/shared/desktopShortcuts';
import { animationFinished } from '../reader/animationFinished';
import { useReadableNeighbours } from '../hooks/useReadableNeighbours';
import ReaderBookSwitch from '../components/ReaderBookSwitch';
import { resourcePosition } from "../reader/originalDirectoryContext";
import { useOriginalDirectoryContext } from "../hooks/useOriginalDirectoryContext";
import { uiOptions } from '../i18n';
import { createWheelPageTurnState, consumeWheelPageTurn, resetWheelPageTurnState } from '../reader/wheelPageTurn';
import { queueDesktopDecode, prioritizeDesktopDecodes } from '../reader/desktopDecodeQueue';
import { preferNativeImageDisplay } from '../reader/largeImagePolicy';
import { preferDesktopViewportDisplay } from '../reader/desktopDisplayPolicy';
import { alignSpreadDisplayRasters } from '../reader/displayGeometry';
import { abortable } from '../reader/abortable';
import useMobileReaderAutoHide from '../hooks/useMobileReaderAutoHide';
import { tr, t } from '../i18n';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import type {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  WheelEvent as ReactWheelEvent,
} from "react";
import ArrowIcon from "../ArrowIcon";
import GlassSelect from "../GlassSelect";
import { canPairPages, fitPage, fitSpread, fitPanorama, panoramaScrollBounds } from "../reader/layout";
import { clampPage as 限制索引, normalizeGroup as 规范化页组主索引, groupIndices as 计算页组索引, progressGroup as 进度页组, nextGroup as 计算下一页组主索引, previousGroup as 计算上一页组主索引 } from "../reader/pageGroups";
import ReaderChapter from "../components/ReaderChapter";
import ReaderCanvas from "../components/ReaderCanvas";
import ReaderTools from "../components/ReaderTools";
import MarqueeTitle from "../components/MarqueeTitle";
import { entryPages, shouldRetainEntryViewport, type EntryHold, type EntryPose } from '../android/panoramaEntry';
import { isAndroid, isNativeMobile, primaryModifier } from "../platform";
import { androidCall, androidNotify, hasAndroidRenderer } from '../android/bridge';
import { prepareNativeReaderPage, readerRequestCancelled } from '../android/readerRequests';
import { nativePanoramaWindow, nativeReaderBodyCapacity } from '../android/readerWindow';
import useNativeReaderSurface, { useNativeReaderSession } from '../android/useNativeReaderSurface';
import { nativeEvictionOrder, nativePreloadWindow, desktopPreloadWindow } from '../reader/preloadWindow';
import useMobileLayout from "../hooks/useMobileLayout";
import { mobileNavigationEpoch } from '../hooks/mobileNavigation';
import useReaderVolumeKeys from "../hooks/useReaderVolumeKeys";
import ReaderControlsSurface from "../components/ReaderControlsSurface";
import ReaderProgressRail from "../components/ReaderProgressRail";
import MobileReaderPreviews from "../components/MobileReaderPreviews";
import { consumeDismissGesture } from "../hooks/consumeDismissGesture";
import useReaderZoom, { isReaderCenter } from "../hooks/useReaderZoom";
import useReaderDoubleTap from "../hooks/useReaderDoubleTap";
import { readerTapDirection } from '../reader/tapZones';
import { readerMotionStyle } from '../reader/cssMotion';
import useMobilePageSwipe from '../hooks/useMobilePageSwipe';
import ReaderSwipePreview from '../components/ReaderSwipePreview';
import ReaderImageEffects, { decodeReaderImage, GammaFilter } from "../components/ReaderImageEffects";
import { useAutoRead } from "../reader/useAutoRead";
import { flushReaderAutoRead, saveReaderAutoRead } from "../reader/autoReadSettings";
import { DEFAULT_ADJUSTMENTS, DEFAULT_DESKTOP_PREVIEW_WIDTH, DEFAULT_MOBILE_PREVIEW_WIDTH, normalizeAdjustments, normalizeAutoRead, normalizePanoramaPageStep, type AutoReadOptions, normalizePageSort, pageIdentity, resolvePageIndex, type PageSort } from "../../electron/shared/readerPreferences";
import { useReaderDocument } from "../reader/useReaderDocument";
import { advanceInertia, advancePanoramaInertia, desktopPanoramaInertiaTime, estimateReleaseVelocity, estimateTouchVelocity, touchReleaseSample, mouseDragGain, acceleratedMouseVelocity, touchDragGain, acceleratedTouchVelocity, touchInertiaTime, MAX_MOTION_SPEED, MIN_MOTION_SPEED, MOTION_SAMPLE_WINDOW_MS } from "../reader/motion";
import { afterDisplaySamplingMotion, holdDisplayInertia, holdDisplaySampling, noteDisplaySamplingMotion, warmDisplaySampling } from "../reader/displaySampling";
import { warmImageProcessing } from "../reader/processingClient";
import type {
  AppSettings,
  ReaderViewState,
  ReadingProgress,
  阅读流向,
  阅读打开上下文,
  阅读器缩放模式,
  阅读页面项,
  阅读资源结果,
} from "../types";

interface ReaderPageProps {
  resource: 阅读资源结果 | null;
  initialPageIndex: number;
  openContext: 阅读打开上下文 | null;
  isActive: boolean;
  interactive?: boolean;
  entryPending?: boolean;
  recordProgress?: boolean;
  onSwitchResource: (
    resource: 阅读资源结果,
    initialPageIndex: number,
    context: 阅读打开上下文,
    motionEpoch?: number,
  ) => void;
  onBack: () => void;
  onReady?: () => void;
  onProgressSaved: (progress: ReadingProgress) => void;
  onBookmarksChanged: () => void;
}

interface 可用区域尺寸 {
  width: number;
  height: number;
}

interface 页面图片状态 {
  url: string;
  error: string | null;
  loading: boolean;
  width?: number;
  height?: number;
  html?: string;
  decodedBytes?: number;
  nativeCacheLimitBytes?: number;
  nativeTarget?: {width:number;height:number;contain:boolean;fitAxis?:'width'|'height'};
  encodedBytes?: number;
  decodedImage?: HTMLImageElement;
  canvas?: HTMLCanvasElement;
  native?: boolean;
  prefetchFailed?: boolean;
  animated?: boolean;
  staticJpeg?: boolean;
  serialSampling?: boolean;
}

function isLargeArchiveJpeg(page: 阅读页面项, size: { width?: number; height?: number }) {
  return page.type === 'archive-image' && /\.jpe?g$/i.test(page.name)
    && Boolean(size.width && size.height) && preferNativeImageDisplay(size.width, size.height);
}

function canSampleJpeg(page: 阅读页面项, state: Pick<页面图片状态, 'url' | 'width' | 'height' | 'animated' | 'staticJpeg'>) {
  return state.staticJpeg && !state.animated && state.url.startsWith('omicomic-image://page/')
    && (page.type === 'archive-image' || page.type === 'folder-image')
    && Boolean(state.width && state.height) && preferNativeImageDisplay(state.width, state.height)
    && !preferDesktopViewportDisplay(state.width, state.height);
}

function canDirectSamplePanorama(page: 阅读页面项, state: Pick<页面图片状态, 'url' | 'width' | 'height' | 'animated'>) {
  return !state.animated && state.url.startsWith('omicomic-image://page/')
    && (page.type === 'archive-image' || page.type === 'folder-image')
    && !/\.gif$/i.test(page.name)
    && Boolean(state.width && state.height)
    && (state.width! * state.height!) > 12_000_000
    && !preferDesktopViewportDisplay(state.width, state.height);
}

interface 页面原始尺寸 {
  width: number;
  height: number;
}

interface 可显示页组 {
  indices: number[];
  visualIndices: number[];
  pages: 阅读页面项[];
}

interface 页组加载状态 {
  status: "idle" | "loading" | "ready" | "error";
  requestId: number;
  pageGroupKey: string;
  message?: string;
}

interface 全景拖动状态 {
  active: boolean;
  pointerId: number;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  lastX: number;
  lastY: number;
  lastTime: number;
  velocityX: number;
  velocityY: number;
  startOffset: number;
  distance: number;
  boundaryPull: number;
  pointerType: string;
  samples: 全景速度采样[];
}

interface 全景速度采样 {
  x: number;
  y: number;
  time: number;
}

interface 模式2预热请求 {
  centerIndex: number;
  direction: -1 | 0 | 1;
  intensity: number;
}

type 页面图片任务结果 = { pageIndex: number; state: 页面图片状态 };
type 页面图片任务优先级 = 0 | 1;

interface 页面图片调度任务 {
  页面: 阅读页面项;
  优先级: 页面图片任务优先级;
  排队顺序: number;
  调度代号: number;
  promise: Promise<页面图片任务结果>;
  完成: (结果: 页面图片任务结果) => void;
  消费者: Array<{ 已取消: () => boolean; 优先级: 页面图片任务优先级 }>;
  controller: AbortController;
}

interface 模式2页面几何 {
  页面尺寸: Array<{ width: number; height: number }>;
  页面长度: number[];
  页面前缀长度: number[];
  页面中心: number[];
}

interface 模式2几何上下文 {
  resourceKey: string | null;
  flow: 阅读流向;
}

const 跨页横图比例阈值 = 1.3;
const 页组加载超时毫秒 = 10000;
const NeeView惯性最小速度 = MIN_MOTION_SPEED;
const NeeView最大惯性速度 = MAX_MOTION_SPEED;
const NeeView速度采样窗口毫秒 = MOTION_SAMPLE_WINDOW_MS;
const NeeView速度采样上限 = 512;
const 模式2跳转动画毫秒 = 190;
const 模式2离场动画毫秒 = 210;
const 模式2滑入动画毫秒 = 320;
const 模式2聚拢动画毫秒 = 240;
const 模式2跳转缩放 = 0.97;
const 模式2快速预热最小间隔毫秒 = 32;
let 下一个阅读器会话Id = Date.now();

function 创建全景聚拢动画(页面: HTMLElement, 中心矩形: DOMRect, 纵向: boolean, 距离: number, 中心页: boolean, 延迟 = 中心页 ? 0 : 120, 预设侧向?: number, 起始缩放 = 模式2跳转缩放): Animation {
  let 侧向: number;
  if (预设侧向 !== undefined) {
    侧向 = 预设侧向;
  } else {
    const 矩形 = 页面.getBoundingClientRect();
    侧向 = Math.sign(纵向
      ? 矩形.top + 矩形.height / 2 - 中心矩形.top - 中心矩形.height / 2
      : 矩形.left + 矩形.width / 2 - 中心矩形.left - 中心矩形.width / 2);
  }
  const x = 中心页 || 纵向 ? 0 : 侧向 * 距离;
  const y = 中心页 || !纵向 ? 0 : 侧向 * 距离;
  const 起点变换 = 起始缩放 === 1
    ? `translate3d(${x}px, ${y}px, 0)`
    : `translate3d(${x}px, ${y}px, 0) scale(${起始缩放})`;
  const 终点变换 = 起始缩放 === 1
    ? "translate3d(0, 0, 0)"
    : "translate3d(0, 0, 0) scale(1)";
  return 页面.animate([
    { transform: 起点变换, opacity: 中心页 ? 1 : 0.84 },
    { transform: 终点变换, opacity: 1 },
  ], {
    duration: 中心页 ? 220 : 模式2聚拢动画毫秒,
    delay: 延迟,
    easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both",
  });
}
let 下一个页面读取Id = 0;

function 计算模式2几何补偿偏移(
  原几何: 模式2页面几何,
  新几何: 模式2页面几何,
  锚点索引: number,
  原偏移: number,
  视口长度: number,
  锚点偏离中心 = 0,
): number {
  const 页面总数 = Math.min(原几何.页面长度.length, 新几何.页面长度.length);
  if (页面总数 <= 0) return 原偏移;
  const 安全锚点 = 限制索引(锚点索引, 页面总数);
  const 原锚点 = 原几何.页面中心[安全锚点];
  const 新锚点 = 新几何.页面中心[安全锚点];
  if (!Number.isFinite(原锚点) || !Number.isFinite(新锚点)) return 原偏移;

  const 原视口中心 = 原锚点 - 原偏移 + 锚点偏离中心;
  let 左 = 0;
  let 右 = 页面总数;
  while (左 < 右) {
    const 中间 = Math.floor((左 + 右) / 2);
    if ((原几何.页面前缀长度[中间 + 1] ?? Number.POSITIVE_INFINITY) <= 原视口中心) 左 = 中间 + 1;
    else 右 = 中间;
  }
  const 视口页面索引 = 限制索引(左, 页面总数);
  const 原页面起点 = 原几何.页面前缀长度[视口页面索引] ?? 0;
  const 原页面长度 = Math.max(1, 原几何.页面长度[视口页面索引] ?? 1);
  const 页内比例 = Math.min(Math.max((原视口中心 - 原页面起点) / 原页面长度, 0), 1);
  const 新页面起点 = 新几何.页面前缀长度[视口页面索引] ?? 0;
  const 新页面长度 = Math.max(1, 新几何.页面长度[视口页面索引] ?? 1);
  const 新视口中心 = 新页面起点 + 新页面长度 * 页内比例 - 锚点偏离中心;
  const 未限制偏移 = 新锚点 - 新视口中心;
  const 首页中心 = 新几何.页面中心[0] ?? 新锚点;
  const 尾页中心 = 新几何.页面中心[页面总数 - 1] ?? 新锚点;
  const 边界 = panoramaScrollBounds(首页中心, 尾页中心, 新几何.页面长度[0], 新几何.页面长度[页面总数 - 1], 视口长度, 新锚点);
  return Math.min(
    Math.max(未限制偏移, 边界.min),
    边界.max,
  );
}

const 默认阅读器设置: Pick<
  AppSettings,
  "readerDefaultFitMode" | "readerPageMode" | "doublePageFirstSingle" | "doublePageDirection"
  | "readerDefaultFlow" | "readerDefaultPanorama" | "readerDefaultImmersive"
  | "smartDetectSpreadPage" | "wheelPageTurn" | "immersiveAutoHide" | "immersiveAutoHideDelay"
  | "readerHideFooterControls" | "readerHideImmersiveProgress" | "readerMemoryCacheSizeMb"
  | "readerPreloadPages" | "readerImageLoadConcurrency" | "bookSwitchButtonOpacity" | "readerAutoRead"
  | "desktopReaderAutoHide" | "readerVolumeKeys" | "readerVolumeKeysReversed" | "desktopShortcuts"
  | "readerVolumePanoramaPages" | "desktopReaderPreviews" | "desktopHidePreviewOnRailClick" | "desktopPreviewWidth" | "mobileReaderPreviews" | "mobileHidePreviewOnRailClick" | "mobilePreviewWidth" | "mobileReaderAutoHide" | "mobilePanoramaTapPaging" | "mobileReaderDoubleTapZoom" | "mobileTitleMarquee"
> = {
  desktopReaderAutoHide: false,
  desktopShortcuts: {},
  readerVolumePanoramaPages: 1,
  desktopReaderPreviews: true,
  desktopHidePreviewOnRailClick: false,
  desktopPreviewWidth: DEFAULT_DESKTOP_PREVIEW_WIDTH,
  mobileReaderPreviews: true,
  mobileHidePreviewOnRailClick: false,
  mobileReaderAutoHide: true,
  mobileReaderDoubleTapZoom: true,
  mobileTitleMarquee: false,
  mobilePreviewWidth: DEFAULT_MOBILE_PREVIEW_WIDTH,
  readerVolumeKeys: false,
  readerVolumeKeysReversed: false,
  mobilePanoramaTapPaging: false,
  readerDefaultFitMode: "fit-window",
  readerPageMode: "single",
  readerDefaultFlow: "horizontal",
  readerDefaultPanorama: false,
  readerDefaultImmersive: false,
  doublePageFirstSingle: false,
  doublePageDirection: "left-to-right",
  smartDetectSpreadPage: true,
  wheelPageTurn: true,
  immersiveAutoHide: false,
  immersiveAutoHideDelay: 3000,
  readerHideFooterControls: false,
  readerHideImmersiveProgress: false,
  readerMemoryCacheSizeMb: 200,
  readerPreloadPages: 5,
  readerImageLoadConcurrency: 4,
  bookSwitchButtonOpacity: 40,
};

function 创建默认阅读视图(设置: AppSettings | typeof 默认阅读器设置): ReaderViewState {
  return {
    fitMode: 设置.readerDefaultFitMode,
    pageMode: 设置.readerPageMode,
    pageDirection: 设置.doublePageDirection,
    flow: 设置.readerDefaultFlow,
    panorama: 设置.readerDefaultPanorama,
    immersive: 设置.readerDefaultImmersive,
  };
}

function 创建初始阅读状态(
  resource: 阅读资源结果 | null,
  initialPageIndex: number,
  设置 = resource?.readerInit?.settings ?? 默认阅读器设置,
  进度 = resource?.readerInit?.progress ?? null,
) {
  const 保存视图 = 进度?.readerViewState ?? 创建默认阅读视图(设置);
  const 请求半页 = parseSplitIdentity(resource?.requestedPageId).half;
  const 原视图 = { ...保存视图, autoRead: normalizeAutoRead(设置.readerAutoRead ?? 保存视图.autoRead), ...(进度?.currentPageIndex !== initialPageIndex ? { splitPageHalf: undefined } : {}), ...(!isAndroid() ? { immersive: 设置.readerDefaultImmersive === true } : {}) };
  const 视图: ReaderViewState = 请求半页 ? { ...原视图, splitWidePages: true, splitPageHalf: 请求半页, pageMode: 'single', panorama: false } : 原视图;
  const 恢复保存位置 = !resource?.requestedPageId && 进度?.currentPageIndex === initialPageIndex;
  const 索引 = resource ? resolvePageIndex(resource.pages,
    resource.requestedPageId ?? (恢复保存位置 ? 进度?.currentPageId : undefined),
    恢复保存位置 ? 进度?.currentPageName : undefined, initialPageIndex) : 0;
  return {
    视图,
    索引: 限制索引(索引, resource?.total ?? 0),
    配对起点: resource && 进度?.currentPageIndex === 索引
      ? resolvePageIndex(resource.pages, 视图.pairingAnchorId, undefined, 视图.pairingAnchor ?? 索引) : 索引,
    设置: {
      readerDefaultFitMode: 设置.readerDefaultFitMode,
      readerPageMode: 视图.pageMode,
      readerDefaultFlow: 设置.readerDefaultFlow,
      readerDefaultPanorama: 设置.readerDefaultPanorama,
      readerDefaultImmersive: 设置.readerDefaultImmersive,
      doublePageFirstSingle: 设置.doublePageFirstSingle,
      doublePageDirection: 视图.pageDirection,
      smartDetectSpreadPage: 设置.smartDetectSpreadPage,
      wheelPageTurn: 设置.wheelPageTurn,
      immersiveAutoHide: 设置.immersiveAutoHide,
      immersiveAutoHideDelay: 设置.immersiveAutoHideDelay,
      readerHideFooterControls: 设置.readerHideFooterControls,
      readerHideImmersiveProgress: 设置.readerHideImmersiveProgress,
      readerMemoryCacheSizeMb: 设置.readerMemoryCacheSizeMb,
      readerPreloadPages: 设置.readerPreloadPages,
      readerImageLoadConcurrency: 设置.readerImageLoadConcurrency,
      bookSwitchButtonOpacity: 设置.bookSwitchButtonOpacity,
      readerVolumeKeys: Boolean(设置.readerVolumeKeys),
      readerVolumeKeysReversed: Boolean(设置.readerVolumeKeysReversed),
      mobilePanoramaTapPaging: Boolean(设置.mobilePanoramaTapPaging),
      mobileReaderDoubleTapZoom: 设置.mobileReaderDoubleTapZoom !== false,
      readerVolumePanoramaPages: normalizePanoramaPageStep(设置.readerVolumePanoramaPages),
      readerAutoRead: 视图.autoRead,
      desktopReaderPreviews: 设置.desktopReaderPreviews !== false,
      desktopHidePreviewOnRailClick: 设置.desktopHidePreviewOnRailClick === true,
      desktopPreviewWidth: 设置.desktopPreviewWidth ?? DEFAULT_DESKTOP_PREVIEW_WIDTH,
      mobileReaderPreviews: 设置.mobileReaderPreviews !== false,
      mobileHidePreviewOnRailClick: 设置.mobileHidePreviewOnRailClick === true,
      mobileReaderAutoHide: 设置.mobileReaderAutoHide !== false,
      mobileTitleMarquee: 设置.mobileTitleMarquee === true,
      desktopReaderAutoHide: 设置.desktopReaderAutoHide === true,
      desktopShortcuts: 设置.desktopShortcuts ?? {},
      mobilePreviewWidth: 设置.mobilePreviewWidth ?? DEFAULT_MOBILE_PREVIEW_WIDTH,
    },
  };
}

function ReaderPage({
  resource: 输入资源,
  initialPageIndex,
  openContext: requestedOpenContext,
  isActive,
  interactive = true,
  entryPending = false,
  recordProgress = true,
  onSwitchResource,
  onBack,
  onReady,
  onProgressSaved,
  onBookmarksChanged,
}: ReaderPageProps) {
  const openContext = useOriginalDirectoryContext(输入资源, requestedOpenContext, isActive);
  const 手机布局 = useMobileLayout();
  const [手机工具栏可见, 设置手机工具栏可见] = useState(false);
  const [手机阅读设置打开, 设置手机阅读设置打开] = useState(false);
  const [章节侧栏打开, 设置章节侧栏打开] = useState(false);
  const [预览资源, 设置预览资源] = useState<string | null>(null);
  const [预览条拖动中, 设置预览条拖动中] = useState(false);
  const { resource, source: 文档源, loading: 文档加载中, error: 文档错误 } = useReaderDocument(输入资源,initialPageIndex,isAndroid()&&输入资源?.sourceType==='epub'&&(!interactive||entryPending));
  // The manifest already carries settings and saved progress. Use them for the
  // initial DOM too, before the reader is revealed or any pixels are decoded.
  const 初始阅读状态 = useMemo(() => 创建初始阅读状态(resource, initialPageIndex), [resource, initialPageIndex]);
  const 原生图片核心 = isAndroid() && hasAndroidRenderer() && resource?.sourceType !== 'pdf' && (resource?.sourceType !== 'epub' && resource?.sourceType!=='mobi');
  const 原生全景核心 = 原生图片核心 || Boolean(isAndroid() && hasAndroidRenderer() && 文档源?.nativePdfEnabled);
  const 模式2预热最小间隔毫秒 = 模式2快速预热最小间隔毫秒;
  const [当前索引, 设置当前索引] = useState(初始阅读状态.索引);
  const [页面图片状态表, 提交页面图片状态表] = useState<Record<number, 页面图片状态>>({});
  const [可显示页组, 设置可显示页组] = useState<可显示页组 | null>(null);
  const [页面解码完成, 设置页面解码完成] = useState<Record<number,string>>({});
  const [页面显示准备完成, 设置页面显示准备完成] = useState<Record<number,string>>({});
  const [已呈现资源Key, 设置已呈现资源Key] = useState<string | null>(null);
  const 已呈现资源Key引用 = useRef<string | null>(null);
  已呈现资源Key引用.current = 已呈现资源Key;
  const 入场紧邻预热资源Key = useRef<string | null>(null);
  const 漫画首屏优先 = resource?.sourceType !== 'epub' && resource?.sourceType !== 'mobi';
  const 后台预读已启用 = isActive && interactive && recordProgress && 已呈现资源Key === resource?.resourceKey;
  if (!isActive || 后台预读已启用 || (入场紧邻预热资源Key.current && 入场紧邻预热资源Key.current !== resource?.resourceKey)) {
    入场紧邻预热资源Key.current = null;
  } else if (interactive && entryPending && !recordProgress && 原生图片核心 && resource) {
    入场紧邻预热资源Key.current = resource.resourceKey;
  }
  const 手机页面元素 = useRef(new Map<number,HTMLElement>());
  const [, 设置页组加载状态] = useState<页组加载状态>({
    status: "idle",
    requestId: 0,
    pageGroupKey: "",
  });
  const [页面尺寸表, 提交页面尺寸表] = useState<Record<string, 页面原始尺寸>>({});
  const [错误信息, 设置错误信息] = useState<string | null>(null);
  const [书签错误, 设置书签错误] = useState<string | null>(null);
  const [进度保存错误, 设置进度保存错误] = useState<string | null>(null);
  const [当前页已书签, 设置当前页已书签] = useState(false);
  const [书签处理中, 设置书签处理中] = useState(false);
  const [缩放模式, 设置缩放模式] = useState<阅读器缩放模式>(初始阅读状态.视图.fitMode);
  const [可用区域, 设置可用区域] = useState<可用区域尺寸>({ width: 0, height: 0 });
  const 显示缩放缓存用量 = useRef(new Map<string,number>());
  const 显示缩放统计等待 = useRef(() => {});
  const 显示缩放统计有效 = useRef(true);
  const [显示缩放缓存字节, 设置显示缩放缓存字节] = useState(0);
  useLayoutEffect(() => { 显示缩放统计有效.current = true; return () => { 显示缩放统计有效.current = false; 显示缩放统计等待.current(); }; }, []);
  function 更新显示缩放缓存(页面Key: string, 字节: number): void {
    if (!显示缩放统计有效.current) return;
    if ((显示缩放缓存用量.current.get(页面Key) ?? 0) === 字节) return;
    if (字节) 显示缩放缓存用量.current.set(页面Key,字节); else 显示缩放缓存用量.current.delete(页面Key);
    显示缩放统计等待.current();
    显示缩放统计等待.current = afterDisplaySamplingMotion(() => {
      if (显示缩放统计有效.current) 设置显示缩放缓存字节([...显示缩放缓存用量.current.values()].reduce((sum,n)=>sum+n,0));
    });
  }
  const [页码输入, 设置页码输入] = useState(String(初始阅读状态.索引 + 1));
  const [阅读器设置, 设置阅读器设置] = useState(初始阅读状态.设置);
  const [沉浸模式, 设置沉浸模式] = useState(初始阅读状态.视图.immersive);
  const [顶部栏可见, 设置顶部栏可见] = useState(!初始阅读状态.视图.immersive);
  const [底部栏可见, 设置底部栏可见] = useState(!初始阅读状态.视图.immersive);
  const [页码输入聚焦, 设置页码输入聚焦] = useState(false);
  const 页码输入已修改 = useRef(false);
  const [阅读流向, 设置阅读流向] = useState<阅读流向>(初始阅读状态.视图.flow);
  const [全景模式, 设置全景模式] = useState(初始阅读状态.视图.panorama);
  const [拆分宽页, 设置拆分宽页] = useState(初始阅读状态.视图.splitWidePages === true);
  const [拆页位置, 设置拆页位置] = useState<Record<number, SplitPart>>({ [初始阅读状态.索引]: splitPart(初始阅读状态.视图.splitPageHalf, 初始阅读状态.视图.pageDirection === 'right-to-left') });
  const [旋转角度, 设置旋转角度] = useState(0);
  const [锁定旋转, 设置锁定旋转] = useState(false);
  const [工具面板打开, 设置工具面板打开] = useState(false);
  const [桌面阅读设置打开, 设置桌面阅读设置打开] = useState(false);
  const [双页配对起点, 设置双页配对起点] = useState(初始阅读状态.配对起点);
  const [页面排序, 设置页面排序] = useState<PageSort>(normalizePageSort(初始阅读状态.视图.pageSort));
  const [画面调整, 设置画面调整] = useState(() => 手机布局
    ? { ...normalizeAdjustments(resource?.readerInit?.settings.mobileImageAdjustments), enabled: true }
    : normalizeAdjustments(resource?.readerInit?.settings.readerImageAdjustments));
  const 手机阅读进度调整 = 手机布局 ? 画面调整 : undefined;
  const 全局调整待保存 = useRef<typeof DEFAULT_ADJUSTMENTS | null>(null);
  const 全局调整保存计时 = useRef<ReturnType<typeof setTimeout>>();
  const 全局调整写入任务 = useRef<Promise<void>>();
  function 保存全局调整(): Promise<void> | undefined {
    clearTimeout(全局调整保存计时.current);
    const value = 全局调整待保存.current;
    全局调整待保存.current = null;
    if (value) 全局调整写入任务.current = window.omicomic.updateSettings(手机布局
      ? { mobileImageAdjustments: value } : { readerImageAdjustments: value }).then(result => {
      if (!result.ok) 设置进度保存错误(result.error.message);
    }).catch(() => 设置进度保存错误("画面设置保存失败，请重试。"));
    return 全局调整写入任务.current;
  }
  useEffect(() => {
    window.addEventListener('omi-pause',保存全局调整);
    window.addEventListener('pagehide',保存全局调整);
    return () => {
      window.removeEventListener('omi-pause',保存全局调整);
      window.removeEventListener('pagehide',保存全局调整);
      void 保存全局调整();
    };
  }, []);
  const [自动阅读设置, 设置自动阅读设置] = useState(normalizeAutoRead(初始阅读状态.视图.autoRead));
  const 全景翻页步长 = normalizePanoramaPageStep(阅读器设置.readerVolumePanoramaPages);
  const 启用页面预览 = 手机布局 ? 阅读器设置.mobileReaderPreviews !== false : 阅读器设置.desktopReaderPreviews !== false;
  const 点击进度条不显示预览 = 手机布局 ? Boolean(阅读器设置.mobileHidePreviewOnRailClick) : Boolean(阅读器设置.desktopHidePreviewOnRailClick);
  const 页面预览打开 = isActive && interactive && 启用页面预览 && 预览资源 === resource?.resourceKey;
  useEffect(() => {
    if (!页面预览打开 && 预览资源 !== null) 设置预览资源(null);
  }, [页面预览打开, 预览资源]);
  const 阅读面板打开 = useRef(false);
  const 伽马滤镜Id = `reader-gamma-${useId().replace(/:/g, '')}`;
  const [跨本提示, 设置跨本提示] = useState<"previous" | "next" | null>(null);
  const [阅读视图已加载资源Key, 设置阅读视图已加载资源Key] = useState<string | null>(null);
  const 全景拖动中引用 = useRef(false);
  const 全景拖动采样保持 = useRef<(() => void) | null>(null);
  const 全景滚轮采样保持 = useRef<(() => void) | null>(null);
  const 全景滚轮惯性保持 = useRef<(() => void) | null>(null);
  const 全景滚轮待处理增量 = useRef(0);
  const 全景滚轮残余位移 = useRef(0);
  const 全景滚轮上帧时间 = useRef(0);
  const 全景滚轮上次事件时间 = useRef(0);
  const 全景滚轮动画帧 = useRef<number | null>(null);
  const [全景窗口中心索引, 设置全景窗口中心索引] = useState(初始阅读状态.索引);
  const [全景可见索引, 设置全景可见索引] = useState(初始阅读状态.索引);
  const 全景动画启用引用 = useRef(true);
  const [进度拖动比例, 设置进度拖动比例] = useState<number | null>(null);
  const [进度条拖动中, 设置进度条拖动中] = useState(false);
  const [进度条按下中, 设置进度条按下中] = useState(false);
  const [桌面进度拖动中, 设置桌面进度拖动中] = useState(false);
  const 加载序号 = useRef(0);
  const 阅读视图初始化序号 = useRef(0);
  const 阅读视图已加载资源Key引用 = useRef<string | null>(null);
  const 沉浸全屏同步序号 = useRef(0);
  const 滚轮翻页状态 = useRef(createWheelPageTurnState());
  const 相邻资源切换中 = useRef(false);
  const 阅读区域 = useRef<HTMLDivElement>(null);
  const 原生缩放动画可用引用 = useRef(false);
  const 当前页组原生渲染引用 = useRef(false);
  const 自由缩放 = useReaderZoom(阅读区域, `${resource?.resourceKey}:${缩放模式}:${全景模式}:${阅读流向}`, {panorama:全景模式,vertical:阅读流向==='vertical',pageSwipe:手机布局&&!全景模式,doubleTapZoom:isNativeMobile(),nativeZoomAnim:()=>原生缩放动画可用引用.current,suppressPanoramaPan:isAndroid()?(x,y)=>{const area=原生全景手势区域.current;return Boolean(area&&x>=area[0]&&x<area[2]&&y>=area[1]&&y<area[3]);}:undefined,rotation:全景模式?0:旋转角度,domRotated:()=>!当前页组原生渲染引用.current,onBegin:()=>取消全景异步导航(true)});
  const 上次全景几何缩放 = useRef(自由缩放.scale);
  const 全景页面流 = useRef<HTMLDivElement>(null);
  const 保存进度定时器 = useRef<number | null>(null);
  const 待保存进度 = useRef<(ReadingProgress & { preservePageProgress?: boolean }) | null>(null);
  const 最新阅读进度快照 = useRef<(ReadingProgress & { preservePageProgress?: boolean }) | null>(null);
  const 书签入口保留状态 = useRef<{ resourceKey: string; landingPageIndex: number; landingHalf?: string; turned: boolean } | null>(null);
  const 顶部栏隐藏定时器 = useRef<number | null>(null);
  const 底部栏隐藏定时器 = useRef<number | null>(null);
  const 阅读器会话Id = useRef(下一个阅读器会话Id++);
  useLayoutEffect(() => {
    if (isAndroid() || !isActive) return;
    warmDisplaySampling();
    if (画面调整.enabled && (画面调整.sharpen > 0 || 画面调整.denoise > 0)) warmImageProcessing();
  }, [isActive, resource?.resourceKey, 画面调整.enabled, 画面调整.sharpen, 画面调整.denoise]);
  useLayoutEffect(()=>{文档源?.setReaderSession(阅读器会话Id.current,全景模式?(阅读流向==='vertical'?'width':'height'):undefined);},[文档源,全景模式,阅读流向]);
  // Configure the session before readerSeek. Native ignores seeks for unknown sessions.
  const 原生绘制启用=原生图片核心||原生全景核心||Object.values(页面图片状态表).some(page=>page.native);
  useNativeReaderSession(阅读器会话Id.current,原生绘制启用,isActive&&interactive,阅读器设置,画面调整);
  const 进度拖动指针Id = useRef<number | null>(null);
  const 进度手势 = useRef<{x:number; moved:boolean; rail?:DOMRect; railElement?:HTMLDivElement} | null>(null);
  const 待处理进度拖动比例 = useRef<number | null>(null);
  const 进度拖动动画帧 = useRef<number | null>(null);
  const 上次快速拖条发送Seek = useRef(false);
  const 上次原生窗口已发 = useRef('');
  const 进度跳转序号 = useRef(0);
  const 原生进度拖动目标 = useRef(-1);
  const 全景拖动 = useRef<全景拖动状态>({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    currentX: 0,
    currentY: 0,
    lastX: 0,
    lastY: 0,
    lastTime: 0,
    velocityX: 0,
    velocityY: 0,
    startOffset: 0,
    distance: 0,
    boundaryPull: 0,
    pointerType: "mouse",
    samples: [],
  });
  const 全景拖动动画帧 = useRef<number | null>(null);
  const 全景惯性动画帧 = useRef<number | null>(null);
  const 全景惯性采样保持 = useRef<(() => void) | null>(null);
  const 全景惯性上帧时间 = useRef(0);
  const 全景切换定时器 = useRef<number | null>(null);
  const 全景滚轮结束定时器 = useRef<number | null>(null);
  const 全景跳转动画列表 = useRef<Animation[]>([]);
  const [全景场景版本, 更新全景场景版本] = useState(0);
  const 全景入场聚拢 = useRef<{ fixed?: number[]; exposed?: Set<HTMLElement>; key: string; index: number; flow: 阅读流向; pages: HTMLElement[]; animations: Animation[]; started: boolean } | null>(null);
  const 全景单页动画 = useRef<{ frame: number; cancel: () => void } | null>(null);
  const 全景跳转幽灵 = useRef<HTMLElement | null>(null);
  const 阅读区尺寸刷新动画帧 = useRef<number | null>(null);
  const 全景偏移引用 = useRef(0);
  const PDF全景待对齐页顶 = useRef<number | null>(null);
  const 全景当前锚点引用 = useRef(0);
  const 全景屏幕原点 = useRef({ x: 0, y: 0 });
  const 全景上次对齐签名 = useRef('');
  const 全景上次锚点签名 = useRef('');
  const 全景窗口切换锚点 = useRef<{ index: number; edge: number; size: number } | null>(null);
  const 全景窗口中心索引引用 = useRef(0);
  const 全景实时可见索引 = useRef(0);
  const 原生全景运动中 = useRef(false);
  const 原生全景运动超时 = useRef<number | null>(null);
  const 待处理原生驱逐Urls = useRef<Set<string>>(new Set());
  const 模式2可见页面索引引用 = useRef<number[]>([]);
  const 模式2上次动态清理时间 = useRef(0);
  const 模式2进度界面可见引用 = useRef(false);
  const 全景进度提交 = useRef({ index: -1, time: 0 });
  const 全景进度提交定时器 = useRef<number | null>(null);
  const 模式2前台窗口 = useRef(new Set<number>());
  const 模式2前台任务 = useRef(new Map<number, Promise<void>>());
  const 全景切换中 = useRef(false);
  const 全景模式引用 = useRef(false);
  const 全景保留原图索引 = useRef<Set<number>>(new Set());
  const 全景退出保留直采索引 = useRef<Set<number>>(new Set());
  const 全景模式启用中 = useRef(false);
  const 全景布局切换中 = useRef(false);
  const 全景导航序号 = useRef(0);
  const 全景导航目标索引 = useRef<number | null>(null);
  const 全景导航解码图片 = useRef<HTMLImageElement | null>(null);
  const 全景动画恢复序号 = useRef(0);
  const 模式2动态预热状态 = useRef<模式2预热请求 | null>(null);
  const 模式2待预热请求 = useRef<模式2预热请求 | null>(null);
  const 模式2预热运行中 = useRef(false);
  const 模式2预热任务 = useRef(new Map<number, { resourceKey: string; bytes: number }>());
  const 模式2预热调度帧 = useRef<number | null>(null);
  const 模式2预热延时定时器 = useRef<number | null>(null);
  const 模式2预热结果缓冲 = useRef<Map<number, 页面图片状态>>(new Map());
  const 模式2预读窗口 = useRef(new Set<number>());
  const 模式2预热结果提交定时器 = useRef<PanoramaBatch | null>(null);
  const 模式2预热代号 = useRef(0);
  const 模式2预热重试计数 = useRef<{ generation: number; count: number }>({ generation: -1, count: 0 });
  const 模式2上次快速预热时间 = useRef(0);
  const 模式2上次运动预热时间 = useRef(0);
  const 模式2原生优先窗口 = useRef('');
  const 安全索引引用 = useRef(0);
  const 当前拆页部分引用 = useRef<SplitPart>(0);
  const 快捷键处理器引用 = useRef<(事件: KeyboardEvent) => void>(() => {});
  const 资源Key引用 = useRef<string | null>(null);
  const 页面图片状态引用 = useRef<Record<number, 页面图片状态>>({});
  const 页面尺寸表引用 = useRef<Record<string, 页面原始尺寸>>({});
  const 页面图片读取任务 = useRef<Map<number, Promise<页面图片任务结果>>>(new Map());
  const 页面图片排队任务 = useRef<Map<number, 页面图片调度任务>>(new Map());
  const 页面图片加载队列 = useRef<页面图片调度任务[]>([]);
  const 页面图片运行任务 = useRef<Map<number, 页面图片调度任务>>(new Map());
  const 页面图片运行任务数 = useRef(0);
  const 页面图片任务排队顺序 = useRef(0);
  const 页面图片调度代号 = useRef(0);
  const 页面图片并发上限 = useRef(默认阅读器设置.readerImageLoadConcurrency);
  const 普通预加载代号 = useRef(0);
  const 模式2页面几何引用 = useRef<模式2页面几何>({
    页面尺寸: [],
    页面长度: [],
    页面前缀长度: [0],
    页面中心: [],
  });
  const 模式2几何上下文引用 = useRef<模式2几何上下文>({
    resourceKey: null,
    flow: "horizontal",
  });
  const 活动页面加载索引 = useRef<Set<number>>(new Set());

  function 设置页面图片状态表(
    更新: Record<number, 页面图片状态> | ((原表: Record<number, 页面图片状态>) => Record<number, 页面图片状态>),
  ): void {
    const 新表 = typeof 更新 === "function" ? 更新(页面图片状态引用.current) : 更新;
    页面图片状态引用.current = 新表;
    let 新尺寸表: Record<string, 页面原始尺寸> | null = null;
    for (const [页面索引文本, 状态] of Object.entries(新表)) {
      if (!状态.width || !状态.height || 状态.width <= 0 || 状态.height <= 0) continue;
      const 尺寸Key = `${resource?.resourceKey ?? "none"}:${页面索引文本}`;
      const 原尺寸 = 页面尺寸表引用.current[尺寸Key];
      if (原尺寸?.width === 状态.width && 原尺寸.height === 状态.height) continue;
      新尺寸表 ??= { ...页面尺寸表引用.current };
      新尺寸表[尺寸Key] = { width: 状态.width, height: 状态.height };
    }
    if (新尺寸表) {
      页面尺寸表引用.current = 新尺寸表;
      提交页面尺寸表(新尺寸表);
    }
    提交页面图片状态表(新表);
  }

  function 设置页面尺寸表(
    更新: Record<string, 页面原始尺寸> | ((原表: Record<string, 页面原始尺寸>) => Record<string, 页面原始尺寸>),
  ): void {
    const 新表 = typeof 更新 === "function" ? 更新(页面尺寸表引用.current) : 更新;
    页面尺寸表引用.current = 新表;
    提交页面尺寸表(新表);
  }

  useLayoutEffect(()=>{
    if(!文档源||!resource)return;
    return 文档源.subscribe(({from,before})=>{
      const oldIndex=安全索引引用.current,identity=before[oldIndex]?.pageId,newIndex=identity?resource.pages.findIndex(page=>page.pageId===identity):oldIndex;
      if(from<before.length){
        const keep=new Set(Object.keys(页面图片状态引用.current).map(Number).filter(index=>index<from));保留页面图片加载调度(keep);
        const states=Object.fromEntries(Object.entries(页面图片状态引用.current).filter(([index])=>Number(index)<from));
        if(newIndex>=0&&oldIndex>=from&&页面图片状态引用.current[oldIndex]?.url)states[newIndex]=页面图片状态引用.current[oldIndex];
        // Adding pages later in the book must not invalidate already displayed
        // images: their mounted <img> will not emit another load event.
        设置页面尺寸表(previous=>Object.fromEntries(Object.entries(previous).filter(([index])=>Number(index)<from)));
        设置页面图片状态表(states);
        设置页面解码完成(previous=>Object.fromEntries(Object.entries(previous).filter(([index])=>Number(index)<from)));
        设置拆页位置(previous => {
          const next: Record<number, SplitPart> = {};
          for (const [key, part] of Object.entries(previous)) {
            const idx = Number(key);
            if (idx < from) next[idx] = part;
          }
          if (oldIndex >= from && newIndex >= 0 && previous[oldIndex] !== undefined) next[newIndex] = previous[oldIndex];
          return next;
        });
        if(oldIndex>=from&&newIndex>=0){
          if(书签入口保留状态.current&&!书签入口保留状态.current.turned&&书签入口保留状态.current.landingPageIndex===oldIndex)书签入口保留状态.current.landingPageIndex=newIndex;
          设置当前索引(newIndex);设置可显示页组(null);
        }
      }
    });
  },[文档源,resource]);
  const 总页数 = resource?.total ?? 0;
  const 阅读单位 = t(!resource?.documentPaginated && (resource?.sourceType === "epub" || resource?.sourceType==="mobi") ? "章" : "页");
  const 获取页面尺寸Key = (索引: number): string => `${resource?.resourceKey ?? "none"}:${索引}`;
  const 获取已知页面原始尺寸 = (索引: number): 页面原始尺寸 | undefined => {
    const 状态 = 页面图片状态引用.current[索引] ?? 页面图片状态表[索引];
    return 页面尺寸表引用.current[获取页面尺寸Key(索引)]
      ?? 页面尺寸表[获取页面尺寸Key(索引)]
      ?? (
        状态?.width && 状态.height
          ? { width: 状态.width, height: 状态.height }
          : undefined
      );
  };
  const 页面是跨页横图 = (索引: number): boolean => {
    const 尺寸 = 获取已知页面原始尺寸(索引);
    if (!尺寸 || 尺寸.width <= 0 || 尺寸.height <= 0) return false;
    return 尺寸.width / 尺寸.height >= 跨页横图比例阈值;
  };
  const 全景竖向强制单页 = 全景模式 && 阅读流向 === "vertical";
  const 阅读视图初始化中 = Boolean(
    文档加载中 || 文档错误 || (resource && 阅读视图已加载资源Key !== resource.resourceKey),
  );
  const 有效页模式 = 全景竖向强制单页 ? "single" : 阅读器设置.readerPageMode;
  const 有效阅读器设置 = {
    ...阅读器设置,
    readerPageMode: 有效页模式,
    pairingAnchor: 双页配对起点,
    canPair: (first: number, second: number) => canPairPages(
      获取已知页面原始尺寸(first), 获取已知页面原始尺寸(second), 可用区域, 全景模式 ? "fit-height" : 缩放模式,
    ),
  };
  const 支持拆页 = Boolean(resource);
  const 拆页模式 = 拆分宽页 && 支持拆页 && !全景模式 && 有效页模式 === 'single';
  const 页面需要拆分 = (index: number) => {
    if (!拆页模式) return false;
    const state = 页面图片状态引用.current[index] ?? 页面图片状态表[index];
    if (state?.html) return false;
    const size = 获取已知页面原始尺寸(index);
    return Boolean(size && size.height > 0 && size.width / size.height >= SPLIT_WIDE_RATIO);
  };
  const 页面拆分半边 = (index: number, part = 拆页位置[index] ?? 0) => 页面需要拆分(index) ? splitHalf(part, 阅读器设置.doublePageDirection === 'right-to-left') : undefined;
  const 是跨页横图 = (索引: number): boolean => (
    有效阅读器设置.smartDetectSpreadPage
    && 有效阅读器设置.readerPageMode === "double"
    && 页面是跨页横图(索引)
  );
  const 安全索引 = 全景模式
    ? 限制索引(当前索引, 总页数)
    : 规范化页组主索引(
        当前索引,
        总页数,
        有效阅读器设置,
        页面是跨页横图,
      );
  资源Key引用.current = resource?.resourceKey ?? null;
  页面图片状态引用.current = 页面图片状态表;
  页面尺寸表引用.current = 页面尺寸表;
  全景模式引用.current = 全景模式;
  全景窗口中心索引引用.current = 全景窗口中心索引;
  安全索引引用.current = 安全索引;
  模式2进度界面可见引用.current = 手机布局
    ? (手机工具栏可见 || 进度拖动比例 !== null)
    : (顶部栏可见 || 底部栏可见 || 进度拖动比例 !== null);
  const 当前页组索引 = 计算页组索引(安全索引, 总页数, 有效阅读器设置, 页面是跨页横图);
  const 视觉页组索引 = 有效阅读器设置.readerPageMode === "double"
    && 阅读器设置.doublePageDirection === "right-to-left"
    && 当前页组索引.length === 2
    ? [...当前页组索引].reverse()
    : 当前页组索引;
  const 当前页面 = resource?.pages[安全索引] ?? null;
  const 显示阅读索引 = 全景模式 ? 限制索引(全景可见索引, 总页数) : 安全索引;
  const 显示阅读页面 = resource?.pages[显示阅读索引] ?? null;
  const 当前页组页面 = 视觉页组索引
    .map((索引) => resource?.pages[索引] ?? null)
    .filter((页面): 页面 is 阅读页面项 => 页面 !== null);
  const 当前页组Key = 当前页组索引.join("|");
  const 目标页组已准备 = 当前页组页面.length > 0 && 当前页组页面.every((页面) => {
    const 状态 = 页面图片状态引用.current[页面.index];
    return Boolean(状态 && !状态.loading && (状态.error || 状态.canvas || 状态.html && (isAndroid() || 页面解码完成[页面.index] === 状态.url) || 状态.native || !状态.html && 状态.url && (!手机布局 || 页面解码完成[页面.index] === 状态.url && 手机页面元素.current.get(页面.index)?.isConnected)));
  });
  // The fitted canvas can own the entire page. A fallback still has to wait
  // for its connected image to decode before retiring the previous spread.
  const 桌面画面已解码 = 手机布局 || 可用区域.width > 1 && 可用区域.height > 1 && 当前页组页面.every(页面 => {
    const 状态 = 页面图片状态引用.current[页面.index];
    const image = 手机页面元素.current.get(页面.index);
    const rasterReady = image?.isConnected && image.closest('.reader-effects')?.matches('.has-display-raster,.has-processed-image,[data-viewport-ready="true"]');
    return 状态 && (状态.error || 状态.canvas || 状态.html && 页面解码完成[页面.index] === 状态.url || 状态.native
      || 状态.url && (rasterReady || 页面解码完成[页面.index] === 状态.url && image instanceof HTMLImageElement && image.isConnected));
  });
  const 桌面显示已准备 = 手机布局
    || 当前页组页面.every(页面 => {
      const state = 页面图片状态引用.current[页面.index];
      return state && (state.error || state.canvas || state.html || state.native
        || 页面显示准备完成[页面.index] === state.url);
    });
  const 显示页组 = 目标页组已准备 && 桌面画面已解码 && 桌面显示已准备
    ? { indices: 当前页组索引, visualIndices: 视觉页组索引, pages: 当前页组页面 }
    : 可显示页组;
  const 显示页组页面 = 显示页组?.pages ?? 当前页组页面;
  const 显示页组索引 = 显示页组?.indices ?? 当前页组索引;
  const 当前页组原生渲染 = 原生图片核心 || (
    isAndroid() && hasAndroidRenderer() && !全景模式
    && 显示页组索引.length > 0
    && 显示页组索引.every(index => Boolean(页面图片状态表[index]?.native))
  );
  当前页组原生渲染引用.current = 当前页组原生渲染;
  const 当前显示跨页横图 = 有效阅读器设置.readerPageMode === "double"
    && 显示页组索引.length === 1
    && 是跨页横图(显示页组索引[0] ?? -1);
  const 当前拆分半边 = 页面拆分半边(安全索引);
  const 显示拆分半边 = 页面拆分半边(显示阅读索引);
  const 当前拆页部分 = 拆页位置[安全索引] ?? 0;
  当前拆页部分引用.current = 当前拆页部分;
  const 当前页组包含首页 = (全景模式 ? 显示阅读索引 === 0 : 当前页组索引.includes(0)) && (!当前拆分半边 || 当前拆页部分 === 0);
  const 当前页组包含尾页 = 总页数 > 0 && (
    全景模式 ? 显示阅读索引 === 总页数 - 1 : 当前页组索引.includes(总页数 - 1)
  ) && (!拆页模式 || Boolean(获取已知页面原始尺寸(安全索引)) || Boolean(页面图片状态表[安全索引]?.error)) && (!当前拆分半边 || 当前拆页部分 === 1);
  // A fractional position may still display the first or last page number.
  const 按整页判断边界 = !全景模式 || 全景翻页步长 === 1;
  const 显示进度索引 = 当前页组包含尾页 ? 总页数 - 1 : 显示阅读索引;
  const 页模式按钮文本 = 有效阅读器设置.readerPageMode === "double" ? "2" : "1";
  const 从右到左阅读 = 阅读器设置.doublePageDirection === "right-to-left";
  const 文件名栏文本 = resource
    ? `${resource.title}${显示阅读页面?.name ? ` / ${显示阅读页面.name}` : ""}`
    : 输入资源?.title ?? "阅读器";
  const 上下文当前位置 = resource && openContext
    ? resourcePosition(resource, openContext)
    : -1;
  const { previous: 上一本资源, next: 下一本资源 } = useReadableNeighbours(openContext, 上下文当前位置, isActive);
  const 图书切换按钮基础透明度 = 阅读器设置.bookSwitchButtonOpacity / 100;

  const 页组间距 = 0;
  const 垂直阅读 = 阅读流向 === "vertical";
  const 模式2 = 全景模式;
  const [全景分层] = useState(() => document.documentElement.dataset.platform==='win32' && localStorage.getItem('omi.panorama.W1a')==='1');
  const 电子书模式 = resource?.sourceType === 'epub' || resource?.sourceType === 'mobi';
  const 电子书旋转检测页 = 显示页组索引.length > 0 ? 显示页组索引 : 当前页组索引;
  const 电子书当前含文字页 = 电子书模式 && 电子书旋转检测页.some(index => Boolean(页面图片状态表[index]?.html));
  const 电子书首帧未判定 = 电子书模式 && 电子书旋转检测页.length > 0 && 电子书旋转检测页.every(index => {
    const state = 页面图片状态表[index];
    return !state || (!state.url && !state.canvas && !state.native && !state.html);
  });
  const 旋转禁用 = 阅读视图初始化中 || 全景模式 || 电子书当前含文字页 || 电子书首帧未判定;
  const 有效旋转角度 = 全景模式 || 电子书当前含文字页 ? 0 : 旋转角度;
  const 选择旋转角度 = (angle: number) => {
    const next = Math.max(-180, Math.min(180, Math.round(angle)));
    设置旋转角度(Object.is(next, -0) ? 0 : next);
  };
  const 上次旋转页面Key = useRef('');
  useLayoutEffect(() => {
    设置旋转角度(0);
    设置锁定旋转(false);
    上次旋转页面Key.current = `${当前页组Key}:${显示拆分半边 ?? ''}`;
  }, [resource?.resourceKey]);
  useLayoutEffect(() => {
    if (!全景模式 && !电子书当前含文字页) return;
    设置旋转角度(0);
    设置锁定旋转(false);
  }, [全景模式, 电子书当前含文字页]);
  useLayoutEffect(() => {
    const 键 = `${当前页组Key}:${显示拆分半边 ?? ''}`;
    if (上次旋转页面Key.current === 键) return;
    上次旋转页面Key.current = 键;
    if (!锁定旋转) 设置旋转角度(0);
  }, [当前页组Key, 显示拆分半边, 锁定旋转]);
  const 旋转设置 = {
    rotation: 有效旋转角度,
    rotationLocked: 锁定旋转,
    rotateDisabled: 旋转禁用,
    onRotation: 选择旋转角度,
    onResetRotation: () => 设置旋转角度(0),
    onToggleRotationLock: () => 设置锁定旋转(v => !v),
  };
  const 桌面漫画首屏 = !isAndroid() && !手机布局 && !模式2 && 已呈现资源Key !== resource?.resourceKey;
  const 桌面目标页可并行采样 = !手机布局 && !模式2 && Boolean(可显示页组)
    && 可显示页组?.indices.join('|') !== 当前页组Key;
  useLayoutEffect(()=>{模式2原生优先窗口.current='';},[模式2,isActive,resource?.resourceKey]);
  const 原生跳页代号 = useRef(0);
  const 预加载页数 = Math.min(Math.max(Math.round(阅读器设置.readerPreloadPages), 0), isNativeMobile() ? 20 : 120);
  const 图片加载线程数 = Math.min(Math.max(Math.round(阅读器设置.readerImageLoadConcurrency), 1), resource?.sourceType==='mobi'?1:文档源 ? (isNativeMobile() ? 2 : 4) : (isNativeMobile() ? 8 : 24));
  const 内存缓存上限字节 = Math.max(0, Math.round(阅读器设置.readerMemoryCacheSizeMb) * 1024 * 1024 - 显示缩放缓存字节);
  const 原生预读窗口 = useRef(new Set<number>());
  const 当前页组索引引用 = useRef<number[]>([]);
  const 最新原生缓存上限 = useRef<number | undefined>(undefined);
  const [原生预读补齐序号, 设置原生预读补齐序号] = useState(0);
  const 原生预读重试表 = useRef(new Map<number, number>());
  const 原生驱逐重装表 = useRef(new Map<number, number>());
  const 原生预读重试定时 = useRef<number | null>(null);
  const 预览前台 = useRef<{ group: string; window: string; jobs: Map<number, Promise<页面图片任务结果>>; cancelled: () => boolean } | null>(null);
  useLayoutEffect(() => {
    最新原生缓存上限.current = undefined;
    原生预读重试表.current.clear();
    原生驱逐重装表.current.clear();
    待处理原生驱逐Urls.current.clear();
  }, [resource?.resourceKey, 阅读器设置.readerMemoryCacheSizeMb, 模式2]);
  useEffect(() => () => {
    if (原生预读重试定时.current !== null) {
      window.clearTimeout(原生预读重试定时.current);
      原生预读重试定时.current = null;
    }
    if (原生全景运动超时.current !== null) {
      window.clearTimeout(原生全景运动超时.current);
      原生全景运动超时.current = null;
    }
    原生全景运动中.current = false;
  }, []);
  useLayoutEffect(() => {
    if (预览条拖动中 && !页面预览打开) 设置预览条拖动中(false);
  }, [页面预览打开, 预览条拖动中]);
  const 原生阅读方向 = useRef({resourceKey:'',index:0,direction:1});
  const 原生前次位置 = 原生阅读方向.current;
  const 原生前进方向 = 原生前次位置.resourceKey === resource?.resourceKey
    ? Math.sign(安全索引 - 原生前次位置.index) || 原生前次位置.direction : 1;
  const 暂停手机预读 = 手机布局 && isAndroid() && (预览条拖动中 || 进度拖动比例 !== null);
  let 原生单页预算 = 4*1024*1024, 原生缓存预算 = 内存缓存上限字节;
  if (原生全景核心) {
    if (最新原生缓存上限.current !== undefined) 原生缓存预算 = Math.min(原生缓存预算, 最新原生缓存上限.current);
    const currentTarget = !模式2 && 当前页组索引.length ? 原生解码目标(当前页组索引[0]) : null;
    let 当前组单页预算 = 0, 同规格单页预算 = 0;
    for (const [key,state] of Object.entries(页面图片状态表)) {
      if (!state.native) continue;
      const index = Number(key);
      if (最新原生缓存上限.current === undefined && state.nativeCacheLimitBytes !== undefined
        && (当前页组索引.includes(index) || (模式2 && Math.abs(index - 全景可见索引) <= 2))) {
        原生缓存预算 = Math.min(原生缓存预算, state.nativeCacheLimitBytes);
      }
      if (模式2) continue;
      const target = 当前页组索引.includes(index) ? 原生解码目标(index) : currentTarget;
      const bytes = state.decodedBytes || 16*1024*1024;
      if (当前页组索引.includes(index)) {
        if (!state.nativeTarget || (!state.nativeTarget.fitAxis && (!target || Math.abs(state.nativeTarget.width - target.width) <= 2))) {
          当前组单页预算 = Math.max(当前组单页预算, bytes);
        }
      } else if (currentTarget && (!state.nativeTarget || (!state.nativeTarget.fitAxis && Math.abs(state.nativeTarget.width - currentTarget.width) <= 2))) {
        同规格单页预算 = Math.max(同规格单页预算, bytes);
      }
    }
    原生单页预算 = Math.max(4*1024*1024, 当前组单页预算 || 同规格单页预算);
  }
  function 原生淘汰顺序(center:number, direction:number) {
    return nativeEvictionOrder(模式2 ? [center] : 当前页组索引,direction||原生前进方向,
      模式2 ? 模式2预读窗口.current : 原生预读窗口.current);
  }
  const 原生首翻紧邻预热 = isActive && interactive && !阅读视图初始化中
    && 目标页组已准备 && 桌面画面已解码 && 桌面显示已准备
    && !暂停手机预读 && 原生图片核心 && !模式2 && Boolean(resource)
    && 预加载页数 > 0 && 内存缓存上限字节 > 0
    && ((entryPending && !recordProgress) || 入场紧邻预热资源Key.current === resource?.resourceKey);
  function 计算原生预读(group:number[], direction:number) {
    if (暂停手机预读 || !原生图片核心 || 模式2 || !resource || !group.length) return [];
    const adjacentGroup = (index:number) => index===group[0] ? [] : 计算页组索引(index,总页数,有效阅读器设置,页面是跨页横图);
    const nextGroup = adjacentGroup(计算下一页组主索引(group[0],总页数,有效阅读器设置,页面是跨页横图));
    if (!后台预读已启用) {
      return 原生首翻紧邻预热 ? nextGroup.filter(index => !group.includes(index)) : [];
    }
    const 原生相邻页组 = {
      next: nextGroup,
      previous: adjacentGroup(计算上一页组主索引(group[0],总页数,有效阅读器设置,页面是跨页横图)),
    };
    return nativePreloadWindow(group,resource.total,direction,预加载页数,原生缓存预算,原生单页预算,原生相邻页组);
  }
  const 原生预读索引 = 计算原生预读(当前页组索引,原生前进方向);
  const 原生窗口索引 = [...当前页组索引,...原生预读索引];
  const 原生窗口Key = JSON.stringify(原生窗口索引);
  const 原生页面Key = (页面:阅读页面项) => 文档源?.nativeWorkKey(页面.index)??JSON.stringify([页面.sourcePath,页面.archiveInnerPath??'',页面.type]);
  function 更新原生目标窗口(group: number[], keep: number[]) {
    if (!resource) return;
    原生预读窗口.current = new Set(keep);
    const ranked = [...group, ...keep.filter(i => !group.includes(i))];
    原生跳页代号.current++;
    androidNotify('readerSeek', {session:阅读器会话Id.current,seek:原生跳页代号.current,
      focus:group.map(index=>resource.pages[index]).filter(Boolean).map(原生页面Key),
      keep:ranked.map(index=>resource.pages[index]).filter(Boolean).map(原生页面Key)});
    // A page job belongs to the book/window, not to the render that requested it.
    // Distant seeks still retire unrelated work before scheduling the new page.
    保留页面图片加载调度(原生预读窗口.current);
  }
  当前页组索引引用.current = 当前页组索引;
  useLayoutEffect(() => {
    原生驱逐重装表.current.clear();
  }, [当前页组Key]);
  const 桌面预读窗口 = useRef(new Set<number>());
  const 桌面预读任务 = useRef(new Map<string, Promise<unknown>>());
  // Android documents share the bounded complete-spread read-ahead. Prepared
  // text and image neighbours must survive the swipe-to-foreground handoff.
  const 手机文档成组预读 = isNativeMobile() && ['pdf','epub','mobi'].includes(resource?.sourceType??'');
  const 桌面估计索引 = 模式2 ? [全景窗口中心索引-1,全景窗口中心索引,全景窗口中心索引+1] : 当前页组索引;
  const 已知页面 = 桌面估计索引.map(index=>页面图片状态表[index]).filter((state):state is 页面图片状态=>Boolean(state?.url));
  const 桌面单页预算 = 已知页面.length ? Math.max(1, ...已知页面.map(state => {
    const stored = 估算页面图片缓存字节(state);
    if (state.decodedImage || state.canvas || isAndroid()) return stored;
    const bounds = { width: Math.max(1, 可用区域.width), height: Math.max(1, 可用区域.height) };
    const fitted = 模式2
      ? fitPanorama({ width: state.width || 1, height: state.height || 1 }, bounds, 垂直阅读)
      : fitPage({ width: state.width || 1, height: state.height || 1 }, bounds, 缩放模式, 有效旋转角度);
    return stored + Math.min(4_000_000, fitted.width * fitted.height * devicePixelRatio ** 2) * 4;
  })) : 16 * 1024 * 1024;
  const 桌面相邻页组 = resource && !模式2 && !原生图片核心 ? {
    next: 计算页组索引(计算下一页组主索引(安全索引,总页数,有效阅读器设置,页面是跨页横图),总页数,有效阅读器设置,页面是跨页横图),
    previous: 计算页组索引(计算上一页组主索引(安全索引,总页数,有效阅读器设置,页面是跨页横图),总页数,有效阅读器设置,页面是跨页横图),
  } : undefined;
  const 桌面选页中 = !手机布局 && !模式2 && (桌面进度拖动中 || 预览条拖动中);
  const 手机快速选页中 = 手机布局 && isAndroid() && !模式2 && (预览条拖动中 || 进度条按下中);
  const 手机全景快速拖条中 = 手机布局 && isAndroid() && 模式2 && 进度条拖动中 && 进度拖动比例 !== null;
  const 手机全景拖条索引 = 手机全景快速拖条中 && resource ? Math.round(Math.min(1, Math.max(0, 进度拖动比例)) * Math.max(0, resource.total - 1)) : -1;
  const [全景拖条停留索引, 设置全景拖条停留索引] = useState(-1);
  useEffect(() => {
    if (!手机全景快速拖条中) { 设置全景拖条停留索引(-1); return; }
    const target = 手机全景拖条索引;
    const timer = window.setTimeout(() => 设置全景拖条停留索引(target), 160);
    return () => window.clearTimeout(timer);
  }, [手机全景快速拖条中, 手机全景拖条索引]);
  const 暂缓全景拖条正文 = 手机全景快速拖条中 && 全景拖条停留索引 !== 手机全景拖条索引;
  const 选页中 = 桌面选页中 || 手机快速选页中;
  const [停留页组, 设置停留页组] = useState('');
  useEffect(() => {
    设置停留页组('');
    if (!选页中) return;
    // A deliberate pause while holding the pointer still shows the page.
    // Releasing the pointer bypasses this timer, even on the same index.
    const timer = window.setTimeout(() => 设置停留页组(当前页组Key), 160);
    return () => clearTimeout(timer);
  }, [选页中, 当前页组Key]);
  const 暂缓正文加载 = 选页中 && 停留页组 !== 当前页组Key;
  const 桌面快速选页 = 桌面选页中 && 停留页组 !== 当前页组Key;
  useLayoutEffect(() => {
    if (resource) 原生阅读方向.current = {resourceKey:resource.resourceKey,index:安全索引,direction:原生前进方向};
    if (!原生图片核心 || 模式2 || !isActive || !resource) {
      预览前台.current=null;
      原生预读窗口.current.clear();
      上次快速拖条发送Seek.current=false;
      上次原生窗口已发.current='';
      return;
    }
    const seekSignature = `${resource.resourceKey}|${当前页组Key}|${原生窗口Key}`;
    if (预览前台.current?.group === 当前页组Key && 预览前台.current.window === 原生窗口Key) {
      上次快速拖条发送Seek.current = false;
      上次原生窗口已发.current = seekSignature;
      return;
    }
    if (手机快速选页中 && 暂缓正文加载) {
      if (!上次快速拖条发送Seek.current) {
        上次快速拖条发送Seek.current = true;
        预览前台.current = null;
        上次原生窗口已发.current = '';
        原生预读窗口.current = new Set(当前页组索引);
        原生跳页代号.current++;
        androidNotify('readerSeek', {session:阅读器会话Id.current,seek:原生跳页代号.current,
          focus:当前页组索引.map(index=>resource.pages[index]).filter(Boolean).map(原生页面Key),
          keep:当前页组索引.map(index=>resource.pages[index]).filter(Boolean).map(原生页面Key)});
        保留页面图片加载调度(原生预读窗口.current);
      }
      return;
    }
    const wasDeferred = 上次快速拖条发送Seek.current;
    上次快速拖条发送Seek.current = false;
    if (!wasDeferred && 上次原生窗口已发.current === seekSignature) return;
    预览前台.current = null;
    上次原生窗口已发.current = seekSignature;
    更新原生目标窗口(当前页组索引,原生窗口索引);
  }, [原生图片核心,模式2,isActive,interactive,resource?.resourceKey,当前页组Key,原生窗口Key,手机快速选页中,暂缓正文加载]);
  const 桌面有效预加载页数 = !模式2 && 有效页模式 === "double" && 预加载页数 > 0
    ? Math.min(120, 预加载页数 * 2)
    : 预加载页数;
  const 桌面预读索引 = 后台预读已启用 && !暂停手机预读 && !桌面选页中 && !原生图片核心 ? desktopPreloadWindow(当前页组索引,resource?.total??0,原生前进方向,桌面有效预加载页数,内存缓存上限字节,桌面单页预算,桌面相邻页组) : [];
  const 桌面窗口Key = JSON.stringify([...当前页组索引,...桌面预读索引]);
  useLayoutEffect(() => {
    if (isAndroid() && !手机文档成组预读 || !isActive || !resource || 模式2) { 桌面预读窗口.current.clear(); return; }
    桌面预读窗口.current = new Set([...当前页组索引,...桌面预读索引]);
    保留页面图片加载调度(桌面预读窗口.current);
  }, [isActive, resource?.resourceKey, 模式2, 桌面窗口Key, 手机文档成组预读]);
  useLayoutEffect(()=>{
    if(!手机文档成组预读||!hasAndroidRenderer()||!resource||!isActive)return;
    // Panorama's existing byte-bounded JS window owns cancellation. A one-
    // spread native keep-list would reject its other visible document pages.
    const indices=模式2?[]:[...当前页组索引,...桌面预读索引];
    androidNotify('readerSeek',{session:阅读器会话Id.current,prioritizeOnly:true,focus:当前页组索引.map(index=>原生页面Key(resource.pages[index])),keep:indices.map(index=>resource.pages[index]).filter(Boolean).map(原生页面Key)});
  },[手机文档成组预读,resource?.resourceKey,当前页组Key,桌面窗口Key,模式2,isActive]);
  const 桌面自动隐藏 = !手机布局 && 阅读器设置.desktopReaderAutoHide === true;
  const 可隐藏工具栏 = 沉浸模式 || 桌面自动隐藏;
  const 桌面按住指针 = useRef(new Set<number>());
  const 桌面全景预算 = Math.min(Math.max(256 * 1024 * 1024, 内存缓存上限字节 * 0.65), 768 * 1024 * 1024);
  const 桌面全景容量 = Math.max(3, Math.floor(桌面全景预算 / 桌面单页预算));
  const 原生全景容量 = 模式2 && 原生全景核心
    ? nativeReaderBodyCapacity(原生缓存预算,Object.values(页面图片状态表).filter(state =>
        !state.nativeTarget || state.nativeTarget.fitAxis===(垂直阅读?'width':'height'))) : 0;
  const 模式2基础窗口半径 = isAndroid() && 原生全景核心
    ? Math.max(28, Math.min(32, Math.max(原生全景容量, Math.ceil(预加载页数 * 2))))
    : Math.max(Math.min(14,原生全景容量-1), Math.min(10, Math.max(6, Math.ceil(预加载页数 * 1.2))));
  const 全景估计长度 = 已知页面.length ? Math.min(...已知页面.map(state => {
    const size = fitPanorama({width:state.width||1,height:state.height||1},{width:Math.max(1,可用区域.width),height:Math.max(1,可用区域.height)},垂直阅读);
    return 垂直阅读 ? size.height : size.width;
  })) : Math.max(1,垂直阅读 ? 可用区域.height : 可用区域.width);
  // The viewport can straddle a page boundary. A radius based only on zoom
  // omitted its far edge on wide PC screens, even when every mounted page was ready.
  const 模式2可见半径 = Math.min(48,Math.max(1,Math.ceil((垂直阅读?可用区域.height:可用区域.width)/Math.max(1,全景估计长度*自由缩放.scale)/2+.5)));
  const 模式2窗口半径 = Math.max(模式2可见半径,isAndroid() ? 模式2基础窗口半径 : Math.min(模式2基础窗口半径,Math.floor((桌面全景容量-1)/2)));
  const 模式2预热窗口半径 = 内存缓存上限字节 <= 0
    ? 模式2窗口半径
    : Math.min(isAndroid()?32:Math.max(模式2窗口半径 + 3, Math.floor((桌面全景容量-1)/2)), 模式2窗口半径 + Math.max(3, 预加载页数));
  const 模式2图片加载线程数 = 图片加载线程数;
  页面图片并发上限.current = 图片加载线程数;
  const 模式2窗口起点 = resource && 模式2
    ? Math.max(0, 全景窗口中心索引 - 模式2窗口半径)
    : 0;
  const 模式2窗口终点 = resource && 模式2
    ? Math.min(resource.total - 1, 全景窗口中心索引 + 模式2窗口半径)
    : -1;
  // Probe geometry ahead of scrolling. Only decoded bodies provide pixels.
  useEffect(() => {
    if (!isActive || !模式2 || !原生图片核心 || !resource || 阅读视图初始化中 || 暂停手机预读 || entryPending || !后台预读已启用) return;
    let cancelled = false;
    const session = 阅读器会话Id.current;
    const probeStart = Math.max(0, 全景窗口中心索引 - 模式2预热窗口半径);
    const probeEnd = Math.min(resource.total - 1, 全景窗口中心索引 + 模式2预热窗口半径);
    const pages = resource.pages.slice(probeStart, probeEnd + 1)
      .filter(page => (page.type === 'archive-image' || page.type === 'folder-image') && !/\.gif$/i.test(page.name))
      .sort((a,b) => Math.abs(a.index - 全景窗口中心索引) - Math.abs(b.index - 全景窗口中心索引));
    let pendingBatch: Record<string, 页面原始尺寸> = {};
    let flushTimer: number | null = null;
    const flushBatch = () => {
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (cancelled || session !== 阅读器会话Id.current) return;
      const entries = Object.entries(pendingBatch);
      if (entries.length === 0) return;
      const batch = pendingBatch;
      pendingBatch = {};
      设置页面尺寸表(old => ({ ...old, ...batch }));
    };
    void (async () => {
      let cursor = 0;
      const workerCount = Math.min(4, pages.length);
      await Promise.all(Array.from({ length: workerCount }, async () => {
        while (cursor < pages.length) {
          const page = pages[cursor++];
          if (cancelled || session !== 阅读器会话Id.current) return;
          const key = 获取页面尺寸Key(page.index);
          if (页面尺寸表引用.current[key] || pendingBatch[key]) continue;
          const size = await androidCall<页面原始尺寸>('readerPanoramaPreview', {
            session, sourcePath:page.sourcePath, archiveInnerPath:page.archiveInnerPath,
          }).catch(() => null);
          if (cancelled || session !== 阅读器会话Id.current) return;
          if (size && size.width > 0 && size.height > 0 && !页面尺寸表引用.current[key]) {
            pendingBatch[key] = size;
            if (flushTimer === null) {
              flushTimer = window.setTimeout(flushBatch, 80);
            }
          }
        }
      }));
      flushBatch();
    })();
    return () => {
      cancelled = true;
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer);
        flushTimer = null;
      }
    };
  },[isActive, 模式2, 原生图片核心, resource, 阅读视图初始化中, 暂停手机预读, entryPending, 后台预读已启用, 模式2窗口起点, 模式2窗口终点, 模式2预热窗口半径, 全景窗口中心索引]);
  const 入场实画 = useRef<EntryHold>();
  const 保持 = 模式2 ? 入场实画.current : undefined;
  const 入场尺寸 = 保持 && 保持.key===resource?.resourceKey && 保持.session===阅读器会话Id.current
    && 保持.flow===阅读流向 && 保持.fit===缩放模式 && 自由缩放.scale===1
    && shouldRetainEntryViewport(保持, innerWidth, innerHeight, window.devicePixelRatio, 全景布局切换中.current)
    && 保持.pages.every(page=>{
      const source=获取已知页面原始尺寸(page.index);
      return source?.width===page.sourceWidth && source.height===page.sourceHeight
        && 页面图片状态表[page.index]?.url===page.url && !页面拆分半边(page.index);
    }) ? 保持.pages : undefined;
  const 模式2可用宽度 = Math.max(1, 可用区域.width);
  const 模式2可用高度 = Math.max(1, 可用区域.height);
  const 模式2页面几何 = useMemo(() => {
    const 页面尺寸: Array<{ width: number; height: number }> = [];
    const 页面长度: number[] = [];
    const 页面前缀长度: number[] = [0];
    const 页面中心: number[] = [];
    const 页面总数 = 模式2 ? resource?.total ?? 0 : 0;

    for (let 索引 = 0; 索引 < 页面总数; 索引 += 1) {
      const 原始尺寸 = 页面尺寸表[`${resource?.resourceKey ?? "none"}:${索引}`]
        ?? undefined;
      let 尺寸: { width: number; height: number };
      if (!原始尺寸 || 原始尺寸.width <= 0 || 原始尺寸.height <= 0) {
        尺寸 = { width: 模式2可用宽度, height: 模式2可用高度 };
      } else {
        尺寸 = fitPanorama(原始尺寸, { width: 模式2可用宽度, height: 模式2可用高度 }, 垂直阅读);
      }

      const 像素比例 = window.devicePixelRatio || 1;
      const 流向步进 = 全景流向步进(像素比例);
      const 原始宽 = 尺寸.width * 自由缩放.scale;
      const 原始高 = 尺寸.height * 自由缩放.scale;
      尺寸 = 垂直阅读
        ? {
            width: Math.max(1 / 像素比例, Math.round(原始宽 * 像素比例) / 像素比例),
            height: Math.max(流向步进, Math.round(原始高 / 流向步进) * 流向步进),
          }
        : {
            width: Math.max(流向步进, Math.round(原始宽 / 流向步进) * 流向步进),
            height: Math.max(1 / 像素比例, Math.round(原始高 * 像素比例) / 像素比例),
          };
      const held=入场尺寸?.find(page=>page.index===索引);
      if(held)尺寸={width:held.width,height:held.height};
      const 长度 = 垂直阅读 ? 尺寸.height : 尺寸.width;
      页面尺寸.push(尺寸);
      页面长度.push(长度);
      页面中心.push(页面前缀长度[索引] + 长度 / 2);
      页面前缀长度.push(页面前缀长度[索引] + 长度);
    }

    return { 页面尺寸, 页面长度, 页面前缀长度, 页面中心 };
  }, [
    resource,
    模式2,
    页面尺寸表,
    入场尺寸,
    缩放模式,
    模式2可用宽度,
    模式2可用高度,
    垂直阅读,
    自由缩放.scale,
  ]);
  const 上次模式2几何 = 模式2页面几何引用.current;
  const 几何上下文未切换 = 模式2几何上下文引用.current.resourceKey === (resource?.resourceKey ?? null)
    && 模式2几何上下文引用.current.flow === 阅读流向;
  if (
    模式2
    && 几何上下文未切换
    && 上次模式2几何 !== 模式2页面几何
    && 上次模式2几何.页面长度.length === 模式2页面几何.页面长度.length
    && 模式2页面几何.页面长度.length > 0
  ) {
    const 原偏移 = 全景偏移引用.current;
    const 缩放锚点 = 上次全景几何缩放.current !== 自由缩放.scale ? 自由缩放.zoomAnchor.current : null;
    const 缩放视口 = 缩放锚点 ? 阅读区域.current?.getBoundingClientRect() : null;
    const 锚点偏离中心 = 缩放锚点 && 缩放视口
      ? (垂直阅读 ? 缩放锚点.y-缩放视口.top-缩放视口.height/2 : (缩放锚点.x-缩放视口.left-缩放视口.width/2) * (从右到左阅读 ? -1 : 1))
      : 0;
    const 补偿偏移 = 计算模式2几何补偿偏移(
      上次模式2几何,
      模式2页面几何,
      安全索引,
      原偏移,
      垂直阅读 ? 模式2可用高度 : 模式2可用宽度,
      锚点偏离中心,
    );
    const 补偿差值 = 补偿偏移 - 原偏移;
    if (Math.abs(补偿差值) > 0.01) {
      全景偏移引用.current = 补偿偏移;
      if (全景拖动.current.active) {
        全景拖动.current.startOffset += 补偿差值;
      }
    }
  }
  // Anchor the original spread as a unit. Logical order stays the same in RTL.
  const 入场页组 = 全景入场聚拢.current?.fixed;
  if (模式2 && !上次模式2几何.页面长度.length && 入场页组?.length === 2
      && 入场页组[0] === 安全索引 && !垂直阅读) {
    const 右页宽度 = 模式2页面几何.页面长度[入场页组[1]];
    if (右页宽度 && 页面尺寸表[获取页面尺寸Key(入场页组[1])]) 全景偏移引用.current = -右页宽度 / 2;
  }
  if(入场尺寸 && !上次模式2几何.页面长度.length && 入场尺寸[0].index===安全索引){
    const anchor=入场尺寸[0];
    if(入场尺寸.length===2){
      const pairSecond=入场尺寸[1];
      const pairCenterX=(anchor.x+pairSecond.x)/2;
      全景偏移引用.current=(pairCenterX-innerWidth/2)*(从右到左阅读?-1:1) - pairSecond.width/2;
    }else{
      全景偏移引用.current=垂直阅读 ? anchor.y-innerHeight/2 : (anchor.x-innerWidth/2)*(从右到左阅读?-1:1);
    }
  }
  // The selected page may be taller than the vertical panorama viewport.
  // Wait for its actual dimensions and align before computing the visible pages.
  if (
    模式2 && 垂直阅读 && !阅读视图初始化中
    && PDF全景待对齐页顶.current === 安全索引
    && 可用区域.width > 0 && 可用区域.height > 0
    && 页面尺寸表[获取页面尺寸Key(安全索引)]
  ) {
    全景偏移引用.current = Math.max(0, (模式2页面几何.页面长度[安全索引] - 模式2可用高度) / 2);
    PDF全景待对齐页顶.current = null;
  }
  模式2页面几何引用.current = 模式2页面几何;
  上次全景几何缩放.current = 自由缩放.scale;
  模式2几何上下文引用.current = {
    resourceKey: resource?.resourceKey ?? null,
    flow: 阅读流向,
  };
  const 模式2视口中心 = (模式2页面几何.页面中心[安全索引] ?? 0) - 全景偏移引用.current;
  const 模式2视口半长 = (垂直阅读 ? 模式2可用高度 : 模式2可用宽度) / 2;
  const 手机全景进入中 = 手机布局 && 漫画首屏优先 && entryPending;
  const 模式2可见页面索引 = 模式2
    ? Array.from({ length: 模式2窗口终点 - 模式2窗口起点 + 1 }, (_, i) => 模式2窗口起点 + i)
      .filter(i => i === 显示阅读索引 || (!手机全景进入中 && 获取已知页面原始尺寸(显示阅读索引) && 模式2页面几何.页面前缀长度[i] < 模式2视口中心 + 模式2视口半长 && 模式2页面几何.页面前缀长度[i + 1] > 模式2视口中心 - 模式2视口半长))
      .sort((a, b) => Math.abs(a - 显示阅读索引) - Math.abs(b - 显示阅读索引))
    : [];
  模式2可见页面索引引用.current = 模式2可见页面索引;
  const 模式2可见页面Key = 模式2可见页面索引.join('|');
  useLayoutEffect(()=>{
    if(!模式2||!保持)return;
    if(!入场尺寸 || !原生全景运动中.current && !入场尺寸.some(page=>模式2可见页面索引.includes(page.index))){
      入场实画.current=undefined;
      更新全景场景版本(n=>n+1);
    }
  },[模式2,保持,入场尺寸,模式2可见页面Key,安全索引]);
  原生缩放动画可用引用.current = 原生绘制启用 && !电子书模式 && (模式2
    ? 模式2可见页面索引.length > 0 && 模式2可见页面索引.every(i => Boolean(页面图片状态表[i]?.native))
    : 显示页组页面.length > 0 && 显示页组页面.every(p => Boolean(页面图片状态表[p.index]?.native)));
  const 首屏图片已准备 = 模式2 ? 模式2可见页面索引.length > 0 && 模式2可见页面索引.every(index => {
    const state = 页面图片状态表[index];
    return state && !state.loading && (state.error || state.canvas || state.html || state.native
      || state.url && (页面解码完成[index] === state.url || !手机布局 && 手机页面元素.current.get(index)?.closest('.reader-effects')?.matches('.has-display-raster,.has-processed-image,[data-viewport-ready="true"]')) && 手机页面元素.current.get(index)?.isConnected
        && (手机布局 || 页面显示准备完成[index] === state.url));
  }) : 目标页组已准备 && 桌面画面已解码 && 桌面显示已准备;
  const 桌面首屏准备中 = !手机布局 && 漫画首屏优先 && 已呈现资源Key !== resource?.resourceKey && !可显示页组 && !全景入场聚拢.current?.fixed && !首屏图片已准备;
  const 桌面已呈现场景 = 已呈现资源Key === resource?.resourceKey && (!模式2 || !全景入场聚拢.current);
  const 正文解码中 = isActive && !手机布局 && 漫画首屏优先 && Boolean(resource) && ((!桌面已呈现场景 && !首屏图片已准备) || 桌面快速选页) && !文档错误 && !错误信息;
  useLayoutEffect(() => {
    if ((!手机布局 && !全景入场聚拢.current?.fixed) || !漫画首屏优先 || !模式2 || !isActive || !resource || 阅读视图初始化中) {
      清理全景入场聚拢();
      return;
    }
    if (手机布局 && entryPending) {
      if (!全景入场聚拢.current) 全景入场聚拢.current = { key: resource.resourceKey, index: 显示阅读索引, flow: 阅读流向, pages: [], animations: [], started: false };
      return;
    }
    const 入场 = 全景入场聚拢.current;
    if (!入场 || 入场.started) return;
    if (入场.key !== resource.resourceKey || 入场.index !== 显示阅读索引 || 入场.flow !== 阅读流向 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      清理全景入场聚拢();
      return;
    }
    if (可用区域.width <= 1 || 可用区域.height <= 1 || !获取已知页面原始尺寸(入场.index)) return;
    const 区域元素 = 阅读区域.current;
    const 实时尺寸 = 区域元素 ? 计算阅读区可用尺寸(区域元素) : null;
    if (
      实时尺寸
      && 实时尺寸.width > 1
      && 实时尺寸.height > 1
      && (Math.abs(实时尺寸.width - 可用区域.width) > 1 || Math.abs(实时尺寸.height - 可用区域.height) > 1)
    ) {
      刷新阅读区可用尺寸();
      return;
    }
    // Only the initially visible neighbours join the settled current page.
    // Keep their pending geometry out of native frames until the group is ready.
    for (const 页面 of 入场.pages) 页面.style.removeProperty('visibility');
    入场.pages = 模式2可见页面索引.filter(index => index !== 入场.index && !入场.fixed?.includes(index))
      .map(index => 全景页面流.current?.querySelector<HTMLElement>(`[data-reader-page-index="${index}"]`))
      .filter((页面): 页面 is HTMLElement => Boolean(页面));
    const 可入场 = (页面: HTMLElement) => {
      const index = Number(页面.dataset.readerPageIndex), state = 页面图片状态表[index];
      if (!state || state.loading) return false;
      if (state.error || state.native || state.canvas || state.html) return true;
      if (!state.url || !手机页面元素.current.get(index)?.isConnected) return false;
      if (手机布局) return 页面解码完成[index] === state.url;
      const eff = 页面.querySelector<HTMLElement>('.reader-effects');
      if (eff?.classList.contains('is-display-pending')) return false;
      return 页面显示准备完成[index] === state.url
        || Boolean(eff?.matches('.has-display-raster,.has-processed-image,[data-viewport-ready="true"]'))
        || (页面解码完成[index] === state.url && eff?.dataset.displaySampling === 'original');
    };
    const 就绪 = 入场.pages.every(可入场);
    // Android retains the old scene until commit. Start the same gather only
    // after the snapshot is gone, keeping the neighbours hidden meanwhile.
    if (!就绪 || (入场.fixed && 全景布局切换中.current)) {
      if (入场.exposed) {
        for (const 页面 of 入场.pages) {
          const eff = 页面.querySelector<HTMLElement>('.reader-effects');
          const 可见表面 = Boolean(eff && !eff.classList.contains('is-display-pending')
            && eff.matches('.has-display-raster,.has-processed-image,[data-viewport-ready="true"]'));
          if (可入场(页面) || 可见表面) {
            入场.exposed.add(页面);
          } else {
            页面.style.visibility = 'hidden';
          }
        }
      } else {
        for (const 页面 of 入场.pages) 页面.style.visibility = 'hidden';
      }
      return;
    }
    // A neighbour that was already visible must not fade in a second time.
    if (入场.exposed) 入场.pages = 入场.pages.filter(页面 => !入场.exposed!.has(页面));
    入场.started = true;
    const 区域 = 阅读区域.current, 中心页 = 全景页面流.current?.querySelector<HTMLElement>(`[data-reader-page-index="${入场.index}"]`);
    if (!区域 || !中心页 || !入场.pages.length || typeof 中心页.animate !== "function") { 清理全景入场聚拢(); return; }
    区域.dataset.panoramaEntryPhase = 'arriving';
    const 距离 = Math.min(52, Math.max(28, (垂直阅读 ? 区域.clientHeight : 区域.clientWidth) * 0.035));
    const 中心矩形 = 中心页.getBoundingClientRect();
    const 侧向中心 = 垂直阅读 ? 中心矩形.top + 中心矩形.height / 2 : 中心矩形.left + 中心矩形.width / 2;
    const 侧向符号 = 垂直阅读 ? 1 : 全景横向符号;
    const 待入场 = 入场.pages
      .filter(页面 => !页面图片状态表[Number(页面.dataset.readerPageIndex)]?.error)
      .map(页面 => {
        const 矩形 = 页面.getBoundingClientRect();
        const 索引 = Number(页面.dataset.readerPageIndex);
        const 侧向 = Math.sign((垂直阅读 ? 矩形.top + 矩形.height / 2 : 矩形.left + 矩形.width / 2) - 侧向中心)
          || Math.sign(索引 - 入场.index) * 侧向符号;
        return { 页面, 侧向 };
      });
    const 起始缩放 = 手机布局 && !入场.fixed ? 模式2跳转缩放 : 1;
    入场.animations = 待入场.map(({ 页面, 侧向 }) => 创建全景聚拢动画(页面, 中心矩形, 垂直阅读, 距离, false, 0, 侧向, 起始缩放));
    void Promise.allSettled(入场.animations.map(动画 => animationFinished(动画))).then(() => {
      if (全景入场聚拢.current === 入场) 清理全景入场聚拢();
    });
  }, [手机布局, 漫画首屏优先, 模式2, isActive, resource?.resourceKey, 阅读视图初始化中, entryPending, 显示阅读索引, 阅读流向, 模式2可见页面Key, 页面图片状态表, 页面解码完成, 页面显示准备完成, 全景场景版本, 可用区域.width, 可用区域.height]);
  useEffect(() => () => 清理全景入场聚拢(), []);
  useEffect(() => {
    if (!isActive || !interactive || !recordProgress || 阅读视图初始化中 || !首屏图片已准备 || !resource) return;
    if (已呈现资源Key === resource.resourceKey) return;
    if (模式2 && 原生全景核心) {
      设置已呈现资源Key(resource.resourceKey);
      return;
    }
    // Let the saved-page frame paint before speculative reads/decodes compete
    // with it. This gate opens once per entry, not on every subsequent turn.
    if (!isAndroid() && !手机布局) {
      const frame = requestAnimationFrame(() => 设置已呈现资源Key(resource.resourceKey));
      return () => cancelAnimationFrame(frame);
    }
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => 设置已呈现资源Key(resource.resourceKey)); });
    return () => cancelAnimationFrame(frame);
  }, [isActive, interactive, recordProgress, 阅读视图初始化中, 首屏图片已准备, resource?.resourceKey, 已呈现资源Key, 模式2, 原生图片核心, 原生全景核心, 手机布局]);
  useEffect(() => {
    if (!isActive) 设置已呈现资源Key(null);
  }, [isActive, resource?.resourceKey]);
  // Keep navigation in logical page order; only horizontal presentation is reversed.
  const 全景横向符号 = !垂直阅读 && 从右到左阅读 ? -1 : 1;
  // Keep a bounded set of real image elements decoded, not only their URLs.
  // A warm neighbour becomes the visible page without remounting its image.
  const 手机预解码页面: 阅读页面项[] = [];
  if (后台预读已启用 && 手机布局 && !模式2 && resource && 内存缓存上限字节 > 0) {
    let bytes = 当前页组页面.reduce((sum,page) => sum + 估算页面图片缓存字节(页面图片状态表[page.index] ?? {url:'',loading:true,error:null}),0);
    for (let distance=1;distance<=Math.min(4,预加载页数);distance++) {
      for (const index of [安全索引+distance,安全索引-distance]) {
        const page=resource.pages[index],state=页面图片状态表[index];
        if (!page || !state?.url || state.loading || state.canvas || state.html) continue;
        const size=估算页面图片缓存字节(state);
        if (bytes+size>内存缓存上限字节) continue;
        bytes+=size;手机预解码页面.push(page);
      }
    }
  }
  // Schedule only the leading spread at idle. A finished trailing spread stays
  // mounted for an instant reverse turn. Changing direction unmounts any
  // unfinished speculation, cancelling its worker and pending canvas commit.
  const 预采样方向键 = !手机布局 && !模式2 && 后台预读已启用 && !桌面选页中
    && 自由缩放.scale === 1 && 预加载页数 > 0 && 内存缓存上限字节 > 0
    ? JSON.stringify([resource?.resourceKey, 原生前进方向]) : '';
  const 预采样目标 = 预采样方向键 && 首屏图片已准备 ? 预采样方向键 : '';
  const [空闲预采样, 设置空闲预采样] = useState('');
  const 已挂载预备索引引用 = useRef<Set<number>>(new Set());
  useEffect(() => {
    if (!预采样方向键) { 设置空闲预采样(''); return; }
    if (空闲预采样 && 空闲预采样 !== 预采样方向键) { 设置空闲预采样(''); return; }
    if (!预采样目标 || 空闲预采样 === 预采样目标) return;
    const start = () => 设置空闲预采样(预采样目标);
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(start, { timeout: 32 });
      return () => cancelIdleCallback(id);
    }
    const timer = window.setTimeout(start, 32);
    return () => clearTimeout(timer);
  }, [预采样方向键, 预采样目标, 空闲预采样]);
  const 预采样已激活 = Boolean(预采样方向键 && 空闲预采样 === 预采样方向键);
  const 桌面预备页组 = new Map<number, number[]>();
  const 桌面预备排序 = new Map<number, number>();
  const 上次已挂载预备索引 = 已挂载预备索引引用.current;
  if (后台预读已启用 && !手机布局 && 桌面相邻页组 && resource && 内存缓存上限字节 > 0 && 预加载页数 > 0) {
    const aheadSpreads: number[][] = [];
    let cursor = 安全索引;
    const seenStarts = new Set<number>(当前页组索引.length ? [当前页组索引[0]] : []);
    const 预备最大步数 = 有效页模式 === "double" ? 4 : 3;
    for (let step = 0; step < 预备最大步数; step++) {
      const nextStart = 原生前进方向 > 0
        ? 计算下一页组主索引(cursor, 总页数, 有效阅读器设置, 页面是跨页横图)
        : 计算上一页组主索引(cursor, 总页数, 有效阅读器设置, 页面是跨页横图);
      if (nextStart === cursor || seenStarts.has(nextStart)) break;
      const group = 计算页组索引(nextStart, 总页数, 有效阅读器设置, 页面是跨页横图);
      if (!group.length || group.some(idx => aheadSpreads.some(prev => prev.includes(idx)))) break;
      seenStarts.add(nextStart);
      aheadSpreads.push(group);
      cursor = group[0];
    }
    const behindSpread = 原生前进方向 > 0 ? 桌面相邻页组.previous : 桌面相邻页组.next;
    const 允许深层预采样 = !当前页组索引.some(i => 页面图片状态表[i]?.serialSampling)
      && !(aheadSpreads[0]?.some(i => 页面图片状态表[i]?.serialSampling));
    const spreadPrepared = (group: number[]) => group.length > 0 && group.every(idx => {
      const s = 页面图片状态表[idx];
      return Boolean(s?.url && 页面显示准备完成[idx] === s.url);
    });
    for (let step = 0; step < aheadSpreads.length; step++) {
      const group = aheadSpreads[step];
      if (!group.every(index => 当前页组索引.includes(index) || 桌面预读索引.includes(index))) continue;
      const groupDimsReady = group.length <= 1 || group.every(idx => Boolean(获取已知页面原始尺寸(idx) || 页面图片状态表[idx]?.error));
      const prevAheadReady = 有效页模式 === "double"
        ? (step <= 1 ? true : spreadPrepared(aheadSpreads[step - 2]))
        : (step === 0 || aheadSpreads.slice(0, step).every(spreadPrepared));
      for (const index of group) {
        const state = 页面图片状态表[index];
        if (!state?.url || state.loading || state.canvas || state.html) continue;
        const alreadyPrepared = 页面显示准备完成[index] === state.url;
        const alreadyMounted = 上次已挂载预备索引.has(index);
        const needsIdleGate = canSampleJpeg(resource.pages[index], state) || canDirectSamplePanorama(resource.pages[index], state);
        if (!alreadyPrepared && !groupDimsReady) continue;
        if (step === 0) {
          // Keep finished neighbours, but let an uncached jump submit the new
          // spread before mounting more large images for speculative sampling.
          if (needsIdleGate && !alreadyPrepared && !预采样已激活) continue;
          if (桌面目标页可并行采样 && !桌面显示已准备
            && !alreadyPrepared && !alreadyMounted
            && (isLargeArchiveJpeg(resource.pages[index], state) || canDirectSamplePanorama(resource.pages[index], state))) continue;
        } else if (!alreadyPrepared) {
          if (!允许深层预采样 || 桌面选页中 || 自由缩放.scale !== 1) continue;
          if (!alreadyMounted && (!目标页组已准备 || !桌面显示已准备 || !prevAheadReady)) continue;
          if (needsIdleGate && !预采样已激活) continue;
          if (step === 2 && 内存缓存上限字节 < 256 * 1024 * 1024) continue;
          if (step >= 3 && 内存缓存上限字节 < 512 * 1024 * 1024) continue;
        }
        桌面预备页组.set(index, group);
        if (!桌面预备排序.has(index)) 桌面预备排序.set(index, step + 1);
      }
    }
    if (behindSpread.every(index => 当前页组索引.includes(index) || 桌面预读索引.includes(index))) {
      const behindDimsReady = behindSpread.length <= 1 || behindSpread.every(idx => Boolean(获取已知页面原始尺寸(idx) || 页面图片状态表[idx]?.error));
      for (const index of behindSpread) {
        if (桌面预备页组.has(index)) continue;
        const state = 页面图片状态表[index];
        if (!state?.url || state.loading || state.canvas || state.html) continue;
        const alreadyPrepared = 页面显示准备完成[index] === state.url;
        if (!alreadyPrepared && !behindDimsReady) continue;
        if (canSampleJpeg(resource.pages[index], state) && !alreadyPrepared) continue;
        if (桌面目标页可并行采样 && !桌面显示已准备
          && !alreadyPrepared && isLargeArchiveJpeg(resource.pages[index], state)) continue;
        桌面预备页组.set(index, behindSpread);
        桌面预备排序.set(index, 10);
      }
    }
  }
  已挂载预备索引引用.current = new Set(桌面预备页组.keys());
  const 桌面翻页等待中 = !手机布局 && !模式2 && Boolean(可显示页组) && 显示页组索引.join('|') !== 当前页组Key && !桌面快速选页;
  const 桌面冷翻页追踪 = useRef<{ key: string; at: number; burst: boolean }>({ key: '', at: 0, burst: false });
  if (!桌面翻页等待中) {
    桌面冷翻页追踪.current = { key: '', at: 0, burst: false };
  } else if (桌面冷翻页追踪.current.key !== 当前页组Key) {
    const now = performance.now();
    const prev = 桌面冷翻页追踪.current;
    const burst = prev.key !== '' && now - prev.at < 180;
    桌面冷翻页追踪.current = { key: 当前页组Key, at: now, burst };
  }
  const 本次冷连翻防抖 = 桌面翻页等待中 && 桌面冷翻页追踪.current.burst;
  const [冷连翻放行Key, 设置冷连翻放行Key] = useState('');
  useEffect(() => {
    if (!桌面翻页等待中 || !本次冷连翻防抖) {
      设置冷连翻放行Key(当前页组Key);
      return;
    }
    const timer = window.setTimeout(() => 设置冷连翻放行Key(当前页组Key), 80);
    return () => window.clearTimeout(timer);
  }, [桌面翻页等待中, 本次冷连翻防抖, 当前页组Key]);
  const 桌面冷连翻暂缓采样 = 桌面翻页等待中 && 本次冷连翻防抖 && 冷连翻放行Key !== 当前页组Key;
  const [翻页加载提示可见, 设置翻页加载提示可见] = useState(false);
  useEffect(() => {
    if (!桌面翻页等待中) {
      设置翻页加载提示可见(false);
      return;
    }
    const timer = window.setTimeout(() => 设置翻页加载提示可见(true), 180);
    return () => window.clearTimeout(timer);
  }, [桌面翻页等待中, 当前页组Key]);
  const 桌面预备页面 = [...桌面预备页组.keys()].map(index => resource!.pages[index]);
  const 暂停冷预览 = 正文解码中 || 桌面预备页面.some(({index}) => {
    const state = 页面图片状态表[index];
    return state?.serialSampling && 页面显示准备完成[index] !== state.url;
  });
  useLayoutEffect(() => {
    if (!暂停冷预览) return;
    window.omicomic.setReaderDecoding?.(true);
    return () => { window.omicomic.setReaderDecoding?.(false); };
  }, [暂停冷预览]);
  const 模式2显示页面 = 模式2 && resource
    ? (全景横向符号 === -1 ? resource.pages.slice(模式2窗口起点, 模式2窗口终点 + 1).reverse() : resource.pages.slice(模式2窗口起点, 模式2窗口终点 + 1))
    : [...new Map([...显示页组页面,...(桌面快速选页 ? [] : 当前页组页面),...手机预解码页面,...桌面预备页面].map(page=>[page.index,page])).values()];
  const 模式2当前锚点 = 模式2 ? 计算模式2页面锚点(安全索引) : 0;
  useLayoutEffect(() => {
    const stage = 阅读区域.current, spread = 全景页面流.current;
    if (!模式2 || !stage || !spread) return;
    全景上次对齐签名.current = '';
    const align = () => {
      const rect = stage.getBoundingClientRect(), layout = getComputedStyle(spread), dpr = window.devicePixelRatio || 1;
      const stageStyle = getComputedStyle(stage);
      const borderLeft = Number.parseFloat(stageStyle.borderLeftWidth) || 0;
      const borderRight = Number.parseFloat(stageStyle.borderRightWidth) || 0;
      const borderTop = Number.parseFloat(stageStyle.borderTopWidth) || 0;
      const borderBottom = Number.parseFloat(stageStyle.borderBottomWidth) || 0;
      const innerWidth = rect.width > 0 ? Math.max(0, rect.width - borderLeft - borderRight) : stage.clientWidth;
      const innerHeight = rect.height > 0 ? Math.max(0, rect.height - borderTop - borderBottom) : stage.clientHeight;
      const origin = {
        x: rect.left + borderLeft + innerWidth / 2,
        y: rect.top + borderTop + innerHeight / 2,
      };
      全景屏幕原点.current = origin;
      const cross = 垂直阅读 ? origin.x - Number.parseFloat(layout.width) / 2 : origin.y - Number.parseFloat(layout.height) / 2;
      const crossShift = Math.round(cross * dpr) / dpr - cross;
      const sig = `${origin.x.toFixed(3)}:${origin.y.toFixed(3)}:${crossShift.toFixed(4)}:${dpr}`;
      if (sig === 全景上次对齐签名.current) return;
      全景上次对齐签名.current = sig;
      spread.style.setProperty('--reader-panorama-cross-shift', `${crossShift}px`);
      同步全景位移样式(全景偏移引用.current);
      alignSpreadDisplayRasters(spread);
      spread.dispatchEvent(new CustomEvent('omi-reader-aligned', { detail: { displayAligned: true } }));
    };
    const observer = new ResizeObserver(align); observer.observe(stage); observer.observe(spread); align();
    return () => observer.disconnect();
  }, [模式2, 垂直阅读, 从右到左阅读, 可用区域.width, 可用区域.height, interactive]);
  useLayoutEffect(() => {
    // The gesture loop owns this property. React commits must not restore an
    // older render's translation while a drag or inertia frame is advancing.
    // The anchor can be numerically unchanged when the index and window advance together.
    全景当前锚点引用.current = 模式2当前锚点;
    const spread = 全景页面流.current;
    if (模式2 && spread) {
      同步全景位移样式(全景偏移引用.current);
      const pendingAnchor = 全景窗口切换锚点.current;
      if (pendingAnchor) {
        全景窗口切换锚点.current = null;
        const el = spread.querySelector<HTMLElement>(`[data-reader-page-index="${pendingAnchor.index}"]`);
        if (el) {
          const r = el.getBoundingClientRect();
          const curSize = 垂直阅读 ? r.height : r.width;
          if (r.width > 0 && r.height > 0 && Math.abs(curSize - pendingAnchor.size) <= 0.5) {
            const drift = (垂直阅读 ? r.top : r.left) - pendingAnchor.edge;
            if (Math.abs(drift) > 0.05 && Math.abs(drift) <= 12) {
              全景偏移引用.current = 限制模式2偏移(全景偏移引用.current - drift * 全景横向符号);
              同步全景位移样式(全景偏移引用.current);
            }
          }
        }
      }
      const anchorSig = `${垂直阅读}:${全景横向符号}:${手机布局}:${resource?.resourceKey ?? ''}:${自由缩放.scale}`;
      if (anchorSig !== 全景上次锚点签名.current) {
        全景上次锚点签名.current = anchorSig;
        alignSpreadDisplayRasters(spread);
        spread.dispatchEvent(new CustomEvent('omi-reader-aligned', { detail: { displayAligned: true } }));
      }
    } else {
      全景上次锚点签名.current = '';
    }
  }, [模式2, 模式2页面几何, 模式2当前锚点, 安全索引, 模式2窗口起点, 模式2窗口终点, 垂直阅读, 全景横向符号, 手机布局, resource?.resourceKey, 自由缩放.scale]);
  const 页面流样式 = 模式2
    ? ({
        gap: "0px",
        "--reader-panorama-width": `${模式2可用宽度}px`,
        "--reader-panorama-height": `${模式2可用高度}px`,
      } as CSSProperties)
    : ({ gap: `${页组间距}px` } as CSSProperties);
  const 进度百分比 = 总页数 > 1 ? (显示进度索引 / (总页数 - 1)) * 100 : 总页数 === 1 ? 100 : 0;
  const 显示进度百分比 = 进度拖动比例 === null ? 进度百分比 : 进度拖动比例 * 100;
  const 进度预览索引 = 进度拖动比例 === null ? 显示进度索引 : Math.round(进度拖动比例 * Math.max(0, 总页数 - 1));
  const 进度预览组 = 全景模式 ? [进度预览索引]
    : 进度页组(进度预览索引, 当前页组索引, 进度拖动比例 !== null, 总页数, 有效阅读器设置, 页面是跨页横图);
  const 页码后缀 = (index: number) => 进度拖动比例 === null ? 页面拆分半边(index) ?? '' : '';
  const 当前页码文本 = `${显示进度索引+1}${页码后缀(显示阅读索引)}`;
  const 手机进度文本 = `${总页数 ? (进度预览组[0] ?? 0) + 1 : 0}${页码后缀(进度预览组[0]??0)}${进度预览组.length > 1 ? `~${进度预览组.at(-1)! + 1}` : ''}/${总页数}`;
  const 电脑进度文本 = (从右到左阅读 ? [...进度预览组].reverse() : 进度预览组).map(index => `${index+1}${页码后缀(index)}`).join(' | ') + (显示拆分半边 ? `/${总页数}` : '');

  function 调整画面(value: typeof 画面调整) {
    const next = 手机布局 ? { ...value, enabled: true } : value;
    设置画面调整(next);
    全局调整待保存.current = next;
    clearTimeout(全局调整保存计时.current);
    全局调整保存计时.current = setTimeout(保存全局调整,250);
  }

  function 计算模式2页面尺寸(页面索引: number): { width: number; height: number } {
    return 模式2页面几何引用.current.页面尺寸[页面索引]
      ?? { width: 模式2可用宽度, height: 模式2可用高度 };
  }

  function 计算模式2窗口范围(中心索引: number, 半径 = 模式2窗口半径): { 起点: number; 终点: number } {
    if (!resource || resource.total <= 0) return { 起点: 0, 终点: -1 };
    const 中心页 = 限制索引(中心索引, resource.total);
    return {
      起点: Math.max(0, 中心页 - 半径),
      终点: Math.min(resource.total - 1, 中心页 + 半径),
    };
  }

  function 计算模式2页面锚点在窗口(页面索引: number, 窗口起点: number, 窗口终点: number): number {
    if (!resource || 窗口起点 > 窗口终点) return 0;
    const 目标索引 = 限制索引(页面索引, resource.total);
    const 几何 = 模式2页面几何引用.current;
    const 中心 = 几何.页面中心[目标索引] ?? 0;
    return 全景横向符号 === -1
      ? (几何.页面前缀长度[窗口终点 + 1] ?? 0) - 中心
      : 中心 - (几何.页面前缀长度[窗口起点] ?? 0);
  }

  function 计算模式2页面锚点(页面索引: number): number {
    if (!模式2) return 0;
    return 计算模式2页面锚点在窗口(页面索引, 模式2窗口起点, 模式2窗口终点);
  }

  function 计算模式2页面中心差(页面索引: number): number {
    const 页面中心 = 模式2页面几何引用.current.页面中心;
    const 当前索引 = 安全索引引用.current;
    return (页面中心[页面索引] ?? 0) - (页面中心[当前索引] ?? 0);
  }

  function 限制模式2偏移在窗口(偏移: number, 锚点索引: number, 窗口起点: number, 窗口终点: number): number {
    if (!resource || 窗口起点 > 窗口终点) return 偏移;
    const 页面中心 = 模式2页面几何引用.current.页面中心;
    const 锚点 = 页面中心[限制索引(锚点索引, resource.total)] ?? 0;
    const 首页面中心 = 页面中心[0] ?? 锚点;
    const 尾页面中心 = 页面中心[Math.max(0, resource.total - 1)] ?? 锚点;
    const 长度 = 模式2页面几何引用.current.页面长度;
    const 边界 = panoramaScrollBounds(首页面中心, 尾页面中心, 长度[0], 长度[resource.total - 1], 垂直阅读 ? 模式2可用高度 : 模式2可用宽度, 锚点);
    let minBound = 边界.min, maxBound = 边界.max;
    if (入场尺寸 && 限制索引(锚点索引, resource.total) === 入场尺寸[0].index) {
      const anchor = 入场尺寸[0];
      const entryOffset = 入场尺寸.length === 2
        ? ((anchor.x + 入场尺寸[1].x) / 2 - innerWidth / 2) * (从右到左阅读 ? -1 : 1) - 入场尺寸[1].width / 2
        : (垂直阅读 ? anchor.y - innerHeight / 2 : (anchor.x - innerWidth / 2) * (从右到左阅读 ? -1 : 1));
      minBound = Math.min(minBound, entryOffset);
      maxBound = Math.max(maxBound, entryOffset);
    }
    return Math.min(Math.max(偏移, minBound), maxBound);
  }

  function 限制模式2偏移(偏移: number): number {
    if (!resource || !模式2 || 模式2窗口起点 > 模式2窗口终点) return 偏移;
    return 限制模式2偏移在窗口(偏移, 安全索引引用.current, 0, resource.total - 1);
  }

  function 规范化模式2方向(方向: number): -1 | 0 | 1 {
    if (方向 > 0) return 1;
    if (方向 < 0) return -1;
    return 0;
  }

  function 计算模式2索引方向(轴向速度: number, 轴向位移 = 0): -1 | 0 | 1 {
    if (Math.abs(轴向速度) > 0.08) return 轴向速度 < 0 ? 1 : -1;
    if (Math.abs(轴向位移) > 12) return 轴向位移 < 0 ? 1 : -1;
    return 0;
  }

  function 计算模式2速度强度(轴向速度: number, 甩动强度 = 0): number {
    return Math.max(
      Math.min(1, Math.abs(轴向速度) / Math.max(0.01, NeeView最大惯性速度)),
      Math.min(1, 甩动强度),
    );
  }

  function 计算模式2偏移最近索引(): number {
    if (!resource || !模式2 || 模式2窗口起点 > 模式2窗口终点) return 安全索引;
    const 当前索引 = 安全索引引用.current;
    const 当前锚点 = 模式2页面几何引用.current.页面中心[当前索引] ?? 0;
    const 视口中心 = 当前锚点 - 全景偏移引用.current;
    const 页面边界 = 模式2页面几何引用.current.页面前缀长度;
    let 左 = 0;
    let 右 = Math.max(0, resource.total - 1);

    while (左 < 右) {
      const 中间 = Math.floor((左 + 右) / 2);
      if ((页面边界[中间 + 1] ?? 0) <= 视口中心) 左 = 中间 + 1;
      else 右 = 中间;
    }

    // A long chapter remains current until its actual edge crosses the viewport.
    return 限制索引(左, resource.total);
  }

  function 提交全景可见索引(index: number): void {
    全景实时可见索引.current = index;
    if (全景进度提交定时器.current !== null) window.clearTimeout(全景进度提交定时器.current);
    全景进度提交定时器.current = null;
    if (全景进度提交.current.index === index) return;
    全景进度提交.current = { index, time: performance.now() };
    设置全景可见索引(index);
  }

  function 桌面全景惯性减速中(): boolean {
    return !手机布局 && (
      全景惯性动画帧.current !== null
      || Math.abs(全景滚轮残余位移.current) > 0.01
    );
  }

  function 全景持续运动中(): boolean {
    return 原生全景运动中.current || (!手机布局 && (
      全景拖动.current.active
      || 全景惯性动画帧.current !== null
      || 全景滚轮动画帧.current !== null
      || 全景滚轮结束定时器.current !== null
      || Math.abs(全景滚轮残余位移.current) > 0.01
    ));
  }

  function 记录全景窗口锚点(index: number): void {
    if (!模式2) return;
    const el = 全景页面流.current?.querySelector<HTMLElement>(`[data-reader-page-index="${index}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      全景窗口切换锚点.current = {
        index,
        edge: 垂直阅读 ? r.top : r.left,
        size: 垂直阅读 ? r.height : r.width,
      };
    }
  }

  function 尝试重心化模式2窗口(): boolean {
    if (!resource || !模式2 || resource.total <= 0) return false;
    const 最近索引 = 计算模式2偏移最近索引();
    全景实时可见索引.current = 最近索引;
    const 当前窗口中心 = 全景窗口中心索引引用.current;
    const 当前窗口 = 计算模式2窗口范围(当前窗口中心);
    const 防护页数 = isAndroid() && 原生全景核心
      ? Math.min(模式2窗口半径, Math.max(4, Math.ceil(模式2窗口半径 * 0.45)))
      : 桌面全景惯性减速中()
        ? Math.min(模式2窗口半径, Math.max(模式2可见半径 + 1, 2))
        : Math.min(模式2窗口半径, Math.max(1, Math.ceil(模式2窗口半径 * 0.35)));
    const 接近前缘 = 当前窗口.起点 > 0 && 最近索引 <= 当前窗口.起点 + 防护页数;
    const 接近后缘 = 当前窗口.终点 < resource.total - 1 && 最近索引 >= 当前窗口.终点 - 防护页数;
    const 偏离中心 = isAndroid() && 原生全景核心 && (
      (最近索引 - 当前窗口中心 >= 6 && 当前窗口.终点 < resource.total - 1)
      || (当前窗口中心 - 最近索引 >= 6 && 当前窗口.起点 > 0)
    );
    if ((接近前缘 || 接近后缘 || 偏离中心) && 最近索引 !== 当前窗口中心) {
      记录全景窗口锚点(最近索引);
      提交全景可见索引(最近索引);
      全景窗口中心索引引用.current = 最近索引;
      设置全景窗口中心索引(最近索引);
      return true;
    }
    if (桌面全景惯性减速中()) return false;
    if (全景进度提交.current.index === 最近索引) return false;
    const 运动中 = 全景持续运动中();
    if (运动中 && !模式2进度界面可见引用.current) return false;
    const 最小间隔 = 运动中 ? 360 : 120;
    const 剩余间隔 = 最小间隔 - (performance.now() - 全景进度提交.current.time);
    if (剩余间隔 <= 0) 提交全景可见索引(最近索引);
    else if (全景进度提交定时器.current === null) {
      全景进度提交定时器.current = window.setTimeout(() => {
        全景进度提交定时器.current = null;
        if (全景模式引用.current && (!全景持续运动中() || 模式2进度界面可见引用.current)) {
          提交全景可见索引(全景实时可见索引.current);
        }
      }, 剩余间隔);
    }
    return false;
  }

  function 获取模式2预热索引(中心索引: number, 方向: -1 | 0 | 1 = 0, 强度 = 0): number[] {
    if (!resource || resource.total <= 0) return [];
    const 中心页 = 限制索引(中心索引, resource.total);
    if (暂停手机预读) return [中心页,...模式2可见页面索引.filter(i=>i!==中心页)];
    const 修正强度 = Math.min(Math.max(强度, 0), 1);
    const 前方半径 = 方向 === 0
      ? 模式2预热窗口半径
      : Math.min(40, 模式2预热窗口半径 + 6 + Math.round(10 * 修正强度));
    const 后方半径 = 方向 === 0
      ? 模式2预热窗口半径
      : Math.max(模式2窗口半径 + 2, Math.ceil(模式2预热窗口半径 * 0.38));
    const 起点 = 方向 >= 0
      ? Math.max(0, 中心页 - 后方半径)
      : Math.max(0, 中心页 - 前方半径);
    const 终点 = 方向 <= 0
      ? Math.min(resource.total - 1, 中心页 + 后方半径)
      : Math.min(resource.total - 1, 中心页 + 前方半径);
    const 索引集合 = new Set<number>();

    for (let 索引 = 起点; 索引 <= 终点; 索引 += 1) 索引集合.add(索引);
    for (let 索引 = 模式2窗口起点; 索引 <= 模式2窗口终点; 索引 += 1) 索引集合.add(索引);
    for (const 索引 of 当前页组索引) 索引集合.add(索引);

    const 排序索引 = Array.from(索引集合)
      .filter((索引) => 索引 >= 0 && 索引 < resource.total)
      .sort((左侧, 右侧) => {
        const 计算分数 = (索引: number) => {
          if (索引 === 中心页) return -1;
          if (方向 === 0) return Math.abs(索引 - 中心页);
          const 轴向距离 = (索引 - 中心页) * 方向;
          return 轴向距离 >= 0 ? 轴向距离 : 1000 + Math.abs(轴向距离);
        };
        return 计算分数(左侧) - 计算分数(右侧) || 左侧 - 右侧;
      }).slice(0, isAndroid() ? (原生全景核心 ? 48 : 索引集合.size) : Math.max(模式2窗口半径 * 2 + 1, 桌面全景容量));
    // Native URLs are not decoded-cache residency. Bound the useful body work
    // by actual allocations, including a small reverse-gesture margin.
    return 原生全景核心 ? nativePanoramaWindow(排序索引,中心页,方向||原生阅读方向.current.direction,原生全景容量,Math.max(2,Math.ceil(1/自由缩放.scale))).keep : 排序索引;
  }

  function 计算模式2页面框架样式(页面索引: number): CSSProperties | undefined {
    if (!模式2) return undefined;
    const 尺寸 = 计算模式2页面尺寸(页面索引);
    const held=入场尺寸?.find(page=>page.index===页面索引);
    return {
      ...(held ? {position:'relative',...(垂直阅读 ? {left:held.x-innerWidth/2} : {top:held.y-innerHeight/2})} as CSSProperties : {}),
      width: `${尺寸.width}px`,
      height: `${尺寸.height}px`,
    };
  }

  function 计算页面图片样式(页面索引: number): CSSProperties {
    let 尺寸 = 获取已知页面原始尺寸(页面索引);
    if (尺寸 && 页面需要拆分(页面索引)) {
      const halfSize = fitPage({width:尺寸.width/2,height:尺寸.height},可用区域,缩放模式,模式2?0:有效旋转角度);
      return {width:`${halfSize.width*2}px`,height:`${halfSize.height}px`,maxWidth:'none',maxHeight:'none'};
    }
    if (模式2) {
      尺寸 = 计算模式2页面尺寸(页面索引);
    } else if (尺寸) {
      const 尺寸索引 = 当前页组索引.includes(页面索引) ? 当前页组索引 : 显示页组索引.includes(页面索引) ? 显示页组索引 : 桌面预备页组.get(页面索引) ?? [页面索引];
      const 原始页组尺寸 = 尺寸索引.map(获取已知页面原始尺寸);
      const 页组尺寸 = 原始页组尺寸.every((size): size is 页面原始尺寸 => Boolean(size))
        ? 原始页组尺寸
        : 尺寸索引.length === 2
          ? 原始页组尺寸.map(size => size ?? 尺寸!)
          : null;
      if (页组尺寸) {
        const fitted = fitSpread(页组尺寸, 可用区域, 缩放模式, 有效旋转角度);
        const pos = 尺寸索引.indexOf(页面索引);
        if (!手机布局 && 尺寸索引.length > 1 && Math.abs(有效旋转角度) <= 0.001) {
          const dpr = window.devicePixelRatio || 1;
          const step = 1 / dpr;
          const widths = fitted.map(item => Math.max(step, Math.round(item.width * dpr) / dpr));
          const totalWidth = widths.reduce((sum, w) => sum + w, 0);
          if (缩放模式 !== "fit-width" && totalWidth > 可用区域.width + 0.001 && widths.length === 2) {
            const wider = widths[0] >= widths[1] ? 0 : 1;
            widths[wider] = Math.max(step, widths[wider] - step);
          }
          const height = Math.max(step, Math.round(fitted[pos].height * dpr) / dpr);
          尺寸 = { width: widths[pos], height };
        } else {
          尺寸 = fitted[pos];
        }
      } else {
        尺寸 = fitPage(尺寸, 可用区域, 缩放模式, 有效旋转角度);
      }
    }
    return 尺寸
      ? { width: `${尺寸.width}px`, height: `${尺寸.height}px`, maxWidth: "none", maxHeight: "none" }
      : { width: "auto", height: "auto", maxWidth: `${可用区域.width / Math.max(1, 显示页组索引.length)}px`, maxHeight: `${可用区域.height}px` };
  }

  function 创建当前阅读进度(): (ReadingProgress & { preservePageProgress?: boolean }) | null {
    if (!resource || !显示阅读页面 || resource.total <= 0) return null;
    const portion = 显示拆分半边 && (拆页位置[显示阅读索引] ?? 0) === 0 ? .5 : 1;
    const percent = 拆页模式 ? Math.min(当前页组包含尾页 ? 100 : 99, Math.round(((显示进度索引 + portion) / Math.max(1, resource.total)) * 100)) : Math.round(((显示进度索引 + 1) / Math.max(1, resource.total)) * 100);
    const 当前时间 = Date.now();
    const completed = 当前页组包含尾页;
    const 保留页码进度 = 书签入口保留状态.current?.resourceKey === resource.resourceKey && !书签入口保留状态.current.turned;
    return {
      resourceKey: resource.resourceKey,
      sourcePath: resource.sourcePath,
      sourceType: resource.sourceType,
      title: resource.title,
      currentPageIndex: 显示进度索引,
      currentPageId: pageIdentity(resource.pages[显示进度索引] ?? 显示阅读页面),
      totalPages: resource.total,
      currentPageName: resource.pages[显示进度索引]?.name ?? 显示阅读页面.name,
      percent,
      completed,
      hasStartedReading: 显示阅读索引 > 0 || Boolean(显示拆分半边 && (拆页位置[显示阅读索引] ?? 0) === 1) || completed,
      firstReadAt: 当前时间,
      updatedAt: 当前时间,
      ...(保留页码进度 ? { preservePageProgress: true } : {}),
      readerViewState: {
        splitWidePages: 拆分宽页,
        splitPageHalf: 显示拆分半边,
        fitMode: 缩放模式,
        pageMode: 阅读器设置.readerPageMode,
        pairingAnchor: 双页配对起点,
        pairingAnchorId: resource.pages[双页配对起点] ? pageIdentity(resource.pages[双页配对起点]) : undefined,
        pageSort: 页面排序,
        adjustments: 手机阅读进度调整,
        autoRead: 自动阅读设置,
        pageDirection: 阅读器设置.doublePageDirection,
        flow: 阅读流向,
        panorama: 全景模式,
        immersive: 沉浸模式,
      },
    };
  }

  if (
    resource
    && 阅读视图已加载资源Key引用.current === resource.resourceKey
    && 书签入口保留状态.current?.resourceKey === resource.resourceKey
    && !书签入口保留状态.current.turned
  ) {
    if (
      书签入口保留状态.current.landingHalf === undefined
      && 拆页模式
      && 显示拆分半边 !== undefined
      && (模式2 ? 显示阅读索引 === 书签入口保留状态.current.landingPageIndex : 当前页组索引.includes(书签入口保留状态.current.landingPageIndex))
    ) {
      书签入口保留状态.current.landingHalf = 显示拆分半边;
    }
    const pageMoved = 模式2
      ? 显示阅读索引 !== 书签入口保留状态.current.landingPageIndex
      : !当前页组索引.includes(书签入口保留状态.current.landingPageIndex);
    const halfMoved = Boolean(
      书签入口保留状态.current.landingHalf
      && 显示拆分半边
      && 显示拆分半边 !== 书签入口保留状态.current.landingHalf,
    );
    if (pageMoved || halfMoved) {
      书签入口保留状态.current.turned = true;
    }
  }

  const 允许进度记录 = useRef(recordProgress);
  允许进度记录.current = recordProgress;
  const 当前阅读进度快照 = recordProgress && resource
    && 阅读视图已加载资源Key引用.current === resource.resourceKey
    ? 创建当前阅读进度()
    : null;
  if (当前阅读进度快照) 最新阅读进度快照.current = 当前阅读进度快照;

  async function 写入阅读进度(进度: ReadingProgress & { preservePageProgress?: boolean }): Promise<void> {
    try {
      const 结果 = await window.omicomic.saveReadingProgress(进度);
      if (!结果.ok) throw new Error(结果.error.message);
      设置进度保存错误(null);
      onProgressSaved(结果.data);
    } catch {
      设置进度保存错误("阅读进度未保存，请检查应用数据目录的可用空间与权限。");
    }
  }

  function 立即保存待保存进度(允许根据当前状态创建 = true): void {
    if (!允许进度记录.current) return;
    if (保存进度定时器.current !== null) {
      window.clearTimeout(保存进度定时器.current);
      保存进度定时器.current = null;
    }
    const 当前资源已初始化 = Boolean(
      resource
      && 阅读视图已加载资源Key引用.current === resource.resourceKey,
    );
    const 进度 = (
      允许根据当前状态创建 && 当前资源已初始化
        ? 创建当前阅读进度()
        : null
    ) ?? 最新阅读进度快照.current ?? 待保存进度.current;
    最新阅读进度快照.current = null;
    待保存进度.current = null;
    if (进度) {
      void 写入阅读进度(进度);
    }
  }

  async function 返回资源库(): Promise<void> {
    设置预览资源(null);
    立即保存待保存进度(false);
    取消全景异步导航(true);
    取消模式2预热调度();
    if (沉浸模式) {
      沉浸全屏同步序号.current += 1;
      void window.omicomic.setFullscreen(false);
    }
    const 写入 = 保存全局调整();
    if (写入) await 写入;
    onBack();
  }

  useEffect(() => {
    const pause = () => 立即保存待保存进度(false);
    const back = () => {
      if (document.querySelector('.mobile-sheet-overlay')) return;
      if (阅读面板打开.current) window.dispatchEvent(new Event("omi-reader-close-panel"));
      else if (页面预览打开) 设置预览资源(null);
      else 返回资源库();
    };
    window.addEventListener("omi-reader-back", back);
    window.addEventListener("omi-pause", pause);
    window.addEventListener("pagehide", pause);
    return () => {
      window.removeEventListener("omi-reader-back", back);
      window.removeEventListener("omi-pause", pause);
      window.removeEventListener("pagehide", pause);
    };
  });

  const 手机触点 = useRef<{ id: number; x: number; y: number; time: number; type: string; moved: boolean } | null>(null);
  const 安卓双击 = useReaderDoubleTap(阅读区域, isNativeMobile() && 阅读器设置.mobileReaderDoubleTapZoom !== false && isActive && interactive && !阅读视图初始化中,
    `${resource?.resourceKey}:${显示页组索引[0]}:${显示拆分半边??''}:${缩放模式}:${全景模式}:${阅读流向}`,
    (x,y)=>执行阅读单击(x,y,'touch'), (x,y)=>自由缩放.toggleAt(x,y));
  const 手机放大翻页位置 = useRef<{index:number;x:number;y:number}|null>(null);
  const 阅读位置键 = (index: number, part: SplitPart = 拆页位置[index] ?? 0) => `${resource?.resourceKey}:${index}${拆页模式 ? `:${part}` : ''}`;
  const 滑页索引解码 = (token: number) => 拆页模式 ? Math.floor(token / 2) : token;
  const 滑页部分解码 = (token: number): SplitPart => 拆页模式 && token % 2 ? 1 : 0;
  const 当前滑页键=阅读位置键(显示页组索引[0]??-1);
  const 原生提交序号=useRef(0);
  const 当前滑页令牌=拆页模式?安全索引*2+当前拆页部分:安全索引;
  function 滑页目标(direction:1|-1,from=当前滑页令牌) {
    const start=滑页索引解码(from);
    if(!resource)return null;
    if(拆页模式){
      const target=adjacentSplitPosition(start,滑页部分解码(from),direction,总页数,页面需要拆分(start));
      return target ? {index:target.index*2+target.part,key:阅读位置键(target.index,target.part)} : null;
    }
    const index=direction>0?计算下一页组主索引(start,总页数,有效阅读器设置,页面是跨页横图):计算上一页组主索引(start,总页数,有效阅读器设置,页面是跨页横图);
    if(index===start)return null;
    return {index,key:阅读位置键(index)};
  }
  function 提交滑页(token:number, nativePan?:{x:number;y:number}) {
    const index=滑页索引解码(token);
    if(自由缩放.scale>1)手机放大翻页位置.current={index,...(nativePan??手机邻页平移)};
    void 跳转到页面索引(index,undefined,false,滑页部分解码(token));
  }
  function 滑页到边界(direction:1|-1) {
    if (direction > 0 && 当前页组包含尾页) 设置跨本提示("next");
    else if (direction < 0 && 当前页组包含首页) 设置跨本提示("previous");
  }
  const 手机滑页=useMobilePageSwipe(阅读区域,手机布局&&isActive&&interactive&&!模式2&&!阅读视图初始化中,从右到左阅读,当前滑页键,
    滑页目标,token=>{for(const page of 计算页组索引(滑页索引解码(token),总页数,有效阅读器设置,页面是跨页横图))void 确保页面图片就绪(page);},提交滑页,滑页到边界);

  function 原生静态页(index:number) {
    const page=页面图片状态表[index];
    if(!page?.native||!page.url||!page.width||!page.height||page.loading||page.error||page.animated||page.html||page.canvas)return null;
    return {url:page.url,...(获取已知页面原始尺寸(index)??{width:page.width,height:page.height})};
  }
  function 原生邻页(direction:1|-1,target:ReturnType<typeof 滑页目标>) {
    if(!target)return {kind:'boundary' as const,direction};
    const token=target.index,index=滑页索引解码(token);
    const indices=计算页组索引(index,总页数,有效阅读器设置,页面是跨页横图);
    const pages=[];
    let missingAt:number|undefined;
    for(const [position,i] of (从右到左阅读?[...indices].reverse():indices).entries()){
      const page=原生静态页(i);
      if(page){
        pages.push({...page,half:页面拆分半边(i,滑页部分解码(token))});
        continue;
      }
      const state=页面图片状态表[i];
      if(!原生全景核心||state?.error||state?.animated||state?.html||state?.canvas
        ||(state?.url&&!state.native)||/\.gif$/i.test(resource?.pages[i]?.name??''))return {kind:'web' as const};
      missingAt=position;
    }
    const kind:'native'|'pending'=missingAt===undefined?'native':'pending';
    return {kind,direction,token,index,key:target.key,pages,missingAt};
  }
  function 原生两级邻页(direction:1|-1) {
    const first=滑页目标(direction);
    return [原生邻页(direction,first),原生邻页(direction,first&&滑页目标(direction,first.index))];
  }
  const 原生滑页界面可用=手机布局&&isAndroid()&&isActive&&interactive&&!模式2&&(自由缩放.scale<=1.001||有效旋转角度===0)
    &&!手机阅读设置打开&&!工具面板打开&&!章节侧栏打开&&!进度保存错误&&!页面预览打开&&!预览条拖动中&&进度拖动指针Id.current===null
    &&进度拖动比例===null&&!阅读视图初始化中&&!手机滑页.offset&&!手机滑页.settling
    &&可用区域.width>0&&可用区域.height>0&&显示页组索引.length>0;
  const 原生滑页可用=原生滑页界面可用&&显示页组索引.join("|")===当前页组Key
    &&显示页组索引.every(原生静态页);
  const [left,left2]=原生滑页可用?原生两级邻页(从右到左阅读?1:-1):[];
  const [right,right2]=原生滑页可用?原生两级邻页(从右到左阅读?-1:1):[];
  const [按页绑定全景] = useState(() => isAndroid() && localStorage.getItem('omi.panorama.A1') !== '0');
  const 原生全景同步序号=useRef(0);
  const 待确认全景同步序号=useRef(0);
  const 原生全景手势区域=useRef<number[]>();
  const [保护全景位置] = useState(() => isAndroid() && localStorage.getItem('omi.panorama.A2') !== '0');
  const [预备全景拖动] = useState(() => isAndroid() && localStorage.getItem('omi.panorama.A3') !== '0');
  const 原生全景锚点=手机布局&&isAndroid()&&模式2&&原生全景核心&&resource
    ? `${resource.resourceKey}:${阅读流向}:${可用区域.width}x${可用区域.height}:${自由缩放.scale}` : undefined;
  const 原生缩放平移同步序号=useRef(0);
  const 原生缩放平移锚点=手机布局&&isAndroid()&&!模式2&&原生图片核心&&resource&&自由缩放.scale>1.001
    ? `${resource.resourceKey}:${当前页组Key}:${缩放模式}:${全景模式}:${阅读流向}:${有效旋转角度}:${可用区域.width}x${可用区域.height}:${自由缩放.scale}`
    : undefined;
  const 保留目标键=原生滑页界面可用&&显示页组索引.join('|')!==当前页组Key?阅读位置键(安全索引):undefined;
  useLayoutEffect(() => {
    if (待确认全景同步序号.current > 原生全景同步序号.current) {
      原生全景同步序号.current = 待确认全景同步序号.current;
    }
  });
  const forceRefresh=useNativeReaderSurface(阅读区域,阅读器会话Id.current,原生绘制启用,isActive&&interactive,页面预览打开&&手机工具栏可见,
    手机布局&&isAndroid()&&!模式2 ? {pageKey:当前滑页键,enabled:原生滑页可用,count:显示页组索引.length,
      current:原生滑页可用?视觉页组索引.map(i=>({...原生静态页(i)!,half:页面拆分半边(i)})):undefined,
      viewport:可用区域,mode:缩放模式,panY:自由缩放.y,rotation:有效旋转角度,nextRotation:锁定旋转?有效旋转角度:0,left,right,left2,right2,pageToken:当前滑页令牌,commitAck:原生提交序号.current,
      retainedFor:保留目标键,pendingTarget:保留目标键?原生邻页(1,{index:当前滑页令牌,key:保留目标键}):undefined} : undefined,
    原生全景锚点 ? {
      pages:按页绑定全景 ? () => 模式2显示页面.map(page => {
        const state = 页面图片状态表[page.index];
        const kind = state?.error ? 'error' : state?.animated || state?.html || state?.canvas || state?.url && !state.native
          || /[.]gif$/i.test(page.name) ? 'web' : !获取已知页面原始尺寸(page.index) ? 'unknown' : 'image';
        return {index:page.index, workKey:原生页面Key(page), kind, half:页面拆分半边(page.index)};
      }) : undefined,
      gestureArea:原生全景手势区域,anchorKey:原生全景锚点,vertical:垂直阅读,rtl:从右到左阅读,
      enabled:isActive&&interactive&&!阅读视图初始化中&&!手机阅读设置打开&&!工具面板打开
        &&!章节侧栏打开&&!进度保存错误&&!页面预览打开&&!预览条拖动中&&进度拖动比例===null,
      // Read the bounds with the measured DOM pose, including a just-recentred window.
      bounds:()=>{
        const a=(限制模式2偏移(-Infinity)-全景偏移引用.current)*全景横向符号;
        const b=(限制模式2偏移(Infinity)-全景偏移引用.current)*全景横向符号;
        const crossZoomed = 自由缩放.scale > 1.001;
        const pan = crossZoomed ? 自由缩放.panBounds() : null;
        const rawCrossA = pan ? (垂直阅读 ? (pan.minX - pan.x) : (pan.minY - pan.y)) : 0;
        const rawCrossB = pan ? (垂直阅读 ? (pan.maxX - pan.x) : (pan.maxY - pan.y)) : 0;
        const minCross = Math.min(rawCrossA, rawCrossB);
        const maxCross = Math.max(rawCrossA, rawCrossB);
        return {...(保护全景位置 ? {guardPose:true,allowColdScroll:true,moreBefore:模式2窗口起点>0,moreAfter:模式2窗口终点<总页数-1} : {}),
          minDelta:Math.min(a,b),maxDelta:Math.max(a,b),minCross,maxCross,syncAck:原生全景同步序号.current,
          ...(预备全景拖动 ? {preparedMotion:true} : {}),
          enabled:进度拖动指针Id.current===null&&!全景切换中.current&&全景导航目标索引.current===null&&Number.isFinite(a+b+minCross+maxCross)};
      },
    } : undefined,
    原生缩放平移锚点 ? {
      anchorKey:原生缩放平移锚点,
      enabled:isActive&&interactive&&!阅读视图初始化中&&!手机阅读设置打开&&!工具面板打开
        &&!章节侧栏打开&&!进度保存错误&&!页面预览打开&&!预览条拖动中&&进度拖动比例===null,
      bounds:()=>{
        const b=自由缩放.panBounds();
        return {minDx:b.minX-b.x,maxDx:b.maxX-b.x,minDy:b.minY-b.y,maxDy:b.maxY-b.y,
          syncAck:原生缩放平移同步序号.current,enabled:进度拖动指针Id.current===null&&Number.isFinite(b.minX+b.maxX+b.minY+b.maxY)};
      },
    } : undefined);
  useLayoutEffect(()=>{
    if(!原生全景锚点||!isActive||!interactive)return;
    const sync=(event:Event)=>{
      const data=(event as CustomEvent).detail;
      if(data?.session!==阅读器会话Id.current||data.anchorKey&&data.anchorKey!==原生全景锚点
        ||!Number.isSafeInteger(data.syncSeq)||data.syncSeq<=Math.max(原生全景同步序号.current,待确认全景同步序号.current)||!Number.isFinite(data.deltaCssPx))return;
      if(!data.motionOnly){
        暂停全景动画();
      }
      if (原生全景运动超时.current !== null) {
        window.clearTimeout(原生全景运动超时.current);
        原生全景运动超时.current = null;
      }
      原生全景运动中.current = !data.settling;
      if (!data.settling) {
        原生全景运动超时.current = window.setTimeout(() => {
          原生全景运动超时.current = null;
          原生全景运动中.current = false;
          刷新待处理原生驱逐();
        }, 700);
      }
      if (data.motionOnly) {
        if (resource && Number.isFinite(data.intentCssPx) && Math.abs(data.intentCssPx) > 1) {
          const 意图位移 = data.intentCssPx * 全景横向符号;
          const 几何 = 模式2页面几何引用.current;
          const 意图视口中心 = (几何.页面中心[安全索引引用.current] ?? 0) - (全景偏移引用.current + 意图位移);
          const 页面边界 = 几何.页面前缀长度;
          let 左 = 0, 右 = Math.max(0, resource.total - 1);
          while (左 < 右) {
            const 中间 = Math.floor((左 + 右) / 2);
            if ((页面边界[中间 + 1] ?? 0) <= 意图视口中心) 左 = 中间 + 1;
            else 右 = 中间;
          }
          const 意图索引 = 限制索引(左, resource.total);
          const 意图方向 = 规范化模式2方向(-意图位移);
          预热模式2窗口(意图索引, { 方向: 意图方向, 强度: 0.9, 立即: true });
          const 当前窗口 = 计算模式2窗口范围(全景窗口中心索引引用.current);
          const 防护页数 = isAndroid() && 原生全景核心
            ? Math.min(模式2窗口半径, Math.max(4, Math.ceil(模式2窗口半径 * 0.45)))
            : Math.min(模式2窗口半径, Math.max(1, Math.ceil(模式2窗口半径 * 0.35)));
          const 接近或超出前缘 = 当前窗口.起点 > 0 && 意图索引 <= 当前窗口.起点 + 防护页数;
          const 接近或超出后缘 = 当前窗口.终点 < resource.total - 1 && 意图索引 >= 当前窗口.终点 - 防护页数;
          const 当前可见 = 计算模式2偏移最近索引();
          const 最大前移 = Math.max(0, 模式2窗口半径 - 2);
          const 目标窗口中心 = Math.max(
            Math.max(0, 当前可见 - 最大前移),
            Math.min(resource.total - 1, Math.min(当前可见 + 最大前移, 意图索引)),
          );
          if ((接近或超出前缘 || 接近或超出后缘) && 目标窗口中心 !== 全景窗口中心索引引用.current) {
            记录全景窗口锚点(当前可见);
            全景窗口中心索引引用.current = 目标窗口中心;
            设置全景窗口中心索引(目标窗口中心);
          }
        }
        return;
      }
      if(data.resync){
        待确认全景同步序号.current = Math.max(待确认全景同步序号.current, data.syncSeq);
        forceRefresh(false);
        return;
      }
      const delta=data.deltaCssPx*全景横向符号;
      const crossDelta=Number.isFinite(data.crossDeltaCssPx)?data.crossDeltaCssPx:0;
      if(crossDelta!==0||(data.settling&&自由缩放.scale>1.001)){
        自由缩放.panBy(垂直阅读?crossDelta:0,垂直阅读?0:crossDelta,Boolean(data.settling));
      }
      设置全景偏移值(全景偏移引用.current+delta);
      const recentered=尝试重心化模式2窗口();
      const velocity = data.velocityCss || 0;
      const 最近索引 = 计算模式2偏移最近索引();
      if (delta !== 0 && resource && [最近索引 - 1, 最近索引, 最近索引 + 1].some(index =>
        index >= 0 && index < resource.total && !页面图片状态引用.current[index]?.url)) {
        预热模式2窗口(最近索引, {
          方向: 计算模式2索引方向(velocity * 全景横向符号, delta) || 规范化模式2方向(-delta),
          强度: Math.min(1, Math.abs(velocity) / 8),
          立即: true,
        });
      } else {
        安排模式2运动预热(velocity * 全景横向符号, Math.min(1, Math.abs(velocity) / 8), delta);
      }
      if(data.settling){
        刷新待处理原生驱逐();
        const edge=计算模式2偏移最近索引();
        提交模式2自由位置();
        if(data.boundaryDirection===1&&edge===总页数-1)设置跨本提示('next');
        else if(data.boundaryDirection===-1&&edge===0)设置跨本提示('previous');
      }
      if(recentered||data.settling){
        待确认全景同步序号.current = Math.max(待确认全景同步序号.current, data.syncSeq);
        forceRefresh(false);
      }else{
        原生全景同步序号.current = data.syncSeq;
        forceRefresh(true);
      }
    };
    window.addEventListener('omi-native-panorama-sync',sync);
    return ()=>window.removeEventListener('omi-native-panorama-sync',sync);
  });
  useLayoutEffect(()=>{
    if(!原生缩放平移锚点||!isActive||!interactive)return;
    const sync=(event:Event)=>{
      const data=(event as CustomEvent).detail;
      if(data?.session!==阅读器会话Id.current||(data.anchorKey&&data.anchorKey!==原生缩放平移锚点)
        ||!Number.isSafeInteger(data.syncSeq)||data.syncSeq<=原生缩放平移同步序号.current
        ||!Number.isFinite(data.dxCssPx)||!Number.isFinite(data.dyCssPx))return;
      原生缩放平移同步序号.current=data.syncSeq;
      自由缩放.panBy(data.dxCssPx,data.dyCssPx,Boolean(data.settling));
      forceRefresh(!data.settling);
    };
    window.addEventListener('omi-native-zoom-pan-sync',sync);
    return ()=>window.removeEventListener('omi-native-zoom-pan-sync',sync);
  });
  useLayoutEffect(()=>{
    if(!手机布局||!isAndroid()||!isActive||!interactive)return;
    const receive=(event:Event)=>{
      const data=(event as CustomEvent).detail;
      if(data?.session!==阅读器会话Id.current||Math.abs(data.direction)!==1)return;
      const valid=Number.isInteger(data.token)&&阅读位置键(滑页索引解码(data.token),滑页部分解码(data.token))===data.key;
      if(event.type==='omi-native-swipe-prepare'){
        if(!valid||!resource||模式2)return;
        const target=计算页组索引(滑页索引解码(data.token),总页数,有效阅读器设置,页面是跨页横图);
        const afterTargetToken=滑页目标(data.direction,data.token);
        const afterTarget=afterTargetToken?计算页组索引(滑页索引解码(afterTargetToken.index),总页数,有效阅读器设置,页面是跨页横图):[];
        // An explicit drag can reach beyond the configured preload window.
        // Admit the target and its next spread before dispatching foreground reads, without seeking.
        const keep=new Set([...当前页组索引,...target,...afterTarget,...(原生图片核心?原生预读索引:桌面预读索引)]);
        const keys=(indices:number[])=>indices.map(i=>resource.pages[i]).filter(Boolean).map(原生页面Key);
        androidNotify('readerSeek',{session:data.session,prioritizeOnly:true,peek:keys(target),focus:keys([...当前页组索引,...target]),keep:keys([...keep])});
        for(const page of target)void 确保页面图片就绪(page);
        return;
      }
      手机触点.current=null;
      手机滑页.cancel();
      if(event.type==='omi-native-swipe-boundary')滑页到边界(data.direction);
      else{
        原生提交序号.current=Math.max(原生提交序号.current,Number(data.commitSeq)||0);
        if(valid)提交滑页(data.token,Number.isFinite(data.panX)&&Number.isFinite(data.panY)?{x:data.panX,y:data.panY}:undefined);
        forceRefresh();
      }
    };
    window.addEventListener('omi-native-swipe-prepare',receive);
    window.addEventListener('omi-native-swipe-commit',receive);
    window.addEventListener('omi-native-swipe-boundary',receive);
    return ()=>{
      window.removeEventListener('omi-native-swipe-prepare',receive);
      window.removeEventListener('omi-native-swipe-commit',receive);
      window.removeEventListener('omi-native-swipe-boundary',receive);
    };
  });
  const 手机滑页索引=手机滑页.target?计算页组索引(滑页索引解码(手机滑页.target.index),总页数,有效阅读器设置,页面是跨页横图):[];
  const 手机滑页视觉索引=从右到左阅读?[...手机滑页索引].reverse():手机滑页索引;
  const 手机滑页页面=手机滑页视觉索引.map(index=>({...resource!.pages[index],...页面图片状态引用.current[index],url:页面图片状态引用.current[index]?.url??'',width:页面图片状态引用.current[index]?.width??600,height:页面图片状态引用.current[index]?.height??900,half:页面拆分半边(index,滑页部分解码(手机滑页.target!.index))}));
  const 手机滑页已就绪=手机滑页页面.length>0&&手机滑页页面.every(page=>Boolean(page.url||page.error));
  const 手机滑页尺寸=手机滑页已就绪?fitSpread(手机滑页页面.map(page=>({...page,width:page.half?page.width/2:page.width})),可用区域,缩放模式).map(size=>({width:size.width*自由缩放.scale,height:size.height*自由缩放.scale})):[];
  const 手机邻页宽度=手机滑页尺寸.reduce((sum,size)=>sum+size.width,0),手机邻页高度=Math.max(0,...手机滑页尺寸.map(size=>size.height));
  const 手机邻页平移=手机滑页已就绪?自由缩放.clampPan({x:手机滑页.screenDirection*Math.max(0,(手机邻页宽度-可用区域.width)/2),y:自由缩放.y},{width:手机邻页宽度/自由缩放.scale,height:手机邻页高度/自由缩放.scale}):{x:0,y:0};
  const 手机滑页图组 = new Map<string,{index:number;direction:number;pages:typeof 手机滑页页面;sizes:typeof 手机滑页尺寸;active:boolean}>();
  if (手机滑页已就绪 && 手机滑页.target) 手机滑页图组.set(手机滑页.target.key,{index:手机滑页.target.index,direction:手机滑页.screenDirection,pages:手机滑页页面,sizes:手机滑页尺寸,active:true});
  if (!拆页模式 && 手机文档成组预读 && 手机布局 && !模式2 && 后台预读已启用 && 桌面相邻页组 && resource) {
    let bytes = 0;
    const budget = Math.min(64 * 1024 * 1024, 内存缓存上限字节 * .25);
    for (const [direction,indices] of [[1,桌面相邻页组.next],[-1,桌面相邻页组.previous]] as const) {
      const index=indices[0],key=`${resource.resourceKey}:${index}`;
      if(index===undefined || 手机滑页图组.has(key) || indices.some(i=>当前页组索引.includes(i)||!桌面预读索引.includes(i)))continue;
      const states=indices.map(i=>页面图片状态表[i]);
      if(states.some(state=>!state?.url||state.loading)||原生绘制启用&&states.every(state=>state.native))continue;
      const size=states.reduce((sum,state)=>sum+估算页面图片缓存字节(state),0);
      if(bytes+size>budget)continue;
      bytes+=size;
      const order=从右到左阅读?[...indices].reverse():indices;
      const pages=order.map(i=>({...resource.pages[i],...页面图片状态表[i],url:页面图片状态表[i].url,width:页面图片状态表[i].width??600,height:页面图片状态表[i].height??900,half:undefined}));
      手机滑页图组.set(key,{index,direction:direction*(从右到左阅读?-1:1),pages,sizes:fitSpread(pages,可用区域,缩放模式).map(size=>({width:size.width*自由缩放.scale,height:size.height*自由缩放.scale})),active:false});
    }
  }
  useLayoutEffect(()=>{
    自由缩放.stop();
  },[模式2?null:显示页组索引.join('|'),显示拆分半边,isActive,interactive]);
  useLayoutEffect(()=>{
    const pending=手机放大翻页位置.current;
    if(pending&&显示页组索引.includes(pending.index)){手机放大翻页位置.current=null;自由缩放.panTo(pending.x,pending.y);}
  },[显示页组索引.join('|'),显示拆分半边]);
  useEffect(()=>{手机滑页.cancel();},[resource?.resourceKey]);
  useMobileReaderAutoHide(手机布局 && isActive && interactive, 手机工具栏可见, 阅读器设置.mobileReaderAutoHide !== false,
    手机阅读设置打开 || 章节侧栏打开 || 页面预览打开 || 进度拖动比例 !== null || 阅读视图初始化中, () => 设置手机工具栏可见(false));
  useLayoutEffect(()=>{
    // Preparation still belongs to the outgoing library. Do not resize/hide its
    // status bar while the saved page is being decoded behind the snapshot.
    const active=isActive&&interactive;
    if(isAndroid())void window.omicomic.setReaderChrome?.(Boolean(active&&!手机工具栏可见&&!手机阅读设置打开&&!章节侧栏打开&&!页面预览打开),active,全景模式);
  },[isActive,interactive,手机工具栏可见,手机阅读设置打开,章节侧栏打开,页面预览打开,全景模式]);
  useLayoutEffect(()=>()=>{if(isAndroid())void window.omicomic.setReaderChrome?.(false,false);},[]);
  useEffect(() => {
    if (!页面预览打开) return;
    if (!手机布局) {
      设置底部栏可见(true);
      清理底部栏隐藏定时器();
    }
    const outside=(event:PointerEvent)=>{
      const target = event.target instanceof Element ? event.target : null;
      if(target?.closest('.mobile-reader-previews,.reader-progress-rail,.mobile-sheet-overlay,.reader-footer'))return;
      // An explicit book button must retain its click while the previews close.
      // Background taps still dismiss only, without accidentally turning a page.
      if(!target?.closest('.reader-book-switch'))consumeDismissGesture(event, !手机布局);
      手机触点.current=null;设置预览资源(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      设置预览资源(null);
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [手机布局, 页面预览打开, 沉浸模式]);
  useEffect(()=>{设置页面解码完成({});设置页面显示准备完成({});},[resource?.resourceKey]);
  function 开始手机触控(event: ReactPointerEvent<HTMLDivElement>) {
    if (!['touch','mouse'].includes(event.pointerType) || event.button !== 0 || (event.target as HTMLElement).closest("button,input,a,select,textarea,[contenteditable=true]")) return;
    if (!event.isPrimary) { 手机触点.current = null; return; }
    手机触点.current = {id:event.pointerId,x:event.clientX,y:event.clientY,time:event.timeStamp,type:event.pointerType,moved:false};
  }
  function 结束手机触控(event: ReactPointerEvent<HTMLDivElement>, 已消耗单击 = false) {
    const start=手机触点.current;手机触点.current=null;
    if(!start||start.id!==event.pointerId||阅读视图初始化中){安卓双击.cancel();return;}
    const dx=event.clientX-start.x,dy=event.clientY-start.y;
    if(start.type==='touch'&&!手机布局&&!模式2&&Math.abs(dx)>45&&Math.abs(dx)>Math.abs(dy)*1.5&&event.timeStamp-start.time<1000){
      const next=阅读器设置.doublePageDirection === "right-to-left"?dx>0:dx<0;
      安卓双击.cancel();
      if(next)下一页();else 上一页();
    }else if(!start.moved&&Math.hypot(dx,dy)<8&&event.timeStamp-start.time<(start.type==='mouse'?1000:400)){
      if(!安卓双击.tap(event,已消耗单击)&&!已消耗单击)执行阅读单击(event.clientX,event.clientY,start.type);
    }else 安卓双击.cancel();
  }

  function 执行阅读单击(clientX:number,clientY:number,type:string) {
    const rect=阅读区域.current?.getBoundingClientRect();
    if(!rect||!isActive||!interactive||阅读视图初始化中)return;
    const x=(clientX-rect.left)/rect.width,y=(clientY-rect.top)/rect.height;
    const 放大鼠标 = !手机布局 && type === 'mouse' && 自由缩放.scale > 1.001;
    const direction=readerTapDirection(x,y,垂直阅读,从右到左阅读,type==='touch',放大鼠标?.2:!手机布局&&!垂直阅读?.4:.25,放大鼠标?.2:.25);
    if((!模式2||type==='mouse'||阅读器设置.mobilePanoramaTapPaging)&&direction){
      if(direction>0)下一页();else 上一页();
    }else if(手机布局){设置手机工具栏可见(value => !value);}else{显示顶部栏();显示底部栏();}
  }

  function 应用沉浸界面状态(启用: boolean): void {
    设置沉浸模式(启用);
    设置顶部栏可见(!启用);
    设置底部栏可见(页面预览打开 || !启用);
    安排刷新阅读区可用尺寸();
  }

  async function 同步沉浸全屏(启用: boolean, 失败回退 = !启用): Promise<boolean> {
    const 本次同步序号 = ++沉浸全屏同步序号.current;
    应用沉浸界面状态(启用);
    try {
      const 结果 = await window.omicomic.setFullscreen(启用);
      if (本次同步序号 !== 沉浸全屏同步序号.current) return false;
      if (结果.ok) return true;
      应用沉浸界面状态(失败回退);
      设置错误信息(结果.error.message);
      return false;
    } catch {
      if (本次同步序号 !== 沉浸全屏同步序号.current) return false;
      应用沉浸界面状态(失败回退);
      设置错误信息("系统全屏切换失败。");
      return false;
    }
  }

  function 设置沉浸全屏(启用: boolean): void {
    if (阅读视图初始化中) return;
    void 同步沉浸全屏(启用);
  }

  function 清理顶部栏隐藏定时器(): void {
    if (顶部栏隐藏定时器.current !== null) {
      window.clearTimeout(顶部栏隐藏定时器.current);
      顶部栏隐藏定时器.current = null;
    }
  }

  function 清理底部栏隐藏定时器(): void {
    if (底部栏隐藏定时器.current !== null) {
      window.clearTimeout(底部栏隐藏定时器.current);
      底部栏隐藏定时器.current = null;
    }
  }

  function 清理全景入场聚拢(): void {
    const 入场 = 全景入场聚拢.current;
    if (!入场) return;
    全景入场聚拢.current = null;
    入场.started = true;
    for (const 动画 of 入场.animations) 动画.cancel();
    入场.animations = [];
    for (const 页面 of 入场.pages) 页面.style.removeProperty('visibility');
    入场.pages = [];
    阅读区域.current?.removeAttribute('data-panorama-entry-phase');
    全景页面流.current?.dispatchEvent(new Event('omi-reader-aligned'));
  }

  function 清理全景切换定时器(): void {
    清理全景入场聚拢();
    全景单页动画.current?.cancel();
    if (全景切换定时器.current !== null) {
      window.clearTimeout(全景切换定时器.current);
      全景切换定时器.current = null;
    }
    for (const 动画 of 全景跳转动画列表.current) 动画.cancel();
    全景跳转动画列表.current = [];
    if (全景导航解码图片.current) {
      全景导航解码图片.current.src = "";
      全景导航解码图片.current = null;
    }
    全景跳转幽灵.current?.remove();
    全景跳转幽灵.current = null;
    全景导航目标索引.current = null;
    全景页面流.current?.style.removeProperty("z-index");
    全景页面流.current?.style.removeProperty("visibility");
    全景页面流.current?.style.removeProperty("opacity");
    全景页面流.current?.removeAttribute("data-panorama-transition-role");
    阅读区域.current?.removeAttribute("data-panorama-jump-direction");
    阅读区域.current?.removeAttribute("data-panorama-jump-phase");
    全景切换中.current = false;
    全景页面流.current?.dispatchEvent(new Event('omi-reader-aligned'));
  }

  function 释放全景滚轮保持(): void {
    if (全景滚轮动画帧.current !== null) {
      window.cancelAnimationFrame(全景滚轮动画帧.current);
      全景滚轮动画帧.current = null;
    }
    全景滚轮待处理增量.current = 0;
    全景滚轮残余位移.current = 0;
    全景滚轮上帧时间.current = 0;
    全景滚轮惯性保持.current?.();
    全景滚轮惯性保持.current = null;
    全景滚轮采样保持.current?.();
    全景滚轮采样保持.current = null;
  }

  function 清理全景滚轮结束定时器(): void {
    if (全景滚轮结束定时器.current !== null) {
      window.clearTimeout(全景滚轮结束定时器.current);
      全景滚轮结束定时器.current = null;
    }
  }

  function 取消全景拖动动画帧(): void {
    if (全景拖动动画帧.current !== null) {
      window.cancelAnimationFrame(全景拖动动画帧.current);
      全景拖动动画帧.current = null;
    }
  }

  function 释放全景惯性保持(): void {
    全景惯性采样保持.current?.();
    全景惯性采样保持.current = null;
  }

  function 取消全景惯性动画帧(): void {
    if (全景惯性动画帧.current !== null) {
      window.cancelAnimationFrame(全景惯性动画帧.current);
      全景惯性动画帧.current = null;
    }
    全景惯性上帧时间.current = 0;
    释放全景惯性保持();
  }

  function 取消全景异步导航(保留视觉位置 = true): void {
    if (全景拖动.current.active) 取消全景拖动操作(false);
    const 当前视觉偏移 = 保留视觉位置 ? 读取全景当前视觉偏移() : null;
    全景导航序号.current += 1;
    全景模式启用中.current = false;
    取消全景惯性动画帧();
    清理全景滚轮结束定时器();
    释放全景滚轮保持();
    清理全景切换定时器();
    暂停全景动画();
    if (当前视觉偏移 !== null && 全景模式引用.current) {
      设置全景偏移值(当前视觉偏移);
    }
  }

  function 取消阅读区尺寸刷新动画帧(): void {
    if (阅读区尺寸刷新动画帧.current !== null) {
      window.cancelAnimationFrame(阅读区尺寸刷新动画帧.current);
      阅读区尺寸刷新动画帧.current = null;
    }
  }

  function 全景流向步进(dpr: number): number {
    for (const s of [1, 2, 4]) {
      if (Math.abs(s * dpr - Math.round(s * dpr)) < 1e-4) return s;
    }
    return 1 / dpr;
  }

  function 同步全景位移样式(偏移: number): void {
    const 页面流 = 全景页面流.current;
    if (!页面流) return;
    const 像素比例 = window.devicePixelRatio || 1;
    const 平移 = 偏移 * 全景横向符号 - 全景当前锚点引用.current;
    const 原点 = 垂直阅读 ? 全景屏幕原点.current.y : 全景屏幕原点.current.x;
    const 对齐平移 = (
      手机布局
      || 全景惯性动画帧.current !== null
      || 全景滚轮动画帧.current !== null
      || 全景滚轮结束定时器.current !== null
      || Math.abs(全景滚轮残余位移.current) > 0.01
    ) ? 平移 : Math.round((原点 + 平移) * 像素比例) / 像素比例 - 原点;
    页面流.style.setProperty(
      "--reader-panorama-translate",
      `${对齐平移}px`,
    );
  }

  function 读取全景当前视觉偏移(): number | null {
    const 页面流 = 全景页面流.current;
    if (!页面流) return null;
    const 计算样式 = window.getComputedStyle(页面流);
    const transform = 计算样式.transform;
    if (!transform || transform === "none") return null;
    try {
      const 矩阵 = new DOMMatrixReadOnly(transform);
      const 独立平移分量 = 计算样式.translate && 计算样式.translate !== "none"
        ? 计算样式.translate.split(/\s+/).map((分量) => Number.parseFloat(分量) || 0)
        : [0, 0];
      const 独立平移 = 垂直阅读
        ? (独立平移分量[1] ?? 0)
        : (独立平移分量[0] ?? 0);
      const 视觉平移 = (垂直阅读 ? 矩阵.m42 : 矩阵.m41) + 独立平移;
      return (视觉平移 + 全景当前锚点引用.current) * 全景横向符号;
    } catch {
      return null;
    }
  }

  function 设置全景偏移值(偏移: number): void {
    const 安全偏移 = 限制模式2偏移(偏移);
    全景偏移引用.current = 安全偏移;
    同步全景位移样式(安全偏移);
    // Keep layout reads and parent cache accounting outside motion frames.
    noteDisplaySamplingMotion();
  }

  function 设置全景拖动状态(active: boolean): void {
    if (全景拖动中引用.current === active) return;
    全景拖动中引用.current = active;
    阅读区域.current?.classList.toggle("is-panorama-dragging", active);
    if (active) {
      全景拖动采样保持.current ??= holdDisplaySampling();
    } else {
      全景拖动采样保持.current?.();
      全景拖动采样保持.current = null;
    }
  }

  function 设置全景动画状态(enabled: boolean): void {
    全景动画启用引用.current = enabled;
    const stage = 阅读区域.current;
    if (!stage) return;
    stage.classList.toggle("is-panorama-animated", enabled);
    stage.classList.toggle("is-panorama-static", !enabled);
  }

  function 暂停全景动画(): void {
    全景动画恢复序号.current += 1;
    全景页面流.current?.style.setProperty("transition", "none");
    设置全景动画状态(false);
  }

  function 延后启用全景动画(): void {
    const 序号 = ++全景动画恢复序号.current;
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (
          全景动画恢复序号.current === 序号
          && !全景拖动.current.active
          && 全景惯性动画帧.current === null
          && !全景切换中.current
        ) {
          全景页面流.current?.style.removeProperty("transition");
          设置全景动画状态(true);
        }
      });
    });
  }

  function 记录全景速度采样(拖动: 全景拖动状态, x: number, y: number, time: number): void {
    const 末采样 = 拖动.samples[拖动.samples.length - 1];
    const 安全时间 = Number.isFinite(time) && time > 0 ? time : performance.now();
    if (末采样 && 安全时间 <= 末采样.time) return;
    if (末采样 && 末采样.x === x && 末采样.y === y && Math.abs(末采样.time - 安全时间) < 0.01) return;
    拖动.samples.push({ x, y, time: 安全时间 });
    while (拖动.samples.length > NeeView速度采样上限) {
      拖动.samples.shift();
    }
    while (拖动.samples.length > 1 && 安全时间 - 拖动.samples[0].time > NeeView速度采样窗口毫秒) {
      拖动.samples.shift();
    }
  }

  function 记录全景指针采样(
    拖动: 全景拖动状态,
    事件: ReactPointerEvent<HTMLDivElement>,
  ): void {
    const 原生事件 = 事件.nativeEvent;
    const 合并事件 = typeof 原生事件.getCoalescedEvents === "function"
      ? 原生事件.getCoalescedEvents()
      : [];
    const 采样事件 = 合并事件.length > 0 ? 合并事件 : [原生事件];
    for (const 采样 of 采样事件) {
      const 时间 = Number.isFinite(采样.timeStamp) ? 采样.timeStamp : performance.now();
      记录全景速度采样(拖动, 采样.clientX, 采样.clientY, 时间);
    }
  }

  function 计算全景采样速度(采样列表: 全景速度采样[]): { x: number; y: number } {
    return 手机布局 && 全景拖动.current.pointerType === 'touch'
      ? estimateTouchVelocity(采样列表, 垂直阅读)
      : estimateReleaseVelocity(采样列表, 垂直阅读);
  }

  function 计算全景甩动强度(采样列表: 全景速度采样[]): number {
    const 速度 = 计算全景采样速度(采样列表);
    const 轴向速度 = Math.abs(垂直阅读 ? 速度.y : 速度.x);
    return Math.min(1, Math.max(0, (轴向速度 - 0.35) / (NeeView最大惯性速度 - 0.35)));
  }

  function 应用全景拖动位置(拖动: 全景拖动状态): void {
    const 速度 = 计算全景采样速度(拖动.samples);
    const 触摸 = 手机布局 && 拖动.pointerType === 'touch';
    const 增益 = 拖动.pointerType === "mouse" ? mouseDragGain(垂直阅读 ? 速度.y : 速度.x) : 触摸 ? touchDragGain(垂直阅读 ? 速度.y : 速度.x) : 1;
    const 加速 = 拖动.pointerType === 'mouse' ? acceleratedMouseVelocity : 触摸 ? acceleratedTouchVelocity : (value: number) => value;
    拖动.velocityX = 加速(速度.x) * 全景横向符号;
    拖动.velocityY = 加速(速度.y);
    const 拖动距离 = (垂直阅读 ? 拖动.currentY - 拖动.lastY : (拖动.currentX - 拖动.lastX) * 全景横向符号) * 增益;
    拖动.lastX = 拖动.currentX;
    拖动.lastY = 拖动.currentY;
    拖动.distance += 拖动距离;
    const requestedOffset = 拖动.startOffset + 拖动.distance;
    设置全景偏移值(requestedOffset);
    // Count only deliberate movement beyond the actual book edge, not movement
    // within a long first/last page. A reverse drag withdraws the boundary hint.
    if (Math.abs(拖动距离) > .01) {
      const overflow = requestedOffset - 全景偏移引用.current;
      拖动.boundaryPull = Math.abs(overflow) > .5
        ? (Math.sign(overflow) === Math.sign(拖动.boundaryPull) ? 拖动.boundaryPull : 0) + overflow : 0;
    }
    // Do not accumulate invisible overscroll at either end of the book.
    拖动.distance = 全景偏移引用.current - 拖动.startOffset;
    尝试重心化模式2窗口();
    安排模式2运动预热(
      垂直阅读 ? 拖动.velocityY : 拖动.velocityX,
      Math.min(1, Math.abs(垂直阅读 ? 速度.y : 速度.x) / NeeView最大惯性速度),
      拖动距离,
    );
  }

  function 启动全景惯性滚动(velocityX: number, velocityY: number, 甩动强度 = 0): void {
    取消全景惯性动画帧();
    暂停全景动画();
    const 初始速度 = 垂直阅读 ? velocityY : velocityX;
    const 初始停止阈值 = NeeView惯性最小速度;
    if (Math.abs(初始速度) < 初始停止阈值) {
      提交模式2自由位置();
      return;
    }
    if (!手机布局) {
      全景惯性采样保持.current ??= holdDisplayInertia();
    }

    let 当前速度 = Math.max(-NeeView最大惯性速度, Math.min(NeeView最大惯性速度, 初始速度));
    const 衰减时间 = !手机布局
      ? desktopPanoramaInertiaTime(当前速度)
      : 全景拖动.current.pointerType === 'touch'
        ? touchInertiaTime(当前速度)
        : 240;
    const 尾部下限时间 = !手机布局 ? 200 : 180;
    const 开始时间 = performance.now();
    let 上帧时间 = 0;
    let 名义帧间隔 = 0;
    全景惯性上帧时间.current = 开始时间;

    const 推进惯性 = (当前时间: number) => {
      let 间隔: number;
      if (上帧时间 === 0) {
        上帧时间 = 当前时间;
        全景惯性上帧时间.current = 当前时间;
        if (当前时间 <= 开始时间 + 0.5) {
          全景惯性动画帧.current = window.requestAnimationFrame(推进惯性);
          return;
        }
        间隔 = Math.min(20, 当前时间 - 开始时间);
      } else {
        const 原始间隔 = Math.max(0, 当前时间 - 上帧时间);
        // A callback scheduled during a frame can share its timestamp. No elapsed
        // time means no motion yet, not that the page has reached a boundary.
        if (原始间隔 === 0) {
          全景惯性动画帧.current = window.requestAnimationFrame(推进惯性);
          return;
        }
        上帧时间 = 当前时间;
        全景惯性上帧时间.current = 当前时间;
        if (原始间隔 > 250) {
          全景惯性动画帧.current = null;
          全景惯性上帧时间.current = 0;
          释放全景惯性保持();
          同步全景位移样式(全景偏移引用.current);
          提交模式2自由位置();
          return;
        }
        if (原始间隔 >= 3.5 && 原始间隔 <= 36) {
          if (!名义帧间隔) {
            名义帧间隔 = 原始间隔;
            间隔 = 原始间隔;
          } else if (原始间隔 >= 名义帧间隔 * 0.82 && 原始间隔 <= 名义帧间隔 * 1.18) {
            名义帧间隔 = 名义帧间隔 * 0.85 + 原始间隔 * 0.15;
            间隔 = 名义帧间隔;
          } else {
            间隔 = Math.min(48, 原始间隔);
          }
        } else {
          间隔 = Math.min(48, 原始间隔);
        }
      }
      const 停止速度阈值 = NeeView惯性最小速度;
      const 速度绝对值 = Math.abs(当前速度);
      if (速度绝对值 < 停止速度阈值) {
        全景惯性动画帧.current = null;
        全景惯性上帧时间.current = 0;
        释放全景惯性保持();
        同步全景位移样式(全景偏移引用.current);
        提交模式2自由位置();
        return;
      }

      const 下一步 = advancePanoramaInertia(当前速度, 间隔, 衰减时间, 0.45, 尾部下限时间);
      const 移动距离 = 下一步.distance;
      const 原偏移 = 全景偏移引用.current;
      设置全景偏移值(原偏移 + 移动距离);
      尝试重心化模式2窗口();
      安排模式2运动预热(当前速度, 甩动强度, 移动距离);

      const 已到边界 = Math.abs(全景偏移引用.current - 原偏移) < 0.01;
      当前速度 = 已到边界 ? 0 : 下一步.velocity;

      if (Math.abs(当前速度) < 停止速度阈值) {
        全景惯性动画帧.current = null;
        全景惯性上帧时间.current = 0;
        释放全景惯性保持();
        同步全景位移样式(全景偏移引用.current);
        提交模式2自由位置();
        return;
      }

      全景惯性动画帧.current = window.requestAnimationFrame(推进惯性);
    };

    全景惯性动画帧.current = window.requestAnimationFrame(推进惯性);
  }

  function 获取沉浸隐藏延迟(): number {
    return 阅读器设置.immersiveAutoHideDelay ?? 3000;
  }

  function 安排顶部栏隐藏(): void {
    清理顶部栏隐藏定时器();
    if (!可隐藏工具栏 || 桌面按住指针.current.size || 阅读面板打开.current || document.activeElement?.matches(".reader-toolbar input,.reader-toolbar textarea")) return;
    顶部栏隐藏定时器.current = window.setTimeout(() => {
      设置顶部栏可见(false);
      顶部栏隐藏定时器.current = null;
    }, 获取沉浸隐藏延迟());
  }

  function 安排底部栏隐藏(忽略输入聚焦 = false): void {
    清理底部栏隐藏定时器();
    if (页面预览打开 || !可隐藏工具栏 || 桌面按住指针.current.size || 进度拖动比例 !== null || (!忽略输入聚焦 && 页码输入聚焦)) return;
    底部栏隐藏定时器.current = window.setTimeout(() => {
      设置底部栏可见(false);
      底部栏隐藏定时器.current = null;
    }, 获取沉浸隐藏延迟());
  }

  function 显示顶部栏(): void {
    if (!可隐藏工具栏) return;
    设置顶部栏可见(true);
    安排顶部栏隐藏();
  }

  function 显示底部栏(): void {
    if (!可隐藏工具栏) return;
    设置底部栏可见(true);
    安排底部栏隐藏();
  }

  function 计算阅读区可用尺寸(区域元素: HTMLDivElement): 可用区域尺寸 {
    const 样式 = window.getComputedStyle(区域元素);
    const 水平内边距 = Number.parseFloat(样式.paddingLeft) + Number.parseFloat(样式.paddingRight);
    const 垂直内边距 = Number.parseFloat(样式.paddingTop) + Number.parseFloat(样式.paddingBottom);
    return {
      width: Math.max(0, 区域元素.clientWidth - 水平内边距),
      height: Math.max(0, 区域元素.clientHeight - 垂直内边距),
    };
  }

  function 刷新阅读区可用尺寸(): void {
    const 区域元素 = 阅读区域.current;
    if (!区域元素) return;
    const 新尺寸 = 计算阅读区可用尺寸(区域元素);

    设置可用区域((原尺寸) => {
      const 是瞬时无效尺寸 = (新尺寸.width < 2 || 新尺寸.height < 2) && 原尺寸.width > 0 && 原尺寸.height > 0;
      if (是瞬时无效尺寸 || (原尺寸.width === 新尺寸.width && 原尺寸.height === 新尺寸.height)) {
        return 原尺寸;
      }
      if (全景模式引用.current) {
        暂停全景动画();
        延后启用全景动画();
      }
      return 新尺寸;
    });
  }

  function 安排刷新阅读区可用尺寸(): void {
    取消阅读区尺寸刷新动画帧();
    阅读区尺寸刷新动画帧.current = window.requestAnimationFrame(() => {
      阅读区尺寸刷新动画帧.current = null;
      刷新阅读区可用尺寸();
    });
  }

  function 选择缩放模式(模式: 阅读器缩放模式): void {
    if (阅读视图初始化中 || 全景模式引用.current || 全景模式启用中.current) return;
    设置缩放模式(模式);
    安排刷新阅读区可用尺寸();
  }

  function 原生解码目标(index:number) {
    const pair=!模式2 && 有效页模式==='double' && !页面是跨页横图(index) && !(index===0 && 有效阅读器设置.doublePageFirstSingle);
    return {
      contain:!模式2 && 缩放模式==='fit-window',
      fitAxis:模式2 ? (垂直阅读 ? 'width' as const : 'height' as const) : undefined,
      width:Math.round((可用区域.width||window.innerWidth)*devicePixelRatio/(pair?2:1)),
      height:Math.round((可用区域.height||window.innerHeight)*devicePixelRatio),
    };
  }
  // A prepared URL survives a mode switch. Recheck its resolution without
  // dropping the old clear pixels or putting the page back into loading state.
  const 原生可见索引=模式2?模式2可见页面索引:当前页组索引;
  const 原生升级索引=原生图片核心 && isActive && !阅读视图初始化中 && !暂缓正文加载 ? 原生可见索引.filter(index=>{
    const page=页面图片状态表[index],old=page?.nativeTarget;
    if(!page?.native||!old)return false;
    const next=原生解码目标(index);
    if(old.fitAxis!==next.fitAxis || old.contain&&!next.contain)return true;
    const scale=(t:NonNullable<页面图片状态["nativeTarget"]>)=>{
      const x=t.width/(page.width||1),y=t.height/(page.height||1);
      return t.fitAxis==='width'?x:t.fitAxis==='height'?y:t.contain?Math.min(x,y):Math.max(x,y);
    };
    return scale(next)>scale(old)*1.04;
  }) : [];
  const 原生升级键=原生升级索引.map(index=>JSON.stringify([index,原生解码目标(index)])).join('|');
  useEffect(()=>{
    if(!resource||!原生升级键)return;
    const controller=new AbortController();
    for(const index of 原生升级索引){
      const previous=页面图片状态表[index];
      void 读取页面图片状态(resource.pages[index],controller.signal).then(({state})=>{
        if(controller.signal.aborted||!state.native)return;
        设置页面图片状态表(old=>old[index]===previous?{...old,[index]:state}:old);
      });
    }
    return ()=>controller.abort();
  },[resource,原生升级键]);

  async function 读取页面图片状态(页面: 阅读页面项, signal?: AbortSignal, prefetch: boolean | (()=>boolean)=false): Promise<{ pageIndex: number; state: 页面图片状态 }> {
    try {
      if (文档源) {
        const 内容 = await abortable(() => 文档源.readPage(页面.index, signal,prefetch), signal);
        return { pageIndex: 页面.index, state: { ...内容, error: null, loading: false } };
      }
      if(原生图片核心&&!/\.gif$/i.test(页面.name)){
        const nativeTarget=原生解码目标(页面.index);
        const prepared = await prepareNativeReaderPage<{targetWidth?:number;targetHeight?:number} & Pick<页面图片状态,'url'|'width'|'height'|'decodedBytes'|'nativeCacheLimitBytes'|'native'|'animated'|'encodedBytes'>>(()=>({
          sourcePath:页面.sourcePath,archiveInnerPath:页面.archiveInnerPath,type:页面.type,session:阅读器会话Id.current,prefetch:typeof prefetch==='function'?prefetch():prefetch,
          workKey:原生页面Key(页面),
          seek:模式2 ? undefined : 原生跳页代号.current,
          ...nativeTarget,
        }), signal);
        if(signal?.aborted)return 创建已取消页面图片结果(页面.index);
        if(prepared.native&&prepared.nativeCacheLimitBytes!==undefined&&Number.isFinite(prepared.nativeCacheLimitBytes)){
          最新原生缓存上限.current=prepared.nativeCacheLimitBytes;
        }
        // Native entry knows the final inset even before WebView resizes.
        if(prepared.targetWidth)nativeTarget.width=prepared.targetWidth;
        if(prepared.targetHeight)nativeTarget.height=prepared.targetHeight;
        if(prepared.width&&prepared.height)写入页面原始尺寸(页面.index,prepared.width,prepared.height);
        return {pageIndex:页面.index,state:{...prepared,nativeTarget,error:null,loading:false}};
      }
      const 请求Id = ++下一个页面读取Id;
      const 取消后台读取 = () => { if (!isAndroid()) window.omicomic.cancelPageImage?.(请求Id); };
      signal?.addEventListener('abort', 取消后台读取, { once: true });
      let 结果: Awaited<ReturnType<typeof window.omicomic.getPageImage>>;
      try { 结果 = await abortable(() => window.omicomic.getPageImage({
        sourcePath: 页面.sourcePath,
        virtualPath: 页面.virtualPath,
        archiveInnerPath: 页面.archiveInnerPath,
        readerSessionId: 阅读器会话Id.current,
        readerRequestId: 请求Id,
        prefetch: typeof prefetch==='function' ? prefetch() : prefetch,
        type: 页面.type,
      }), signal); } finally { signal?.removeEventListener('abort', 取消后台读取); }
      if (signal?.aborted) return 创建已取消页面图片结果(页面.index);
      let decodedImage: HTMLImageElement | undefined;
      // The fitted spread owns large JPEGs. Read-ahead retains verified bytes
      // without starting another full-size decode in a detached image.
      const 桌面直接解码 = !isAndroid() && !手机布局 && 结果.ok && (
        isLargeArchiveJpeg(页面, 结果.data)
        || canSampleJpeg(页面, 结果.data)
        || (全景模式引用.current && canDirectSamplePanorama(页面, 结果.data))
        || (!全景模式引用.current
          && 结果.data.url.startsWith('omicomic-image://page/')
          && Boolean(结果.data.width && 结果.data.height)
          && !结果.data.animated)
      );
      if (!isAndroid() && 结果.ok && 结果.data.url && !桌面直接解码) {
        // Keep a decoded image in the same byte-bounded state as its URL. Read-ahead
        // now prepares pixels, rather than deferring the expensive decode to a turn.
        const image = new Image(); image.decoding = 'async'; image.fetchPriority = (typeof prefetch==='function'?prefetch():prefetch) ? 'low' : 'high';
        if (结果.data.url.startsWith('omicomic-image:')) image.crossOrigin = 'anonymous';
        const abort = () => { image.src = ''; };
        signal?.addEventListener('abort', abort, { once: true });
        try {
          const bytes = (结果.data.width || 0) * (结果.data.height || 0) * 4 + (结果.data.encodedBytes || 0);
          await queueDesktopDecode(async () => { if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError'); image.src = 结果.data.url; await abortable(() => image.decode(), signal); }, bytes, prefetch, signal);
          decodedImage = image;
        }
        finally { signal?.removeEventListener('abort', abort); }
        if (signal?.aborted) return 创建已取消页面图片结果(页面.index);
      }
      return {
        pageIndex: 页面.index,
        state: 结果.ok
          ? {
              url: 结果.data.url,
              error: null,
              loading: false,
              width: decodedImage?.naturalWidth || 结果.data.width,
              height: decodedImage?.naturalHeight || 结果.data.height,
              encodedBytes: 结果.data.encodedBytes,
              animated: 结果.data.animated,
              staticJpeg: 结果.data.staticJpeg,
              serialSampling: 结果.data.serialSampling,
              decodedImage,
            }
          : { url: "", error: 结果.error.message, loading: false },
      };
    } catch (reason) {
      if (signal?.aborted || (原生全景核心 && readerRequestCancelled(reason))) return 创建已取消页面图片结果(页面.index);
      return {
        pageIndex: 页面.index,
        state: {
          url: "",
          error: reason instanceof Error ? reason.message : "当前页加载失败，请尝试重新打开该资源。",
          loading: false,
        },
      };
    }
  }

  function 创建已取消页面图片结果(页面索引: number): 页面图片任务结果 {
    return {
      pageIndex: 页面索引,
      state: { url: "", error: null, loading: false },
    };
  }

  function 比较全景页面加载距离(左侧: number, 右侧: number): number {
    const 请求 = 原生全景核心 && 全景模式引用.current ? 模式2动态预热状态.current : null;
    if (!请求) return 0;
    const 中心 = 全景实时可见索引.current;
    const 方向 = 请求.direction || 原生阅读方向.current.direction;
    return Number((左侧 - 中心) * 方向 < 0) - Number((右侧 - 中心) * 方向 < 0)
      || Math.abs(左侧 - 中心) - Math.abs(右侧 - 中心);
  }

  function 排序页面图片加载队列(): void {
    const 全景请求 = 原生全景核心 && 全景模式引用.current ? 模式2动态预热状态.current : null;
    for (const 任务 of [...页面图片运行任务.current.values(), ...页面图片加载队列.current]) {
      任务.消费者 = 任务.消费者.filter(消费者 => !消费者.已取消());
      const 仍在前台 = !全景请求 || Math.abs(任务.页面.index - 全景实时可见索引.current) <= 1
        || 模式2可见页面索引引用.current.includes(任务.页面.index)
        || 任务.页面.index === 全景导航目标索引.current;
      任务.优先级 = 仍在前台 && 任务.消费者.some(消费者 => 消费者.优先级 === 0) ? 0 : 1;
    }
    页面图片加载队列.current.sort((左侧, 右侧) => (
      左侧.优先级 - 右侧.优先级
      || 比较全景页面加载距离(左侧.页面.index, 右侧.页面.index)
      || 左侧.排队顺序 - 右侧.排队顺序
    ));
  }

  function 完成页面图片调度任务(任务: 页面图片调度任务, 结果: 页面图片任务结果): void {
    if (页面图片运行任务.current.get(任务.页面.index) === 任务) 页面图片运行任务.current.delete(任务.页面.index);
    页面图片运行任务数.current = Math.max(0, 页面图片运行任务数.current - 1);
    if (页面图片读取任务.current.get(任务.页面.index) === 任务.promise) {
      页面图片读取任务.current.delete(任务.页面.index);
      活动页面加载索引.current.delete(任务.页面.index);
    }
    任务.完成(结果);
    推进页面图片加载队列();
  }

  function 推进页面图片加载队列(): void {
    排序页面图片加载队列();
    const 并发上限 = Math.min(Math.max(Math.round(页面图片并发上限.current), 1), isNativeMobile() ? 8 : 24);
    while (页面图片加载队列.current.length > 0) {
      // Android borrows the idle foreground lane. A visible jump preempts a preload below.
      const 下一任务 = 页面图片加载队列.current[0];
      const 后台任务数 = [...页面图片运行任务.current.values()].filter(task => task.优先级 !== 0).length;
      const 后台上限 = 原生全景核心 && 后台任务数===页面图片运行任务数.current ? 并发上限 : Math.max(1, 并发上限-1);
      if (页面图片运行任务数.current >= Math.max(2, 并发上限)
        || (下一任务.优先级 !== 0 && 后台任务数 >= 后台上限)) {
        // A former foreground page may now have only read-ahead subscribers.
        // It must not keep the foreground reservation after a rapid jump.
        if (下一任务.优先级 === 0) {
          let 过期前台: 页面图片调度任务 | undefined;
          for (const task of 页面图片运行任务.current.values()) {
            const 距离比较 = 过期前台 ? 比较全景页面加载距离(task.页面.index, 过期前台.页面.index) : 0;
            if (task.优先级 !== 0 && !task.controller.signal.aborted
              && (!过期前台 || 距离比较 > 0 || (距离比较 === 0 && task.排队顺序 > 过期前台.排队顺序))) {
              过期前台 = task;
            }
          }
          过期前台?.controller.abort();
        }
        break;
      }
      const 任务 = 页面图片加载队列.current.shift();
      if (!任务) break;
      页面图片排队任务.current.delete(任务.页面.index);
      if (任务.调度代号 !== 页面图片调度代号.current || 任务.消费者.every(消费者 => 消费者.已取消())) {
        if (页面图片读取任务.current.get(任务.页面.index) === 任务.promise) {
          页面图片读取任务.current.delete(任务.页面.index);
          活动页面加载索引.current.delete(任务.页面.index);
        }
        任务.完成(创建已取消页面图片结果(任务.页面.index));
        continue;
      }

      页面图片运行任务数.current += 1;
      页面图片运行任务.current.set(任务.页面.index, 任务);
      // Each job owns a watchdog, including panorama and read-ahead. A timed-out
      // consumer must release its slot even when IPC/decode never replies.
      let 超时 = false;
      const 定时器 = window.setTimeout(() => { 超时 = true; 任务.controller.abort(); }, 页组加载超时毫秒);
      void 读取页面图片状态(任务.页面, 任务.controller.signal,()=>任务.优先级!==0)
        .then((结果) => 完成页面图片调度任务(任务, 超时 ? {
          pageIndex: 任务.页面.index,
          state: { url: '', loading: false, error: '当前页加载超时，请重试或翻页后返回。' },
        } : 结果))
        .catch(() => 完成页面图片调度任务(任务, {
          pageIndex: 任务.页面.index,
          state: {
            url: "",
            error: "当前页加载失败，请尝试重新打开该资源。",
            loading: false,
          },
        })).finally(() => window.clearTimeout(定时器));
    }
  }

  function 取消页面图片加载调度(): void {
    预览前台.current = null;
    for (const 任务 of 页面图片运行任务.current.values()) 任务.controller.abort();
    页面图片调度代号.current += 1;
    const 排队任务 = 页面图片加载队列.current;
    页面图片加载队列.current = [];
    页面图片排队任务.current.clear();
    页面图片读取任务.current.clear();
    活动页面加载索引.current.clear();
    for (const 任务 of 排队任务) {
      任务.完成(创建已取消页面图片结果(任务.页面.index));
    }
  }

  function 保留页面图片加载调度(保留:Set<number>): void {
    for (const 任务 of 页面图片运行任务.current.values()) {
      if (保留.has(任务.页面.index)) continue;
      任务.controller.abort();
      if (页面图片读取任务.current.get(任务.页面.index) === 任务.promise) {
        页面图片读取任务.current.delete(任务.页面.index);
        活动页面加载索引.current.delete(任务.页面.index);
      }
    }
    页面图片加载队列.current = 页面图片加载队列.current.filter(任务 => {
      if (保留.has(任务.页面.index)) return true;
      页面图片排队任务.current.delete(任务.页面.index);
      if (页面图片读取任务.current.get(任务.页面.index) === 任务.promise) {
        页面图片读取任务.current.delete(任务.页面.index);
        活动页面加载索引.current.delete(任务.页面.index);
      }
      任务.完成(创建已取消页面图片结果(任务.页面.index));
      return false;
    });
  }

  function 清除过期排队图片(): void {
    for (const 任务 of 页面图片运行任务.current.values()) {
      if (任务.消费者.every(消费者 => 消费者.已取消())) 任务.controller.abort();
    }
    页面图片加载队列.current = 页面图片加载队列.current.filter((任务) => {
      if (!任务.消费者.every(消费者 => 消费者.已取消())) return true;
      if (页面图片读取任务.current.get(任务.页面.index) === 任务.promise) {
        页面图片读取任务.current.delete(任务.页面.index);
        页面图片排队任务.current.delete(任务.页面.index);
        活动页面加载索引.current.delete(任务.页面.index);
      }
      任务.完成(创建已取消页面图片结果(任务.页面.index));
      return false;
    });
  }

  function 读取页面图片状态任务(
    页面: 阅读页面项,
    优先级: 页面图片任务优先级 = 1,
    已取消: () => boolean = () => false,
  ): Promise<页面图片任务结果> {
    const 已有任务 = 页面图片读取任务.current.get(页面.index);
    const 运行任务 = 页面图片运行任务.current.get(页面.index);
    if (已有任务 && !运行任务?.controller.signal.aborted) {
      const 已排队任务 = 页面图片排队任务.current.get(页面.index) ?? 运行任务;
      if (已排队任务) 已排队任务.消费者 = 已排队任务.消费者.filter(消费者 => !消费者.已取消());
      已排队任务?.消费者.push({ 已取消, 优先级 });
      if (已排队任务 && 优先级 < 已排队任务.优先级) {
        已排队任务.优先级 = 优先级;
        prioritizeDesktopDecodes();
        排序页面图片加载队列();
        推进页面图片加载队列();
      }
      return 已有任务;
    }
    清除过期排队图片();

    let 完成任务!: (结果: 页面图片任务结果) => void;
    const promise = new Promise<页面图片任务结果>((完成) => {
      完成任务 = 完成;
    });
    const 任务: 页面图片调度任务 = {
      页面,
      优先级,
      排队顺序: 页面图片任务排队顺序.current++,
      调度代号: 页面图片调度代号.current,
      promise,
      完成: 完成任务,
      消费者: [{ 已取消, 优先级 }],
      controller: new AbortController(),
    };
    页面图片读取任务.current.set(页面.index, promise);
    页面图片排队任务.current.set(页面.index, 任务);
    页面图片加载队列.current.push(任务);
    活动页面加载索引.current.add(页面.index);
    排序页面图片加载队列();
    推进页面图片加载队列();
    return promise;
  }

  function 估算图片Url字节(url: string): number {
    if (!url) return 0;
    // 页面 data URL 仅包含 ASCII，V8 通常以单字节字符串驻留；其他 URL 按 UTF-16 保守估算。
    if (url.startsWith("data:")) return url.length;
    return url.length * 2;
  }

  function 估算页面图片缓存字节(状态: 页面图片状态): number {
    if (状态.html) return 状态.html.length * 2;
    const 压缩字节 = 估算图片Url字节(状态.url) + (状态.encodedBytes || 0);
    // URL-only worker inputs own no detached full-size bitmap. Display canvases
    // are already charged separately through onRasterBytes.
    if (!isAndroid() && !状态.decodedImage && !状态.canvas && 状态.url.startsWith('omicomic-image:')) return 压缩字节;
    const 解码字节 = 状态.width && 状态.height
      ? Math.max(0, 状态.width * 状态.height * 4)
      : 0;
    return 压缩字节 + (状态.decodedBytes ?? 解码字节);
  }

  function 计算缓存必留索引集合(): Set<number> {
    const 索引集合 = new Set<number>();
    if (!模式2) {
      for (const 索引 of 当前页组索引) 索引集合.add(索引);
      for (const 索引 of 可显示页组?.indices ?? []) 索引集合.add(索引);
      for (const 索引 of 手机滑页索引) 索引集合.add(索引);
    }
    if (!resource || resource.total <= 0) return 索引集合;

    if (模式2) {
      if (全景导航目标索引.current !== null) 索引集合.add(全景导航目标索引.current);
      const 几何 = 模式2页面几何引用.current;
      const 中心 = (几何.页面中心[安全索引引用.current] ?? 0) - 全景偏移引用.current;
      const 半轴长 = (垂直阅读 ? 模式2可用高度 : 模式2可用宽度) / 2;
      for (let 索引 = 模式2窗口起点; 索引 <= 模式2窗口终点; 索引 += 1) {
        if (几何.页面前缀长度[索引] < 中心 + 半轴长 && 几何.页面前缀长度[索引 + 1] > 中心 - 半轴长) 索引集合.add(索引);
      }
    }
    for (const 索引 of 活动页面加载索引.current) 索引集合.add(索引);
    return 索引集合;
  }

  async function 并发读取页面图片(
    页面列表: 阅读页面项[],
    并发数: number,
    写入结果: (结果: { pageIndex: number; state: 页面图片状态 }) => void,
    已取消: () => boolean,
    选项: { 提交已完成结果?: boolean; 优先级?: 页面图片任务优先级; 任务已取消?: (index:number)=>boolean; 提前任务?: Map<number, Promise<页面图片任务结果>> } = {},
  ): Promise<void> {
    let 游标 = 0;
    const 工作者数量 = Math.min(Math.max(并发数, 1), Math.max(页面列表.length, 1));
    await Promise.all(Array.from({ length: 工作者数量 }, async () => {
      while (!已取消()) {
        const 页面 = 页面列表[游标];
        游标 += 1;
        if (!页面) return;
        // A native cache hit can finish and leave the scheduler before the group effect runs.
        const 提前任务 = 选项.提前任务?.get(页面.index);
        const 结果 = await (提前任务 ?? 读取页面图片状态任务(页面, 选项.优先级 ?? 1, 选项.任务已取消 ? () => 选项.任务已取消!(页面.index) : 已取消));
        if (!已取消() || 选项.提交已完成结果) 写入结果(结果);
      }
    }));
  }

  function 标记页面加载开始(页面列表: 阅读页面项[]): void {
    for (const 页面 of 页面列表) {
      活动页面加载索引.current.add(页面.index);
    }
  }

  function 标记页面加载结束(页面列表: 阅读页面项[]): void {
    for (const 页面 of 页面列表) {
      活动页面加载索引.current.delete(页面.index);
    }
  }

  function 页面仍在活动加载(页面索引: number): boolean {
    return 活动页面加载索引.current.has(页面索引);
  }

  function 重置取消的页面加载状态(页面列表: 阅读页面项[]): void {
    if (页面列表.length === 0) return;
    标记页面加载结束(页面列表);
    const 页面索引集合 = new Set(页面列表.map((页面) => 页面.index));
    设置页面图片状态表((原表) => {
      let 已变更 = false;
      const 新表 = { ...原表 };
      for (const 页面索引 of 页面索引集合) {
        const 状态 = 新表[页面索引];
        if (状态?.loading && !状态.url && !状态.error) {
          新表[页面索引] = { url: "", error: null, loading: false };
          已变更 = true;
        }
      }
      return 已变更 ? 新表 : 原表;
    });
  }

  async function 确保页面图片就绪(页面索引: number, 已取消: () => boolean = () => false): Promise<boolean> {
    if (!resource || resource.total <= 0) return false;
    const 操作资源Key = resource.resourceKey;
    const 安全页 = 限制索引(页面索引, resource.total);
    const 页面 = resource.pages[安全页];
    if (!页面) return false;

    const 已缓冲 = 模式2预热结果缓冲.current.get(安全页);
    if (已缓冲?.url || 已缓冲?.error) {
      模式2预热结果缓冲.current.delete(安全页);
      设置页面图片状态表((原表) => ({ ...原表, [安全页]: 已缓冲 }));
      return !已取消() && 资源Key引用.current === 操作资源Key;
    }
    const 已有状态 = 页面图片状态引用.current[安全页];
    if (已有状态?.error) return true;
    if (已有状态?.url) return 资源Key引用.current === 操作资源Key;

    设置页面图片状态表((原表) => ({
      ...原表,
      [安全页]: { url: "", error: null, loading: true },
    }));

    const 结果 = await 读取页面图片状态任务(页面, 0, 已取消);
    if (已取消() || 资源Key引用.current !== 操作资源Key) return false;
    设置页面图片状态表((原表) => ({
      ...原表,
      [结果.pageIndex]: 结果.state,
    }));
    if (资源Key引用.current !== 操作资源Key) return false;
    return Boolean(结果.state.url || 结果.state.error);
  }

  function 清理模式2动态缓存(中心索引: number, 方向: -1 | 0 | 1, 强度: number): void {
    if (!resource || resource.total <= 0) return;
    const 中心页 = 限制索引(中心索引, resource.total);
    const 必留索引 = 计算缓存必留索引集合();
    for (const 索引 of 活动页面加载索引.current) 必留索引.add(索引);

    const 身后保留页数 = Math.max(6, 模式2窗口半径 + 2);
    const 目标缓存字节 = 原生缓存预算;
    const evict = 原生淘汰顺序(中心页,方向);

    设置页面图片状态表((原表) => {
      let 总字节 = 0;
      let 已变更 = false;
      const 可移除项: Array<{ 索引: number; 字节: number; 距离: number; 身后: boolean }> = [];

      for (const [索引文本, 状态] of Object.entries(原表)) {
        if (!状态.url) continue;
        const 索引 = Number(索引文本);
        if (!Number.isFinite(索引)) continue;
        const 字节 = 估算页面图片缓存字节(状态);
        总字节 += 字节;
        if (必留索引.has(索引)) continue;

        const 身后 = 方向 > 0
          ? 索引 < 中心页 - 身后保留页数
          : 方向 < 0
            ? 索引 > 中心页 + 身后保留页数
            : false;
        可移除项.push({
          索引,
          字节,
          距离: Math.abs(索引 - 中心页),
          身后,
        });
      }

      const 超出字节上限 = 总字节 > 目标缓存字节;
      if (!超出字节上限) return 原表;
      const 新表 = { ...原表 };
      可移除项.sort((左侧, 右侧) => {
        if (原生全景核心) return evict(左侧.索引,右侧.索引);
        if (左侧.身后 !== 右侧.身后) return 左侧.身后 ? -1 : 1;
        return 右侧.距离 - 左侧.距离 || 右侧.索引 - 左侧.索引;
      });

      for (const 项 of 可移除项) {
        if (总字节 <= 目标缓存字节) break;
        delete 新表[项.索引];
        总字节 -= 项.字节;
        已变更 = true;
      }

      return 已变更 ? 新表 : 原表;
    });
  }

  function 刷新模式2预热结果(仅提交运动关键页面 = false): void {
    cancelPanoramaBatch(模式2预热结果提交定时器);
    if (模式2预热结果缓冲.current.size === 0) return;

    // Publish prepared pixels ahead of the screen, including while dragging.
    // The mounted window already bounds DOM work; staging URLs until they are
    // visible wastes both the decode lead and the staging memory allowance.
    const 减速中 = 桌面全景惯性减速中();
    const 结果列表 = Array.from(模式2预热结果缓冲.current.entries())
      .filter(([页面索引]) => (
        减速中
          ? Math.abs(页面索引 - 全景实时可见索引.current) <= 模式2可见半径 + 1
          : (!仅提交运动关键页面 || 模式2预读窗口.current.has(页面索引))
      ));
    if (结果列表.length === 0) return;
    for (const [页面索引] of 结果列表) {
      模式2预热结果缓冲.current.delete(页面索引);
    }
    设置页面图片状态表((原表) => {
      const 新表 = { ...原表 };
      for (const [页面索引, 状态] of 结果列表) {
        新表[页面索引] = 状态;
      }
      return 新表;
    });
  }

  function 安排刷新模式2预热结果(): void {
    const 减速中 = 桌面全景惯性减速中();
    if (减速中) {
      let 有近页 = false;
      for (const 页面索引 of 模式2预热结果缓冲.current.keys()) {
        if (Math.abs(页面索引 - 全景实时可见索引.current) <= 模式2可见半径 + 1) {
          有近页 = true;
          break;
        }
      }
      if (!有近页) return;
    }
    const 代号 = 模式2预热代号.current, 会话 = 阅读器会话Id.current;
    schedulePanoramaBatch(模式2预热结果提交定时器, 全景持续运动中(), 全景实时可见索引.current,
      模式2预热结果缓冲.current.keys(), () => {
        if (代号 !== 模式2预热代号.current || 会话 !== 阅读器会话Id.current) return;
        刷新模式2预热结果(全景持续运动中());
      }, !手机布局 || 原生全景核心);
  }

  function 取消模式2预热调度(): void {
    模式2预热代号.current += 1;
    模式2待预热请求.current = null;
    if (模式2预热调度帧.current !== null) {
      window.cancelAnimationFrame(模式2预热调度帧.current);
      模式2预热调度帧.current = null;
    }
    if (模式2预热延时定时器.current !== null) {
      window.clearTimeout(模式2预热延时定时器.current);
      模式2预热延时定时器.current = null;
    }
    cancelPanoramaBatch(模式2预热结果提交定时器);
    模式2预热结果缓冲.current.clear();
    模式2预读窗口.current.clear();
    模式2预热任务.current.clear();
  }

  function 执行模式2预热请求(请求: 模式2预热请求, 执行代号: number): void {
    if (!resource || resource.total <= 0) return;
    const 操作资源Key = resource.resourceKey;
    const 索引列表 = 获取模式2预热索引(请求.centerIndex, 请求.direction, 请求.intensity);
    if (原生全景核心) {
      const 原生方向 = 请求.direction || 原生阅读方向.current.direction;
      const {keep,focus,key} = nativePanoramaWindow(索引列表,请求.centerIndex,原生方向,原生全景容量,Math.max(2,Math.ceil(1/自由缩放.scale)));
      const 优先窗口 = `${阅读器会话Id.current}:${resource.resourceKey}:${key}`;
      if (模式2原生优先窗口.current !== 优先窗口) {
        模式2原生优先窗口.current = 优先窗口;
        // With three large bodies, keep current/next/next-next rather than
        // retaining a hidden previous page ahead of the second upcoming page.
        // Native pins still protect every body actually visible on screen.
        androidNotify('readerSeek',{session:阅读器会话Id.current,prioritizeOnly:true,focus:focus.map(index=>原生页面Key(resource.pages[index])),keep:keep.map(index=>原生页面Key(resource.pages[index]))});
      }
    }
    // Unpublished pages behind the moving window must not fill the staging
    // budget and prevent future pages from loading until they reach the screen.
    const 本次预热窗口 = new Set(索引列表);
    if (原生全景核心) 模式2预读窗口.current = 本次预热窗口;
    // A fast panorama jump must retire reads for the abandoned window just as
    // ordinary paging does. Keep the currently drawn pages and latest target.
    if (!isAndroid() || 原生全景核心) 保留页面图片加载调度(new Set([...本次预热窗口, ...当前页组索引, ...(全景导航目标索引.current === null ? [] : [全景导航目标索引.current])]));
    for (const 索引 of 模式2预热结果缓冲.current.keys()) {
      if (!本次预热窗口.has(索引)) 模式2预热结果缓冲.current.delete(索引);
    }
    // A finished batch can remain outside the publication window. Revisit it
    // as the viewport advances, even when no further reads fit the budget.
    if (模式2预热结果缓冲.current.size > 0) 安排刷新模式2预热结果();
    let 缓冲字节 = 0;
    let 已用字节 = 0;
    let 统计页数 = 0;
    for (const [key,状态] of Object.entries(页面图片状态引用.current)) {
      // Bodies outside the new native window can be replaced as it advances.
      if (原生全景核心 && !本次预热窗口.has(Number(key))) continue;
      const 字节 = 估算页面图片缓存字节(状态);
      已用字节 += 字节;
      if (字节 > 0) 统计页数 += 1;
    }
    for (const 状态 of 模式2预热结果缓冲.current.values()) {
      const 字节 = 估算页面图片缓存字节(状态);
      缓冲字节 += 字节;
      if (字节 > 0) 统计页数 += 1;
    }
    已用字节 += 缓冲字节;
    const 单页估计 = Math.max(4 * 1024 * 1024, 统计页数 > 0 ? Math.round(已用字节 / 统计页数) : 4 * 1024 * 1024);
    for (const 任务 of 模式2预热任务.current.values()) 已用字节 += 任务.bytes;

    const 前台页面 = new Set(原生全景核心
      ? [请求.centerIndex - 1, 请求.centerIndex, 请求.centerIndex + 1, ...模式2可见页面索引]
      : []);
    const 待加载页面 = 索引列表
      .map((索引) => resource.pages[索引])
      .filter((页面): 页面 is 阅读页面项 => Boolean(页面))
      .filter((页面) => {
        if (!前台页面.has(页面.index) && (页面仍在活动加载(页面.index) || 模式2预热任务.current.has(页面.index))) return false;
        const 状态 = 模式2预热结果缓冲.current.get(页面.index) ?? 页面图片状态引用.current[页面.index];
        return !状态 || (!状态.url && !状态.error);
      });
    if (待加载页面.length === 0) return;

    // Each completion refills its lane from the latest window. Never await an
    // entire batch: one slow image must not idle all the other decode lanes.
    const 名额 = Math.max(0, 模式2图片加载线程数 - 模式2预热任务.current.size);
    let 已启动 = 0;
    for (const 页面 of 待加载页面) {
      const 优先级 = 前台页面.has(页面.index) ? 0 : 1;
      if (优先级 !== 0 && 已启动 >= 名额) continue;
      const 已取消 = () => 资源Key引用.current !== 操作资源Key || !全景模式引用.current || !模式2预读窗口.current.has(页面.index);
      if (模式2预热任务.current.has(页面.index)) {
        const 已有任务 = 页面图片排队任务.current.get(页面.index) ?? 页面图片运行任务.current.get(页面.index);
        if (已有任务?.优先级 !== 0) void 读取页面图片状态任务(页面, 优先级, 已取消);
        continue;
      }
      const 近页 = Math.abs(页面.index - 请求.centerIndex) <= Math.max(2, Math.ceil(1 / 自由缩放.scale));
      if (优先级 !== 0 && !近页 && 已用字节 + 单页估计 > 原生缓存预算) continue;
      const 任务 = { resourceKey: 操作资源Key, bytes: 单页估计 };
      模式2预热任务.current.set(页面.index, 任务);
      已启动++; 已用字节 += 任务.bytes;
      let 有效完成 = false;
      void 读取页面图片状态任务(页面, 优先级, 已取消)
        .then((结果) => {
          if (
            资源Key引用.current !== 操作资源Key
            || 模式2预热代号.current !== 执行代号
            || !模式2预读窗口.current.has(结果.pageIndex)
            || !全景模式引用.current
            || (!结果.state.url && !结果.state.error)
          ) {
            return;
          }
          有效完成 = true;
          if (模式2预热重试计数.current.generation === 执行代号) {
            模式2预热重试计数.current.count = 0;
          }
          模式2预热结果缓冲.current.set(结果.pageIndex, 结果.state);
          安排刷新模式2预热结果();
        }).finally(() => {
          if (模式2预热任务.current.get(页面.index) !== 任务) return;
          模式2预热任务.current.delete(页面.index);
          if (资源Key引用.current !== 操作资源Key || 模式2预热代号.current !== 执行代号 || !全景模式引用.current) return;
          const 最新请求 = 模式2动态预热状态.current;
          if (最新请求) {
            模式2待预热请求.current = 最新请求;
            const now = performance.now();
            if (!原生全景运动中.current && !桌面全景惯性减速中() && (!全景持续运动中() || now - 模式2上次动态清理时间.current >= 300)) {
              模式2上次动态清理时间.current = now;
              清理模式2动态缓存(最新请求.centerIndex, 最新请求.direction, 最新请求.intensity);
            }
            if (原生全景核心) {
              if (有效完成) {
                安排原生模式2预热补位(执行代号);
              } else if (模式2预读窗口.current.has(页面.index)) {
                if (模式2预热重试计数.current.generation !== 执行代号) {
                  模式2预热重试计数.current = { generation: 执行代号, count: 0 };
                }
                if (模式2预热重试计数.current.count < 2) {
                  模式2预热重试计数.current.count += 1;
                  安排模式2预热执行(80);
                }
              }
            } else {
              安排模式2预热执行();
            }
          }
        });
    }
  }

  function 安排原生模式2预热补位(执行代号: number): void {
    const 操作资源Key = resource?.resourceKey;
    queueMicrotask(() => {
      if (模式2预热运行中.current || !模式2待预热请求.current
        || 资源Key引用.current !== 操作资源Key || 模式2预热代号.current !== 执行代号
        || !全景模式引用.current) return;
      void 执行模式2预热队列();
    });
  }

  async function 执行模式2预热队列(): Promise<void> {
    if (模式2预热运行中.current) return;
    模式2预热运行中.current = true;
    const 执行代号 = 模式2预热代号.current;
    try {
      if (模式2待预热请求.current && 模式2预热代号.current === 执行代号) {
        const 请求 = 模式2待预热请求.current;
        模式2待预热请求.current = null;
        模式2上次快速预热时间.current = performance.now();
        执行模式2预热请求(请求, 执行代号);
      }
    } finally {
      模式2预热运行中.current = false;
      if (模式2待预热请求.current) {
        if (原生全景核心) {
          安排原生模式2预热补位(执行代号);
        } else {
          const 剩余间隔 = Math.max(
            0,
            模式2预热最小间隔毫秒 - (performance.now() - 模式2上次快速预热时间.current),
          );
          安排模式2预热执行(剩余间隔);
        }
      }
    }
  }

  function 安排模式2预热执行(延迟毫秒 = 0): void {
    if (模式2预热调度帧.current !== null || 模式2预热运行中.current) return;
    if (延迟毫秒 > 0) {
      if (模式2预热延时定时器.current !== null) return;
      模式2预热延时定时器.current = window.setTimeout(() => {
        模式2预热延时定时器.current = null;
        安排模式2预热执行();
      }, 延迟毫秒);
      return;
    }
    if (模式2预热延时定时器.current !== null) {
      window.clearTimeout(模式2预热延时定时器.current);
      模式2预热延时定时器.current = null;
    }
    模式2预热调度帧.current = window.requestAnimationFrame(() => {
      模式2预热调度帧.current = null;
      void 执行模式2预热队列();
    });
  }

  function 预热模式2窗口(
    中心索引: number,
    选项: { 方向?: -1 | 0 | 1; 强度?: number; 立即?: boolean } = {},
  ): void {
    if (!resource || resource.total <= 0) return;
    const 请求: 模式2预热请求 = {
      centerIndex: 限制索引(中心索引, resource.total),
      direction: 选项.方向 ?? 0,
      intensity: Math.min(Math.max(选项.强度 ?? 0, 0), 1),
    };
    模式2预读窗口.current = new Set(获取模式2预热索引(请求.centerIndex, 请求.direction, 请求.intensity));
    if (!isAndroid() || 原生全景核心) 保留页面图片加载调度(new Set([...模式2预读窗口.current, ...当前页组索引, ...(全景导航目标索引.current === null ? [] : [全景导航目标索引.current])]));
    模式2动态预热状态.current = 请求;
    模式2待预热请求.current = 请求;

    if (原生全景核心 && 选项.立即) {
      if (模式2预热调度帧.current !== null) {
        window.cancelAnimationFrame(模式2预热调度帧.current);
        模式2预热调度帧.current = null;
      }
      if (模式2预热延时定时器.current !== null) {
        window.clearTimeout(模式2预热延时定时器.current);
        模式2预热延时定时器.current = null;
      }
      if (!模式2预热运行中.current) void 执行模式2预热队列();
      return;
    }

    const 当前时间 = performance.now();
    const 需要节流 = !选项.立即
      && 当前时间 - 模式2上次快速预热时间.current < 模式2预热最小间隔毫秒;
    if (!需要节流) {
      安排模式2预热执行();
    } else {
      安排模式2预热执行(
        模式2预热最小间隔毫秒 - (当前时间 - 模式2上次快速预热时间.current),
      );
    }
  }

  function 安排模式2运动预热(轴向速度: number, 甩动强度 = 0, 轴向位移 = 0): void {
    if (!resource || !模式2 || resource.total <= 0) return;
    const 当前时间 = performance.now();
    if (当前时间 - 模式2上次运动预热时间.current < 模式2预热最小间隔毫秒) return;
    模式2上次运动预热时间.current = 当前时间;
    const 方向 = 计算模式2索引方向(轴向速度, 轴向位移);
    if (方向 === 0) return;
    预热模式2窗口(计算模式2偏移最近索引(), {
      方向,
      强度: 计算模式2速度强度(轴向速度, 甩动强度),
    });
  }

  function 等待下一绘制(): Promise<void> {
    return new Promise((完成) => {
      window.requestAnimationFrame(() => 完成());
    });
  }

  async function 准备模式2导航页面(
    目标索引: number,
    操作资源Key: string,
    导航序号: number,
  ): Promise<boolean> {
    if (!resource || resource.total <= 0) return false;
    const 目标页 = 限制索引(目标索引, resource.total);
    const 已过期 = () => 资源Key引用.current !== 操作资源Key || 全景导航序号.current !== 导航序号;
    await 确保页面图片就绪(目标页, 已过期);
    if (已过期()) return false;
    let 状态 = 页面图片状态引用.current[目标页];
    // A speculative read can be cancelled just as its page becomes the foreground
    // destination. Reacquire only the still-current target, never a superseded one.
    if (!状态?.url && !状态?.error && !状态?.native && !状态?.canvas && !状态?.html) {
      await 确保页面图片就绪(目标页, 已过期);
      if (已过期()) return false;
      状态 = 页面图片状态引用.current[目标页];
    }
    if (状态?.error) return true;
    if (状态?.native) return true;
    if (状态?.html || 状态?.canvas) return true;
    if (!状态?.url) return false;
    if (状态.decodedImage?.complete && 状态.decodedImage.naturalWidth > 0) return true;
    if (手机页面元素.current.get(目标页)?.closest('.reader-effects:is(.has-display-raster,.has-processed-image,[data-viewport-ready="true"])')) return true;
    if (!isAndroid() && Boolean(resource.pages[目标页]) && (canSampleJpeg(resource.pages[目标页], 状态) || canDirectSamplePanorama(resource.pages[目标页], 状态))) {
      const deadline = performance.now() + 240;
      while (!已过期()) {
        const eff = 阅读区域.current?.querySelector<HTMLElement>(`[data-reader-page-index="${目标页}"] .reader-effects`);
        if (eff && !eff.classList.contains('is-display-pending')
          && eff.matches('.has-display-raster,.has-processed-image,[data-viewport-ready="true"]')) break;
        if (performance.now() >= deadline) break;
        await 等待下一绘制();
      }
      return 资源Key引用.current === 操作资源Key
        && 全景导航序号.current === 导航序号;
    }
    const 已显示图片 = 阅读区域.current?.querySelector<HTMLImageElement>(
      `[data-reader-page-index="${目标页}"] img`,
    );
    if (已显示图片?.complete && 已显示图片.naturalWidth > 0) {
      try {
        await 已显示图片.decode();
      } catch {
        if (!已显示图片.complete || 已显示图片.naturalWidth <= 0) return false;
      }
      return 资源Key引用.current === 操作资源Key
        && 全景导航序号.current === 导航序号;
    }

    const 解码图片 = new Image();
    解码图片.decoding = "async";
    if (状态.url.startsWith('omicomic-image:')) 解码图片.crossOrigin = 'anonymous';
    解码图片.src = 状态.url;
    全景导航解码图片.current = 解码图片;
    try {
      await 解码图片.decode();
      if (页面图片状态引用.current[目标页]?.url === 状态.url && !页面图片状态引用.current[目标页].decodedImage) {
        页面图片状态引用.current[目标页].decodedImage = 解码图片;
      }
    } catch {
      if (!解码图片.complete || 解码图片.naturalWidth <= 0) return false;
    } finally {
      if (全景导航解码图片.current === 解码图片) {
        全景导航解码图片.current = null;
      }
    }
    return 资源Key引用.current === 操作资源Key
      && 全景导航序号.current === 导航序号;
  }

  function 提交模式2自由位置(): void {
    if (!resource || !模式2 || resource.total <= 0) {
      延后启用全景动画();
      return;
    }
    const 原索引 = 安全索引引用.current;
    const 最近索引 = 计算模式2偏移最近索引();
    提交全景可见索引(最近索引);
    const 页面中心 = 模式2页面几何引用.current.页面中心;
    const 锚点增量 = (页面中心[最近索引] ?? 0) - (页面中心[原索引] ?? 0);
    const 重基准偏移 = 全景偏移引用.current + 锚点增量;
    全景当前锚点引用.current += 锚点增量 * 全景横向符号;
    全景偏移引用.current = 限制模式2偏移在窗口(
      重基准偏移,
      最近索引,
      0,
      resource.total - 1,
    );
    记录全景窗口锚点(最近索引);
    安全索引引用.current = 最近索引;
    全景窗口中心索引引用.current = 最近索引;
    设置当前索引(最近索引);
    设置全景窗口中心索引(最近索引);
    预热模式2窗口(最近索引, { 强度: 0.2 });
    刷新模式2预热结果();
    window.requestAnimationFrame(() => {
      if (!全景模式引用.current || 安全索引引用.current !== 最近索引) return;
      延后启用全景动画();
    });
  }

  function 提交模式2定位(目标索引: number): void {
    if (!resource || resource.total <= 0) return;
    const 原索引 = 安全索引引用.current;
    const 目标页 = 限制索引(目标索引, resource.total);
    提交全景可见索引(目标页);
    暂停全景动画();
    全景偏移引用.current = 0;
    安全索引引用.current = 目标页;
    全景窗口中心索引引用.current = 目标页;
    设置当前索引(目标页);
    设置全景窗口中心索引(目标页);
    预热模式2窗口(目标页, {
      方向: 规范化模式2方向(目标页 - 原索引),
      强度: 0.55,
    });
  }

  function 创建全景跳转幽灵(立即附加 = true, 位移: { x: number; y: number } = { x: 0, y: 0 }): HTMLElement | null {
    const 页面流 = 全景页面流.current;
    const 区域 = 阅读区域.current;
    if (!页面流 || !区域) return null;
    const 区域矩形 = 区域.getBoundingClientRect();
    const 轴长 = 垂直阅读 ? 区域矩形.height : 区域矩形.width;
    const 主位移 = 垂直阅读 ? 位移.y : 位移.x;
    const 尾侧扩展 = 主位移 === 0 ? 0 : Math.ceil((Math.abs(主位移) + 轴长 * 0.02) / 模式2跳转缩放) + 16;
    const 左扩展 = !垂直阅读 && 位移.x > 0 ? 尾侧扩展 : 0;
    const 右扩展 = !垂直阅读 && 位移.x < 0 ? 尾侧扩展 : 0;
    const 上扩展 = 垂直阅读 && 位移.y > 0 ? 尾侧扩展 : 0;
    const 下扩展 = 垂直阅读 && 位移.y < 0 ? 尾侧扩展 : 0;
    const 可见页面 = Array.from(
      页面流.querySelectorAll<HTMLElement>(".reader-page-frame"),
    )
      .map((页面) => ({ 页面, 矩形: 页面.getBoundingClientRect() }))
      .filter(({ 矩形 }) => (
        矩形.right > 区域矩形.left - 左扩展
        && 矩形.left < 区域矩形.right + 右扩展
        && 矩形.bottom > 区域矩形.top - 上扩展
        && 矩形.top < 区域矩形.bottom + 下扩展
      ));
    if (可见页面.length === 0) return null;

    const 幽灵 = document.createElement("div");
    幽灵.className = "reader-panorama-jump-ghost";
    幽灵.setAttribute("aria-hidden", "true");
    幽灵.dataset.panoramaTransitionRole = "outgoing";
    幽灵.style.background = "transparent";
    for (const { 页面, 矩形: 页面矩形 } of 可见页面) {
      const 页面副本 = 页面.cloneNode(true) as HTMLElement;
      页面副本.style.position = "absolute";
      页面副本.style.left = `${页面矩形.left - 区域矩形.left}px`;
      页面副本.style.top = `${页面矩形.top - 区域矩形.top}px`;
      页面副本.style.width = `${页面矩形.width}px`;
      页面副本.style.height = `${页面矩形.height}px`;
      页面副本.style.margin = "0";
      页面副本.querySelectorAll<HTMLImageElement>("img").forEach((图片) => {
        图片.loading = "eager";
      });
      页面副本.querySelectorAll(".reader-quality-transition").forEach((节点) => 节点.remove());
      const 原效果 = 页面.querySelector<HTMLElement>(".reader-effects");
      const 副本效果 = 页面副本.querySelector<HTMLElement>(".reader-effects");
      if (原效果 && 副本效果) {
        const 活动选择器 = 原效果.matches('[data-viewport-ready="true"]')
          ? ":scope > .reader-viewport-raster"
          : 原效果.classList.contains("has-display-raster")
            ? ":scope > .reader-display-raster"
            : 原效果.classList.contains("has-processed-image")
              ? ":scope > canvas.reader-processed-image"
              : null;
        if (活动选择器) {
          const 原画布 = 原效果.querySelector<HTMLCanvasElement>(活动选择器);
          const 副本画布 = 副本效果.querySelector<HTMLCanvasElement>(活动选择器);
          if (原画布?.width && 原画布.height && 副本画布) {
            副本画布.getContext("2d")?.drawImage(原画布, 0, 0);
          }
        }
      } else {
        const 原画布 = 页面.querySelectorAll("canvas");
        页面副本.querySelectorAll("canvas").forEach((画布, index) => {
          const 原图 = 原画布[index];
          if (原图?.width && 原图.height) 画布.getContext("2d")?.drawImage(原图, 0, 0);
        });
      }
      幽灵.appendChild(页面副本);
    }
    if (立即附加) {
      区域.appendChild(幽灵);
      全景跳转幽灵.current = 幽灵;
    }
    return 幽灵;
  }

  function 获取模式2跳转位移(原索引: number, 目标索引: number): { x: number; y: number } {
    const 区域 = 阅读区域.current;
    const 索引方向 = 目标索引 >= 原索引 ? 1 : -1;
    const 视觉方向 = !垂直阅读 && 从右到左阅读 ? -索引方向 : 索引方向;
    const 轴长 = 区域 ? (垂直阅读 ? 区域.clientHeight : 区域.clientWidth) : 0;
    const 距离 = Math.min(420, Math.max(160, 轴长 * 0.24));
    return { x: 垂直阅读 ? 0 : 距离 * 视觉方向, y: 垂直阅读 ? 距离 * 视觉方向 : 0 };
  }

  function 开始模式2跳转离场(幽灵: HTMLElement, 原索引: number, 目标索引: number): Promise<unknown> {
    const 页面流 = 全景页面流.current;
    const 区域 = 阅读区域.current;
    if (!页面流 || !区域 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
    const { x, y } = 获取模式2跳转位移(原索引, 目标索引);
    区域.dataset.panoramaJumpDirection = 目标索引 > 原索引 ? "forward" : "backward";
    区域.dataset.panoramaJumpPhase = "departing";
    // 用可见页快照保留旧内容；目标加载期间保持轻微缩放，不露出空白阅读区。
    页面流.style.visibility = "hidden";
    页面流.style.opacity = "0";
    const 离场动画 = 幽灵.animate([
      { transform: "translate3d(0, 0, 0) scale(1)", opacity: 1 },
      { transform: `translate3d(${x}px, ${y}px, 0) scale(${模式2跳转缩放})`, opacity: 0.94 },
    ], { duration: 模式2离场动画毫秒, easing: "cubic-bezier(0.3, 0, 0.3, 1)", fill: "both" });
    全景跳转动画列表.current.push(离场动画);
    return animationFinished(离场动画).catch(() => undefined);
  }

  async function 播放模式2方向跳转动画(
    幽灵: HTMLElement,
    原索引: number,
    目标索引: number,
  ): Promise<void> {
    const 页面流 = 全景页面流.current;
    const 区域 = 阅读区域.current;
    if (!页面流 || !区域 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const { x, y } = 获取模式2跳转位移(原索引, 目标索引);
    区域.dataset.panoramaJumpPhase = "arriving";
    幽灵.getAnimations().forEach(动画 => 动画.cancel());
    幽灵.style.display = "none";
    幽灵.style.opacity = "0";
    幽灵.style.visibility = "hidden";
    幽灵.style.zIndex = "2";
    幽灵.style.background = "transparent";
    页面流.style.removeProperty("visibility");
    页面流.style.removeProperty("opacity");
    页面流.style.zIndex = "3";
    页面流.dataset.panoramaTransitionRole = "incoming";
    const 区域矩形 = 区域.getBoundingClientRect();
    const 中心页 = 页面流.querySelector<HTMLElement>(`[data-reader-page-index="${目标索引}"]`);
    const 中心矩形 = 中心页?.getBoundingClientRect() ?? 区域矩形;
    const 聚拢距离 = Math.min(52, Math.max(28, (垂直阅读 ? 区域.clientHeight : 区域.clientWidth) * 0.035));
    // 只动画可见范围及边缘邻页，避免把整段预加载窗口全部提升成动画图层。
    const 页面列表 = Array.from(页面流.querySelectorAll<HTMLElement>(".reader-page-frame"))
      .map(页面 => ({ 页面, 索引: Number(页面.dataset.readerPageIndex) }))
      .filter(({ 索引 }) => Math.abs(索引 - 目标索引) <= 模式2可见半径 + 2);
    const 侧向符号 = 垂直阅读 ? 1 : 全景横向符号;
    // 整段页面一起滑入，保持页间关系；邻页的聚拢稍后接上，不以淡入代替位移。
    const 滑入动画 = 页面流.animate([
      { translate: `${-x}px ${-y}px` },
      { translate: "0px 0px" },
    ], {
      duration: 模式2滑入动画毫秒,
      easing: "cubic-bezier(0.22, 0.61, 0.36, 1)", fill: "both",
    });
    const 新页动画 = 页面列表.map(({ 页面, 索引 }) => 创建全景聚拢动画(
      页面,
      中心矩形,
      垂直阅读,
      聚拢距离,
      索引 === 目标索引,
      undefined,
      索引 === 目标索引 ? 0 : Math.sign(索引 - 目标索引) * 侧向符号,
    ));
    全景跳转动画列表.current.push(滑入动画, ...新页动画);
    await Promise.allSettled([滑入动画, ...新页动画].map(动画 => animationFinished(动画)));
  }

  function 完成模式2定位(目标索引: number): void {
    清理全景切换定时器();
    // 页窗口与新锚点在同一次提交中生效，不能在下一帧先清零旧窗口的位移。
    flushSync(() => 提交模式2定位(目标索引));
    同步全景位移样式(0);
    延后启用全景动画();
  }

  function 滑动模式2到页面(目标索引: number): Promise<boolean> {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      设置全景偏移值(-计算模式2页面中心差(目标索引));
      return Promise.resolve(true);
    }
    return new Promise((完成) => {
      let 起始时间: number | null = null;
      let 上次进度 = 0;
      const 动画 = {
        frame: 0,
        cancel: () => {
          window.cancelAnimationFrame(动画.frame);
          if (全景单页动画.current === 动画) 全景单页动画.current = null;
          完成(false);
        },
      };
      const 绘制 = (时间: number) => {
        if (全景单页动画.current !== 动画) return;
        起始时间 ??= 时间;
        const 比例 = Math.min(1, Math.max(0, (时间 - 起始时间) / 模式2跳转动画毫秒));
        const 进度 = 1 - (1 - 比例) ** 4;
        const 剩余步长 = (进度 - 上次进度) / Math.max(1e-6, 1 - 上次进度);
        const 目标偏移 = -计算模式2页面中心差(目标索引);
        // 只移动真实页面，不预先跳到终点再叠加 translate 抵消。
        // 从最新位置收敛，邻页尺寸迟到或连续翻页时也能接上当前画面。
        设置全景偏移值(比例 === 1 ? 目标偏移
          : 全景偏移引用.current + (目标偏移 - 全景偏移引用.current) * 剩余步长);
        上次进度 = 进度;
        if (比例 === 1) {
          全景单页动画.current = null;
          完成(true);
        } else {
          动画.frame = window.requestAnimationFrame(绘制);
        }
      };
      全景单页动画.current = 动画;
      动画.frame = window.requestAnimationFrame(绘制);
    });
  }

  async function 切换模式2页面(目标索引: number, 方式: "slide" | "jump" = "slide"): Promise<void> {
    if (!resource || resource.total <= 0) return;
    if (全景拖动.current.active) 取消全景拖动操作(false);
    const 当前视觉偏移 = 读取全景当前视觉偏移();
    const 操作资源Key = resource.resourceKey;
    const 原索引 = 计算模式2偏移最近索引();
    const 本次导航序号 = ++全景导航序号.current;
    const 目标页 = 限制索引(目标索引, resource.total);
    const 实际方式: "slide" | "jump" = 方式 === "jump" && 目标页 !== 原索引
      ? "jump"
      : "slide";
    const 使用跳转动画 = 实际方式 === "jump" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // 连续点击时先恢复真实页面，快照不继承上一次动画的缩放或隐藏状态。
    取消全景惯性动画帧();
    清理全景滚轮结束定时器();
    清理全景切换定时器();
    if (当前视觉偏移 !== null) 设置全景偏移值(当前视觉偏移);
    if (原生全景核心 && 实际方式 === "jump") {
      const 方向 = 规范化模式2方向(目标页 - 原索引) || 规范化模式2方向(原生阅读方向.current.direction);
      const { keep, focus, key } = nativePanoramaWindow(
        获取模式2预热索引(目标页, 方向, 1),
        目标页,
        方向,
        原生全景容量,
        Math.max(2, Math.ceil(1 / 自由缩放.scale)),
      );
      模式2原生优先窗口.current = `${阅读器会话Id.current}:${resource.resourceKey}:${key}`;
      androidNotify('readerSeek', {
        session: 阅读器会话Id.current,
        seek: ++原生跳页代号.current,
        focus: focus.map(index => 原生页面Key(resource.pages[index])),
        keep: keep.map(index => 原生页面Key(resource.pages[index])),
      });
    }
    const 跳转位移 = 使用跳转动画 ? 获取模式2跳转位移(原索引, 目标页) : { x: 0, y: 0 };
    const 预先冻结幽灵 = 使用跳转动画 ? 创建全景跳转幽灵(false, 跳转位移) : null;
    if (预先冻结幽灵 && 阅读区域.current) {
      阅读区域.current.appendChild(预先冻结幽灵);
      全景跳转幽灵.current = 预先冻结幽灵;
    }
    全景导航目标索引.current = 目标页;
    暂停全景动画();
    全景切换中.current = true;
    const 离场完成 = 预先冻结幽灵
      ? 开始模式2跳转离场(预先冻结幽灵, 原索引, 目标页)
      : Promise.resolve();
    预热模式2窗口(目标页, {
      方向: 规范化模式2方向(目标页 - 原索引),
      强度: 实际方式 === "jump" ? 1 : 0.45,
      立即: 实际方式 === "jump",
    });

    const 目标已准备 = await 准备模式2导航页面(目标页, 操作资源Key, 本次导航序号);
    if (
      !目标已准备
      || 资源Key引用.current !== 操作资源Key
      || 全景导航序号.current !== 本次导航序号
    ) {
      if (全景导航序号.current === 本次导航序号) {
        清理全景切换定时器();
        延后启用全景动画();
      }
      return;
    }
    await 离场完成;
    await 等待下一绘制();
    if (资源Key引用.current !== 操作资源Key || 全景导航序号.current !== 本次导航序号) return;

    const 可在当前窗口滑动 = 实际方式 !== "jump"
      && 目标页 >= 模式2窗口起点
      && 目标页 <= 模式2窗口终点;
    if (!可在当前窗口滑动) {
      const 幽灵 = 全景跳转幽灵.current;
      提交模式2定位(目标页);
      try {
        await 等待下一绘制();
        if (
          资源Key引用.current !== 操作资源Key
          || 全景导航序号.current !== 本次导航序号
        ) {
          return;
        }
        if (幽灵) await 播放模式2方向跳转动画(幽灵, 原索引, 目标页);
      } catch {
        // 动画能力异常时保留已经就绪的目标页，清理工作交给 finally。
      } finally {
        if (
          资源Key引用.current === 操作资源Key
          && 全景导航序号.current === 本次导航序号
        ) {
          清理全景切换定时器();
          同步全景位移样式(0);
          延后启用全景动画();
        }
      }
      return;
    }

    const 页面流 = 全景页面流.current;
    if (!页面流) {
      完成模式2定位(目标页);
      return;
    }
    const 已完成 = await 滑动模式2到页面(目标页);
    if (!已完成 || 全景导航序号.current !== 本次导航序号 || 资源Key引用.current !== 操作资源Key) return;
    完成模式2定位(目标页);
  }

  function 全景按步长翻页(方向: 1 | -1): boolean {
    if (!全景模式 || !resource || resource.total <= 1) return false;
    const step = 全景翻页步长;
    if (step === 1) {
      const 基准索引 = 全景导航目标索引.current ?? 计算模式2偏移最近索引();
      const 目标索引 = 限制索引(基准索引 + 方向, resource.total);
      if (目标索引 === 基准索引) return false;
      void 切换模式2页面(目标索引, "slide");
      return true;
    }

    // Interpolate between neighbouring centres, including unequal page widths.
    const centers = 模式2页面几何引用.current.页面中心;
    const position = (centers[安全索引引用.current] ?? 0) - 全景偏移引用.current;
    const last = resource.total - 1;
    let low = 0, high = last;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (centers[mid] <= position) low = mid;
      else high = mid - 1;
    }
    const distance = centers[low + 1] - centers[low];
    const current = 全景导航目标索引.current ?? (low + (distance > 0 ? Math.max(0, (position - centers[low]) / distance) : 0));
    const target = Math.min(last, Math.max(0, current + step * 方向));
    if (Math.abs(target - current) < 1e-6) return false;
    if (Math.abs(target - Math.round(target)) < 1e-6) void 切换模式2页面(Math.round(target), "slide");
    else {
      实时拖动阅读比例(target / last);
      提交模式2自由位置();
    }
    return true;
  }

  function 全景滚屏到相邻页(方向: 1 | -1): boolean {
    if (!全景模式) return false;
    设置跨本提示(全景按步长翻页(方向) ? null : 方向 === 1 ? "next" : "previous");
    return true;
  }

  function 预览条跳页(index: number, 拖动目标 = false) {
    if (!resource || !isActive || !interactive || 阅读视图初始化中 || !resource.pages[index]) return;
    if (模式2) {
      实时拖动阅读比例(index / Math.max(1, 总页数 - 1));
      提交模式2自由位置();
      return;
    }
    // A pointer scroll can publish its first target before React commits the scrub flag.
    if (!原生图片核心 || 手机布局 && isAndroid() && (拖动目标 || 手机快速选页中)) {
      void 跳转到页面索引(index);
      return;
    }
    const group = 计算页组索引(index, 总页数, 有效阅读器设置, 页面是跨页横图);
    const key = group.join('|');
    if (key !== (预览前台.current?.group ?? 当前页组Key)) {
      const keep = [...group, ...计算原生预读(group, Math.sign(group[0] - 安全索引) || 原生前进方向)];
      const target = { group: key, window: JSON.stringify(keep), jobs: new Map<number, Promise<页面图片任务结果>>(),
        cancelled: (): boolean => 预览前台.current !== target };
      预览前台.current = target;
      更新原生目标窗口(group, keep);
      const cancelled = () => target.cancelled() || 资源Key引用.current !== resource.resourceKey || 全景模式引用.current;
      for (const i of group) {
        const page = resource.pages[i], state = 页面图片状态引用.current[i];
        if (page && !state?.url && !state?.error) target.jobs.set(i, 读取页面图片状态任务(page, 0, cancelled));
      }
    }
    设置跨本提示(null);
    切换普通页(group[0], 0);
  }

  function 切换普通页(目标索引: number, part: SplitPart) {
    const 前索引 = 安全索引引用.current;
    安全索引引用.current = 目标索引;
    当前拆页部分引用.current = part;
    if (拆页模式) 设置拆页位置(old => ({ [前索引]: old[前索引] ?? 0, [目标索引]: part }));
    设置当前索引(目标索引);
  }

  function 跳转到页面索引(索引: number, 回退比例?: number, 重新配对 = false, part: SplitPart = 0): Promise<void> {
    if (阅读视图初始化中) return Promise.resolve();
    if (!resource || resource.total <= 0) return Promise.resolve();
    if (重新配对) 设置双页配对起点(限制索引(索引, resource.total));
    设置跨本提示(null);
    const 目标索引 = 模式2 || 重新配对
      ? 限制索引(索引, resource.total)
      : 规范化页组主索引(
          索引,
          resource.total,
          有效阅读器设置,
          页面是跨页横图,
        );
    if (模式2) {
      const 来自进度跳页 = typeof 回退比例 === "number";
      const 方式 = 来自进度跳页 ? "jump" : "slide";
      return 切换模式2页面(目标索引, 方式);
    }
    切换普通页(目标索引, part);
    return Promise.resolve();
  }

  function 跳转到阅读比例(比例: number): Promise<void> {
    if (!resource || resource.total <= 0) return Promise.resolve();
    const 修正比例 = Math.min(Math.max(比例, 0), 1);
    return 跳转到页面索引(
      Math.round(修正比例 * Math.max(0, resource.total - 1)),
      修正比例,
    );
  }

  function 读取进度条比例(事件: ReactPointerEvent<HTMLDivElement>): number {
    const 矩形 = 进度手势.current?.rail ?? 事件.currentTarget.getBoundingClientRect();
    const 比例 = 从右到左阅读
      ? 1 - ((事件.clientX - 矩形.left) / Math.max(1, 矩形.width))
      : (事件.clientX - 矩形.left) / Math.max(1, 矩形.width);
    return Math.min(Math.max(比例, 0), 1);
  }

  function 取消待处理进度拖动帧(): void {
    if (进度拖动动画帧.current !== null) {
      window.cancelAnimationFrame(进度拖动动画帧.current);
      进度拖动动画帧.current = null;
    }
    待处理进度拖动比例.current = null;
  }

  function 应用进度条拖动比例(比例: number): void {
    设置进度拖动比例(比例);
    实时拖动阅读比例(比例);
    if (启用页面预览 && resource) 设置预览资源(resource.resourceKey);
  }

  function 预览进度条拖动(事件: ReactPointerEvent<HTMLDivElement>): void {
    if (进度拖动指针Id.current !== 事件.pointerId) return;
    if (!进度手势.current) return;
    if (Math.abs(事件.clientX-进度手势.current.x)>3) {
      进度手势.current.moved=true;
      if (手机布局 && isAndroid() && 模式2 && !进度条拖动中) 设置进度条拖动中(true);
    }
    if (!进度手势.current.moved) return;
    const 比例 = 读取进度条比例(事件);
    if (!isAndroid()) {
      应用进度条拖动比例(比例);
      return;
    }
    事件.currentTarget.style.setProperty('--reader-progress', `${比例 * 100}%`);
    待处理进度拖动比例.current = 比例;
    if (进度拖动动画帧.current === null) {
      进度拖动动画帧.current = window.requestAnimationFrame(() => {
        进度拖动动画帧.current = null;
        const next = 待处理进度拖动比例.current;
        待处理进度拖动比例.current = null;
        if (next !== null && 进度拖动指针Id.current !== null) 应用进度条拖动比例(next);
      });
    }
  }

  function 定位模式2拖条目标(比例: number, forceCommit = false): void {
    if (!resource || 阅读视图初始化中) return;
    const fraction=Math.min(1,Math.max(0,比例))*Math.max(0,resource.total-1);
    取消全景异步导航(true);
    const centers=模式2页面几何引用.current.页面中心, low=Math.floor(fraction), high=Math.min(resource.total-1,low+1);
    const target=(centers[low] ?? 0)+((centers[high] ?? 0)-(centers[low] ?? 0))*(fraction-low);
    暂停全景动画();
    设置全景偏移值((centers[安全索引引用.current] ?? 0)-target);
    尝试重心化模式2窗口();
    const 目标索引 = Math.round(fraction);
    if (原生图片核心 && (forceCommit || 原生进度拖动目标.current !== 目标索引)) {
      const 方向 = 目标索引 >= (原生进度拖动目标.current < 0 ? 安全索引引用.current : 原生进度拖动目标.current) ? 1 : -1;
      原生进度拖动目标.current = 目标索引;
      const { keep, focus } = nativePanoramaWindow(获取模式2预热索引(目标索引, 方向), 目标索引, 方向);
      // A distant progress seek supersedes old body reads immediately. Normal
      // panorama drags continue to use the existing continuous generation.
      模式2原生优先窗口.current = '';
      androidNotify('readerSeek', { session: 阅读器会话Id.current, seek: ++原生跳页代号.current,
        focus: focus.map(index => 原生页面Key(resource.pages[index])), keep: keep.map(index => 原生页面Key(resource.pages[index])) });
    }
    预热模式2窗口(Math.round(fraction),{强度:0.2});
  }

  useEffect(() => {
    if (!手机全景快速拖条中 || 全景拖条停留索引 < 0 || 全景拖条停留索引 !== 手机全景拖条索引 || !resource) return;
    定位模式2拖条目标(全景拖条停留索引 / Math.max(1, resource.total - 1), true);
  }, [手机全景快速拖条中, 全景拖条停留索引, 手机全景拖条索引]);

  function 实时拖动阅读比例(比例: number, forceCommit = false): void {
    if (!resource || 阅读视图初始化中) return;
    const fraction=Math.min(1,Math.max(0,比例))*Math.max(0,resource.total-1);
    if (!模式2) { void 跳转到页面索引(Math.round(fraction)); return; }
    if (!forceCommit && 手机布局 && isAndroid() && 进度手势.current?.moved) {
      const 目标索引 = Math.round(fraction);
      if (原生图片核心 && 原生进度拖动目标.current === -1) {
        原生进度拖动目标.current = 目标索引;
        const focus = [原生页面Key(resource.pages[目标索引])];
        模式2原生优先窗口.current = '';
        androidNotify('readerSeek', { session: 阅读器会话Id.current, seek: ++原生跳页代号.current, focus, keep: focus });
      } else {
        原生进度拖动目标.current = 目标索引;
      }
      return;
    }
    定位模式2拖条目标(比例, forceCommit);
  }

  function 开始进度条拖动(事件: ReactPointerEvent<HTMLDivElement>): void {
    if (阅读视图初始化中 || !resource) return;
    事件.preventDefault();
    事件.stopPropagation();
    if (进度拖动指针Id.current !== null || 事件.button > 0 || 事件.isPrimary === false) return;
    取消待处理进度拖动帧();
    事件.currentTarget.setPointerCapture(事件.pointerId);
    进度跳转序号.current += 1;
    进度拖动指针Id.current = 事件.pointerId;
    if (!手机布局 && !模式2) 设置桌面进度拖动中(true);
    if (手机布局 && isAndroid() && !模式2) 设置进度条按下中(true);
    // Mobile page counters can resize the rail between pointer down and up.
    const rail = isNativeMobile() ? 事件.currentTarget.getBoundingClientRect() : undefined;
    进度手势.current = {x:事件.clientX,moved:false,rail,railElement:事件.currentTarget};
    原生进度拖动目标.current = -1;
    const 比例 = 读取进度条比例(事件);
    设置进度拖动比例(比例);
    if (启用页面预览 && !点击进度条不显示预览) 设置预览资源(resource.resourceKey);
    if (!模式2) 实时拖动阅读比例(比例);
  }

  function 延后清空进度拖动比例(跳转序号: number): void {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (
          进度拖动指针Id.current === null
          && 进度跳转序号.current === 跳转序号
        ) {
          设置进度拖动比例(null);
        }
      });
    });
  }

  function 完成进度条拖动(事件: ReactPointerEvent<HTMLDivElement>): void {
    if (进度拖动指针Id.current !== 事件.pointerId) return;
    取消待处理进度拖动帧();
    const 比例 = 读取进度条比例(事件);
    const 跳转序号 = 进度跳转序号.current;
    const 拖动 = 进度手势.current?.moved;
    设置桌面进度拖动中(false);
    设置进度条拖动中(false);
    设置进度条按下中(false);
    进度手势.current = null;
    进度拖动指针Id.current = null;
    if (事件.currentTarget.hasPointerCapture(事件.pointerId)) 事件.currentTarget.releasePointerCapture(事件.pointerId);
    if (拖动) {
      实时拖动阅读比例(比例, true);
      if (模式2) 提交模式2自由位置();
      延后清空进度拖动比例(跳转序号);
      return;
    }
    if (点击进度条不显示预览) 设置预览资源(null);
    if (模式2) {
      设置进度拖动比例(比例);
      void 跳转到阅读比例(比例).finally(() => 延后清空进度拖动比例(跳转序号));
      return;
    }
    设置进度拖动比例(null);
    void 跳转到阅读比例(比例);
  }

  function 取消进度条拖动(事件: ReactPointerEvent<HTMLDivElement>): void {
    if (进度拖动指针Id.current !== 事件.pointerId) return;
    取消待处理进度拖动帧();
    进度跳转序号.current += 1;
    进度拖动指针Id.current = null;
    设置桌面进度拖动中(false);
    设置进度条拖动中(false);
    设置进度条按下中(false);
    进度手势.current = null;
    if (模式2) 提交模式2自由位置();
    设置进度拖动比例(null);
  }

  function 切换阅读流向(): void {
    if (阅读视图初始化中) return;
    const 新流向 = 阅读流向 === "horizontal" ? "vertical" : "horizontal";
    取消全景异步导航(true);
    if (模式2) 提交模式2自由位置();
    设置阅读流向(新流向);
    if (模式2) {
      PDF全景待对齐页顶.current = resource?.sourceType === "pdf" && 新流向 === "vertical" ? 安全索引引用.current : null;
      暂停全景动画();
      设置全景偏移值(0);
      延后启用全景动画();
    }
  }

  function 提交启用模式2(进入索引: number): void {
    全景偏移引用.current = 0;
    if (resource && 已呈现资源Key引用.current !== resource.resourceKey) {
      设置已呈现资源Key(resource.resourceKey);
    }
    if (resource && 漫画首屏优先) {
      const fixed = !垂直阅读 && 显示页组索引[0] === 进入索引 ? [...显示页组索引] : [进入索引];
      全景入场聚拢.current = { key: resource.resourceKey, index: 进入索引, flow: 阅读流向, fixed, pages: [], animations: [], started: false };
    }
    设置当前索引(进入索引);
    提交全景可见索引(进入索引);
    PDF全景待对齐页顶.current = resource?.sourceType === "pdf" && 垂直阅读 ? 进入索引 : null;
    安全索引引用.current = 进入索引;
    全景窗口中心索引引用.current = 进入索引;
    设置全景窗口中心索引(进入索引);
    全景模式引用.current = true;
    const 保留 = new Set<number>();
    const 添加保留 = (idx: number) => {
      const el = 手机页面元素.current.get(idx);
      if (el && !(el instanceof HTMLImageElement)) return;
      const page = resource?.pages[idx], state = 页面图片状态引用.current[idx];
      if (!el && page && state && canDirectSamplePanorama(page, state)) return;
      if (!全景退出保留直采索引.current.has(idx)) 保留.add(idx);
    };
    for (const idx of 显示页组索引) 添加保留(idx);
    添加保留(进入索引 - 1);
    添加保留(进入索引 + 1);
    if (显示页组索引.length > 0) {
      const minGroup = Math.min(...显示页组索引);
      const maxGroup = Math.max(...显示页组索引);
      添加保留(minGroup - 1);
      添加保留(maxGroup + 1);
    }
    for (const [idx, el] of 手机页面元素.current) {
      if (el instanceof HTMLImageElement) 添加保留(idx);
    }
    for (const [idxText, decodedUrl] of Object.entries(页面解码完成)) {
      const idx = Number(idxText);
      if (decodedUrl && 页面图片状态引用.current[idx]?.url === decodedUrl) 添加保留(idx);
    }
    全景退出保留直采索引.current.clear();
    全景保留原图索引.current = 保留;
    设置全景模式(true);
    预热模式2窗口(进入索引, { 立即: true });
    安排刷新阅读区可用尺寸();
  }

  async function 启用模式2(): Promise<void> {
    if (!resource || resource.total <= 0 || 全景模式启用中.current) return;
    const 进入资源Key = resource.resourceKey;
    const 进入索引 = 安全索引;
    const 本次导航序号 = ++全景导航序号.current;
    全景模式启用中.current = true;
    取消全景惯性动画帧();
    清理全景滚轮结束定时器();
    清理全景切换定时器();
    取消模式2预热调度();
    暂停全景动画();
    全景偏移引用.current = 0;
    同步全景位移样式(0);
    刷新阅读区可用尺寸();
    await 等待下一绘制();

    const 当前页已准备 = await 准备模式2导航页面(
      进入索引,
      进入资源Key,
      本次导航序号,
    );
    if (
      资源Key引用.current !== 进入资源Key
      || 全景导航序号.current !== 本次导航序号
      || 全景模式引用.current
      || 安全索引引用.current !== 进入索引
      || !当前页已准备
    ) {
      全景模式启用中.current = false;
      延后启用全景动画();
      return;
    }

    提交启用模式2(进入索引);
  }

  async function 切换全景模式(): Promise<void> {
    if (阅读视图初始化中 || 全景布局切换中.current) return;
    if (!isAndroid() || !hasAndroidRenderer()) { await 应用全景模式切换(); return; }
    全景布局切换中.current = true;
    const request = Date.now(), session = 阅读器会话Id.current, key = 资源Key引用.current;
    const valid = () => 阅读器会话Id.current === session && 资源Key引用.current === key && 阅读区域.current?.isConnected;
    try {
      const capture=!全景模式引用.current && 原生图片核心 && resource && 自由缩放.scale===1 && !旋转角度
        && 显示页组索引[0]===安全索引 && 当前页组Key===显示页组索引.join('|') && (!垂直阅读||显示页组索引.length===1)
        && 显示页组索引.every(i=>!页面拆分半边(i)&&原生静态页(i)) && localStorage.getItem('omi.panorama.A4')!=='0';
      const pose=await androidCall<EntryPose|null>('beginScene',{request,coverRoot:true,...(capture?{entrySession:session}:{})});
      if (!valid()) return;
      const pages=capture ? entryPages(pose,显示页组索引.map(index=>({index,...原生静态页(index)!})),innerWidth) : undefined;
      // Resize under the captured frame before constructing the new strip.
      // Insets, React geometry and native pixels must settle as one change.
      await androidCall('setReaderChrome', {active:true,hidden:!手机工具栏可见&&!手机阅读设置打开&&!页面预览打开,panorama:!全景模式引用.current,settle:true});
      if (!valid()) return;
      入场实画.current=pages&&key&&安全索引引用.current===pages[0].index
        ? {request,session,key,flow:阅读流向,fit:缩放模式,dpr:window.devicePixelRatio,width:innerWidth,height:innerHeight,pages}
        : undefined;
      刷新阅读区可用尺寸();
      await 应用全景模式切换();
      await 等待下一绘制();
      await 等待下一绘制();
      if (valid()) await androidCall('commitScene', {request,direction:'reader-layout',viewportWidth:innerWidth});
    } finally {
      // A later back/navigation snapshot must not be cancelled by this task.
      void androidCall('cancelScene', {request});
      全景布局切换中.current = false;
      if (valid() && 全景入场聚拢.current?.fixed && !全景入场聚拢.current.started) 更新全景场景版本(n => n + 1);
    }
  }

  async function 应用全景模式切换(): Promise<void> {
    if (阅读视图初始化中) return;
    if (全景模式启用中.current && !全景模式引用.current) {
      全景导航序号.current += 1;
      全景模式启用中.current = false;
      清理全景切换定时器();
      取消模式2预热调度();
      延后启用全景动画();
    }
    const 新启用 = !全景模式引用.current;
    取消全景惯性动画帧();
    清理全景切换定时器();
    if (新启用) {
      const 当前已显示图片 = 阅读区域.current?.querySelector<HTMLImageElement>(
        `[data-reader-page-index="${安全索引引用.current}"] img`,
      );
      const 当前状态 = 页面图片状态引用.current[安全索引引用.current];
      if ((!手机布局 && Boolean(当前状态?.url || 当前状态?.error))
        || 手机页面元素.current.get(安全索引引用.current)?.closest('.reader-effects')?.matches('.has-display-raster,.has-processed-image,[data-viewport-ready="true"]')
        || 当前已显示图片?.complete && 当前已显示图片.naturalWidth > 0) {
        全景导航序号.current += 1;
        全景模式启用中.current = false;
        取消模式2预热调度();
        暂停全景动画();
        全景偏移引用.current = 0;
        同步全景位移样式(0);
        刷新阅读区可用尺寸();
        提交启用模式2(安全索引引用.current);
        return;
      }
      await 启用模式2();
      return;
    } else {
      入场实画.current = undefined;
      刷新待处理原生驱逐();
      const 退出索引 = 计算模式2偏移最近索引();
      const 退出页组索引 = 计算页组索引(退出索引, 总页数, { ...有效阅读器设置, readerPageMode: 阅读器设置.readerPageMode }, 页面是跨页横图);
      const 退出视觉页组索引 = 阅读器设置.readerPageMode === "double" && 从右到左阅读 && 退出页组索引.length === 2
        ? [...退出页组索引].reverse()
        : 退出页组索引;
      const 退出页组页面 = 退出视觉页组索引
        .map(idx => resource?.pages[idx] ?? null)
        .filter((page): page is 阅读页面项 => page !== null);
      const 退出直采 = new Set<number>();
      for (const idx of [...退出页组索引, 退出索引 - 1, 退出索引 + 1]) {
        const page = resource?.pages[idx];
        const state = 页面图片状态引用.current[idx];
        if (page && state && !全景保留原图索引.current.has(idx) && canDirectSamplePanorama(page, state)) {
          退出直采.add(idx);
        }
      }
      全景退出保留直采索引.current = 退出直采;
      const 就绪补记: Array<[number, string]> = [];
      for (const idx of 退出页组索引) {
        const state = 页面图片状态引用.current[idx];
        const ready = Boolean(state?.url && 手机页面元素.current.get(idx)?.closest('.reader-effects')?.matches('.has-display-raster,.has-processed-image,[data-viewport-ready="true"]'));
        if (state?.url && ready) 就绪补记.push([idx, state.url]);
      }
      if (就绪补记.length > 0) {
        设置页面显示准备完成(previous => {
          let next = previous;
          for (const [idx, url] of 就绪补记) {
            if (next[idx] !== url) {
              if (next === previous) next = { ...previous };
              next[idx] = url;
            }
          }
          return next;
        });
      }
      if (退出页组页面.length > 0) {
        设置可显示页组({ indices: 退出页组索引, visualIndices: 退出视觉页组索引, pages: 退出页组页面 });
      }
      全景导航序号.current += 1;
      全景模式启用中.current = false;
      模式2动态预热状态.current = null;
      取消模式2预热调度();
      清理全景滚轮结束定时器();
      全景偏移引用.current = 0;
      安全索引引用.current = 退出索引;
      全景窗口中心索引引用.current = 退出索引;
      设置当前索引(退出索引);
      设置全景窗口中心索引(退出索引);
      全景模式引用.current = false;
      全景保留原图索引.current.clear();
      设置全景模式(false);
      设置全景动画状态(true);
    }
    安排刷新阅读区可用尺寸();
  }

  function 结束全景拖动(): void {
    if (!全景拖动.current.active) return;
    const 拖动 = 全景拖动.current;
    应用全景拖动位置(拖动);
    全景拖动.current.active = false;
    全景拖动.current.pointerId = -1;
    取消全景拖动动画帧();
    if (Math.abs(拖动.boundaryPull) >= 40) {
      const edge = 计算模式2偏移最近索引();
      if (拖动.boundaryPull < 0 && edge === 总页数 - 1) 设置跨本提示('next');
      else if (拖动.boundaryPull > 0 && edge === 0) 设置跨本提示('previous');
    }
    const 甩动强度 = 计算全景甩动强度(拖动.samples);
    启动全景惯性滚动(拖动.velocityX, 拖动.velocityY, 甩动强度);
    设置全景拖动状态(false);
  }

  function 取消全景拖动操作(需要提交位置 = true): void {
    if (!全景拖动.current.active) return;
    const 拖动 = 全景拖动.current;
    应用全景拖动位置(拖动);
    全景拖动.current.active = false;
    全景拖动.current.pointerId = -1;
    取消全景拖动动画帧();
    设置全景拖动状态(false);
    if (需要提交位置) 提交模式2自由位置();
  }

  function 开始全景拖动(事件: ReactPointerEvent<HTMLDivElement>): void {
    if (阅读视图初始化中 || !模式2 || !事件.isPrimary || 事件.button !== 0 || 全景拖动.current.active) return;
    const 目标 = 事件.target as HTMLElement | null;
    if (目标?.closest("button, input, .reader-progress-rail")) return;
    // Android still sends DOWN and sub-slop moves to WebView. Leave taps
    // and pinch tracking intact, but do not apply the same drag twice.
    const area=原生全景手势区域.current;
    if(原生全景锚点&&area&&事件.clientX>=area[0]&&事件.clientX<area[2]&&事件.clientY>=area[1]&&事件.clientY<area[3])return;
    const 当前视觉偏移 = 全景切换中.current ? 读取全景当前视觉偏移() : null;
    全景导航序号.current += 1;
    取消全景惯性动画帧();
    清理全景滚轮结束定时器();
    释放全景滚轮保持();
    清理全景切换定时器();
    暂停全景动画();
    if (当前视觉偏移 !== null) {
      设置全景偏移值(当前视觉偏移);
    }
    const 当前时间 = 事件.nativeEvent.timeStamp;
    全景拖动.current = {
      active: true,
      pointerId: 事件.pointerId,
      startX: 事件.clientX,
      startY: 事件.clientY,
      currentX: 事件.clientX,
      currentY: 事件.clientY,
      lastX: 事件.clientX,
      lastY: 事件.clientY,
      lastTime: 当前时间,
      velocityX: 0,
      velocityY: 0,
      startOffset: 全景偏移引用.current,
      distance: 0,
    boundaryPull: 0,
      pointerType: 事件.pointerType,
      samples: [{ x: 事件.clientX, y: 事件.clientY, time: 当前时间 }],
    };
    事件.currentTarget.setPointerCapture(事件.pointerId);
    设置全景拖动状态(true);
    事件.preventDefault();
  }

  function 拖动全景(事件: ReactPointerEvent<HTMLDivElement>): void {
    const 拖动 = 全景拖动.current;
    if (!拖动.active || 拖动.pointerId !== 事件.pointerId) return;
    记录全景指针采样(拖动, 事件);
    const 当前时间 = 事件.nativeEvent.timeStamp;
    拖动.lastTime = 当前时间;
    拖动.currentX = 事件.clientX;
    拖动.currentY = 事件.clientY;
    if (全景拖动动画帧.current === null) {
      全景拖动动画帧.current = window.requestAnimationFrame(() => {
        全景拖动动画帧.current = null;
        const 当前拖动 = 全景拖动.current;
        if (!当前拖动.active) return;
        应用全景拖动位置(当前拖动);
      });
    }
    事件.preventDefault();
  }

  function 结束全景指针(事件: ReactPointerEvent<HTMLDivElement>): void {
    if (全景拖动.current.pointerId === 事件.pointerId) {
      const 拖动 = 全景拖动.current;
      if (拖动.active) {
        const 当前时间 = 事件.nativeEvent.timeStamp;
        const 松手 = 手机布局 && 拖动.pointerType === 'touch'
          ? touchReleaseSample(拖动.samples, {x:事件.clientX,y:事件.clientY,time:当前时间}, 垂直阅读)
          : {x:事件.clientX,y:事件.clientY,time:当前时间};
        拖动.currentX = 松手.x;
        拖动.currentY = 松手.y;
        const 末采样 = 拖动.samples[拖动.samples.length - 1];
        if (
          !末采样
          || Math.hypot(松手.x - 末采样.x, 松手.y - 末采样.y) > 0.1
          || 当前时间 - 末采样.time >= 16
        ) {
          记录全景速度采样(拖动, 松手.x, 松手.y, 当前时间);
        }
      }
      结束全景拖动();
      if (事件.currentTarget.hasPointerCapture(事件.pointerId)) {
        事件.currentTarget.releasePointerCapture(事件.pointerId);
      }
    }
  }

  function 取消全景指针(事件: ReactPointerEvent<HTMLDivElement>): void {
    if (全景拖动.current.pointerId !== 事件.pointerId) return;
    取消全景拖动操作();
  }

  function 滚动全景(事件: ReactWheelEvent<HTMLDivElement>): void {
    if (!resource || !模式2) return;
    const 原始增量 = Math.abs(事件.deltaX) > Math.abs(事件.deltaY)
      ? 事件.deltaX * 全景横向符号
      : 事件.deltaY;
    if (Math.abs(原始增量) < 0.01) return;
    事件.preventDefault();
    if (全景拖动.current.active) return;
    if (原始增量 < 0 && 当前页组包含首页 && 上一本资源) 设置跨本提示("previous");
    else if (原始增量 > 0 && 当前页组包含尾页 && 下一本资源) 设置跨本提示("next");
    else 设置跨本提示(null);

    const 新滚轮会话 = 全景滚轮结束定时器.current === null && 全景滚轮动画帧.current === null && Math.abs(全景滚轮残余位移.current) <= 0.01;
    if (新滚轮会话) {
      const 当前视觉偏移 = 全景切换中.current ? 读取全景当前视觉偏移() : null;
      全景导航序号.current += 1;
      取消全景惯性动画帧();
      清理全景切换定时器();
      暂停全景动画();
      if (当前视觉偏移 !== null) 设置全景偏移值(当前视觉偏移);
      全景滚轮采样保持.current ??= holdDisplaySampling();
    }
    清理全景滚轮结束定时器();

    const 轴长 = 垂直阅读
      ? Math.max(1, 阅读区域.current?.clientHeight ?? 模式2可用高度)
      : Math.max(1, 阅读区域.current?.clientWidth ?? 模式2可用宽度);
    const 模式倍率 = 事件.deltaMode === WheelEvent.DOM_DELTA_LINE
      ? 16
      : 事件.deltaMode === WheelEvent.DOM_DELTA_PAGE
        ? 轴长
        : 1;
    const 像素增量 = 原始增量 * 模式倍率;
    const 单次上限 = Math.max(48, 轴长 * 0.28);
    const 修正增量 = Math.max(-单次上限, Math.min(单次上限, 像素增量));
    const 当前时间 = performance.now();
    const 是步进滚轮 = 事件.deltaMode !== WheelEvent.DOM_DELTA_PIXEL
      || (Math.abs(像素增量) >= 32 && (当前时间 - 全景滚轮上次事件时间.current > 24 || Math.abs(全景滚轮残余位移.current) > 0.01));
    全景滚轮上次事件时间.current = 当前时间;
    noteDisplaySamplingMotion(220);

    if (是步进滚轮) {
      if (全景滚轮待处理增量.current !== 0) {
        全景滚轮残余位移.current += 全景滚轮待处理增量.current;
        全景滚轮待处理增量.current = 0;
      }
      if (全景滚轮残余位移.current !== 0 && Math.sign(修正增量) !== Math.sign(全景滚轮残余位移.current)) {
        全景滚轮残余位移.current = 0;
      }
      const 残余上限 = 轴长 * 2.5;
      全景滚轮残余位移.current = Math.max(-残余上限, Math.min(残余上限, 全景滚轮残余位移.current + 修正增量));
      全景滚轮惯性保持.current ??= holdDisplayInertia();
      if (全景滚轮动画帧.current === null) {
        全景滚轮上帧时间.current = 0;
        const 推进滚轮滑行 = (帧时间: number) => {
          全景滚轮动画帧.current = null;
          const 原始间隔 = 全景滚轮上帧时间.current > 0 ? Math.max(0, 帧时间 - 全景滚轮上帧时间.current) : 16.667;
          if (全景滚轮上帧时间.current > 0 && 原始间隔 === 0) {
            全景滚轮动画帧.current = window.requestAnimationFrame(推进滚轮滑行);
            return;
          }
          全景滚轮上帧时间.current = 帧时间;
          const 剩余 = 全景滚轮残余位移.current;
          if (原始间隔 > 250 || Math.abs(剩余) < 0.35) {
            if (原始间隔 <= 250 && Math.abs(剩余) >= 0.01) {
              设置全景偏移值(全景偏移引用.current - 剩余);
              尝试重心化模式2窗口();
            }
            释放全景滚轮保持();
            清理全景滚轮结束定时器();
            同步全景位移样式(全景偏移引用.current);
            提交模式2自由位置();
            return;
          }
          const 间隔 = Math.min(48, Math.max(4, 原始间隔));
          const 步进 = 剩余 * (1 - Math.exp(-间隔 / 85));
          const 下次剩余 = 剩余 - 步进;
          全景滚轮残余位移.current = 下次剩余;
          const 原偏移 = 全景偏移引用.current;
          设置全景偏移值(原偏移 - 步进);
          尝试重心化模式2窗口();
          安排模式2运动预热(-步进 / 间隔, 0, -步进);
          const 已到边界 = Math.abs(全景偏移引用.current - 原偏移) < 0.01;
          if (已到边界 || Math.abs(下次剩余) < 0.35) {
            if (!已到边界 && Math.abs(下次剩余) >= 0.01) {
              设置全景偏移值(全景偏移引用.current - 下次剩余);
              尝试重心化模式2窗口();
            }
            释放全景滚轮保持();
            清理全景滚轮结束定时器();
            同步全景位移样式(全景偏移引用.current);
            提交模式2自由位置();
            return;
          }
          全景滚轮动画帧.current = window.requestAnimationFrame(推进滚轮滑行);
        };
        全景滚轮动画帧.current = window.requestAnimationFrame(推进滚轮滑行);
      }
      return;
    }

    全景滚轮待处理增量.current += 修正增量;
    if (全景滚轮动画帧.current === null) {
      全景滚轮动画帧.current = window.requestAnimationFrame(() => {
        全景滚轮动画帧.current = null;
        const delta = 全景滚轮待处理增量.current;
        全景滚轮待处理增量.current = 0;
        if (Math.abs(delta) < 0.01) return;
        设置全景偏移值(全景偏移引用.current - delta);
        尝试重心化模式2窗口();
        安排模式2运动预热(-delta / 16, 0, -delta);
      });
    }
    全景滚轮结束定时器.current = window.setTimeout(() => {
      全景滚轮结束定时器.current = null;
      const pending = 全景滚轮待处理增量.current;
      释放全景滚轮保持();
      if (Math.abs(pending) >= 0.01) {
        设置全景偏移值(全景偏移引用.current - pending);
        尝试重心化模式2窗口();
      }
      提交模式2自由位置();
    }, 180);
  }

  useLayoutEffect(() => {
    if (!全景模式) return;
    全景模式引用.current = true;
    全景模式启用中.current = false;
    同步全景位移样式(全景偏移引用.current);
    延后启用全景动画();
  }, [全景模式, resource?.resourceKey]);

  useLayoutEffect(() => {
    提交全景可见索引(安全索引);
    return () => {
      if (全景进度提交定时器.current !== null) window.clearTimeout(全景进度提交定时器.current);
      全景进度提交定时器.current = null;
    };
  }, [安全索引, 全景模式, resource?.resourceKey]);

  useEffect(() => () => {
    全景拖动采样保持.current?.();
    全景拖动采样保持.current = null;
    释放全景惯性保持();
    释放全景滚轮保持();
  }, []);

  useEffect(() => {
    页面图片并发上限.current = 图片加载线程数;
    推进页面图片加载队列();
  }, [图片加载线程数]);

  useEffect(() => {
    if (isActive) return;
    加载序号.current += 1;
    普通预加载代号.current += 1;
    进度跳转序号.current += 1;
    进度拖动指针Id.current = null;
    if (原生全景运动超时.current !== null) {
      window.clearTimeout(原生全景运动超时.current);
      原生全景运动超时.current = null;
    }
    原生全景运动中.current = false;
    全景窗口切换锚点.current = null;
    待确认全景同步序号.current = 0;
    设置全景拖动状态(false);
    释放全景惯性保持();
    释放全景滚轮保持();
    设置桌面进度拖动中(false);
    设置进度拖动比例(null);
    取消全景异步导航(true);
    取消模式2预热调度();
    取消页面图片加载调度();
    设置页面图片状态表({});
    设置页面尺寸表({});
    设置可显示页组(null);
    阅读器会话Id.current = 下一个阅读器会话Id++;
    void window.omicomic.setReaderSession(阅读器会话Id.current);
    延后启用全景动画();
  }, [isActive]);

  useLayoutEffect(() => {
    立即保存待保存进度();
    待保存进度.current = null;
    // React's development effect replay runs the unmount cleanup first.
    // Re-establish the session key before asynchronous initialization resumes.
    资源Key引用.current = resource?.resourceKey ?? null;
    阅读视图初始化序号.current += 1;
    阅读视图已加载资源Key引用.current = null;
    设置阅读视图已加载资源Key(null);
    void window.omicomic.setReaderSession(阅读器会话Id.current);
    加载序号.current += 1;
    const 起始索引 = 初始阅读状态.索引;
    const 是书签进入 = Boolean(输入资源?.openedFromBookmark || resource?.openedFromBookmark);
    书签入口保留状态.current = 是书签进入 && resource
      ? { resourceKey: resource.resourceKey, landingPageIndex: 起始索引, landingHalf: parseSplitIdentity(resource.requestedPageId).half, turned: false }
      : null;
    取消全景拖动操作(false);
    清理全景切换定时器();
    清理全景滚轮结束定时器();
    全景模式启用中.current = false;
    模式2动态预热状态.current = null;
    取消模式2预热调度();
    全景导航序号.current += 1;
    全景模式引用.current = 初始阅读状态.视图.panorama;
    全景保留原图索引.current.clear();
    全景退出保留直采索引.current.clear();
    设置全景模式(初始阅读状态.视图.panorama);
    普通预加载代号.current += 1;
    取消页面图片加载调度();
    // Apply the initial chrome before paint; initialization performs the
    // corresponding OS fullscreen request once and waits for its result.
    应用沉浸界面状态(初始阅读状态.视图.immersive);
    暂停全景动画();
    全景偏移引用.current = 0;
    PDF全景待对齐页顶.current = null;
    全景窗口中心索引引用.current = 起始索引;
    设置全景窗口中心索引(起始索引);
    设置全景可见索引(起始索引);
    设置当前索引(起始索引);
    设置页码输入(String(起始索引 + 1));
    设置页面图片状态表({});
    设置可显示页组(null);
    设置页组加载状态({ status: "idle", requestId: 加载序号.current, pageGroupKey: "" });
    设置页面尺寸表({});
    设置错误信息(null);
    设置书签错误(null);
    设置当前页已书签(false);
    设置阅读器设置(初始阅读状态.设置);
    设置拆分宽页(初始阅读状态.视图.splitWidePages === true);
    设置拆页位置({[起始索引]:splitPart(初始阅读状态.视图.splitPageHalf,初始阅读状态.视图.pageDirection==='right-to-left')});
    设置桌面阅读设置打开(false);
    设置章节侧栏打开(false);
    设置双页配对起点(初始阅读状态.配对起点);
    设置阅读流向(初始阅读状态.视图.flow);
    设置缩放模式(初始阅读状态.视图.fitMode);
    设置顶部栏可见(!初始阅读状态.视图.immersive);
    设置底部栏可见(!初始阅读状态.视图.immersive);
    延后启用全景动画();
  }, [initialPageIndex, resource]);

  useEffect(() => {
    if (!isActive || !resource) return;
    const 初始化资源Key = resource.resourceKey;
    const 本次初始化序号 = ++阅读视图初始化序号.current;
    let 已取消 = false;

    const snapshot = resource.readerInit;
    const initialization = flushReaderAutoRead().then(async savedSettings => snapshot ? [
      { ok: true as const, data: { settings: savedSettings ?? snapshot.settings, readingProgress: { [初始化资源Key]: snapshot.progress } } },
      { ok: true as const, data: snapshot.progress },
    ] as const : Promise.all([
      window.omicomic.getAppData().catch(() => null),
      window.omicomic.getReadingProgress(初始化资源Key).catch(() => null),
    ]));
    void initialization
      .then(async ([应用数据结果, 阅读进度结果]) => {
        if (
          已取消
          || 阅读视图初始化序号.current !== 本次初始化序号
          || 资源Key引用.current !== 初始化资源Key
        ) return;

        if (!应用数据结果?.ok) {
          设置错误信息(
            应用数据结果 && !应用数据结果.ok
              ? 应用数据结果.error.message
              : "阅读设置读取失败，请返回资源库后重试。",
          );
          return;
        }
        const 应用设置 = 应用数据结果.data.settings;
        const 已保存进度 = (
          阅读进度结果?.ok ? 阅读进度结果.data : null
        ) ?? 应用数据结果.data.readingProgress[初始化资源Key] ?? null;
        const { 视图: 阅读视图, 设置: 新阅读器设置, 索引: 恢复索引, 配对起点 } = 创建初始阅读状态(resource, initialPageIndex, 应用设置, 已保存进度);
        const 是书签进入 = Boolean(输入资源?.openedFromBookmark || resource.openedFromBookmark);
        书签入口保留状态.current = 是书签进入
          ? { resourceKey: 初始化资源Key, landingPageIndex: 恢复索引, landingHalf: parseSplitIdentity(输入资源?.requestedPageId ?? resource.requestedPageId).half, turned: false }
          : null;
        设置拆分宽页(阅读视图.splitWidePages === true);
        设置拆页位置({[恢复索引]:splitPart(阅读视图.splitPageHalf,阅读视图.pageDirection==='right-to-left')});
        设置页面排序(normalizePageSort(阅读视图.pageSort));
        设置画面调整(手机布局 ? { ...normalizeAdjustments(应用设置.mobileImageAdjustments), enabled: true } : normalizeAdjustments(应用设置.readerImageAdjustments));
        设置自动阅读设置(normalizeAutoRead(阅读视图.autoRead));
        设置双页配对起点(配对起点);
        // Keep the saved page until dimensions decide whether it can pair.
        // Pre-normalizing here could discard the last page on a narrower window.
        设置阅读器设置(新阅读器设置);
        设置缩放模式(阅读视图.fitMode);
        设置预览资源(null);
        设置阅读流向(阅读视图.flow);
        设置当前索引(恢复索引);
        设置页码输入(String(恢复索引 + 1));
        全景偏移引用.current = 0;
        PDF全景待对齐页顶.current = resource.sourceType === "pdf" && 阅读视图.panorama && 阅读视图.flow === "vertical"
          ? 恢复索引
          : null;
        全景窗口中心索引引用.current = 恢复索引;
        设置全景窗口中心索引(恢复索引);
        设置全景可见索引(恢复索引);
        全景模式引用.current = 阅读视图.panorama;
        全景模式启用中.current = false;
        设置全景模式(阅读视图.panorama);
        安排刷新阅读区可用尺寸();

        if (isAndroid() && !阅读视图.immersive) {
          void 同步沉浸全屏(false, false);
        } else {
          await 同步沉浸全屏(阅读视图.immersive, false);
        }
        if (
          已取消
          || 阅读视图初始化序号.current !== 本次初始化序号
          || 资源Key引用.current !== 初始化资源Key
        ) return;
        阅读视图已加载资源Key引用.current = 初始化资源Key;
        设置阅读视图已加载资源Key(初始化资源Key);
      })
      .catch(() => undefined);

    return () => {
      已取消 = true;
    };
  }, [isActive, resource?.resourceKey, initialPageIndex]);

  useEffect(() => {
    if (
      !resource
      || !recordProgress
      || 阅读视图已加载资源Key !== resource.resourceKey
      || 阅读视图已加载资源Key引用.current !== resource.resourceKey
    ) return;
    const 进度 = 创建当前阅读进度();
    if (!进度) return;
    待保存进度.current = 进度;

    if (保存进度定时器.current !== null) {
      window.clearTimeout(保存进度定时器.current);
    }
    保存进度定时器.current = window.setTimeout(() => {
      保存进度定时器.current = null;
      const 待写入 = 待保存进度.current;
      if (待写入 && 允许进度记录.current) void 写入阅读进度(待写入);
    }, 600);
  }, [
    recordProgress,
    resource,
    安全索引,
    当前页面,
    阅读视图已加载资源Key,
    显示阅读索引,
    显示进度索引,
    拆分宽页,
    显示拆分半边,
    当前页组包含尾页,
    双页配对起点,
    页面排序,
    手机阅读进度调整,
    自动阅读设置,
    缩放模式,
    阅读器设置.readerPageMode,
    阅读器设置.doublePageDirection,
    阅读流向,
    全景模式,
    沉浸模式,
  ]);

  useEffect(() => () => {
    立即保存待保存进度(false);
    取消待处理进度拖动帧();
    全景导航序号.current += 1;
    加载序号.current += 1;
    阅读视图初始化序号.current += 1;
    阅读视图已加载资源Key引用.current = null;
    全景动画恢复序号.current += 1;
    进度跳转序号.current += 1;
    资源Key引用.current = null;
    全景模式引用.current = false;
    全景模式启用中.current = false;
    清理顶部栏隐藏定时器();
    清理底部栏隐藏定时器();
    清理全景切换定时器();
    清理全景滚轮结束定时器();
    释放全景滚轮保持();
    取消模式2预热调度();
    取消页面图片加载调度();
    取消全景拖动动画帧();
    取消全景惯性动画帧();
    释放全景惯性保持();
    取消阅读区尺寸刷新动画帧();
    沉浸全屏同步序号.current += 1;
    void window.omicomic.setFullscreen(false);
  }, []);

  useEffect(() => {
    if (!沉浸模式) {
      设置顶部栏可见(true);
      设置底部栏可见(true);
      清理顶部栏隐藏定时器();
      清理底部栏隐藏定时器();
      if (桌面自动隐藏) { 安排顶部栏隐藏(); 安排底部栏隐藏(); }
      return;
    }

    设置顶部栏可见(false);
    设置底部栏可见(页面预览打开);
    清理顶部栏隐藏定时器();
    清理底部栏隐藏定时器();
    return () => {
      清理顶部栏隐藏定时器();
      清理底部栏隐藏定时器();
    };
  }, [
    沉浸模式,
    阅读器设置.immersiveAutoHideDelay,
    桌面自动隐藏,
  ]);

  useEffect(() => {
    if (!桌面自动隐藏 || !isActive) return;
    const down = (event:PointerEvent) => {
      if (!(event.target as Element)?.closest('.reader-layout')) return;
      桌面按住指针.current.add(event.pointerId);清理顶部栏隐藏定时器();清理底部栏隐藏定时器();
    };
    const up = (event:PointerEvent) => {
      if (!桌面按住指针.current.delete(event.pointerId)) return;
      安排顶部栏隐藏();安排底部栏隐藏();
    };
    document.addEventListener('pointerdown',down,true);document.addEventListener('pointerup',up,true);document.addEventListener('pointercancel',up,true);
    return () => {document.removeEventListener('pointerdown',down,true);document.removeEventListener('pointerup',up,true);document.removeEventListener('pointercancel',up,true);桌面按住指针.current.clear();清理顶部栏隐藏定时器();清理底部栏隐藏定时器();};
  },[桌面自动隐藏,isActive,进度拖动比例,页码输入聚焦,页面预览打开]);

  const 上次预览打开 = useRef(false);
  useEffect(() => {
    if (上次预览打开.current && !页面预览打开 && !手机布局) 安排底部栏隐藏();
    上次预览打开.current = 页面预览打开;
  }, [页面预览打开, 手机布局]);

  useEffect(() => {
    resetWheelPageTurnState(滚轮翻页状态.current);
  }, [resource?.resourceKey, 全景模式, isActive]);

  useEffect(() => { 设置跨本提示(null); }, [resource?.resourceKey, 当前页组Key, 全景模式, 从右到左阅读]);

  useEffect(() => {
    if (!全景模式) {
      取消全景拖动操作(false);
      取消全景拖动动画帧();
      取消全景惯性动画帧();
      释放全景惯性保持();
      清理全景切换定时器();
      清理全景滚轮结束定时器();
      释放全景滚轮保持();
      全景偏移引用.current = 0;
      全景保留原图索引.current.clear();
      PDF全景待对齐页顶.current = null;
    }
  }, [全景模式]);
  useEffect(() => {
    if (模式2 || 全景退出保留直采索引.current.size === 0) return;
    const stillVisible = [...当前页组索引, ...显示页组索引].some(idx => 全景退出保留直采索引.current.has(idx));
    if (!stillVisible) 全景退出保留直采索引.current.clear();
  }, [模式2, 当前页组Key, 显示页组索引]);

  useEffect(() => {
    if (!全景模式) return;
    const 取消未完成手势 = () => {
      取消全景异步导航(true);
      提交模式2自由位置();
      延后启用全景动画();
    };
    const 处理可见性变化 = () => {
      if (document.visibilityState !== "visible") 取消未完成手势();
    };
    window.addEventListener("blur", 取消未完成手势);
    document.addEventListener("visibilitychange", 处理可见性变化);
    return () => {
      window.removeEventListener("blur", 取消未完成手势);
      document.removeEventListener("visibilitychange", 处理可见性变化);
    };
  }, [全景模式, 阅读流向, resource?.resourceKey, resource?.total]);

  useEffect(() => {
    设置页码输入(String(安全索引 + 1));
  }, [安全索引]);


  const 进度拖动活跃 = isAndroid() && 进度拖动比例 !== null;
  useEffect(() => {
    if (!resource || resource.total <= 0) {
      设置当前页已书签(false);
      return;
    }
    if (进度拖动活跃) return;

    let 已取消 = false;
    void window.omicomic.isPageBookmarked(resource.resourceKey, 显示阅读索引, 显示阅读页面 ? splitIdentity(pageIdentity(显示阅读页面),显示拆分半边) : undefined)
      .then((结果) => {
        if (已取消) return;
        if (结果.ok) {
          设置当前页已书签(结果.data);
        } else {
          设置当前页已书签(false);
          设置书签错误(结果.error.message);
        }
      })
      .catch(() => {
        if (!已取消) {
          设置当前页已书签(false);
          设置书签错误("书签状态读取失败。");
        }
      });

    return () => {
      已取消 = true;
    };
  }, [resource, 显示阅读索引, 显示拆分半边, 进度拖动活跃]);

  useLayoutEffect(() => {
    if (!isActive || !阅读区域.current) return;

    const 区域元素 = 阅读区域.current;
    const 更新可用区域 = () => {
      if (!isAndroid()) {
        取消阅读区尺寸刷新动画帧();
        刷新阅读区可用尺寸();
        return;
      }
      安排刷新阅读区可用尺寸();
    };

    const 尺寸观察器 = new ResizeObserver(更新可用区域);
    尺寸观察器.observe(区域元素);
    刷新阅读区可用尺寸();

    return () => {
      取消阅读区尺寸刷新动画帧();
      尺寸观察器.disconnect();
    };
  }, [isActive]);

  useLayoutEffect(() => {
    if (进度拖动活跃) return;
    const 区域 = 阅读区域.current;
    if (!区域) return;
    区域.scrollLeft = 0;
    区域.scrollTop = 0;
    安排刷新阅读区可用尺寸();
  }, [全景模式, 阅读流向, 缩放模式, 当前页组Key, 进度拖动活跃]);

  useEffect(() => {
    // Panorama owns its visible-page requests. Running the ordinary spread
    // loader too can prepare a hidden partner and replay obsolete completions.
    if (模式2) return;
    // The progress label and filmstrip follow every drag sample. Only a settled
    // position or the release may claim foreground IPC and decode capacity.
    if (暂缓正文加载) { 清除过期排队图片(); return; }
    if (!isActive || !resource || 阅读视图初始化中 || 当前页组页面.length === 0) {
      设置页面图片状态表({});
      设置可显示页组(null);
      const 空请求序号 = ++加载序号.current;
      设置页组加载状态({ status: "idle", requestId: 空请求序号, pageGroupKey: "" });
      return;
    }

    const 本次序号 = ++加载序号.current;
    const 页面列表 = 当前页组页面;
    let 已结束 = false;
    const 已取消 = () => 已结束 || 本次序号 !== 加载序号.current;
    const 提前读取 = 预览前台.current?.group === 当前页组Key ? 预览前台.current : null;
    if (提前读取) {
      提前读取.cancelled = 已取消;
      预览前台.current = null;
    }
    设置错误信息(null);
    const 需要加载页面 = 页面列表.filter((页面) => {
      const 状态 = 页面图片状态引用.current[页面.index];
      return !状态 || (!状态.url && !状态.error);
    });
    标记页面加载开始(需要加载页面);
    设置页面图片状态表((原表) => {
      const 新表 = { ...原表 };
      for (const 页面 of 页面列表) {
        const 原状态 = 新表[页面.index];
        if (!原状态 || (!原状态.url && !原状态.error)) {
          新表[页面.index] = { url: "", error: null, loading: true };
        }
      }
      return 新表;
    });

    if (需要加载页面.length === 0) {
      设置页组加载状态({
        status: "ready",
        requestId: 本次序号,
        pageGroupKey: 当前页组Key,
      });
      return;
    }

    设置页组加载状态({
      status: "loading",
      requestId: 本次序号,
      pageGroupKey: 当前页组Key,
    });

    const 超时定时器 = window.setTimeout(() => {
      if (已结束 || 本次序号 !== 加载序号.current) return;
      已结束 = true;
      标记页面加载结束(需要加载页面);
      for (const 页面 of 需要加载页面) 页面图片运行任务.current.get(页面.index)?.controller.abort();
      清除过期排队图片();
      设置页面图片状态表((原表) => {
        const 新表 = { ...原表 };
        for (const 页面 of 需要加载页面) {
          const 原状态 = 新表[页面.index];
          if (!原状态 || 原状态.loading) {
            新表[页面.index] = {
              url: 原状态?.url ?? "",
              error: "当前页加载超时，请重试或翻页后返回。",
              loading: false,
            };
          }
        }
        return 新表;
      });
      设置页组加载状态({
        status: "error",
        requestId: 本次序号,
        pageGroupKey: 当前页组Key,
        message: "当前页加载超时，请重试或翻页后返回。",
      });
    }, 页组加载超时毫秒);

    const 加载结果: 页面图片任务结果[] = [];
    void 并发读取页面图片(
      需要加载页面,
      图片加载线程数,
      (结果) => {
        加载结果.push(结果);
        if (!已结束 && 本次序号 === 加载序号.current) 设置页面图片状态表(old => ({ ...old, [结果.pageIndex]: 结果.state }));
      },
      已取消,
      { 优先级: 0, 提前任务: 提前读取?.jobs },
    ).then(() => {
      if (已结束 || 本次序号 !== 加载序号.current) return;
      已结束 = true;
      标记页面加载结束(需要加载页面);
      window.clearTimeout(超时定时器);
      设置页面图片状态表((原表) => {
        const 新表 = { ...原表 };
        for (const 结果 of 加载结果) {
          新表[结果.pageIndex] = 结果.state;
        }
        return 新表;
      });
      设置页组加载状态({
        status: 加载结果.some((结果) => 结果.state.url) ? "ready" : "error",
        requestId: 本次序号,
        pageGroupKey: 当前页组Key,
        message: 加载结果.length > 0 && 加载结果.every((结果) => 结果.state.error)
          ? "当前页组加载失败，请重试或翻页后返回。"
          : undefined,
      });
    });

    return () => {
      已结束 = true;
      window.clearTimeout(超时定时器);
      重置取消的页面加载状态(需要加载页面);
    };
  }, [isActive, resource, 当前页组Key, 阅读视图初始化中, 模式2, 暂缓正文加载]);

  useEffect(() => {
    普通预加载代号.current += 1;
    if (
      !isActive
      || 暂停手机预读
      || !(后台预读已启用 || (原生图片核心 && 原生首翻紧邻预热))
      || !resource
      || 模式2
      || 阅读视图初始化中
      || 预加载页数 <= 0
      || 内存缓存上限字节 <= 0
    ) return;

    const 操作资源Key = resource.resourceKey;
    const 本次预加载代号 = 普通预加载代号.current;
    if (原生图片核心) {
      for (const index of 原生预读索引) {
        const 页面 = resource.pages[index],状态 = 页面图片状态引用.current[index];
        if (!页面 || 状态?.url || 状态?.error || 状态?.prefetchFailed || 页面仍在活动加载(index) || (原生驱逐重装表.current.get(index) ?? 0) >= 2) continue;
        const 已取消 = () => 资源Key引用.current !== 操作资源Key || 全景模式引用.current || !原生预读窗口.current.has(index);
        void 读取页面图片状态任务(页面,1,已取消).then(结果 => {
          if (已取消()) return;
          if (结果.state.url) {
            原生预读重试表.current.delete(index);
            设置页面图片状态表(原表 => 原表[index]?.url || 原表[index]?.error ? 原表 : ({...原表,[index]:结果.state}));
            return;
          }
          if (!结果.state.error) {
            const count = 原生预读重试表.current.get(index) ?? 0;
            if (count < 2) {
              原生预读重试表.current.set(index, count + 1);
              if (原生预读重试定时.current === null) {
                原生预读重试定时.current = window.setTimeout(() => {
                  原生预读重试定时.current = null;
                  设置原生预读补齐序号(v => v + 1);
                }, 80);
              }
              return;
            }
          }
          // A speculative failure must allow thumbnail fallback without making
          // the next foreground request permanently inherit a prefetch error.
          const state = {...结果.state,error:null,prefetchFailed:true};
          设置页面图片状态表(原表 => 原表[index]?.url || 原表[index]?.error ? 原表 : ({...原表,[index]:state}));
        });
      }
      清除过期排队图片();
      return;
    }
    if (!isAndroid() || 手机文档成组预读) {
      if (手机文档成组预读 && !目标页组已准备) return;
      for (const index of 桌面预读索引) {
        const 页面 = resource.pages[index], state = 页面图片状态引用.current[index];
        const key = JSON.stringify([操作资源Key, index]);
        if (!页面 || state?.url || state?.prefetchFailed || 桌面预读任务.current.has(key)) continue;
        const cancelled = () => 资源Key引用.current !== 操作资源Key || 全景模式引用.current || !桌面预读窗口.current.has(index);
        const job = 读取页面图片状态任务(页面,1,cancelled).then(result => {
          if (cancelled()) return;
          const next = result.state.url ? result.state : {...result.state,error:null,prefetchFailed:true};
          设置页面图片状态表(previous => previous[index]?.url || previous[index]?.error ? previous : ({...previous,[index]:next}));
        }).finally(() => { if (桌面预读任务.current.get(key) === job) 桌面预读任务.current.delete(key); });
        桌面预读任务.current.set(key,job);
      }
      清除过期排队图片();
      return;
    }
    const 索引列表: number[] = [];
    const 页组起点 = 当前页组索引.length > 0 ? Math.min(...当前页组索引) : 安全索引;
    const 页组终点 = 当前页组索引.length > 0 ? Math.max(...当前页组索引) : 安全索引;
    for (let 距离 = 1; 距离 <= 预加载页数; 距离 += 1) {
      const 后页 = 页组终点 + 距离;
      const 前页 = 页组起点 - 距离;
      if (后页 < resource.total) 索引列表.push(后页);
      if (前页 >= 0) 索引列表.push(前页);
    }
    const 待预加载页面 = 索引列表
      .filter((索引) => !当前页组索引.includes(索引))
      .map((索引) => resource.pages[索引])
      .filter((页面): 页面 is 阅读页面项 => Boolean(页面))
      .filter((页面) => {
        if (页面仍在活动加载(页面.index)) return false;
        const 状态 = 模式2预热结果缓冲.current.get(页面.index) ?? 页面图片状态引用.current[页面.index];
        return !状态 || (!状态.url && !状态.error);
      });
    if (待预加载页面.length === 0) return;

    const 已取消 = () => (
      !isActive
      || 资源Key引用.current !== 操作资源Key
      || 普通预加载代号.current !== 本次预加载代号
      || 全景模式引用.current
    );
    void 并发读取页面图片(
      待预加载页面,
      图片加载线程数,
      (结果) => {
        if (已取消()) return;
        设置页面图片状态表((原表) => ({
          ...原表,
          [结果.pageIndex]: 结果.state,
        }));
      },
      已取消,
      { 优先级: 1 },
    );

    return () => {
      if (普通预加载代号.current === 本次预加载代号) {
        普通预加载代号.current += 1;
      }
    };
  }, [
    isActive,
    后台预读已启用,
    原生首翻紧邻预热,
    resource,
    模式2,
    安全索引,
    当前页组Key,
    预加载页数,
    图片加载线程数,
    内存缓存上限字节,
    阅读视图初始化中,
    原生图片核心,
    原生窗口Key,
    原生预读补齐序号,
    暂停手机预读,
    目标页组已准备,
    桌面窗口Key,
    手机文档成组预读,
  ]);

  useEffect(() => {
    if (!isActive || !resource || !模式2 || 阅读视图初始化中 || !后台预读已启用 || 全景切换中.current || 全景导航目标索引.current !== null) return;
    预热模式2窗口(安全索引, { 立即: true });
  }, [isActive, resource, 模式2, 安全索引, 当前页组Key, 模式2预热窗口半径, 模式2图片加载线程数, 阅读视图初始化中, 后台预读已启用, 暂停手机预读]);

  useLayoutEffect(() => {
    if (!isActive || !resource || !模式2 || 阅读视图初始化中) {
      模式2前台窗口.current.clear();
      模式2前台任务.current.clear();
      清除过期排队图片();
      return;
    }
    if (暂缓全景拖条正文) return;
    const 操作资源Key = resource.resourceKey;
    const 索引 = 模式2可见页面索引;
    模式2前台窗口.current = new Set(Array.from({ length: 模式2窗口终点 - 模式2窗口起点 + 1 }, (_, i) => 模式2窗口起点 + i));
    // Visible content has its own foreground lane. It never waits for a stale
    // panorama prefetch batch or for the drag/inertia gesture to finish.
    for (const i of 索引) {
      const 缓冲 = 模式2预热结果缓冲.current.get(i);
      if (缓冲?.url) {
        模式2预热结果缓冲.current.delete(i);
        设置页面图片状态表(原表 => ({ ...原表, [i]: 缓冲 }));
        continue;
      }
      const 状态 = 页面图片状态引用.current[i];
      if (状态?.url || 状态?.error || 模式2前台任务.current.has(i)) continue;
      const 页面 = resource.pages[i];
      if (!页面) continue;
      const 已取消 = () => 资源Key引用.current !== 操作资源Key || !全景模式引用.current || !模式2前台窗口.current.has(i);
      const job = 读取页面图片状态任务(页面, 0, 已取消)
        .then(结果 => {
          if (已取消() || (!结果.state.url && !结果.state.error)) return;
          设置页面图片状态表(原表 => ({ ...原表, [i]: 结果.state }));
        }).finally(() => { if (模式2前台任务.current.get(i) === job) 模式2前台任务.current.delete(i); });
      模式2前台任务.current.set(i, job);
    }
    清除过期排队图片();
  }, [isActive, resource, 模式2, 阅读视图初始化中, 模式2可见页面Key, 全景可见索引, 全景窗口中心索引, 模式2窗口起点, 模式2窗口终点, 暂缓全景拖条正文]);

  function 刷新待处理原生驱逐(): void {
    const pending = 待处理原生驱逐Urls.current;
    if (pending.size === 0) return;
    const urls = new Set(pending);
    pending.clear();
    const removed = Object.entries(页面图片状态引用.current)
      .filter(([, state]) => state.native && urls.has(state.url))
      .map(([key]) => Number(key));
    if (removed.length === 0) return;
    设置页面图片状态表(old => {
      const next = { ...old };
      let changed = false;
      for (const [key, state] of Object.entries(old)) {
        if (state.native && urls.has(state.url)) {
          delete next[Number(key)];
          changed = true;
        }
      }
      return changed ? next : old;
    });
    let refillPanorama = false;
    for (const index of removed) {
      原生预读重试表.current.delete(index);
      if (全景模式引用.current && 模式2预读窗口.current.has(index)) refillPanorama = true;
    }
    if (refillPanorama && !全景拖动.current.active && !原生全景运动中.current && !全景切换中.current && 全景导航目标索引.current === null) {
      预热模式2窗口(计算模式2偏移最近索引(), { 立即: true });
    }
  }

  useEffect(() => {
    if (!isActive || !原生全景核心) return;
    const onEvict = (event:Event) => {
      const data=(event as CustomEvent<{session:number;urls:string[]}>).detail;
      if(data.session!==阅读器会话Id.current)return;
      const urls=new Set(data.urls);
      for(const [index,state] of 模式2预热结果缓冲.current)if(urls.has(state.url))模式2预热结果缓冲.current.delete(index);
      if (全景模式引用.current && 原生全景运动中.current) {
        const visibleHasEvicted = 模式2可见页面索引引用.current.some(idx => {
          const url = 页面图片状态引用.current[idx]?.url;
          return Boolean(url && urls.has(url));
        });
        if (!visibleHasEvicted) {
          for (const url of urls) 待处理原生驱逐Urls.current.add(url);
          return;
        }
      }
      const removed=Object.entries(页面图片状态引用.current)
        .filter(([,state])=>state.native&&urls.has(state.url))
        .map(([key])=>Number(key));
      设置页面图片状态表(old=>{
        const next={...old};
        let changed=false;
        for(const [key,state] of Object.entries(old)){
          if(state.native && urls.has(state.url)){delete next[Number(key)];changed=true;}
        }
        return changed?next:old;
      });
      if(removed.length){
        let refillNormal=false, refillPanorama=false;
        for(const index of removed){
          原生预读重试表.current.delete(index);
          if(!全景模式引用.current && 原生预读窗口.current.has(index) && !当前页组索引引用.current.includes(index)){
            const count = 原生驱逐重装表.current.get(index) ?? 0;
            if(count < 2){
              原生驱逐重装表.current.set(index, count + 1);
              if(count === 0) refillNormal = true;
            }
          }else if(全景模式引用.current && 模式2预读窗口.current.has(index) && !全景拖动.current.active && !原生全景运动中.current && !全景切换中.current && 全景导航目标索引.current === null){
            refillPanorama = true;
          }
        }
        if(refillNormal)设置原生预读补齐序号(v => v + 1);
        if(refillPanorama)预热模式2窗口(计算模式2偏移最近索引(), { 立即: true });
      }
    };
    window.addEventListener('omi-native-reader-evict',onEvict);
    return ()=>window.removeEventListener('omi-native-reader-evict',onEvict);
  },[isActive,原生全景核心]);

  useEffect(() => {
    if (!isActive || !resource) return;

    const 必留索引 = 计算缓存必留索引集合();
    const center = 模式2 ? 计算模式2偏移最近索引() : 安全索引;
    const evict = 原生淘汰顺序(center,模式2 ? 模式2动态预热状态.current?.direction || 原生前进方向 : 原生前进方向);
    设置页面图片状态表((原表) => {
      let 总字节 = 0;
      const 过期空项: string[] = [];
      const 可移除项: Array<{ 索引: number; 字节: number; 距离: number }> = [];

      for (const [索引文本, 状态] of Object.entries(原表)) {
        const 索引 = Number(索引文本);
        if (!状态.url) {
          if (!必留索引.has(索引) && !页面图片读取任务.current.has(索引)
            && (!状态.error || Math.abs(索引 - 安全索引) > 40)) 过期空项.push(索引文本);
          continue;
        }
        if (!Number.isFinite(索引)) continue;
        const 字节 = 估算页面图片缓存字节(状态);
        总字节 += 字节;
        if (必留索引.has(索引)) continue;
        可移除项.push({ 索引, 字节, 距离: Math.abs(索引 - center) });
      }

      if (总字节 <= 原生缓存预算 && 过期空项.length === 0) return 原表;
      const 新表 = { ...原表 };
      for (const 索引 of 过期空项) delete 新表[Number(索引)];
      let 已变更 = 过期空项.length > 0;
      可移除项.sort((左侧, 右侧) => 原生全景核心 ? evict(左侧.索引,右侧.索引)
        : 右侧.距离 - 左侧.距离 || 右侧.索引 - 左侧.索引);

      for (const 项 of 可移除项) {
        if (总字节 <= 原生缓存预算) break;
        delete 新表[项.索引];
        总字节 -= 项.字节;
        已变更 = true;
      }

      return 已变更 ? 新表 : 原表;
    });
  }, [isActive, resource, 页面图片状态表, 可显示页组, 安全索引, 当前页组Key, 模式2, 模式2窗口起点, 模式2窗口终点, 原生缓存预算, 原生窗口Key]);

  useLayoutEffect(() => {
    if (!resource || 当前页组页面.length === 0 || !目标页组已准备 || !桌面画面已解码 || !桌面显示已准备) return;
    // First entry and page turns share the same finished-surface barrier.
    设置可显示页组({
      indices: 当前页组索引,
      visualIndices: 视觉页组索引,
      pages: 当前页组页面,
    });
    设置页组加载状态((原状态) => ({
      status: "ready",
      requestId: 原状态.requestId,
      pageGroupKey: 当前页组Key,
    }));
  }, [resource, 当前页组Key, 目标页组已准备, 桌面画面已解码, 桌面显示已准备]);

  const 原生首屏就绪=手机布局&&hasAndroidRenderer()&&当前页组索引.length>0&&当前页组索引.every(index=>页面图片状态表[index]?.native);
  useEffect(() => {
    // Reveal only after the initial visible pages have their final pixels.
    if (!onReady || 文档加载中 || (!文档错误 && !错误信息 && (阅读视图初始化中 || !首屏图片已准备))) return;
    if (原生图片核心 || 原生首屏就绪) {
      // The native commitScene barrier checks the actual composed current page.
      let cancelled = false;
      queueMicrotask(() => { if (!cancelled) onReady(); });
      return () => { cancelled = true; };
    }
    let frame=0;
    // Layout and the decoded image get a paint opportunity before App reveals
    // this same reader surface over the still-visible library.
    frame=requestAnimationFrame(()=>{frame=requestAnimationFrame(()=>onReady());});
    return()=>cancelAnimationFrame(frame);
  }, [手机布局,原生图片核心,原生首屏就绪,onReady,阅读视图初始化中,文档加载中,首屏图片已准备,文档错误,错误信息]);

  useEffect(() => {
    const syncShortcuts = (event: Event) => {
      const next = (event as CustomEvent<DesktopShortcutOverrides | undefined>).detail;
      设置阅读器设置((previous) => ({ ...previous, desktopShortcuts: next ?? {} }));
    };
    const syncMarquee = (event: Event) => {
      const next = (event as CustomEvent<boolean | undefined>).detail;
      设置阅读器设置((previous) => ({ ...previous, mobileTitleMarquee: next === true }));
    };
    window.addEventListener("omi-desktop-shortcuts-changed", syncShortcuts);
    window.addEventListener("omi-mobile-title-marquee-changed", syncMarquee);
    return () => {
      window.removeEventListener("omi-desktop-shortcuts-changed", syncShortcuts);
      window.removeEventListener("omi-mobile-title-marquee-changed", syncMarquee);
    };
  }, []);

  快捷键处理器引用.current = (事件: KeyboardEvent): void => {
    if (!isActive || 阅读视图初始化中) return;
    const shortcuts = resolveDesktopShortcuts(阅读器设置.desktopShortcuts);
    const isMac = document.documentElement.dataset.platform === "darwin";

    if (!interactive || document.querySelector('[data-shortcut-recording="true"]')) return;
    const 目标元素 = 事件.target instanceof Element ? 事件.target : null;
    if (事件.defaultPrevented || (事件.key !== "Escape" && 目标元素?.closest('[role="combobox"], [role="listbox"]'))) return;
    if (
      目标元素
      && 目标元素.closest('input, textarea, select, [contenteditable="true"], [role="slider"], [role="spinbutton"]')
      && 事件.key !== "Escape"
    ) {
      return;
    }

    if (事件.key === "Escape") {
      事件.preventDefault();
      if (沉浸模式) {
        设置沉浸全屏(false);
        return;
      }
      返回资源库();
      return;
    }
    if (!手机布局 && matchesShortcut(事件, shortcuts.readerBackToLibrary, isMac)) {
      事件.preventDefault();
      返回资源库();
      return;
    }
    if (!resource || resource.total === 0) return;

    if (!手机布局) {
      if (matchesShortcut(事件, shortcuts.readerToggleImmersive, isMac)) {
        事件.preventDefault();
        设置沉浸全屏(!沉浸模式);
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerPrevBook, isMac)) {
        事件.preventDefault();
        if (!事件.repeat) void 切换相邻资源("previous");
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerNextBook, isMac)) {
        事件.preventDefault();
        if (!事件.repeat) void 切换相邻资源("next");
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerFirstPage, isMac)) {
        事件.preventDefault();
        跳到首页();
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerLastPage, isMac)) {
        事件.preventDefault();
        跳到尾页();
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerPrevPage, isMac)) {
        事件.preventDefault();
        上一页();
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerNextPage, isMac)) {
        事件.preventDefault();
        下一页();
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerToggleBookmark, isMac)) {
        事件.preventDefault();
        if (!书签处理中 && 显示阅读页面) void 切换当前页书签();
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerToggleOutline, isMac)) {
        事件.preventDefault();
        if (resource.total) 设置章节侧栏打开((value) => !value);
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerToggleFlow, isMac)) {
        事件.preventDefault();
        切换阅读流向();
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerTogglePageMode, isMac)) {
        事件.preventDefault();
        if (!全景竖向强制单页) 切换单双页模式();
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerToggleDirection, isMac)) {
        事件.preventDefault();
        切换双页阅读方向();
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerTogglePanorama, isMac)) {
        事件.preventDefault();
        void 切换全景模式();
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerToggleSplitWide, isMac)) {
        事件.preventDefault();
        if (支持拆页 && !全景模式 && 有效页模式 === "single") {
          设置拆分宽页((value) => !value);
          设置拆页位置({ [安全索引引用.current]: 0 });
          设置跨本提示(null);
          自由缩放.reset();
        }
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerToggleAutoRead, isMac)) {
        事件.preventDefault();
        取消全景异步导航(true);
        自动阅读.toggle();
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerZoomIn, isMac)) {
        事件.preventDefault();
        自由缩放.setScale(Math.min(6, Math.round(自由缩放.scale * 1.25 * 100) / 100));
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerZoomOut, isMac)) {
        事件.preventDefault();
        自由缩放.setScale(Math.max(0.25, Math.round((自由缩放.scale / 1.25) * 100) / 100));
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerZoomReset, isMac)) {
        事件.preventDefault();
        自由缩放.reset();
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerRotateLeft, isMac)) {
        事件.preventDefault();
        if (!旋转禁用) 选择旋转角度(有效旋转角度 - 90);
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerRotateRight, isMac)) {
        事件.preventDefault();
        if (!旋转禁用) 选择旋转角度(有效旋转角度 + 90);
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerRotateReset, isMac)) {
        事件.preventDefault();
        if (!旋转禁用) 设置旋转角度(0);
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerFitWindow, isMac)) {
        事件.preventDefault();
        if (!全景模式) 选择缩放模式("fit-window");
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerFitWidth, isMac)) {
        事件.preventDefault();
        if (!全景模式) 选择缩放模式("fit-width");
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerFitHeight, isMac)) {
        事件.preventDefault();
        if (!全景模式) 选择缩放模式("fit-height");
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerFitOriginal, isMac)) {
        事件.preventDefault();
        if (!全景模式) 选择缩放模式("original");
        return;
      }
      if (matchesShortcut(事件, shortcuts.readerToggleSettings, isMac)) {
        事件.preventDefault();
        设置桌面阅读设置打开((value) => !value);
        return;
      }
    } else if (事件.key.toLocaleLowerCase() === "f") {
      事件.preventDefault();
      设置沉浸全屏(!沉浸模式);
      return;
    } else if (!事件.altKey && !事件.ctrlKey && !事件.metaKey && 事件.key === "ArrowUp") {
      事件.preventDefault();
      if (!事件.repeat) void 切换相邻资源("previous");
      return;
    } else if (!事件.altKey && !事件.ctrlKey && !事件.metaKey && 事件.key === "ArrowDown") {
      事件.preventDefault();
      if (!事件.repeat) void 切换相邻资源("next");
      return;
    } else if (事件.key === "Home") {
      事件.preventDefault();
      跳到首页();
      return;
    } else if (事件.key === "End") {
      事件.preventDefault();
      跳到尾页();
      return;
    }

    if (事件.key === "ArrowLeft") {
      事件.preventDefault();
      if (从右到左阅读) 下一页();
      else 上一页();
    } else if (事件.key === "ArrowRight") {
      事件.preventDefault();
      if (从右到左阅读) 上一页();
      else 下一页();
    } else if (事件.key === "Backspace" || 事件.key === "PageUp") {
      事件.preventDefault();
      上一页();
    } else if (事件.key === " " || 事件.key === "PageDown") {
      事件.preventDefault();
      下一页();
    }
  };

  useEffect(() => {
    if (!isActive || 阅读视图初始化中) return;
    const listener = (事件: KeyboardEvent) => 快捷键处理器引用.current(事件);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [isActive, 阅读视图初始化中]);

  function 上一页(): void {
    if (阅读视图初始化中) return;
    if (全景模式) {
      设置跨本提示(null);
      if (自由缩放.active) 自由缩放.setScale(1);
      全景滚屏到相邻页(-1);
      return;
    }
    const 基准索引 = 限制索引(安全索引引用.current, 总页数);
    const 基准页组 = 计算页组索引(基准索引, 总页数, 有效阅读器设置, 页面是跨页横图);
    const 基准拆页部分 = 当前拆页部分引用.current;
    const 基准拆页半边 = 页面拆分半边(基准索引, 基准拆页部分);
    const 基准包含首页 = 基准页组.includes(0) && (!基准拆页半边 || 基准拆页部分 === 0);
    if (基准包含首页) { 设置跨本提示("previous"); return; }
    设置跨本提示(null);
    if (自由缩放.active) 自由缩放.setScale(1);
    if (拆页模式) {
      const target = adjacentSplitPosition(基准索引, 基准拆页部分, -1, 总页数, 页面需要拆分(基准索引));
      if (target) void 跳转到页面索引(target.index, undefined, false, target.part);
      return;
    }
    跳转到页面索引(计算上一页组主索引(基准索引, 总页数, 有效阅读器设置, 是跨页横图));
  }

  function 下一页(): void {
    if (阅读视图初始化中) return;
    if (全景模式) {
      设置跨本提示(null);
      if (自由缩放.active) 自由缩放.setScale(1);
      全景滚屏到相邻页(1);
      return;
    }
    const 基准索引 = 限制索引(安全索引引用.current, 总页数);
    const 基准页组 = 计算页组索引(基准索引, 总页数, 有效阅读器设置, 页面是跨页横图);
    const 基准拆页部分 = 当前拆页部分引用.current;
    const 基准拆页半边 = 页面拆分半边(基准索引, 基准拆页部分);
    const 基准包含尾页 = 总页数 > 0 && 基准页组.includes(总页数 - 1)
      && (!拆页模式 || Boolean(获取已知页面原始尺寸(基准索引)) || Boolean(页面图片状态引用.current[基准索引]?.error))
      && (!基准拆页半边 || 基准拆页部分 === 1);
    if (基准包含尾页) { 设置跨本提示("next"); return; }
    设置跨本提示(null);
    if (自由缩放.active) 自由缩放.setScale(1);
    if (拆页模式) {
      const target = adjacentSplitPosition(基准索引, 基准拆页部分, 1, 总页数, 页面需要拆分(基准索引));
      if (target) void 跳转到页面索引(target.index, undefined, false, target.part);
      return;
    }
    跳转到页面索引(计算下一页组主索引(基准索引, 总页数, 有效阅读器设置, 是跨页横图));
  }

  function 跳到首页(): void {
    void 跳转到页面索引(0, undefined, true);
  }

  function 跳到尾页(): void {
    跳转到页面索引(Math.max(0, 总页数 - 1),undefined,false,拆页模式?1:0);
  }

  async function 切换相邻资源(方向: "previous" | "next"): Promise<void> {
    const motion = mobileNavigationEpoch();
    const 目标资源 = directionToTarget(方向);
    if (!目标资源 || !openContext || 相邻资源切换中.current) return;

    相邻资源切换中.current = true;
    try {
      立即保存待保存进度();
      设置错误信息(null);
      const 写入 = 保存全局调整();
      if (写入) await 写入;
      const 结果 = await window.omicomic.getResourcePages({
        path: 目标资源.path,
        type: 目标资源.type,
      });
      if (!结果.ok) {
        设置错误信息(结果.error.message);
        return;
      }

      const 新上下文: 阅读打开上下文 = {
        ...openContext,
        currentKey: 目标资源.key,
      };
      const 进度结果 = await window.omicomic.getReadingProgress(结果.data.resourceKey);
      const 进度 = 进度结果.ok ? 进度结果.data : null;
      const 文档页面 = 结果.data.sourceType === "pdf" || (结果.data.sourceType === "epub" || 结果.data.sourceType==="mobi");
      const 目标页码 = openContext.source === "bookmarks"
        ? 文档页面 ? 目标资源.pageIndex ?? 0 : resolvePageIndex(结果.data.pages, 目标资源.pageId, 目标资源.pageName, 目标资源.pageIndex ?? 0)
        : 进度?.currentPageIndex ?? 0;
      const 起始页 = Math.min(Math.max(目标页码, 0), 文档页面 ? Number.MAX_SAFE_INTEGER : Math.max(0, 结果.data.total - 1));
      if (openContext.source === "bookmarks") {
        结果.data.requestedPageId = 目标资源.pageId;
        结果.data.openedFromBookmark = true;
      }
      if (手机布局) onSwitchResource(结果.data, 起始页, 新上下文, motion);
      else onSwitchResource(结果.data, 起始页, 新上下文);
    } finally {
      相邻资源切换中.current = false;
    }
  }

  function directionToTarget(方向: "previous" | "next") {
    return 方向 === "previous" ? 上一本资源 : 下一本资源;
  }

  function 应用页码输入(): void {
    if (阅读视图初始化中) return;
    if (!resource || resource.total === 0) {
      设置页码输入("0");
      return;
    }

    const 输入文本 = 页码输入.trim();
    const 输入页码 = Number.parseInt(输入文本, 10);
    if (!输入文本 || !Number.isFinite(输入页码)) {
      设置页码输入(String(安全索引 + 1));
      return;
    }

    const 修正页码 = Math.min(Math.max(输入页码, 1), resource.total);
    const 目标索引 = 限制索引(修正页码 - 1, resource.total);
    if (目标索引 === 显示进度索引 && (!拆页模式 || 当前拆页部分 === 0)) return;
    void 跳转到页面索引(目标索引, undefined, true);
    设置页码输入(String(目标索引 + 1));
  }

  async function 切换当前页书签(): Promise<void> {
    if (!resource || !显示阅读页面 || resource.total <= 0) return;
    设置书签处理中(true);
    设置书签错误(null);

    const 结果 = await window.omicomic.toggleBookmark({
      resourceKey: resource.resourceKey,
      sourcePath: resource.sourcePath,
      sourceType: resource.sourceType,
      title: resource.title,
      pageIndex: 显示阅读索引,
      pageId: splitIdentity(pageIdentity(显示阅读页面),显示拆分半边),
      totalPages: resource.total,
      pageName: 显示阅读页面.name,
      archiveInnerPath: 显示阅读页面.archiveInnerPath,
    });

    设置书签处理中(false);
    if (!结果.ok) {
      设置书签错误(结果.error.message);
      return;
    }

    设置当前页已书签(结果.data.bookmarked);
    onBookmarksChanged();
  }

  function 写入页面原始尺寸(页面索引: number, width: number, height: number): void {
    if (width <= 0 || height <= 0) return;

    const 尺寸Key = 获取页面尺寸Key(页面索引);
    设置页面尺寸表((原表) => {
      const 原尺寸 = 原表[尺寸Key];
      if (原尺寸?.width === width && 原尺寸.height === height) return 原表;
      return {
        ...原表,
        [尺寸Key]: { width, height },
      };
    });
  }

  function 记录页面原始尺寸(页面索引: number, 图片元素: HTMLImageElement): void {
    // PDF bitmaps are rendered at higher density than their logical page size.
    if (文档源) return;
    const 已知尺寸 = 页面尺寸表引用.current[获取页面尺寸Key(页面索引)];
    if (
      已知尺寸?.width === 图片元素.naturalWidth
      && 已知尺寸.height === 图片元素.naturalHeight
    ) {
      return;
    }
    写入页面原始尺寸(页面索引, 图片元素.naturalWidth, 图片元素.naturalHeight);
  }

  function 更新阅读器设置(局部设置: Partial<AppSettings>): void {
    if (阅读视图初始化中) return;
    if (
      全景模式引用.current
      && (
        局部设置.readerPageMode !== undefined
        || 局部设置.doublePageFirstSingle !== undefined
        || 局部设置.doublePageDirection !== undefined
        || 局部设置.smartDetectSpreadPage !== undefined
      )
    ) {
      取消全景异步导航(true);
      提交模式2自由位置();
    }
    const 新配对起点 = 局部设置.readerPageMode === "double" ? 安全索引 : 双页配对起点;
    if (局部设置.readerPageMode === "double") 设置双页配对起点(新配对起点);
    const 新设置 = { ...阅读器设置, ...局部设置 };
    设置阅读器设置(新设置);
    if (局部设置.readerPageMode || 局部设置.smartDetectSpreadPage !== undefined) {
      设置当前索引(安全索引);
    }
  }

  function 切换单双页模式(): void {
    if (全景竖向强制单页) return;
    更新阅读器设置({
      readerPageMode: 阅读器设置.readerPageMode === "single" ? "double" : "single",
    });
  }

  function 切换双页阅读方向(): void {
    更新阅读器设置({
      doublePageDirection: 阅读器设置.doublePageDirection === "left-to-right"
        ? "right-to-left"
        : "left-to-right",
    });
  }

  const 自动阅读 = useAutoRead({
    keepPlayingOnInteraction: 手机布局,
    active: isActive && interactive && !阅读视图初始化中,
    modeKey: `${resource?.resourceKey}:${阅读流向}:${全景模式}:${有效页模式}:${从右到左阅读}:${缩放模式}:${页面排序}:${拆页模式}`,
    pageKey: `${当前页组Key}:${当前拆分半边 ?? ''}`,
    ready: 全景模式 ? Boolean(页面图片状态表[显示阅读索引]?.url && !页面图片状态表[显示阅读索引]?.loading) : 目标页组已准备,
    failed: Boolean(文档错误 || 错误信息 || 当前页组索引.some(index => 页面图片状态表[index]?.error)),
    continuous: 全景模式, atEnd: 当前页组包含尾页, settings: 自动阅读设置,
    advance: 下一页,
    displayReady: () => (全景模式 ? [显示阅读索引] : 当前页组索引).every(index => {
      const frame = 阅读区域.current?.querySelector(`[data-reader-page-index="${index}"]`);
      const image = frame?.querySelector<HTMLImageElement>('.reader-effects-original img');
      return Boolean(frame && !frame.querySelector('[data-display-sampling="pending"]') && (!image || image.complete && image.naturalWidth > 0) && !frame.querySelector('[data-processing="pending"]'));
    }),
    scroll: pixels => {
      if (!resource || !模式2) return 'end';
      const next = 限制模式2偏移(全景偏移引用.current - pixels);
      if (Math.abs(next - 全景偏移引用.current) < .01) return 'end';
      const geometry = 模式2页面几何引用.current;
      const center = (geometry.页面中心[安全索引引用.current] ?? 0) - next;
      const half = (垂直阅读 ? 模式2可用高度 : 模式2可用宽度) / 2;
      // Only enter a viewport whose intersecting pages are ready. Preloading
      // still runs through the existing bounded reader queue and cache.
      let ready = true;
      for (let index = Math.max(0, 显示阅读索引 - 1); index < resource.total; index++) {
        if (geometry.页面前缀长度[index] >= center + half) break;
        if (geometry.页面前缀长度[index + 1] <= center - half) continue;
        const state = 页面图片状态引用.current[index];
        if (state?.error) return 'end';
        const image = 阅读区域.current?.querySelector<HTMLImageElement>(`[data-reader-page-index="${index}"] .reader-effects-original img`);
        if (!state?.url || state.loading || image && (!image.complete || !image.naturalWidth)) {
          ready = false;
          if (!state?.loading) void 确保页面图片就绪(index);
        }
      }
      if (!ready) return 'loading';
      暂停全景动画(); 设置全景偏移值(next); 尝试重心化模式2窗口();
      安排模式2运动预热(-自动阅读设置.scrollPixelsPerSecond / 1000, 0, -pixels);
      return 'moved';
    },
  });
  useEffect(() => {
    if (!自动阅读.running && 全景模式 && !阅读视图初始化中) 提交模式2自由位置();
  }, [自动阅读.running]);

  function 渲染拆页按钮() {
    const disabled=阅读视图初始化中||!支持拆页||全景模式||有效页模式!=='single';
    return <button className={`reader-split-toggle ${拆分宽页?'is-active':''}`} aria-label={t('跨页拆分')} aria-pressed={拆分宽页} disabled={disabled} onClick={()=>{
      设置拆分宽页(value=>!value);设置拆页位置({[安全索引]:0});设置跨本提示(null);自由缩放.reset();
    }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4H4v16h5M15 4h5v16h-5"/><path d="M12 3v18" strokeDasharray="2 3"/></svg><span>{t('跨页拆分')}</span>{!手机布局&&<span className="reader-split-state">{t(拆分宽页?'开':'关')}</span>}</button>;
  }
  function 渲染沉浸按钮() {
    return <button className={沉浸模式?'is-active':''} onClick={()=>设置沉浸全屏(!沉浸模式)} disabled={阅读视图初始化中} aria-pressed={沉浸模式}>{t('沉浸')}</button>;
  }
  useEffect(()=>{
    阅读面板打开.current=桌面阅读设置打开||章节侧栏打开||工具面板打开;
    if(桌面阅读设置打开||章节侧栏打开){自动阅读.pause();清理顶部栏隐藏定时器();设置顶部栏可见(true);}
    else 安排顶部栏隐藏();
  },[桌面阅读设置打开,章节侧栏打开]);

  async function 跳转到目录项(index: number, entry?: ReaderOutlineEntry) {
    const resourceKey = resource?.resourceKey;
    if (entry && 'chapter' in entry.target && 文档源) {
      try { index = await 文档源.resolveOutlinePage(entry.target); }
      catch { return; }
    }
    if (resourceKey && 资源Key引用.current === resourceKey) await 跳转到页面索引(index, 0, true);
  }

  function 渲染书签按钮(附加类名: string) {
    return (
      <div className={`reader-bookmark-slot ${附加类名}`}>
        <button
          type="button"
          className={`reader-bookmark-button ${当前页已书签 ? "is-active" : ""}`}
          disabled={!resource || !当前页面 || 书签处理中}
          aria-pressed={当前页已书签}
          aria-label={当前页已书签 ? tr`取消当前${t(阅读单位)}书签` : tr`添加当前${t(阅读单位)}书签`}
          title={当前页已书签 ? tr`取消当前${t(阅读单位)}书签` : tr`添加当前${t(阅读单位)}书签`}
          onClick={() => void 切换当前页书签()}
        >
          <svg className="reader-bookmark-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6.5 4.5h11v15l-5.5-3.6-5.5 3.6z" />
          </svg>
        </button>
        {书签错误 && <em className="reader-bookmark-error" title={t(书签错误 ?? '')}>{t(书签错误 ?? '')}</em>}
      </div>
    );
  }

  function 音量翻页(direction: 1 | -1) {
    if (direction === 1) 下一页();
    else 上一页();
  }
  useReaderVolumeKeys(Boolean(isActive && interactive && 阅读器设置.readerVolumeKeys && !阅读视图初始化中 && !手机阅读设置打开 && !章节侧栏打开), Boolean(阅读器设置.readerVolumeKeysReversed), () => 音量翻页(-1), () => 音量翻页(1));

  function 翻页保存失败(error: unknown) {
    设置进度保存错误(error instanceof Error ? error.message : "设置保存失败，请稍后重试。");
  }
  function 提交自动阅读设置() {
    void flushReaderAutoRead().catch(翻页保存失败);
  }
  useEffect(() => 提交自动阅读设置, []);
  const 翻页设置 = {
    panoramaPageStep: 全景翻页步长,
    onPanoramaPageStep(value: number) {
      const readerVolumePanoramaPages = normalizePanoramaPageStep(value);
      设置阅读器设置(previous => ({ ...previous, readerVolumePanoramaPages }));
      void window.omicomic.updateSettings({ readerVolumePanoramaPages }).then(result => {
        if (!result.ok) 设置进度保存错误(result.error.message);
      }).catch(翻页保存失败);
    },
    autoRead: 自动阅读设置,
    onAutoRead(next: AutoReadOptions) {
      设置自动阅读设置(next);
      设置阅读器设置(previous => ({ ...previous, readerAutoRead: next }));
      void saveReaderAutoRead(next).catch(翻页保存失败);
    },
    onFlushAutoRead: 提交自动阅读设置,
  };

  async function 保存音量键设置(patch: Pick<Partial<AppSettings>, 'readerVolumeKeys' | 'readerVolumeKeysReversed' | 'mobileReaderPreviews' | 'mobileHidePreviewOnRailClick' | 'mobilePreviewWidth' | 'mobilePanoramaTapPaging' | 'mobileReaderDoubleTapZoom'>) {
    const result = await window.omicomic.updateSettings(patch);
    if (result.ok) 设置阅读器设置(previous => ({ ...previous, ...patch }));
    else 设置进度保存错误(result.error.message);
  }

  return (
    <section
      className={`reader-layout ${手机布局 ? `is-mobile-reader ${手机工具栏可见 ? "is-mobile-chrome-visible" : ""}` : ""} ${沉浸模式 ? "is-immersive" : 桌面自动隐藏 ? "is-auto-hide" : ""} ${
        !手机布局 && 可隐藏工具栏 && !顶部栏可见 ? "is-top-ui-hidden" : ""
      } ${!手机布局 && 可隐藏工具栏 && !底部栏可见 ? "is-bottom-ui-hidden" : ""} ${
        全景模式 ? "is-panorama" : ""
      } ${isNativeMobile() || 全景模式 ? 'is-edge-to-edge' : ''} is-flow-${阅读流向}`}
      aria-labelledby="reader-title"
      aria-busy={!文档错误 && 阅读视图初始化中}
      style={!resource?.readerInit && 阅读视图初始化中 && !错误信息 && !文档错误 ? { visibility: "hidden" } : undefined}
    >
      <GammaFilter id={伽马滤镜Id} gamma={画面调整.gamma} />
      {!手机布局 && isActive && (桌面阅读设置打开 || (章节侧栏打开 && resource)) && createPortal(
        <div className="reader-sidebar-dismiss-layer" aria-hidden="true" />, document.body,
      )}
      {!手机布局 && <ReaderDisplaySidebar {...翻页设置} {...旋转设置} open={桌面阅读设置打开&&isActive} onClose={()=>设置桌面阅读设置打开(false)} fitMode={全景模式?垂直阅读?'fit-width':'fit-height':缩放模式} onFit={选择缩放模式} fitDisabled={阅读视图初始化中||全景模式} adjustments={画面调整} onAdjustments={调整画面} epub={电子书模式} splitControl={渲染拆页按钮()}/>}
      {章节侧栏打开 && isActive && resource && <ReaderOutlineSidebar key={resource.resourceKey} mobile={手机布局}
        resource={resource} source={文档源} currentPage={安全索引} onClose={() => 设置章节侧栏打开(false)} onJump={(index, entry) => void 跳转到目录项(index, entry)} />}
      {进度保存错误 && <div className="document-save-error" role="alert">{t(进度保存错误 ?? '')}<button aria-label={t("关闭进度提示")} onClick={() => 设置进度保存错误(null)}>×</button></div>}
      {可隐藏工具栏 && !手机布局 && (
        <>
          <div
            className="reader-hot-zone reader-hot-zone-top"
            onMouseEnter={显示顶部栏}
            onMouseMove={显示顶部栏}
            aria-hidden="true"
          />
          <div
            className="reader-hot-zone reader-hot-zone-bottom"
            onMouseEnter={显示底部栏}
            onMouseMove={显示底部栏}
            aria-hidden="true"
          />
        </>
      )}
      <header
        className="reader-toolbar"
        onMouseEnter={显示顶部栏}
        onMouseMove={显示顶部栏}
        onMouseLeave={安排顶部栏隐藏}
      >
        <div className="reader-toolbar-leading">
          {!手机布局 && <button className="reader-back" onClick={返回资源库}>
            <ArrowIcon direction="left" />
            <span>{t("返回")}</span>
          </button>}
          <button className="reader-bookmark-button reader-outline-toggle" type="button" data-reader-outline
            aria-label={t('章节')} title={t('章节')} aria-haspopup="dialog" aria-expanded={章节侧栏打开}
            disabled={阅读视图初始化中 || !resource?.total} onClick={() => 设置章节侧栏打开(value => !value)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
          {渲染书签按钮("is-toolbar-bookmark")}
        </div>
        {手机布局 && <><MarqueeTitle text={resource?.title ?? ""} enabled={Boolean(阅读器设置.mobileTitleMarquee && 手机工具栏可见)} className="mobile-reader-title" /><button className="mobile-reader-more" aria-label={t("阅读设置")} aria-haspopup="dialog" onClick={() => { 设置手机阅读设置打开(true); }}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/></svg></button></>}
        <ReaderControlsSurface mobile={手机布局} open={手机阅读设置打开} subpanelOpen={手机布局 && 工具面板打开} onClose={() => 设置手机阅读设置打开(false)}>
        <div className="reader-actions" aria-label={t("阅读器控制")}>
          <div className="reader-reading-actions" aria-label={t("阅读模式与方向")}>
            <button
              className={`reader-flow-toggle is-${阅读流向}`}
              onClick={切换阅读流向}
              disabled={阅读视图初始化中}
              title={垂直阅读 ? t("当前纵向阅读，点击切换横向阅读") : t("当前横向阅读，点击切换纵向阅读")}
              aria-label={垂直阅读 ? t("当前纵向阅读，点击切换横向阅读") : t("当前横向阅读，点击切换纵向阅读")}
              aria-pressed={垂直阅读}
            >
              <svg
                className="reader-flow-icon"
                aria-hidden="true"
                viewBox="0 0 20 20"
                focusable="false"
              >
                <path d="M3 5.5c4.6 1.55 9.4 1.55 14 0v9c-4.6-1.55-9.4-1.55-14 0v-9Z" />
              </svg>
              {手机布局 && <span className="mobile-mode-label">{垂直阅读 ? t("纵向") : t("横向")}</span>}
            </button>
            <button
              className="reader-page-count-toggle is-active"
              onClick={切换单双页模式}
              disabled={阅读视图初始化中 || 全景竖向强制单页}
              title={全景竖向强制单页
                ? t("全景纵向阅读固定为单页，退出后恢复原单双页设置")
                : 有效阅读器设置.readerPageMode === "double"
                  ? t("当前双页，点击切换单页")
                  : t("当前单页，点击切换双页")}
              aria-label={全景竖向强制单页
                ? t("全景纵向阅读固定为单页，退出后恢复原单双页设置")
                : 有效阅读器设置.readerPageMode === "double"
                  ? t("当前双页，点击切换单页")
                  : t("当前单页，点击切换双页")}
              aria-pressed={有效阅读器设置.readerPageMode === "double"}
            >
              {手机布局 ? 有效阅读器设置.readerPageMode === "double" ? t("双页") : t("单页") : 页模式按钮文本}
            </button>
            <button
              className={`reader-direction-toggle ${
                阅读器设置.doublePageDirection === "left-to-right" ? "is-ltr" : "is-rtl"
              }`}
              onClick={切换双页阅读方向}
              disabled={阅读视图初始化中}
              title={阅读器设置.doublePageDirection === "left-to-right"
                ? t("当前从左到右阅读，点击切换为从右到左")
                : t("当前从右到左阅读，点击切换为从左到右")}
              aria-label={阅读器设置.doublePageDirection === "left-to-right"
                ? t("当前从左到右阅读，点击切换为从右到左")
                : t("当前从右到左阅读，点击切换为从左到右")}
              aria-pressed={阅读器设置.doublePageDirection === "right-to-left"}
            >
              <svg
                className="reader-direction-icon"
                aria-hidden="true"
                viewBox="0 0 24 24"
                focusable="false"
              >
                <path
                  className="direction-stroke direction-left"
                  d="M14 7H6m0 0 4-4M6 7l4 4"
                />
                <path
                  className="direction-stroke direction-right"
                  d="M10 17h8m0 0-4-4M18 17l-4 4"
                />
              </svg>
              {手机布局 && <span className="mobile-mode-label">{从右到左阅读 ? t("从右到左") : t("从左到右")}</span>}
            </button>
          </div>
          <div className="reader-zoom-actions" aria-label={t("缩放模式")}>
            <button
              className={`reader-panorama-toggle ${全景模式 ? "is-active" : ""}`}
              onClick={切换全景模式}
              disabled={阅读视图初始化中}
              title={全景模式 ? t("关闭全景连环画") : t("开启全景连环画")}
              aria-label={全景模式 ? t("关闭全景连环画") : t("开启全景连环画")}
              aria-pressed={全景模式}
            >
              <svg
                className="reader-panorama-icon"
                aria-hidden="true"
                viewBox="0 0 24 24"
                focusable="false"
              >
                <rect x="5" y="6" width="14" height="12" rx="1.5" />
                <path d="m8 15 3.2-3 2.4 2.2 1.6-1.6 2.8 2.4" />
                <path d="M8.4 9.2h.1" />
              </svg>
              {手机布局 && <span className="mobile-mode-label">{t("连续")}</span>}
            </button>
            {手机布局 ? <GlassSelect<阅读器缩放模式>
              className="reader-fit-select"
              value={全景模式 ? 垂直阅读 ? "fit-width" : "fit-height" : 缩放模式}
              options={uiOptions([
                { value: "fit-window", label: "适应窗口" },
                { value: "fit-width", label: "适应宽度" },
                { value: "fit-height", label: "适应高度" },
                { value: "original", label: "原始尺寸" },
              ])}
              ariaLabel={t("缩放方式")}
              title={全景模式 ? tr`全景${t(垂直阅读 ? "纵向自动适应宽度" : "横向自动适应高度")}` : t("普通阅读缩放方式")}
              disabled={阅读视图初始化中 || 全景模式}
              onChange={选择缩放模式}
            /> : <>{渲染沉浸按钮()}<button className={`reader-more-toggle ${桌面阅读设置打开?'is-active':''}`} data-reader-more aria-label={t('阅读设置')} title={t('阅读设置')} aria-haspopup="dialog" aria-expanded={桌面阅读设置打开} disabled={阅读视图初始化中} onClick={()=>设置桌面阅读设置打开(value=>!value)}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg></button></>}
            {手机布局 && 渲染拆页按钮()}
          </div>
          <ReaderTools {...翻页设置} {...旋转设置} mobile={手机布局} hideAdjustments={!手机布局} trailing={手机布局?渲染沉浸按钮():undefined} zoom={自由缩放.scale} onZoom={自由缩放.setScale} onResetZoom={自由缩放.reset} disabled={阅读视图初始化中} epub={(resource?.sourceType === 'epub' || resource?.sourceType==='mobi')} adjustments={画面调整} onAdjustments={调整画面} running={自动阅读.running}
            onPlay={() => {
              取消全景异步导航(true);
              if (手机布局) { 设置手机阅读设置打开(false); 设置手机工具栏可见(false); }
              自动阅读.toggle();
            }}
            onPanel={open => { 设置工具面板打开(open); 阅读面板打开.current = open||桌面阅读设置打开||章节侧栏打开; if (open) { if(!手机布局)自动阅读.pause(); 清理顶部栏隐藏定时器(); 设置顶部栏可见(true); } else 安排顶部栏隐藏(); }} />
          {手机布局 && <div className="mobile-volume-settings">
            {isAndroid() && <>
              <label className="settings-toggle"><input type="checkbox" checked={阅读器设置.mobileReaderDoubleTapZoom !== false} onChange={event => void 保存音量键设置({mobileReaderDoubleTapZoom:event.target.checked})}/><span>{t("双击放大画面")}</span></label>
              <label className="settings-toggle"><input type="checkbox" checked={Boolean(阅读器设置.readerVolumeKeys)} onChange={event => void 保存音量键设置({ readerVolumeKeys: event.target.checked })}/><span>{t("音量键翻页")}</span></label>
              <label className="settings-toggle"><input type="checkbox" checked={Boolean(阅读器设置.readerVolumeKeysReversed)} disabled={!阅读器设置.readerVolumeKeys} onChange={event => void 保存音量键设置({ readerVolumeKeysReversed: event.target.checked })}/><span>{t("反转音量键翻页方向")}</span></label>
              <label className="settings-toggle"><input type="checkbox" checked={Boolean(阅读器设置.mobilePanoramaTapPaging)} onChange={event=>void 保存音量键设置({mobilePanoramaTapPaging:event.target.checked})}/><span>{t('全景点击翻页')}</span></label>
            </>}
            <label className="settings-toggle"><input type="checkbox" checked={阅读器设置.mobileReaderPreviews !== false} onChange={event => { void 保存音量键设置({mobileReaderPreviews:event.target.checked}); if(!event.target.checked) 设置预览资源(null); }}/><span>{t("拖动进度时显示页面预览")}</span></label>
            <label className="settings-toggle"><input type="checkbox" checked={Boolean(阅读器设置.mobileHidePreviewOnRailClick)} disabled={阅读器设置.mobileReaderPreviews === false} onChange={event => void 保存音量键设置({mobileHidePreviewOnRailClick:event.target.checked})}/><span>{t("点击进度条时不显示页面预览")}</span></label>
          </div>}
        </div>
        </ReaderControlsSurface>
      </header>
      <div
        id="reader-title"
        className="reader-filename-strip"
        title={文件名栏文本}
        onMouseEnter={显示顶部栏}
        onMouseMove={显示顶部栏}
        onMouseLeave={安排顶部栏隐藏}
      >
        {文件名栏文本}
      </div>

      <div
        ref={阅读区域}
        data-reader-scrubbing={模式2 && ((进度拖动指针Id.current !== null && 进度手势.current?.moved) || 预览条拖动中) || undefined}
        data-reader-scrub-target={模式2 && resource && (预览条拖动中 || 进度手势.current?.moved) && resource.pages[进度预览索引] ? 原生页面Key(resource.pages[进度预览索引]) : undefined}
        data-reader-zoom={自由缩放.scale}
        data-reader-rotation={!模式2 && Math.abs(有效旋转角度) > 0.001 ? 有效旋转角度 : undefined}
        data-mobile-swiping={手机滑页.offset ? 'true' : undefined}
        className={`reader-stage ${自由缩放.scale > 1 ? 'is-free-zoomed' : ''} ${!模式2 && Math.abs(有效旋转角度) > 0.001 ? 'is-rotated' : ''} zoom-stage-${全景模式 ? 垂直阅读 ? "fit-width" : "fit-height" : 缩放模式} is-flow-${阅读流向} ${
          模式2 ? "is-panorama" : ""
        } ${全景拖动中引用.current ? "is-panorama-dragging" : ""} ${
          全景动画启用引用.current ? "is-panorama-animated" : "is-panorama-static"
        }`}
        onPointerDown={(event) => { 安卓双击.down(event); 开始手机触控(event); if(自由缩放.down(event)){if(手机布局&&!模式2&&event.isPrimary)手机滑页.down(event);else 手机滑页.cancel();return;} if(手机滑页.down(event))手机触点.current=null; 开始全景拖动(event); }}
        onPointerMove={event => { 安卓双击.move(event); const start=手机触点.current;if(start&&start.id===event.pointerId&&Math.hypot(event.clientX-start.x,event.clientY-start.y)>=8)start.moved=true;if(自由缩放.move(event)){const overflow=自由缩放.pageOverflow();if(overflow!==null)手机滑页.move(event,overflow);else 手机滑页.cancel();手机触点.current=null;取消全景指针(event);return;} if(!模式2&&(自由缩放.active||自由缩放.hasOverflow()))return; if(手机滑页.move(event))return; 拖动全景(event); }}
        onPointerUp={(event) => { const swiped=手机滑页.up(event),zoomed=自由缩放.up(event,!swiped);if(swiped||zoomed){if(!swiped&&isNativeMobile()&&自由缩放.stoppedInertiaTap())结束手机触控(event,true);else 安卓双击.cancel();if(!swiped)手机滑页.cancel();手机触点.current=null;取消全景指针(event);return;} 结束全景指针(event); 结束手机触控(event); }}
        onPointerCancel={(event) => { 安卓双击.cancel(); 自由缩放.cancel(event); 手机滑页.cancel(event); 手机触点.current=null; 取消全景指针(event); }}
        onDoubleClick={event => { if(isNativeMobile()){event.preventDefault();return;} if(自由缩放.active&&自由缩放.canDoubleClick()&&isReaderCenter(event.clientX,event.clientY,event.currentTarget.getBoundingClientRect())){event.preventDefault();自由缩放.reset();} }}
        onLostPointerCapture={event => { if(event.target!==event.currentTarget||event.currentTarget.hasPointerCapture(event.pointerId))return;安卓双击.lostCapture(event);自由缩放.cancel(event); 手机滑页.cancel(event); 取消全景指针(event); }}
        onPointerLeave={(事件) => {
          if (事件.buttons === 0) 结束全景指针(事件);
        }}
        onWheel={(事件) => {
          if (primaryModifier(事件) || (!模式2 && 自由缩放.scale > 1.001)) return;
          if (!resource) return;
          if (模式2) {
            滚动全景(事件);
            return;
          }

          if (缩放模式 === "fit-width" || 缩放模式 === "original") {
            const 最大滚动距离 = 事件.currentTarget.scrollHeight - 事件.currentTarget.clientHeight;
            const 可以继续向下滚动 = 事件.deltaY > 0
              && 事件.currentTarget.scrollTop < 最大滚动距离 - 2;
            const 可以继续向上滚动 = 事件.deltaY < 0 && 事件.currentTarget.scrollTop > 2;
            if (可以继续向下滚动 || 可以继续向上滚动) {
              resetWheelPageTurnState(滚轮翻页状态.current);
              return;
            }
          }

          if (!阅读器设置.wheelPageTurn) return;

          const 翻页方向 = consumeWheelPageTurn(滚轮翻页状态.current, {
            deltaY: 事件.deltaY,
            deltaX: 事件.deltaX,
            deltaMode: 事件.deltaMode,
            viewportHeight: 事件.currentTarget.clientHeight,
            now: Date.now(),
          });
          if (翻页方向 === 0) return;
          事件.preventDefault();
          if (翻页方向 > 0) 下一页();
          else 上一页();
        }}
      >
        {resource && 跨本提示 === "previous" && 当前页组包含首页 && 上一本资源 && (
          <ReaderBookSwitch direction={全景模式 && 垂直阅读 ? 'up' : 从右到左阅读 ? 'right' : 'left'} opacity={图书切换按钮基础透明度} avoidControls={手机布局 && 手机工具栏可见}
            title={tr`上一本：${上一本资源.title}（↑）`} label={tr`上一本：${上一本资源.title}`}
            onActivate={() => void 切换相邻资源('previous')} />
        )}
        {resource && 跨本提示 === "next" && 当前页组包含尾页 && 下一本资源 && (
          <ReaderBookSwitch direction={全景模式 && 垂直阅读 ? 'down' : 从右到左阅读 ? 'left' : 'right'} opacity={图书切换按钮基础透明度} avoidControls={手机布局 && 手机工具栏可见}
            title={tr`下一本：${下一本资源.title}（↓）`} label={tr`下一本：${下一本资源.title}`}
            onActivate={() => void 切换相邻资源('next')} />
        )}
        {文档错误 ? (
          <div className="reader-error" role="alert"><span aria-hidden="true">!</span><h3>{t("文档打开失败")}</h3><p>{t(文档错误 ?? '')}</p></div>
        ) : 文档加载中 ? (
          手机布局 ? null : <div className="reader-placeholder" role="status"><h3>{t("正在打开文档…")}</h3></div>
        ) : !resource ? (
          <div className="reader-placeholder">
            <span aria-hidden="true">{t("阅")}</span>
            <h3>{t("尚未打开图片")}</h3>
            <p>{t("请从资源库双击图片或包含图片的文件夹。")}</p>
          </div>
        ) : (
          <>
            {错误信息 && 显示页组页面.length === 0 ? (
              <div className="reader-error" role="alert">
                <span aria-hidden="true">!</span>
                <h3>{t("无法显示当前页")}</h3>
                <p>{t(错误信息 ?? '')}</p>
              </div>
            ) : (
              <div
                ref={全景页面流}
                data-reader-entry-pending={桌面首屏准备中 || undefined}
                className={`reader-page-spread ${
                  模式2
                    ? `is-comic-strip is-${阅读流向}-strip is-panorama-strip`
                    : 当前显示跨页横图 ? "is-spread-single" : 显示页组页面.length === 1 ? "is-single-page" : "is-double-page"
                }`}
                style={{...页面流样式, ...(当前页组原生渲染 !== 原生图片核心 || 手机滑页.offset ? readerMotionStyle(自由缩放.x + (手机滑页.offset || 0), 自由缩放.y, 模式2 ? 1 : 自由缩放.scale, 模式2 ? (垂直阅读 ? 'vertical' : 'horizontal') : undefined, 当前页组原生渲染 || 模式2 ? 0 : 有效旋转角度) : 自由缩放.style)}}
              >
                {模式2显示页面.map((页面) => {
                  const 状态 = 页面图片状态引用.current[页面.index] ?? {
                    url: "",
                    error: null,
                    loading: !模式2 || 页面.index === 安全索引,
                  };
                  const 模式2位置类名 = !模式2
                    ? ""
                    : [
                        页面.index === 显示阅读索引
                          ? "is-current-page"
                          : 页面.index < 显示阅读索引
                            ? "is-before-current-page"
                            : "is-after-current-page",
                        Math.abs(页面.index - 显示阅读索引) === 1 ? "is-neighbor-page" : "",
                      ].filter(Boolean).join(" ");
                  const 裁切半边 = 状态.error ? undefined : 页面拆分半边(页面.index);
                  const 裁切样式 = 裁切半边 ? 计算页面图片样式(页面.index) : undefined;
                  const 桌面降噪直采 = !模式2 && !状态.animated && !状态.canvas && !状态.native
                    && (页面.type === 'archive-image' || 页面.type === 'folder-image')
                    && !/\.gif$/i.test(页面.name)
                    && 画面调整.enabled && (画面调整.denoise > 0 || 画面调整.sharpen > 0)
                    && 状态.url.startsWith('omicomic-image://page/')
                    && Boolean(状态.width && 状态.height)
                    && !preferDesktopViewportDisplay(状态.width, 状态.height);
                  const 直接采样 = !手机布局 && !状态.error && (
                    模式2
                      ? (canSampleJpeg(页面, 状态) || (!全景保留原图索引.current.has(页面.index) && canDirectSamplePanorama(页面, 状态)))
                      : (canSampleJpeg(页面, 状态) || canDirectSamplePanorama(页面, 状态) || 桌面降噪直采)
                  );
                  const 注册页面元素 = (element: HTMLElement | null) => {
                    if (element) 手机页面元素.current.set(页面.index, element);
                    else 手机页面元素.current.delete(页面.index);
                  };
                  return (
                    <figure
                      className={`reader-page-frame ${模式2位置类名}`}
                      data-reader-page-index={页面.index}
                      data-reader-half={裁切半边}
                      data-reader-viewport-target={!模式2 && 当前页组索引.includes(页面.index) && !显示页组索引.includes(页面.index) ? "true" : undefined}
                      data-native-work-key={原生图片核心||手机文档成组预读 ? 原生页面Key(页面) : undefined}
                      key={页面.index}
                      aria-hidden={!模式2 && !显示页组索引.includes(页面.index) ? true : undefined}
                      style={!模式2 && !显示页组索引.includes(页面.index) ? {
                        position: 'absolute', top: 0, left: 0, maxWidth: '100%', maxHeight: '100%', overflow: 'hidden',
                        alignItems: 'flex-start', justifyContent: 'flex-start', pointerEvents: 'none',
                        // A hidden iframe has parsed, but Chromium can defer
                        // rasterizing it until reveal. Paint an imperceptible
                        // layer above the retained page before the handoff.
                        ...(状态.html && !isAndroid() ? { opacity: .001, zIndex: 1 } : { visibility: 'hidden', opacity: 0 }),
                      } : {
                        ...计算模式2页面框架样式(页面.index),
                        ...(手机全景进入中 && 页面.index !== 显示阅读索引 ? { visibility: 'hidden' } : {}),
                      }}
                    >
                      <ReaderPageCrop half={裁切半边} width={parseFloat(String(裁切样式?.width??0))/2} height={parseFloat(String(裁切样式?.height??0))}>
                      {/* Animated sources must stay in an image element; bitmap processing keeps only one frame. */}
                      <ReaderImageEffects
                        panoramaPixels={全景分层 && 模式2 && !手机布局 && !裁切半边 && !状态.animated && !状态.canvas
                          ? {url:状态.url,decoded:页面解码完成[页面.index]===状态.url} : undefined}
                        viewportActive={isActive && (模式2 || 显示页组索引.includes(页面.index) || 当前页组索引.includes(页面.index))}
                        parallelDecode={!手机布局}
                        serialSampling={状态.serialSampling}
                        allowOffscreenMotion={模式2 && !手机布局}
                        deferSampling={桌面冷连翻暂缓采样 && 当前页组索引.includes(页面.index) && !显示页组索引.includes(页面.index) && 页面显示准备完成[页面.index] !== 状态.url && !上次已挂载预备索引.has(页面.index)}
                        deferOffscreenOriginal={false}
                        allowProgressiveOriginal={模式2 && !手机布局 && (页面解码完成[页面.index] === 状态.url || Boolean(状态.decodedImage?.complete && 状态.decodedImage.naturalWidth > 0))}
                        samplingRank={模式2 ? (() => {
                          const d = 页面.index - 全景实时可见索引.current;
                          const absD = Math.abs(d);
                          const dir = 模式2动态预热状态.current?.direction ?? 0;
                          if (!dir) return absD;
                          const signed = d * dir;
                          if (absD <= 模式2可见半径 + 1) return absD === 0 ? 0 : absD * 2 + (signed > 0 ? 0 : 1);
                          return signed >= 0 ? 20 + signed : 120 + absD;
                        })() : (当前页组索引.includes(页面.index) ? 0 : (桌面预备排序.get(页面.index) ?? 20))}
                        directUrl={直接采样 ? 状态.url : undefined}
                        rotated={!手机布局 && !模式2 && Math.abs(有效旋转角度) > 0.001}
                        requireOriginal={自由缩放.scale !== 1 && (显示页组索引.includes(页面.index) || 当前页组索引.includes(页面.index))}
                        placeholder={直接采样 && <span ref={注册页面元素} className="reader-image" data-direct-url={状态.url} role="img" aria-label={页面.name} style={计算页面图片样式(页面.index)} />}
                        onReadinessChange={ready => {
                          if (手机布局 || !状态.url) return;
                          if (模式2 && 已呈现资源Key引用.current === resource?.resourceKey && !全景入场聚拢.current) return;
                          const url = 状态.url;
                          设置页面显示准备完成(previous => {
                            if (ready ? previous[页面.index] === url : previous[页面.index] !== url) return previous;
                            const next = { ...previous };
                            if (ready) next[页面.index] = url;
                            else delete next[页面.index];
                            return next;
                          });
                        }}
                        nativeZoom={自由缩放.scale>1.001} samplingPriority={模式2 ? undefined : 当前页组索引.includes(页面.index)}
                        layoutKey={[模式2, 阅读流向, 缩放模式, 可用区域.width, 可用区域.height].join(":")}
                        alignmentKey={[模式2 ? 'panorama' : (当前页组索引.includes(页面.index) ? 当前页组Key : 显示页组索引.includes(页面.index) ? 显示页组索引.join('|') : (桌面预备页组.get(页面.index)?.join('|') ?? String(页面.index))), 阅读流向, 可用区域.width, 可用区域.height, 自由缩放.scale].join(":")}
                        settings={状态.native ? DEFAULT_ADJUSTMENTS : 画面调整} gammaId={伽马滤镜Id}
                        processable={!状态.animated && !状态.native && 页面.type !== 'epub-chapter' && !/\.gif$/i.test(页面.name) && Boolean(状态.url)}
                        sampleable={!状态.animated && !状态.canvas && !/\.gif$/i.test(页面.name)}
                        sourceWidth={状态.width} sourceHeight={状态.height} sourceBytes={状态.encodedBytes}
                        onRasterBytes={bytes=>更新显示缩放缓存(`${resource.resourceKey}:${页面.index}`,bytes)}
                        sourceKey={JSON.stringify([resource.resourceKey, pageIdentity(页面), 状态.url || 'loading', 状态.width ?? 0, 状态.height ?? 0, 裁切半边 ?? ''])}>
                      {状态.error ? (
                        <div className="reader-page-error" role="alert">
                          <span>{t("第 ")}{页面.index + 1} {阅读单位}{t("加载失败")}</span>
                          <em>{t(状态.error ?? '')}</em>
                          <button type="button" onClick={() => {
                            页面图片运行任务.current.get(页面.index)?.controller.abort();
                            设置页面图片状态表(old => ({ ...old, [页面.index]: { url: '', error: null, loading: false } }));
                            void 确保页面图片就绪(页面.index);
                          }}>{t('重试此页')}</button>
                        </div>
                      ) : 状态.canvas ? (
                        <ReaderCanvas canvas={状态.canvas} title={页面.name} style={计算页面图片样式(页面.index)} />
                      ) : 状态.html && 状态.width && 状态.height ? (
                        <ReaderChapter key={状态.url} html={状态.html} title={页面.name} width={状态.width} height={状态.height} style={计算页面图片样式(页面.index)} onPrepared={()=>{
                          if(页面图片状态引用.current[页面.index]?.url===状态.url)设置页面解码完成(old=>old[页面.index]===状态.url?old:({...old,[页面.index]:状态.url}));
                        }}/>
                      ) : 状态.native ? (
                        <span className="reader-image reader-native-image" data-native-image={状态.url} role="img" aria-label={页面.name} style={计算页面图片样式(页面.index)} />
                      ) : 状态.url ? (
                        <img
                          ref={注册页面元素}
                          className={`reader-image zoom-${全景模式 ? 垂直阅读 ? "fit-width" : "fit-height" : 缩放模式}`}
                          src={状态.url}
                          crossOrigin={状态.url.startsWith('omicomic-image:') ? 'anonymous' : undefined}
                          alt={页面.name}
                          style={计算页面图片样式(页面.index)}
                          draggable={false}
                          loading={
                            !isAndroid() || !模式2 || Math.abs(页面.index - 全景窗口中心索引) <= 2
                              ? "eager"
                              : "lazy"
                          }
                          fetchPriority={(!模式2 && 当前页组索引.includes(页面.index))
                            || Math.abs(页面.index - 显示阅读索引) <= (模式2 ? 模式2可见半径 : 0) ? "high" : "low"}
                          decoding="async"
                          onError={() => {
                            if (页面图片状态引用.current[页面.index]?.url !== 状态.url) return;
                            设置页面图片状态表((原表) => ({
                              ...原表,
                              [页面.index]: {
                                url: "",
                                error: "当前页可能已损坏或格式无法显示。",
                                loading: false,
                              },
                            }));
                          }}
                          onLoad={async (事件) => {
                            const img=事件.currentTarget,url=状态.url;
                            if (页面图片状态引用.current[页面.index]?.url !== url) return;
                            记录页面原始尺寸(页面.index,img);
                            try { await decodeReaderImage(img); } catch { if(!img.complete||!img.naturalWidth)return; }
                            if(!img.isConnected || 页面图片状态引用.current[页面.index]?.url!==url)return;
                            if(!手机布局){设置页面解码完成(old=>old[页面.index]===url?old:({...old,[页面.index]:url}));return;}
                            // Keep the old DOM/page until this exact image is decoded.
                            requestAnimationFrame(()=>requestAnimationFrame(()=>{
                              if(!img.isConnected || 页面图片状态引用.current[页面.index]?.url!==url)return;
                              设置页面解码完成(old=>old[页面.index]===url?old:({...Object.fromEntries(Object.entries(old).filter(([key])=>手机页面元素.current.has(Number(key)))),[页面.index]:url}));
                            }));
                          }}
                        />
                      ) : (
                        <div className="reader-page-loading">
                          {!手机布局 && <>{t("第 ")}{页面.index + 1} {阅读单位}{状态.loading ? t("加载中…") : t("等待加载…")}</>}
                        </div>
                      )}
                      </ReaderImageEffects>
                      </ReaderPageCrop>
                    </figure>
                  );
                })}
              </div>
            )}
            {[...手机滑页图组].map(([key,group])=><ReaderSwipePreview key={key} groupKey={key} active={group.active} gammaId={伽马滤镜Id} pages={group.pages} sizes={group.sizes} adjustments={画面调整} onPrepared={手机滑页.onPrepared} onBytes={更新显示缩放缓存} pan={group.active&&自由缩放.scale>1?手机邻页平移:undefined} style={{left:阅读区域.current?.scrollLeft??0,top:阅读区域.current?.scrollTop??0,width:可用区域.width,height:可用区域.height,visibility:group.active?'visible':'hidden',transform:`translate3d(${group.direction*(阅读区域.current?.clientWidth??可用区域.width)+(group.active?手机滑页.offset:0)}px,0,0)`}}/>)}
          </>
        )}
      </div>

      {翻页加载提示可见 && (
        <div className="reader-turn-loading-pill" role="status" aria-live="polite">
          <span className="reader-turn-loading-spinner" aria-hidden="true" />
          <span>{tr`正在加载第 ${电脑进度文本} ${t(阅读单位)}…`}</span>
        </div>
      )}

      {页面预览打开 && (手机布局 ? 手机工具栏可见 : 底部栏可见) && resource && <MobileReaderPreviews rtl={从右到左阅读} pages={resource.pages} current={进度预览索引} currentGroup={进度预览组} followingProgress={进度拖动比例!==null} width={手机布局 ? (阅读器设置.mobilePreviewWidth ?? DEFAULT_MOBILE_PREVIEW_WIDTH) : (阅读器设置.desktopPreviewWidth ?? DEFAULT_DESKTOP_PREVIEW_WIDTH)} documentSource={文档源}
        onMouseEnter={手机布局 ? undefined : 显示底部栏} onMouseLeave={手机布局 ? undefined : () => 安排底部栏隐藏()}
        nativeImage={页面图片状态表[进度预览索引]?.native ? 页面图片状态表[进度预览索引]?.url || null : undefined}
        nativeImages={手机布局 ? 页面图片状态表 : undefined} nativePages={原生图片核心&&!模式2?原生窗口索引:undefined} nativeRadius={!模式2 && 内存缓存上限字节 > 0 ? Math.min(2,预加载页数) : 0}
        onScrubbingChange={(!模式2 || isAndroid()) ? 设置预览条拖动中 : undefined} onPage={预览条跳页}/>}
      <footer
        className={`reader-footer ${手机布局 && 从右到左阅读 ? "is-rtl" : ""} ${阅读器设置.readerHideFooterControls ? "is-controls-hidden" : ""} ${
          沉浸模式 && 阅读器设置.readerHideImmersiveProgress ? "is-progress-hidden" : ""
        }`}
        onMouseEnter={显示底部栏}
        onMouseMove={显示底部栏}
        onMouseLeave={() => 安排底部栏隐藏()}
      >
        {手机布局 && <output className="mobile-reader-current">{手机进度文本.split('/')[0]}</output>}
        <ReaderProgressRail mobile={手机布局} hideLabel={页面预览打开} percent={显示进度百分比} current={进度预览索引+1} total={总页数}
          label={手机布局 ? 手机进度文本 : 电脑进度文本} rtl={从右到左阅读} dragging={进度拖动比例 !== null}
          onStart={开始进度条拖动} onMove={预览进度条拖动} onEnd={完成进度条拖动} onCancel={取消进度条拖动} onJump={index => void 跳转到页面索引(index)} />
        {手机布局 && <output className="mobile-reader-total">{总页数}</output>}
        {手机布局 && <button className="mobile-reader-play" data-reader-auto-play aria-label={自动阅读.running ? t("暂停自动阅读") : t("开始自动阅读")} aria-pressed={自动阅读.running} onClick={() => { 取消全景异步导航(true); 自动阅读.toggle(); }} disabled={阅读视图初始化中}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{自动阅读.running ? <path d="M7 5h3v14H7zM14 5h3v14h-3z"/> : <path d="m8 5 11 7-11 7Z"/>}</svg>
        </button>}
        {!手机布局 && <>
        {阅读器设置.readerHideFooterControls && (
          <span className="reader-progress-count">{总页数 > 0 ? 当前页码文本 : 0}/{总页数}</span>
        )}
        <div className="reader-footer-controls previous-controls" aria-hidden={阅读器设置.readerHideFooterControls}>
          {从右到左阅读 ? (
            <>
              <button disabled={阅读视图初始化中 || !resource || 当前页组包含尾页} onClick={跳到尾页}>{t("尾页")}</button>
              <button disabled={阅读视图初始化中 || !resource || (当前页组包含尾页 && 按整页判断边界)} onClick={下一页}>{t("下一页")}</button>
            </>
          ) : (
            <>
              <button disabled={阅读视图初始化中 || !resource || 当前页组包含首页} onClick={跳到首页}>{t("首页")}</button>
              <button disabled={阅读视图初始化中 || !resource || (当前页组包含首页 && 按整页判断边界)} onClick={上一页}>{t("上一页")}</button>
            </>
          )}
        </div>
        <div className="reader-page-info" aria-hidden={阅读器设置.readerHideFooterControls}>
          <label className="reader-page-jump">
            <input
              inputMode="numeric"
              aria-label={(resource?.sourceType === "epub" || resource?.sourceType==="mobi") && !resource?.documentPaginated ? t("跳转到章节") : t("跳转到页码")}
              disabled={阅读视图初始化中 || !resource}
              value={resource ? (页码输入聚焦 ? 页码输入 : 当前页码文本) : "0"}
              onChange={(事件) => { 页码输入已修改.current = true; 设置页码输入(事件.target.value); }}
              onFocus={(事件) => {
                页码输入已修改.current = false;
                设置页码输入聚焦(true);
                设置页码输入(String(显示进度索引 + 1));
                设置底部栏可见(true);
                清理底部栏隐藏定时器();
                事件.currentTarget.select();
              }}
              onBlur={() => {
                设置页码输入聚焦(false);
                if (页码输入已修改.current) 应用页码输入();
                安排底部栏隐藏(true);
              }}
              onKeyDown={(事件) => {
                事件.stopPropagation();
                if (事件.key === "Enter") {
                  应用页码输入();
                  页码输入已修改.current = false;
                  事件.currentTarget.blur();
                } else if (事件.key === "Escape") {
                  页码输入已修改.current = false;
                  if (沉浸模式) {
                    设置沉浸全屏(false);
                    事件.currentTarget.blur();
                    return;
                  }
                  设置页码输入(String(安全索引 + 1));
                  事件.currentTarget.blur();
                }
              }}
            />
            <strong>/{显示拆分半边 ? '' : ' '}{总页数}</strong>
          </label>
        </div>
        <div className="reader-footer-controls next-controls" aria-hidden={阅读器设置.readerHideFooterControls}>
          {从右到左阅读 ? (
            <>
              <button disabled={阅读视图初始化中 || !resource || (当前页组包含首页 && 按整页判断边界)} onClick={上一页}>{t("上一页")}</button>
              <button disabled={阅读视图初始化中 || !resource || 当前页组包含首页} onClick={跳到首页}>{t("首页")}</button>
            </>
          ) : (
            <>
              <button disabled={阅读视图初始化中 || !resource || (当前页组包含尾页 && 按整页判断边界)} onClick={下一页}>{t("下一页")}</button>
              <button disabled={阅读视图初始化中 || !resource || 当前页组包含尾页} onClick={跳到尾页}>{t("尾页")}</button>
            </>
          )}
        </div>
        </>}
      </footer>
    </section>
  );
}

export default ReaderPage;
