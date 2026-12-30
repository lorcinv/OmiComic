import { t } from './i18n';
import { useUiLanguage, setUiLanguage } from './i18n';
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import GlobalTooltip from "./GlobalTooltip";
import type { OmiBrandOriginGetter } from "./OmiBrandIcon";
import HomePage from "./pages/HomePage";
import WindowControls from "./WindowControls";
import DesktopDirectoryDrop from './components/DesktopDirectoryDrop';
import NoticeStack from './components/NoticeStack';
import { UpdateReminder } from './components/UpdateCheck';
import {useNoticeState} from './notifications';
import { loadReader, warmReader } from './reader/loadReader';
import {beginReaderOpening,cancelReaderOpening,readerOpeningCurrent} from './android/readerOpening';
import { 应用主题设置, applyDesktopTypography } from './theme';
import { effectiveStartupPage, type LibraryStartupPage, type StartupPage } from '../electron/shared/startupPage';
import { isAndroid } from "./platform";
import { androidCall, hasAndroidRenderer } from './android/bridge';
import useMobileLayout from "./hooks/useMobileLayout";
import { cancelMobileNavigation, mobileNavigate, mobileNavigationEpoch, observeMobileNavigationLifecycle } from "./hooks/mobileNavigation";
import type { AppSettings, OmiComicAppData, ReadingProgress, 操作结果, 阅读打开上下文, 阅读资源结果, 页面名称 } from "./types";
import { flushReaderAutoRead } from './reader/autoReadSettings';
import { setViewMemoryPersistence } from './library/viewMemory';
import "./styles/pageTransitions.css";

function App({ externalOpenRequestId }: { externalOpenRequestId?: number }) {
  const initialFileOpen = externalOpenRequestId !== undefined;
  const mobile = useMobileLayout();
  useEffect(() => { document.documentElement.dataset.omiLayout = mobile ? 'mobile' : 'desktop'; }, [mobile]);
  useEffect(() => mobile ? observeMobileNavigationLifecycle() : undefined, [mobile]);
  useUiLanguage(mobile, false);
  const [homeSettings, setHomeSettings] = useState<AppSettings | null>(null);
  const [homeSettingsComponents, setHomeSettingsComponents] = useState<{
    MobileSettings: typeof import('./components/MobileSettings')['default'];
    BookReaderSettings: typeof import('./components/BookReaderSettings')['default'];
  } | null>(null);
  const { MobileSettings, BookReaderSettings } = homeSettingsComponents ?? {};
  const openingSettings = useRef(false);
  async function openHomeSettings() {
    if (!mobile) { await 切换主界面('资源库'); window.dispatchEvent(new Event('omi-open-settings')); return; }
    if (openingSettings.current || homeSettings) return;
    const motion = mobileNavigationEpoch();
    const request = 阅读打开请求.current;
    openingSettings.current = true;
    try {
      await flushReaderAutoRead();
      const [result, mobileSettings, bookSettings] = await Promise.all([
        window.omicomic.getAppData(),
        import('./components/MobileSettings'),
        import('./components/BookReaderSettings'),
      ]);
      if (request !== 阅读打开请求.current) return;
      if (!result.ok) { 设置外部打开错误(result.error.message); return; }
      await mobileNavigate(() => {
        if (request !== 阅读打开请求.current) return;
        setHomeSettingsComponents({ MobileSettings: mobileSettings.default, BookReaderSettings: bookSettings.default });
        setHomeSettings(result.data.settings);
      }, 'forward', undefined, undefined, motion);
    } catch {
      设置外部打开错误('设置加载失败，请重试。');
    } finally { openingSettings.current = false; }
  }
  function 应用首页设置(settings: Partial<AppSettings>) {
    setHomeSettings(current => current ? { ...current, ...settings } : current);
    设置启动资料(current => current ? { ...current, settings: { ...current.settings, ...settings } } : current);
    if (初始资源库资料.current) 初始资源库资料.current = {
      ...初始资源库资料.current,
      settings: { ...初始资源库资料.current.settings, ...settings },
    };
    设置阅读资源(current => current?.readerInit ? {
      ...current, readerInit: { ...current.readerInit, settings: { ...current.readerInit.settings, ...settings } },
    } : current);
  }
  useEffect(() => {
    if (!mobile) return;
    const restrictSelection = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('#resource-detail-title,input,textarea,[contenteditable="true"]')) return;
      event.preventDefault();
    };
    document.addEventListener('contextmenu', restrictSelection);
    document.addEventListener('selectstart', restrictSelection);
    return () => {
      document.removeEventListener('contextmenu', restrictSelection);
      document.removeEventListener('selectstart', restrictSelection);
    };
  }, [mobile]);
  useEffect(()=>{
    const prepare = () => warmReader();
    if (initialFileOpen) { prepare(); return; }
    if (!isAndroid() && window.requestIdleCallback) {
      const idle = window.requestIdleCallback(prepare, { timeout: 1500 });
      return () => window.cancelIdleCallback(idle);
    }
    const timer=window.setTimeout(prepare,350);
    return()=>clearTimeout(timer);
  },[initialFileOpen]);
  const [LibraryPage, 设置资源库组件] = useState<(typeof import("./pages/LibraryPage"))["default"] | null>(null);
  const [ReaderPage, 设置阅读器组件] = useState<(typeof import("./pages/ReaderPage"))["default"] | null>(null);
  const [当前页面, 设置当前页面] = useState<页面名称>("首页");
  const [阅读资源, 设置阅读资源] = useState<阅读资源结果 | null>(null);
  const [阅读起始页, 设置阅读起始页] = useState(0);
  const [阅读上下文, 设置阅读上下文] = useState<阅读打开上下文 | null>(null);
  const [阅读打开序号, 设置阅读打开序号] = useState(0);
  const [进度刷新令牌, 设置进度刷新令牌] = useState(0);
  const 主界面转场中 = useRef(false);
  const [, 设置外部打开错误] = useNoticeState('error',0,'关闭打开提示');
  const 外部请求处理中 = useRef(false);
  const 外部请求待处理 = useRef(false);
  const 外部启动检查 = useRef<Promise<void>>();
  const [外部打开画面, 设置外部打开画面] = useState(() => ({ id: externalOpenRequestId, loading: initialFileOpen }));
  const 应用已挂载 = useRef(false);
  const [阅读器准备中, 设置阅读器准备中] = useState(false);
  const [手机阅读转场中, 设置手机阅读转场中] = useState(false);
  const 阅读打开请求 = useRef(0);
  const 等待阅读画面 = useRef<{ id: number; visible: boolean; returnPage: 页面名称; finish: (ready: boolean) => void } | null>(null);
  const 资源库就绪 = useRef(false);
  const 等待资源库 = useRef<Array<() => void>>([]);
  const [启动资料, 设置启动资料] = useState<OmiComicAppData | null>(null);
  const [启动设置就绪, 设置启动设置就绪] = useState(false);
  const [显示主界面, 设置显示主界面] = useState(true);
  const 主界面开关 = useRef(true);
  const 启动资料请求 = useRef<Promise<操作结果<OmiComicAppData>> | null>(null);
  const 初始资源库资料 = useRef<OmiComicAppData>();
  const 初始资源库栏目 = useRef<LibraryStartupPage>('directory');
  const [启动页, 设置启动页] = useState<StartupPage>('home');
  const 启动导航序号 = useRef(0);
  const [初始资源库已就绪, 设置初始资源库已就绪] = useState(false);
  const 启动遮罩已结束 = useRef(false);

  useEffect(() => {
    if (!isAndroid() || 启动遮罩已结束.current || !启动设置就绪 || 阅读器准备中
      || (启动页 !== 'home' && !初始资源库已就绪 && 当前页面 !== '阅读器')) return;
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => {
      启动遮罩已结束.current = true;
      void androidCall('finishLaunch', { animated: !matchMedia('(prefers-reduced-motion: reduce)').matches }).catch(() => undefined);
    }); });
    return () => cancelAnimationFrame(frame);
  }, [启动设置就绪, 启动页, 初始资源库已就绪, 当前页面, 阅读器准备中]);

  useEffect(() => {
    const changed = (event: Event) => {
      const enabled = (event as CustomEvent<boolean>).detail !== false;
      主界面开关.current = enabled; 设置显示主界面(enabled);
      if (!enabled && 当前页面 === '首页') void 直接进入资源库();
    };
    window.addEventListener('omi-home-visibility-changed', changed);
    return () => window.removeEventListener('omi-home-visibility-changed', changed);
  });

  function 取消阅读准备(): void {
    if(mobile)cancelReaderOpening();
    阅读打开请求.current++;
    const pending = 等待阅读画面.current;
    pending?.finish(false);
    等待阅读画面.current = null;
    设置阅读器准备中(false);
    设置手机阅读转场中(false);
    if (pending?.visible) { 设置当前页面(pending.returnPage); 设置阅读资源(null); }
    else if (当前页面 !== "阅读器") 设置阅读资源(null);
  }
  useEffect(() => {
    const cancel=()=>{if(等待阅读画面.current)取消阅读准备();};
    const key = (event: KeyboardEvent) => {
      if (mobile || event.key !== 'Escape' || !等待阅读画面.current) return;
      cancel();
      if (document.documentElement.dataset.randomBrowse === 'on') return;
      event.preventDefault(); event.stopImmediatePropagation();
    };
    const pointer = () => { if (!mobile && !等待阅读画面.current?.visible) cancel(); };
    window.addEventListener('omi-cancel-reader-prepare',cancel);
    window.addEventListener('keydown',key,true);
    window.addEventListener('pointerdown',pointer,true);
    return()=>{
      window.removeEventListener('omi-cancel-reader-prepare',cancel);
      window.removeEventListener('keydown',key,true);
      window.removeEventListener('pointerdown',pointer,true);
    };
  }, [mobile]);

  useEffect(() => {
    const root = document.documentElement;
    const hideFocusRing = () => { root.dataset.focusRing = "off"; };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") hideFocusRing();
      else if (event.key === "Tab" || event.key.startsWith("Arrow")) root.dataset.focusRing = "on";
    };
    document.addEventListener("keydown", handleKey, true);
    document.addEventListener("pointerdown", hideFocusRing, true);
    return () => {
      document.removeEventListener("keydown", handleKey, true);
      document.removeEventListener("pointerdown", hideFocusRing, true);
      delete root.dataset.focusRing;
    };
  }, []);

  useEffect(() => {
    const back = () => {
      if (等待阅读画面.current) { 取消阅读准备(); if (当前页面 === "阅读器") void 切换主界面("资源库"); return; }
      if (document.querySelector('[role="listbox"]')) { window.dispatchEvent(new Event("omi-close-select")); return; }
      if (document.querySelector('.mobile-settings-surface')) { window.dispatchEvent(new Event('omi-library-back', { cancelable: true })); return; }
      if (当前页面 === "阅读器") { window.dispatchEvent(new Event("omi-reader-back")); return; }
      if (当前页面 === "资源库") {
        const event = new Event("omi-library-back", { cancelable: true });
        if (window.dispatchEvent(event)) {
          if (主界面开关.current) void 切换主界面("首页");
          else void window.omicomic.minimizeWindow();
        }
        return;
      }
      if (window.dispatchEvent(new Event('omi-home-back', { cancelable: true }))) window.omicomic.minimizeWindow();
    };
    window.addEventListener("omi-back",back);
    return () => window.removeEventListener("omi-back",back);
  });

  useEffect(() => {
    应用已挂载.current = true;
    const 接收文件 = async () => {
      if (外部请求处理中.current) { 外部请求待处理.current = true; return; }
      外部请求处理中.current = true;
      try {
        while (应用已挂载.current) {
          外部请求待处理.current = false;
          const 结果 = await window.omicomic.takeExternalOpen();
          if (!应用已挂载.current) break;
          if (!结果.ok) { 设置外部打开错误(结果.error.message); continue; }
          if (!结果.data) {
            if (外部请求待处理.current) continue;
            break;
          }
          const android = isAndroid();
          if (!android) 启动导航序号.current++;
          const request = ++阅读打开请求.current;
          if (android) {
            cancelMobileNavigation();
            等待阅读画面.current?.finish(false);
            等待阅读画面.current = null;
          }
          设置外部打开错误(null);
          设置进度刷新令牌(值 => 值 + 1);
          await 加载阅读器();
          if (应用已挂载.current) {
            if (android) {
              // An Android file handoff goes straight to the reader, including
              // its own loading/error view. Never animate the previous screen.
              const { resource, initialPageIndex } = 结果.data;
              启动导航序号.current++;
              flushSync(() => {
                setHomeSettings(null);
                设置阅读器准备中(false);
                设置手机阅读转场中(false);
                提交阅读器页面(resource, initialPageIndex, undefined, request);
              });
            } else if (mobile) await 打开阅读器页面(结果.data.resource, 结果.data.initialPageIndex);
            else 提交阅读器页面(结果.data.resource, 结果.data.initialPageIndex);
          }
        }
      } catch { if (应用已挂载.current) 设置外部打开错误("接收外部文件失败，请重新打开。"); }
      finally {
        外部请求处理中.current = false;
        if (应用已挂载.current) 设置外部打开画面(画面 => 画面.loading ? { ...画面, loading: false } : 画面);
      }
    };
    const 取消监听 = window.omicomic.onExternalOpen(id => {
      if (id !== undefined) 设置外部打开画面(画面 => 画面.id === id ? 画面 : { id, loading: true });
      void 接收文件();
    });
    外部启动检查.current ??= 接收文件();
    return () => { 应用已挂载.current = false; 等待阅读画面.current?.finish(false); 取消监听(); };
  }, []);

  useEffect(() => {
    const id = 外部打开画面.id;
    if (id === undefined) return;
    // Let Chromium paint the new screen before bringing the window forward.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => window.omicomic.showExternalOpen?.(id));
    });
    return () => cancelAnimationFrame(frame);
  }, [外部打开画面]);

  useEffect(() => {
    let cancelled = false;
    // StrictMode remounts effects. Both passes share one settings read, and the
    // selected first screen reuses that snapshot instead of asking for it again.
    const request = 启动资料请求.current ??= window.omicomic.getAppData();
    void request.then(async result => {
      if (cancelled) return;
      if (!result.ok) throw new Error(result.error.message);
      应用主题设置(result.data.settings); applyDesktopTypography(result.data.settings);
      setUiLanguage(result.data.settings.language);
      // An external file owns the startup screen until it opens or reports an error.
      if (initialFileOpen || isAndroid()) await 外部启动检查.current;
      if (cancelled) return;
      await setViewMemoryPersistence(result.data.settings.rememberBrowsePosition === true, { hydrate: true });
      if (cancelled) return;
      const enabled = result.data.settings.showHomePage !== false;
      const startup = effectiveStartupPage(result.data.settings);
      主界面开关.current = enabled; 设置显示主界面(enabled);
      设置启动页(startup);
      设置启动资料(result.data); 设置启动设置就绪(true);
      if (startup !== 'home' && 启动导航序号.current === 0) await 直接进入资源库(result.data, 0, () => !cancelled, startup);
    }).catch(error => {
      if (cancelled) return;
      主界面开关.current = true; 设置显示主界面(true); 设置启动设置就绪(true);
      设置外部打开错误(error instanceof Error ? error.message : '设置读取失败，请重试。');
    });
    return () => { cancelled = true; };
  }, [initialFileOpen]);

  async function 直接进入资源库(initialData?: OmiComicAppData, navigation = 启动导航序号.current, live = () => true, initialView: LibraryStartupPage = 'directory'): Promise<void> {
    const readerRequest = 阅读打开请求.current;
    try {
      const page = LibraryPage ?? (await import('./pages/LibraryPage')).default;
      if (!应用已挂载.current || !live() || navigation !== 启动导航序号.current || readerRequest !== 阅读打开请求.current) return;
      if (!LibraryPage) { 初始资源库资料.current = initialData; 初始资源库栏目.current = initialView; }
      // The native launch cover waits for the library's existing onReady signal.
      // A skipped home screen needs neither its cover work nor a home transition.
      flushSync(() => { 设置资源库组件(() => page); 设置当前页面('资源库'); });
    } catch {
      if (!应用已挂载.current || !live() || navigation !== 启动导航序号.current) return;
      主界面开关.current = true; 设置显示主界面(true);
      设置启动页('home');
      设置外部打开错误('资源库加载失败，请重试。');
    }
  }

  async function 加载阅读器(): Promise<void> {
    const 页面 = await loadReader();
    if (应用已挂载.current) flushSync(() => 设置阅读器组件(() => 页面.default));
  }

  async function 切换主界面(目标页面: "首页" | "资源库"): Promise<void> {
    if (目标页面 === '首页' && !主界面开关.current) return;
    if (主界面转场中.current || 当前页面 === 目标页面) return;
    const motion = mobileNavigationEpoch();
    if (mobile) 取消阅读准备();
    const navigationRequest = 阅读打开请求.current;
    if (目标页面 === "资源库" && !LibraryPage) {
      主界面转场中.current = true;
      try {
        const 页面 = await import("./pages/LibraryPage");
        if (!应用已挂载.current) return;
        // 首次进入才初始化目录；之后保留实例，维持返回位置和筛选状态。
        flushSync(() => 设置资源库组件(() => 页面.default));
      } catch {
        设置外部打开错误("资源库加载失败，请重试。");
        return;
      } finally { 主界面转场中.current = false; }
    }
    if (navigationRequest !== 阅读打开请求.current || !应用已挂载.current) return;
    if (mobile) {
      if (目标页面 === "资源库" && !资源库就绪.current) await new Promise<void>(resolve => { 等待资源库.current.push(resolve); });
      if (navigationRequest !== 阅读打开请求.current || !应用已挂载.current) return;
      const request = 阅读打开请求.current;
      await mobileNavigate(() => { if (request === 阅读打开请求.current && 应用已挂载.current) 设置当前页面(目标页面); }, 当前页面 === "阅读器" ? "back" : 目标页面 === "首页" ? "home-collapse" : "home-expand", undefined, undefined, motion);
      if (request === 阅读打开请求.current && !等待阅读画面.current) 设置阅读资源(null);
      return;
    }
    if (isAndroid() || window.matchMedia("(prefers-reduced-motion: reduce)").matches || typeof document.startViewTransition !== "function") {
      设置当前页面(目标页面);
      return;
    }

    const 当前品牌 = document.querySelector(当前页面 === "首页" ? ".omi-home .omi-page-brand" : ".page-panel.is-visible .omi-page-brand");
    const 图标位置 = 当前品牌?.querySelector(".omi-brand-icon")?.getBoundingClientRect();
    if (!图标位置) {
      设置当前页面(目标页面);
      return;
    }

    const 根节点 = document.documentElement;
    const x = 图标位置.left + 图标位置.width / 2;
    const y = 图标位置.top + 图标位置.height / 2;
    const 半径 = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    根节点.style.setProperty("--page-origin-x", `${x}px`);
    根节点.style.setProperty("--page-origin-y", `${y}px`);
    根节点.style.setProperty("--page-reveal-max", `${半径 + 200}px`);
    根节点.classList.add("is-home-library-transition");
    根节点.classList.toggle("is-revealing-home", 目标页面 === "首页");
    主界面转场中.current = true;
    let 已清理 = false;
    let 转场: ViewTransition | undefined;
    let 超时: number | undefined;
    const 清理 = (): void => {
      if (已清理) return;
      已清理 = true;
      if (超时 !== undefined) { window.clearTimeout(超时); 超时 = undefined; }
      根节点.classList.remove("is-home-library-transition");
      根节点.classList.remove("is-revealing-home");
      for (const 名称 of ["--page-origin-x", "--page-origin-y", "--page-reveal-max"]) 根节点.style.removeProperty(名称);
      主界面转场中.current = false;
    };
    try {
      转场 = document.startViewTransition(() => {
        if (navigationRequest === 阅读打开请求.current && 应用已挂载.current) flushSync(() => 设置当前页面(目标页面));
      });
      超时 = window.setTimeout(() => { 转场?.skipTransition?.(); 清理(); }, 2500);
      void 转场.finished.then(清理, 清理);
    } catch {
      清理();
      设置当前页面(目标页面);
    }
  }

  function 提交阅读器页面(
    资源: 阅读资源结果,
    起始页: number,
    上下文?: 阅读打开上下文,
    打开序号?: number,
  ): void {
    设置阅读资源(资源);
    设置阅读起始页(起始页);
    设置阅读上下文(上下文 ?? null);
    设置阅读打开序号((序号) => 打开序号 ?? 序号 + 1);
    设置当前页面("阅读器");
  }

  function nativeWarmupSpec(资源: 阅读资源结果, 起始页: number) {
    const first = 资源.pages[起始页];
    if (!hasAndroidRenderer() || !first || /\.gif$/i.test(first.name) || 资源.sourceType === 'pdf' || 资源.sourceType === 'epub' || 资源.sourceType === 'mobi' || !资源.readerInit) {
      return null;
    }
    const view = 资源.readerInit.progress?.readerViewState, settings = 资源.readerInit.settings;
    const panorama = view?.panorama ?? settings?.readerDefaultPanorama;
    const fitAxis = panorama ? ((view?.flow ?? settings?.readerDefaultFlow) === 'vertical' ? 'width' : 'height') : undefined;
    const contain = !panorama && (view?.fitMode ?? settings?.readerDefaultFitMode) === 'fit-window';
    const doublePair = !panorama && (view?.pageMode ?? settings?.readerPageMode) === 'double'
      && !(起始页 === 0 && ((view && 'doublePageFirstSingle' in view ? view.doublePageFirstSingle : undefined) ?? settings?.doublePageFirstSingle));
    return { first, fitAxis, contain, doublePair, memoryMb: settings?.readerMemoryCacheSizeMb };
  }

  async function 打开阅读器页面(
    资源: 阅读资源结果,
    起始页: number,
    上下文?: 阅读打开上下文,
    获取转场原点?: OmiBrandOriginGetter,
    motion = mobileNavigationEpoch(),
  ): Promise<void> {
    const openingTicket=mobile?beginReaderOpening(资源.sourcePath):undefined;
    const request = ++阅读打开请求.current;
    等待阅读画面.current?.finish(false);
    const warmedSpec = nativeWarmupSpec(资源, 起始页);
    if (warmedSpec) {
      // Start native decoding alongside module/settings preparation, not afterwards.
      void androidCall('readerPrepare',{fitAxis:warmedSpec.fitAxis,contain:warmedSpec.contain,memoryMb:warmedSpec.memoryMb,sourcePath:warmedSpec.first.sourcePath,archiveInnerPath:warmedSpec.first.archiveInnerPath,type:warmedSpec.first.type,width:Math.round(innerWidth*devicePixelRatio/(warmedSpec.doublePair?2:1)),height:Math.round(innerHeight*devicePixelRatio)}).catch(()=>undefined);
    }
    try {
      await Promise.all([加载阅读器(), flushReaderAutoRead()]);
      const latest = "getReaderInit" in window.omicomic && window.omicomic.getReaderInit
        ? await window.omicomic.getReaderInit(资源.resourceKey)
        : await window.omicomic.getAppData();
      if (!latest.ok) throw new Error(latest.error.message);
      const readerInit = "readingProgress" in latest.data
        ? { settings: latest.data.settings, progress: latest.data.readingProgress[资源.resourceKey] ?? null }
        : latest.data;
      资源 = { ...资源, readerInit };
    } catch (error) {
      if (mobile) cancelReaderOpening(资源.sourcePath, openingTicket);
      设置外部打开错误(error instanceof Error ? error.message : "阅读设置读取失败，请重试。");
      return;
    }
    if (!应用已挂载.current || request !== 阅读打开请求.current || !readerOpeningCurrent(openingTicket)) {if(mobile)cancelReaderOpening(资源.sourcePath,openingTicket);return;}
    const nextSpec = nativeWarmupSpec(资源, 起始页);
    if (nextSpec && (!warmedSpec || warmedSpec.fitAxis !== nextSpec.fitAxis || warmedSpec.contain !== nextSpec.contain || warmedSpec.doublePair !== nextSpec.doublePair)) {
      // Warm the same level the reader will request. An oversized first
      // body would otherwise set the budget estimate for the whole strip.
      void androidCall('readerPrepare',{fitAxis:nextSpec.fitAxis,contain:nextSpec.contain,memoryMb:nextSpec.memoryMb,sourcePath:nextSpec.first.sourcePath,archiveInnerPath:nextSpec.first.archiveInnerPath,type:nextSpec.first.type,width:Math.round(innerWidth*devicePixelRatio/(nextSpec.doublePair?2:1)),height:Math.round(innerHeight*devicePixelRatio)}).catch(()=>undefined);
    }
    const 准备后显示 = mobile || 当前页面 !== '阅读器';
    if (准备后显示) {
      // Keep the outgoing screen until the actual fitted first frame is ready.
      // Start Android's scene capture alongside decoding, not after it.
      const readiness = new Promise<boolean>(resolve => {
        const timer = setTimeout(() => resolve(false), 20000);
        等待阅读画面.current = { id: request, visible: false, returnPage: 当前页面, finish: value => { clearTimeout(timer); resolve(value); } };
        flushSync(() => {
          设置阅读资源(资源); 设置阅读起始页(起始页); 设置阅读上下文(上下文 ?? null);
          设置阅读打开序号(request); 设置阅读器准备中(true);
        });
      });
      let nativeRevealed = false;
      const nativeTransition = mobile && hasAndroidRenderer() ? (() => {
        设置手机阅读转场中(true);
        return mobileNavigate(() => {}, 'forward', async isCurrent => {
          const ready = await readiness;
          if (!ready || !isCurrent() || request !== 阅读打开请求.current || !应用已挂载.current) throw new DOMException('Reader entry cancelled', 'AbortError');
          nativeRevealed = true;
          flushSync(() => { 设置当前页面('阅读器'); 设置阅读器准备中(false); });
        }, undefined, motion, true);
      })() : null;
      const ready = await readiness;
      if (nativeTransition) await nativeTransition;
      if (request !== 阅读打开请求.current || !应用已挂载.current) return;
      等待阅读画面.current = null;
      if (!ready) { if(mobile)cancelReaderOpening(资源.sourcePath);设置阅读器准备中(false); 设置手机阅读转场中(false); 设置阅读资源(null); 设置外部打开错误("漫画页面读取超时，请重试。"); return; }
      if (nativeTransition) {
        cancelReaderOpening(资源.sourcePath);
        设置手机阅读转场中(false);
        if (!nativeRevealed) {
          flushSync(() => { 设置当前页面('阅读器'); 设置阅读器准备中(false); });
        }
        return;
      }
      if (mobile) {
        设置手机阅读转场中(true);
        await mobileNavigate(() => { if (request !== 阅读打开请求.current) return; 设置当前页面("阅读器"); 设置阅读器准备中(false); }, 'forward', undefined, undefined, motion);
        if (request === 阅读打开请求.current) 设置手机阅读转场中(false);
        return;
      }
    }
    const 显示阅读器 = () => {
      if (准备后显示) { 设置当前页面('阅读器'); 设置阅读器准备中(false); }
      else 提交阅读器页面(资源, 起始页, 上下文);
    };
    // Reuse the same decoded DOM. No empty intermediate reader or remount.
    显示阅读器();
  }

  async function 切换手机漫画(资源: 阅读资源结果, 起始页: number, 上下文: 阅读打开上下文, motion = mobileNavigationEpoch()): Promise<void> {
    const request=++阅读打开请求.current;
    // Warm the first raster before replacing the current reader. The transition
    // retains its rendered frame until the replacement DOM has also decoded.
    const page=资源.pages[起始页];
    if(page && 资源.sourceType!=='pdf' && (资源.sourceType!=='epub' && 资源.sourceType!=='mobi')){
      try{
        const result=await window.omicomic.getPageImage({sourcePath:page.sourcePath,virtualPath:page.virtualPath,archiveInnerPath:page.archiveInnerPath,type:page.type});
        if(result.ok){if(hasAndroidRenderer())await androidCall('readerPrepare',{url:result.data.url});else{const image=new Image();image.src=result.data.url;await image.decode();}}
      }catch{/* The reader presents the normal actionable error. */}
    }
    if(request!==阅读打开请求.current||!应用已挂载.current)return;
    const prepared=new Promise<void>(resolve=>{
      const timer=setTimeout(resolve,2000);
      等待阅读画面.current={id:request,visible:false,returnPage:'阅读器',finish:()=>{clearTimeout(timer);resolve();}};
    });
    await mobileNavigate(()=>{
      if(request!==阅读打开请求.current)return;
      设置阅读资源(资源);设置阅读起始页(起始页);设置阅读上下文(上下文);设置阅读打开序号(request);
    },'forward',()=>prepared,undefined,motion);
    if(等待阅读画面.current?.id===request)等待阅读画面.current=null;
  }

  return (
    <div className="app-shell">
      <main className="app-content" aria-busy={!启动设置就绪 || 外部打开画面.loading || undefined}>
        {外部打开画面.loading && 当前页面 === '首页' && <div className="reader-placeholder" role="status"><h3>{t('正在打开…')}</h3></div>}
        {启动设置就绪 && !外部打开画面.loading && 显示主界面 && (启动页 === 'home' || LibraryPage) && 当前页面 === "首页" && <HomePage initialData={!LibraryPage && !ReaderPage ? 启动资料 ?? undefined : undefined} refreshToken={进度刷新令牌} onBrowse={() => 切换主界面("资源库")} onSettings={openHomeSettings} onOpenReader={打开阅读器页面} />}

        <div className={`page-panel ${当前页面 === "资源库" ? "is-visible" : "is-hidden"}`}>
          {LibraryPage && <LibraryPage
            initialData={初始资源库资料.current}
            initialView={初始资源库栏目.current}
            onReady={() => { 资源库就绪.current=true; 设置初始资源库已就绪(true); 等待资源库.current.splice(0).forEach(resolve => resolve()); }}
            onHome={() => 切换主界面("首页")}
            refreshToken={进度刷新令牌}
            isActive={当前页面 === "资源库"}
            backgroundPaused={阅读器准备中}
            onOpenReader={打开阅读器页面}
          />}
        </div>
        <div className={`page-panel ${当前页面 === "阅读器" ? "is-visible" : "is-hidden"} ${阅读器准备中 && 当前页面 !== '阅读器' ? "mobile-reader-preparing" : ""}`} aria-hidden={阅读器准备中 && 当前页面 !== '阅读器' || undefined}>
          {(当前页面 === "阅读器" || 阅读器准备中) && ReaderPage && <ReaderPage
            key={阅读资源 ? `${阅读打开序号}:${阅读资源.resourceKey}:${阅读资源.sourcePath}:${阅读起始页}:${阅读资源.total}` : "reader-empty"}
            resource={阅读资源}
            initialPageIndex={阅读起始页}
            openContext={阅读上下文}
            isActive={当前页面 === "阅读器" || 阅读器准备中}
            interactive={!阅读器准备中}
            entryPending={阅读器准备中 || 手机阅读转场中}
            recordProgress={当前页面 === "阅读器" && !阅读器准备中 && !手机阅读转场中}
            onReady={() => { if (等待阅读画面.current?.id === 阅读打开序号) 等待阅读画面.current.finish(true); }}
            onSwitchResource={(资源, 起始页, 上下文, motion) => {
              if (mobile) {
                if (阅读打开序号 === 阅读打开请求.current) void 切换手机漫画(资源, 起始页, 上下文, motion);
                return;
              }
              设置阅读资源(资源);
              设置阅读起始页(起始页);
              设置阅读上下文(上下文);
              设置阅读打开序号((序号) => 序号 + 1);
            }}
            onBack={() => 阅读器准备中 ? 取消阅读准备() : void 切换主界面("资源库")}
            onProgressSaved={(_进度: ReadingProgress) => {
              设置进度刷新令牌((令牌) => 令牌 + 1);
            }}
            onBookmarksChanged={() => {
              设置进度刷新令牌((令牌) => 令牌 + 1);
            }}
          />}
        </div>
      </main>
      {mobile && 当前页面 === '首页' && homeSettings && MobileSettings && BookReaderSettings && <MobileSettings settings={homeSettings} displayScope="recent" onSaved={settings => { 应用首页设置(settings); 应用主题设置(settings); }} onClose={() => void mobileNavigate(() => { setHomeSettings(null); 设置进度刷新令牌(value => value + 1); }, 'back')} bookSettings={<BookReaderSettings preferred={null} onSaved={() => 设置进度刷新令牌(value => value + 1)} onSettingsSaved={settings => { 应用首页设置({ readerAutoRead: settings.readerAutoRead }); 设置进度刷新令牌(value => value + 1); }} />} />}
      {!mobile && <GlobalTooltip />}
      <NoticeStack/>
      <UpdateReminder/>
      <WindowControls />
      <DesktopDirectoryDrop onAdded={() => {
        // A future first library mount must not reuse the pre-import snapshot.
        初始资源库资料.current = undefined;
        设置启动资料(null);
        设置进度刷新令牌(value => value + 1);
      }} />
    </div>
  );
}

export default App;
