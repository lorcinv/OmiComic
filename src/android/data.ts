import { parseSplitIdentity, sourcePageProgress } from '../../electron/shared/splitPages';
import type { AppSettings, OmiComicApi, OmiComicAppData, VirtualFolder, VirtualFolderItemInput, 操作结果, 缩略图结果, 阅读资源结果 } from "../types";
import { updateResourceRecords, withinPath } from "../../electron/services/resourceRecords";
import { androidNotify, type NativeCall } from "./bridge";
import { sanitizeAndroidChapter } from "./epub";
import { version as packageVersion } from "../../package.json";
import { DEFAULT_DESKTOP_PREVIEW_WIDTH, DEFAULT_MOBILE_PREVIEW_WIDTH, normalizeDesktopPreviewWidth, normalizeMobilePreviewWidth, normalizePanoramaPageStep, normalizeAutoRead, normalizeGlobalAutoRead, bookmarkMatches, normalizePageSort, pageIdentity, resolvePageIndex, sortReaderPages } from '../../electron/shared/readerPreferences';
import { normalizeDesktopShortcuts } from '../../electron/shared/desktopShortcuts';
import { backupFilename, createDataBackup, parseDataBackup, mergeBackup, autoMatchBackupLocations, type DataImportPreview } from '../../electron/shared/dataBackup';
import { mobileTypography } from '../../electron/shared/desktopTypography';
import { normalizeThemePreferences } from '../../electron/shared/colorTheme';
import { normalizeStartupPage } from '../../electron/shared/startupPage';
import { normalizeReadCompleteThreshold } from '../library/readProgress';
import { compareDirectoryNames } from '../library/directoryOrder';
import { firstComicArchivePage, type ComicArchivePage } from '../../electron/shared/comicPageSort';
import { isDirectChildPath, normalizeFolderCovers, setFolderCoverEntry, subtreeCoverSignature, subtreeFolderCovers } from '../../electron/shared/folderCovers';

type AndroidThumbnail = 缩略图结果 & {
  coverCandidates?: string[]; coverCandidatesAreImages?: boolean; coverSelection?: string;
  archiveCoverPath?: string; archiveCoverVersion?: string;
};

const defaults: AppSettings = {
  showHomePage: true,
  rememberBrowsePosition: false,
  language: 'zh-CN',
  desktopPreviewWidth: DEFAULT_DESKTOP_PREVIEW_WIDTH,
  desktopHidePreviewOnRailClick: false,
  mobilePreviewWidth: DEFAULT_MOBILE_PREVIEW_WIDTH,
  mobileHidePreviewOnRailClick: false,
  mobileReaderAutoHide: true,
  mobileReaderDoubleTapZoom: true,
  mobileLibraryLayout: "grid", mobileGridColumns: 2, mobileListCoverSize: 82, mobileTitleMarquee: false, desktopShortcuts: {}, readerVolumeKeys: false, readerVolumeKeysReversed: false, mobilePanoramaTapPaging:false,
  colorTheme: "mist", followSystemTheme: false, dayColorTheme: "mist", cardSize: "medium", cardScale: 100, detailThumbnailScale: 100,
  pageSize: 50, sortMode: "name-asc", sortDirection: "asc", folderFirst: true,
  hideBookshelfItemsInLibrary: true, readCompleteThreshold: 100, showProgressBar: true, showProgressText: true,
  progressTextMode: "page", progressBarThickness: "normal", readerDefaultFitMode: "fit-window",
  readerPageMode: "single", readerDefaultFlow: "horizontal", readerDefaultPanorama: false,
  readerDefaultImmersive: false, doublePageFirstSingle: true, doublePageDirection: "left-to-right",
  smartDetectSpreadPage: true, wheelPageTurn: false, immersiveAutoHide: false, immersiveAutoHideDelay: 3000,
  readerHideFooterControls: false, readerHideImmersiveProgress: false, readerMemoryCacheSizeMb: 100,
  readerPreloadPages: 2, readerImageLoadConcurrency: 2, bookSwitchButtonOpacity: 40,
  androidReaderDiskCacheSizeMb: 512, androidThumbnailCacheSizeMb: 128,
  organizeDrawerOpacity: 90, bookshelfNoteHoverDelayMs: 1000, recentOpenedLimit: 50,
  tagSearchMode: "fuzzy", searchSplitSpaces: false, confirmBeforeDeleteTags: true,
  confirmBeforeBatchDelete: { favorites: true, bookmarks: true, recent: true },
};
const ok = <T>(data: T): 操作结果<T> => ({ ok: true, data });
const failure = (e: unknown): { ok: false; error: { code: string; message: string } } => {
  const message=e instanceof Error?e.message:"操作失败。";
  const match=/^([A-Z_]+):(.+)$/s.exec(message);
  return {ok:false,error:{code:match?.[1]??"ANDROID_OPERATION_FAILED",message:match?.[2]??message}};
};
const tags = (values?: string[]) => [...new Set((values ?? []).map(s => s.trim()).filter(Boolean))];
const reorder = <T>(list: T[], keys: string[], key: (item: T) => string): T[] => [...list].sort((a,b) => {
  const rank = (v: T) => { const i = keys.indexOf(key(v)); return i < 0 ? keys.length + list.indexOf(v) : i; };
  return rank(a) - rank(b);
}).map((v,i) => ({ ...v, sortIndex: i }));
const parent = (p: string) => p.slice(0, p.lastIndexOf("/"));

export async function createAndroidApi(native: NativeCall): Promise<OmiComicApi> {
  const platform = "android" as const;
  const [stored, installedVersion] = await Promise.all([
    native<Partial<OmiComicAppData> | null>("loadData"),
    native<string | null>("getAppVersion").catch(() => null),
  ]);
  const appVersion = installedVersion || packageVersion;
  let data: OmiComicAppData = {
    version: 1, library: { roots: [] }, settings: defaults, readingProgress: {}, recentOpened: [],
    temporaryOpened: [], removedRecentResourceKeys: [], favorites: [], bookmarks: [], resourceMeta: {},
    tagOrder: [], bookshelves: [{ id: "bookshelf-default", name: "默认书架", createdAt: Date.now(), updatedAt: Date.now(), sortIndex: 0 }], virtualFolders: [],
    ...stored,
  };
  data.settings = { ...defaults, ...stored?.settings };
  data.settings.desktopReaderPreviews = data.settings.desktopReaderPreviews !== false;
  data.settings.mobileReaderPreviews = data.settings.mobileReaderPreviews !== false;
  data.settings.mobilePreviewWidth = normalizeMobilePreviewWidth(data.settings.mobilePreviewWidth);
  data.settings.desktopPreviewWidth = normalizeDesktopPreviewWidth(data.settings.desktopPreviewWidth);
  data.settings.desktopHidePreviewOnRailClick = data.settings.desktopHidePreviewOnRailClick === true;
  data.settings.mobileHidePreviewOnRailClick = data.settings.mobileHidePreviewOnRailClick === true;
  data.settings.mobileTitleMarquee = data.settings.mobileTitleMarquee === true;
  data.settings.desktopShortcuts = normalizeDesktopShortcuts(data.settings.desktopShortcuts);
  data.settings.readerVolumePanoramaPages = normalizePanoramaPageStep(data.settings.readerVolumePanoramaPages);
  data.settings.readerAutoRead = normalizeGlobalAutoRead(stored?.settings?.readerAutoRead, Object.values(data.readingProgress));
  Object.assign(data.settings, normalizeThemePreferences(data.settings));
  data.settings.showHomePage = data.settings.showHomePage !== false;
  const startupPage = normalizeStartupPage(data.settings.startupPage);
  if (startupPage) data.settings.startupPage = startupPage;
  else delete data.settings.startupPage;
  data.settings.rememberBrowsePosition = data.settings.rememberBrowsePosition === true;
  if (![50,100,150,200,500].includes(Number(data.settings.pageSize))) data.settings.pageSize = 50;
  data.settings.searchSplitSpaces = data.settings.searchSplitSpaces === true;
  {
    const validSorts = new Set(["name-asc", "name-desc", "time-asc", "time-desc", "type-asc", "type-desc", "progress-asc", "progress-desc"]);
    const rawSort = String(data.settings.sortMode) === "type" ? "type-asc" : String(data.settings.sortMode);
    data.settings.sortMode = (validSorts.has(rawSort) ? rawSort : "name-asc") as AppSettings['sortMode'];
    data.settings.readCompleteThreshold = normalizeReadCompleteThreshold(data.settings.readCompleteThreshold);
  }
  data.library.folderCovers = normalizeFolderCovers(data.library.folderCovers);
  // Preserve existing direct-file references when upgrading to history-only storage.
  for (const item of data.temporaryOpened) {
    if (!data.recentOpened.some(recent => recent.resourceKey === item.resourceKey)
      && !data.removedRecentResourceKeys.includes(item.resourceKey)) data.recentOpened.push(item);
  }
  data.recentOpened.sort((a, b) => b.updatedAt - a.updatedAt);
  data.recentOpened = data.recentOpened.slice(0, data.settings.recentOpenedLimit);
  data.temporaryOpened = [];
  let queue: Promise<unknown> = Promise.resolve();
  // Reads use the last atomically committed snapshot. A slow disk save must not
  // stall opening a comic; writes still serialize and report persistence failures.
  const read = async <T>(fn: () => T): Promise<操作结果<T>> => ok(structuredClone(fn()));
  const write = <T>(fn: (draft: OmiComicAppData) => T | Promise<T>, persist = true): Promise<操作结果<T>> => {
    const work = queue.then(async () => {
      const draft = structuredClone(data);
      try {
        const result = await fn(draft);
        if (persist) await native("saveData", { data: draft });
        data = draft;
        return ok(structuredClone(result));
      } catch (e) { return failure(e); }
    });
    queue = work.then(() => undefined, () => undefined);
    return work;
  };
  const call = async <T>(method: string, args?: unknown): Promise<操作结果<T>> => {
    try { return ok(await native<T>(method, args)); } catch (e) { return failure(e); }
  };
  const folder = (d: OmiComicAppData, id: string) => { const f = d.virtualFolders.find(f => f.id === id); if (!f) throw new Error("书架已不存在。"); return f; };
  const addItems = (f: VirtualFolder, items: VirtualFolderItemInput[]) => {
    let count = 0;
    for (const item of items) if (!f.items.some(i => i.resourceKey === item.resourceKey)) {
      f.items.push({ ...item, id: crypto.randomUUID(), folderId: f.id, addedAt: Date.now(), sortIndex: f.items.length }); count++;
    }
    f.updatedAt = Date.now(); return count;
  };
  const removeItems = (f: VirtualFolder, keys: string[]) => {
    f.items = f.items.filter(i => !keys.includes(i.resourceKey)).map((i,index) => ({...i,sortIndex:index}));
    if (!f.items.some(i => i.resourceKey === f.coverResourceKey)) delete f.coverResourceKey;
    f.updatedAt = Date.now(); return f;
  };
  const external: Array<{ resource: 阅读资源结果; initialPageIndex: number }> = [];
  const listeners = new Set<() => void>();
  const openExternalPath = async (path: string) => {
    const type = /\.(zip|cbz|rar|cbr|7z|cb7)$/i.test(path)?'archive':/\.pdf$/i.test(path)?'pdf':/\.epub$/i.test(path)?'epub':/\.(mobi|azw3)$/i.test(path)?'mobi':'image';
    const opened=await api.getResourcePages({path,type});if(!opened.ok)return opened;
    const resource=opened.data,initialPageIndex=data.readingProgress[resource.resourceKey]?.currentPageIndex??0;
    const saved=await write(d=>{const item={resourceKey:resource.resourceKey,sourcePath:resource.sourcePath,sourceType:resource.sourceType,title:resource.title,currentPageIndex:initialPageIndex,totalPages:resource.total,updatedAt:Date.now()};d.recentOpened=[item,...d.recentOpened.filter(i=>i.resourceKey!==item.resourceKey)].slice(0,d.settings.recentOpenedLimit);d.removedRecentResourceKeys=d.removedRecentResourceKeys.filter(key=>key!==item.resourceKey);return null;});
    return saved.ok?ok({resource,initialPageIndex}):saved;
  };
  let pendingBackup: DataImportPreview | null = null;
  const api: OmiComicApi = {
    openResourceDirectory: async input => {
      try {
        const source = input.sourcePath.replace(/\/$/, '');
        const isRoot = /^\/local\/[^/]+\/[^/]+$/.test(source);
        const path = isRoot && input.sourceType === 'folder' ? source : parent(source);
        const state = await native<{readable:boolean;isDirectory:boolean}>('checkResourcePath',{path});
        if (state.readable && state.isDirectory) return ok({path,rootPath:/^\/local\/[^/]+\/[^/]+/.exec(path)?.[0] ?? path});
        // A single-file SAF grant cannot grant its parent. A directory choice stays outside the saved library.
        const chosen = await native<string|null>('chooseFolder');
        return ok(chosen ? {path:chosen,rootPath:chosen} : null);
      } catch(e) { return failure(e); }
    },
    exportDataBackup: async () => {
      await queue;
      return call('exportBackupFile', { filename: backupFilename(platform), text: JSON.stringify(createDataBackup(data, platform, appVersion), null, 2) + '\n' });
    },
    readDataBackup: async () => {
      pendingBackup = null;
      try {
        const raw = await native<string | null>('readBackupFile');
        if (raw === null) return ok(null);
        pendingBackup = { token: crypto.randomUUID(), backup: parseDataBackup(raw) };
        pendingBackup.matches = await autoMatchBackupLocations(pendingBackup.backup, data, platform, async (path, directory) => {
          try { const state = await native<{ readable: boolean; isDirectory: boolean }>('checkResourcePath', { path }); return state.readable && state.isDirectory === directory; } catch { return false; }
        });
        return ok(structuredClone(pendingBackup));
      } catch (e) { return failure(e); }
    },
    applyDataBackup: (token, options) => write(async draft => {
      if (!pendingBackup || pendingBackup.token !== token) throw new Error('请重新选择备份文件。');
      const next = mergeBackup(draft, pendingBackup.backup, options, platform);
      for (const mapping of options.mappings) {
        const checked = await native<{ readable: boolean; isDirectory: boolean }>('checkResourcePath', { path: mapping.to });
        if (!checked.readable || !checked.isDirectory) throw new Error('目标目录无法访问，请重新选择目录。');
      }
      await native('importDataBackup', { before: draft, data: next });
      Object.assign(draft, next); pendingBackup = null; return draft;
    }, false),
    hasDataImportBackup: () => call('hasDataImportBackup'),
    restoreDataBackup: () => write(async draft => {
      const previous = await native<OmiComicAppData>('restoreDataBackup');
      Object.assign(draft, previous); return draft;
    }, false),
    getAppInfo: async () => ({name:"OmiComic", version:appVersion, platform}),
    getAndroidCacheInfo: () => call("getAndroidCacheInfo"),
    clearAndroidReadCache: () => call("clearAndroidReadCache"),
    getAppData: () => read(() => data),
    getReaderInit: resourceKey => read(() => ({ settings: data.settings, progress: data.readingProgress[resourceKey] ?? null })),
    updateSettings: input => write(d => {
      const settings = {...d.settings,...input,...normalizeThemePreferences({...d.settings,...input}),...mobileTypography({...d.settings,...input})};
      const validSorts = new Set(["name-asc", "name-desc", "time-asc", "time-desc", "type-asc", "type-desc", "progress-asc", "progress-desc"]);
      const rawSort = String(settings.sortMode) === "type" ? "type-asc" : String(settings.sortMode);
      settings.sortMode = (validSorts.has(rawSort) ? rawSort : "name-asc") as AppSettings['sortMode'];
      settings.readCompleteThreshold = normalizeReadCompleteThreshold(settings.readCompleteThreshold);
      settings.mobilePreviewWidth = normalizeMobilePreviewWidth(settings.mobilePreviewWidth);
      settings.desktopPreviewWidth = normalizeDesktopPreviewWidth(settings.desktopPreviewWidth);
      settings.desktopShortcuts = normalizeDesktopShortcuts(settings.desktopShortcuts);
      settings.readerVolumePanoramaPages = normalizePanoramaPageStep(settings.readerVolumePanoramaPages);
      settings.readerAutoRead = normalizeAutoRead(settings.readerAutoRead);
      const startupPage = normalizeStartupPage(settings.startupPage);
      if (startupPage) settings.startupPage = startupPage;
      else delete settings.startupPage;
      settings.rememberBrowsePosition = settings.rememberBrowsePosition === true;
      return d.settings = settings;
    }),
    addLibraryRoot: input => write(d => {
      const root = d.library.roots.find(r => r.path === input.path);
      if (root) return root;
      const item = {...input,addedAt:Date.now(),lastOpenedAt:Date.now()}; d.library.roots.push(item);
      d.temporaryOpened = d.temporaryOpened.filter(i => !withinPath(i.sourcePath,input.path)); return item;
    }),
    removeLibraryRoot: path => write(d => { Object.assign(d,updateResourceRecords(d,path)); return d; }),
    reorderLibraryRoots: keys => write(d => (d.library.roots = reorder(d.library.roots,keys,i => i.path))),
    updateLibraryState: input => write(d => { Object.assign(d.library,input); return null; }),
    setFolderCover: input => write(async d => {
      if (input.targetPath !== null && !isDirectChildPath(input.folderPath, input.targetPath)) {
        throw new Error("封面目标必须是当前文件夹的直接子项。");
      }
      d.library.folderCovers = setFolderCoverEntry(d.library.folderCovers, input.folderPath, input.targetPath);
      await native("saveData", { data: d });
      await native("invalidateFolderCovers", { path: input.folderPath });
      return { ...d.library.folderCovers };
    }, false),
    getReadingProgress: key => read(() => data.readingProgress[key] ?? null),
    saveReadingProgress: ({ preservePageProgress, ...input }) => write(d => {
      const totalPages = Math.max(1,Math.floor(input.totalPages));
      const now = Date.now();
      const old = d.readingProgress[input.resourceKey];
      if (preservePageProgress) {
        d.removedRecentResourceKeys=d.removedRecentResourceKeys.filter(k=>k!==input.resourceKey);
        if (old) {
          const clampedOldIndex = Math.min(totalPages-1,Math.max(0,Math.floor(old.currentPageIndex)));
          const p = {...old,sourcePath:input.sourcePath,sourceType:input.sourceType,title:input.title,totalPages,currentPageIndex:clampedOldIndex,updatedAt:now};
          d.readingProgress[p.resourceKey]=p;
          d.recentOpened=[p,...d.recentOpened.filter(i=>i.resourceKey!==p.resourceKey)].slice(0,d.settings.recentOpenedLimit);
          d.temporaryOpened=d.temporaryOpened.map(i=>i.resourceKey===p.resourceKey?p:i);
          return p;
        }
        const existingRecent=d.recentOpened.find(i=>i.resourceKey===input.resourceKey)??d.temporaryOpened.find(i=>i.resourceKey===input.resourceKey);
        const recentIndex=existingRecent?Math.min(totalPages-1,Math.max(0,Math.floor(existingRecent.currentPageIndex))):0;
        const recentItem={resourceKey:input.resourceKey,sourcePath:input.sourcePath,sourceType:input.sourceType,title:input.title,currentPageIndex:recentIndex,totalPages,updatedAt:now};
        d.recentOpened=[recentItem,...d.recentOpened.filter(i=>i.resourceKey!==recentItem.resourceKey)].slice(0,d.settings.recentOpenedLimit);
        d.temporaryOpened=d.temporaryOpened.map(i=>i.resourceKey===recentItem.resourceKey?recentItem:i);
        return {...input,currentPageIndex:recentIndex,totalPages,percent:0,completed:false,hasStartedReading:false,firstReadAt:now,updatedAt:now};
      }
      const currentPageIndex = Math.min(totalPages-1,Math.max(0,Math.floor(input.currentPageIndex)));
      const readerViewState=input.readerViewState??old?.readerViewState;
      const position=sourcePageProgress(currentPageIndex,totalPages,readerViewState);
      const p = {...input,totalPages,currentPageIndex,...position,
        hasStartedReading:!!(old?.hasStartedReading||input.hasStartedReading||currentPageIndex>0||position.completed),firstReadAt:old?.firstReadAt??input.firstReadAt??now,updatedAt:now,readerViewState};
      d.readingProgress[p.resourceKey]=p;
      d.recentOpened=[p,...d.recentOpened.filter(i=>i.resourceKey!==p.resourceKey)].slice(0,d.settings.recentOpenedLimit);
      d.temporaryOpened=d.temporaryOpened.map(i=>i.resourceKey===p.resourceKey?p:i);
      d.removedRecentResourceKeys=d.removedRecentResourceKeys.filter(k=>k!==p.resourceKey); return p;
    }),
    getRecentOpened: () => read(()=>data.recentOpened),
    removeRecentOpened: key => write(d=>{d.recentOpened=d.recentOpened.filter(i=>i.resourceKey!==key); d.removedRecentResourceKeys=tags([...d.removedRecentResourceKeys,key]);return null;}),
    getFavorites: () => read(()=>data.favorites),
    addFavorite: input => write(d=>{const old=d.favorites.find(i=>i.resourceKey===input.resourceKey);if(old)return old;const item={...input,addedAt:Date.now(),updatedAt:Date.now(),sortIndex:d.favorites.length};d.favorites.push(item);return item;}),
    updateFavoriteMeta: (key,input) => write(d=>{const item=d.favorites.find(i=>i.resourceKey===key);if(!item)throw new Error("收藏已不存在。");Object.assign(item,input,{tags:tags(input.tags),updatedAt:Date.now()});return item;}),
    reorderFavorites: keys => write(d=>(d.favorites=reorder(d.favorites,keys,i=>i.resourceKey))),
    removeFavorite: key => write(d=>{d.favorites=d.favorites.filter(i=>i.resourceKey!==key);return null;}),
    updateResourceMeta: input => write(d=>{
      const old=d.resourceMeta[input.resourceKey]??d.favorites.find(item=>item.resourceKey===input.resourceKey);
      const next={...input,note:input.note??old?.note??"",tags:input.tags===undefined?tags(old?.tags):tags(input.tags),updatedAt:Date.now()};
      d.resourceMeta[input.resourceKey]=next;
      const favorite=d.favorites.find(item=>item.resourceKey===input.resourceKey);if(favorite)Object.assign(favorite,{note:next.note,tags:next.tags,updatedAt:next.updatedAt});
      return next;
    }),
    batchAddResourceTags: (inputs, addedTags) => write(d => {
      const normalized = tags(addedTags);
      if (!normalized.length || !inputs.length) return [];
      const now = Date.now();
      const seen = new Set<string>();
      const updated = [];
      for (const input of inputs) {
        if (seen.has(input.resourceKey)) continue;
        seen.add(input.resourceKey);
        const old = d.resourceMeta[input.resourceKey] ?? d.favorites.find(item => item.resourceKey === input.resourceKey);
        const next = { ...input, note: old?.note ?? "", tags: tags([...(old?.tags ?? []), ...normalized]), updatedAt: now };
        d.resourceMeta[input.resourceKey] = next;
        const favorite = d.favorites.find(item => item.resourceKey === input.resourceKey);
        if (favorite) Object.assign(favorite, { note: next.note, tags: next.tags, updatedAt: now });
        updated.push(next);
      }
      return updated;
    }),
    updateTagOrder: input => write(d=>(d.tagOrder=tags(input))),
    deleteTags: input => write(d=>{for(const i of [...d.favorites,...d.bookmarks,...Object.values(d.resourceMeta),...d.virtualFolders]) i.tags=(i.tags??[]).filter(t=>!input.includes(t));d.tagOrder=d.tagOrder.filter(t=>!input.includes(t));return d;}),
    createBookshelf: input => write(d=>{const i={...input,id:crypto.randomUUID(),createdAt:Date.now(),updatedAt:Date.now(),sortIndex:d.bookshelves.length};d.bookshelves.push(i);return i;}),
    updateBookshelf: input => write(d=>{const i=d.bookshelves.find(i=>i.id===input.id);if(!i)throw new Error("书架已不存在。");Object.assign(i,input,{updatedAt:Date.now()});return i;}),
    reorderBookshelves: keys=>write(d=>(d.bookshelves=reorder(d.bookshelves,keys,i=>i.id))),
    deleteBookshelf: id=>write(d=>{if(d.bookshelves.length<=1)throw new Error("至少保留一个书架。");d.bookshelves=d.bookshelves.filter(i=>i.id!==id);d.virtualFolders=d.virtualFolders.filter(i=>i.bookshelfId!==id);return d;}),
    createVirtualFolder: input=>write(d=>{const i:VirtualFolder={id:crypto.randomUUID(),bookshelfId:input.bookshelfId??d.bookshelves[0].id,name:input.name,note:input.note??"",tags:[],items:[],createdAt:Date.now(),updatedAt:Date.now(),sortIndex:d.virtualFolders.length};d.virtualFolders.push(i);return i;}),
    updateVirtualFolder: input=>write(d=>{
      const f=folder(d,input.id);
      if(input.name!==undefined)f.name=input.name;
      if(input.note!==undefined)f.note=input.note;
      if(input.coverResourceKey!==undefined)f.coverResourceKey=input.coverResourceKey??undefined;
      f.updatedAt=Date.now();return f;
    }),
    reorderVirtualFolders: keys=>write(d=>(d.virtualFolders=reorder(d.virtualFolders,keys,i=>i.id))),
    deleteVirtualFolder: id=>write(d=>(d.virtualFolders=d.virtualFolders.filter(i=>i.id!==id))),
    addVirtualFolderItems: input=>write(d=>{const f=folder(d,input.folderId);const n=addItems(f,input.items);return {folder:f,addedCount:n,skippedCount:input.items.length-n};}),
    removeVirtualFolderItem: input=>write(d=>removeItems(folder(d,input.folderId),[input.resourceKey])),
    removeVirtualFolderItems: input=>write(d=>removeItems(folder(d,input.folderId),input.resourceKeys)),
    clearVirtualFolderItems: id=>write(d=>{const f=folder(d,id);return removeItems(f,f.items.map(i=>i.resourceKey));}),
    clearInvalidResourceRecords: input=>write(d=>{for(const p of input.sourcePaths)Object.assign(d,updateResourceRecords(d,p));return d;}),
    reorderVirtualFolderItems: input=>write(d=>{const f=folder(d,input.folderId);f.items=reorder(f.items,input.orderedResourceKeys,i=>i.resourceKey);return f;}),
    moveVirtualFolderItem: input=>write(d=>{if(input.fromFolderId===input.toFolderId)throw new Error("请选择其他书架。");const count=addItems(folder(d,input.toFolderId),[input.item]);removeItems(folder(d,input.fromFolderId),[input.item.resourceKey]);return {virtualFolders:d.virtualFolders,targetAlreadyHad:!count,addedToTarget:!!count};}),
    moveVirtualFolderItems: input=>write(d=>{if(input.fromFolderId===input.toFolderId)throw new Error("请选择其他书架。");const count=addItems(folder(d,input.toFolderId),input.items);removeItems(folder(d,input.fromFolderId),input.items.map(i=>i.resourceKey));return {virtualFolders:d.virtualFolders,targetAlreadyHadCount:input.items.length-count,addedCount:count,movedCount:input.items.length};}),
    getBookmarks: ()=>read(()=>data.bookmarks),
    toggleBookmark: async input=>{
      const result=await write(d=>{
        const old=d.bookmarks.find(i=>i.resourceKey===input.resourceKey&&bookmarkMatches(i,input.pageIndex,input.pageId));
        if(old){d.bookmarks=d.bookmarks.filter(i=>i!==old);return {bookmarked:false};}
        const item={...input,id:crypto.randomUUID(),createdAt:Date.now(),updatedAt:Date.now(),sortIndex:d.bookmarks.length};
        d.bookmarks.push(item);
        return {bookmarked:true,bookmark:item};
      });
      if(result.ok&&result.data.bookmarked&&['folder','image','archive'].includes(input.sourceType)){
        // Save a derivative while the reader still owns this page's pixels.
        void call('getBookmarkPagePreview',{...input,warmOnly:true});
      }
      return result;
    },
    updateBookmarkMeta: (id,input)=>write(d=>{const i=d.bookmarks.find(i=>i.id===id);if(!i)throw new Error("书签已不存在。");if(input.note!==undefined)i.note=input.note;if(input.tags!==undefined)i.tags=tags(input.tags);if(input.bookmarkTitle!==undefined)i.bookmarkTitle=input.bookmarkTitle.trim().slice(0,180)||undefined;i.updatedAt=Date.now();return i;}),
    reorderBookmarks: keys=>write(d=>(d.bookmarks=reorder(d.bookmarks,keys,i=>i.id))),
    removeBookmark: id=>write(d=>{d.bookmarks=d.bookmarks.filter(i=>i.id!==id);return null;}),
    isPageBookmarked: (key,page,id)=>read(()=>data.bookmarks.some(i=>i.resourceKey===key&&bookmarkMatches(i,page,id))),
    selectFolder: ()=>call("chooseFolder"),
    cancelLibraryScan: () => { androidNotify("cancelLibraryScan", {}); },
    scanLibrary: async (path, refresh=false, booksOnly=false, options)=>{const result=await call<import("../types").LibraryCatalog>("scanLibrary",{path,refresh,booksOnly,...options,excludedPaths:data.excludedResourcePaths??[]});return result;},
    listDirectory: async path=>{const result=await call<import("../types").目录结果>("listDirectory",{path});if(result.ok){const hidden=data.excludedResourcePaths??[];result.data.items=result.data.items.filter(i=>!hidden.some(p=>withinPath(i.path,p)));result.data.total=result.data.items.length;}return result;},
    getResourcePages: async input=>{
      const result = await call<阅读资源结果>('getResourcePages', input);
      if (result.ok) result.data.readerInit = structuredClone({ settings: data.settings, progress: data.readingProgress[result.data.resourceKey] ?? null });
      if (result.ok && result.data.sourceType !== 'pdf' && (result.data.sourceType !== 'epub' && result.data.sourceType!=='mobi')) result.data.pages = sortReaderPages(result.data.pages, normalizePageSort(data.readingProgress[result.data.resourceKey]?.readerViewState?.pageSort));
      return result;
    },
    setReaderPageSort: input=>write(async d=>{
      if (!['folder', 'image', 'archive'].includes(input.type)) throw new Error('此资源不支持图片页面排序。');
      const resource = await native<阅读资源结果>('getResourcePages', input);
      const old = d.readingProgress[resource.resourceKey];
      const previous = sortReaderPages(resource.pages, normalizePageSort(old?.readerViewState?.pageSort));
      resource.pages = sortReaderPages(resource.pages, input.mode);
      const index = resource.pages.findIndex(p=>pageIdentity(p)===input.currentPageId);
      if (index < 0) throw new Error('当前图片已变化，请重新打开漫画。');
      for (const bookmark of d.bookmarks.filter(b=>b.resourceKey===resource.resourceKey)) {
        const oldIndex = resolvePageIndex(previous, bookmark.pageId, bookmark.archiveInnerPath??bookmark.pageName, bookmark.pageIndex);
        const id = bookmark.pageId??pageIdentity(previous[oldIndex]);
        const newIndex = resource.pages.findIndex(p=>pageIdentity(p)===parseSplitIdentity(id).identity);
        if(newIndex>=0) Object.assign(bookmark,{pageId:id,pageIndex:newIndex,totalPages:resource.total,pageName:resource.pages[newIndex].name});
      }
      const view = old?.readerViewState??{fitMode:d.settings.readerDefaultFitMode,pageMode:d.settings.readerPageMode,pageDirection:d.settings.doublePageDirection,flow:d.settings.readerDefaultFlow,panorama:false,immersive:false};
      const progress = {...old,resourceKey:resource.resourceKey,sourcePath:resource.sourcePath,sourceType:resource.sourceType,title:resource.title,currentPageIndex:index,currentPageId:input.currentPageId,currentPageName:resource.pages[index].name,totalPages:resource.total,...sourcePageProgress(index,resource.total,view),updatedAt:Date.now(),readerViewState:{...view,pageSort:input.mode,pairingAnchor:index,pairingAnchorId:input.currentPageId}};
      d.readingProgress[resource.resourceKey]=progress;
      d.recentOpened=d.recentOpened.map(p=>p.resourceKey===resource.resourceKey?progress:p);
      d.temporaryOpened=d.temporaryOpened.map(p=>p.resourceKey===resource.resourceKey?progress:p);
      resource.requestedPageId=input.currentPageId;
      return {resource,progress};
    }),
    getPageImage: input=>call("getPageImage",input),
    getThumbnail: async input=>{
      const coverPayload = input.type === "folder"
        ? {
            folderCovers: subtreeFolderCovers(data.library.folderCovers, input.path),
            folderCoversSig: subtreeCoverSignature(data.library.folderCovers, input.path),
          }
        : {};
      const request = { ...input, ...coverPayload };
      let result = await call<AndroidThumbnail>('getThumbnail', request);
      if (result.ok && result.data.coverCandidates?.length) {
        const { coverCandidates, coverCandidatesAreImages, coverSelection } = result.data;
        const coverName = coverCandidatesAreImages
          ? sortReaderPages(coverCandidates.map((name, index) => ({ name, index, type: 'folder-image', sourcePath: input.path })), 'name-asc')[0].name
          : coverCandidates.sort(compareDirectoryNames)[0];
        result = await call<AndroidThumbnail>('getThumbnail', { ...request, coverName, coverSelection });
        // A refresh can replace a scan while its selection is crossing the bridge.
        if (result.ok && result.data.coverCandidates) return ok({ url: null, pending: true });
      }
      if (!result.ok || !result.data.archiveCoverPath) return result;

      const { archiveCoverPath: path, archiveCoverVersion, ...metadata } = result.data;
      const findCover = async (archiveCoverChain: string[]): Promise<ComicArchivePage<string> | undefined> => {
        const level = await native<{ entries: string[] }>('getThumbnail', { path, archiveCoverVersion, archiveCoverChain });
        return firstComicArchivePage(level.entries, name => name, child => findCover([...archiveCoverChain, child]));
      };
      try {
        const first = await findCover([]);
        if (!first) return ok(metadata);
        const cover = await native<{ url: string }>('getThumbnail', { path, archiveCoverVersion, archiveCoverChain: first.chain, selectArchiveCover: true });
        return ok({ ...metadata, url: cover.url });
      } catch (error) { return failure(error); }
    },
    refreshThumbnails: ()=>call("refreshThumbnails"),
    getReadablePageCount: input=>call("getReadablePageCount",input),
    getBookmarkPagePreview: input=>call("getBookmarkPagePreview",input),
    checkResourcePath: input=>call("checkResourcePath",input),
    releaseReaderResource: path=>call("releaseReaderResource",{path}),
    setReaderSession: async()=>ok(null),
    openDocument: input=>call("openDocument",input),
    readDocumentNavigation: id=>call("readDocumentNavigation",{id}),
    registerDocumentImage:(id,data)=>call("registerDocumentImage",{id,data}),
    renderDocumentImage:(url,tile,preview)=>call("renderDocumentImage",{url,tile,preview}),
    renderDocumentPage:(id,index,preview,fitAxis)=>call("renderDocumentPage",{id,index,preview,fitAxis}),
    readDocumentRange: async(id,begin,end)=>{
      try {
        // Keep document bytes binary. JSON/base64 decoding on the UI thread
        // delayed PDF painting and every image chapter in large MOBI books.
        const response=await fetch(`https://omi.local/documents/${encodeURIComponent(id)}?begin=${begin}&end=${end}`);
        if(!response.ok)throw new Error('文档读取失败，请重新打开。');
        const bytes=new Uint8Array(await response.arrayBuffer());
        if(bytes.length!==end-begin)throw new Error('文档读取中断，请重新打开。');
        return ok(bytes);
      }catch(error){return failure(error);}
    },
    readDocumentChapter: async(id,index)=>{try{return ok(await sanitizeAndroidChapter(await native<string>("readDocumentChapter",{id,index}),native));}catch(e){return failure(e);}},
    closeDocument: id=>call("closeDocument",{id}),
    takeExternalOpen: async()=>{
      const selected=external.shift();if(selected)return ok(selected);
      const incoming=await call<string|null>('takeExternalFile');if(!incoming.ok)return incoming;
      return incoming.data?openExternalPath(incoming.data):ok(null);
    },
    onExternalOpen: callback=>{
      const listener = () => callback();
      listeners.add(listener);window.addEventListener('omi-external-open',listener);
      return()=>{listeners.delete(listener);window.removeEventListener('omi-external-open',listener);};
    },
    chooseExternalFiles: async()=>{
      const result=await call<string|null>("chooseFile");if(!result.ok)return result;if(!result.data)return ok(null);
      const opened=await openExternalPath(result.data);if(!opened.ok)return opened;
      external.push(opened.data);listeners.forEach(fn=>fn());return ok(null);
    },
    removeTemporaryOpened:key=>write(d=>{d.temporaryOpened=d.temporaryOpened.filter(i=>i.resourceKey!==key);return null;}),
    promoteTemporaryOpened:async()=>failure(new Error("请点击添加目录，授权文件所在的文件夹。单文件授权不能访问同目录中的其他文件。")),
    changeLocalResource: input=>write(async d=>{
      await native("backupData",{data:d});
      if(input.action==="index"){Object.assign(d,updateResourceRecords(d,input.path));d.excludedResourcePaths=[...(d.excludedResourcePaths??[]),input.path];await native("saveData",{data:d});return {appData:d,newPath:null};}
      const changed=await native<{newPath:string|null}>("changeLocalResource",input);
      Object.assign(d,updateResourceRecords(d,input.path,changed.newPath??undefined));
      // A native rename is rolled back if the atomic record write fails.
      try{await native("saveData",{data:d});}catch(e){
        if(changed.newPath) {
          try { await native("changeLocalResource",{path:changed.newPath,action:"rename",name:input.path.split("/").pop()}); }
          catch { throw new Error(`文件已重命名为 ${changed.newPath}，记录保存失败，请重新添加目录。`); }
        } else throw new Error("本地文件已删除，但记录保存失败，请刷新后清理失效记录。");
        throw e;
      }
      return {appData:d,newPath:changed.newPath};
    },false),
    restoreResourceIndex:()=>write(d=>{d.excludedResourcePaths=[];return d;}),
    minimizeWindow:()=>{void native("background");}, closeWindow:()=>{void native("close");},
    toggleMaximizeWindow:async()=>ok(false),isWindowMaximized:async()=>ok(false),
    setReaderVolumeKeys:enabled=>call("setReaderVolumeKeys",{enabled}),
    setFullscreen:enabled=>call("setFullscreen",{enabled}),isFullscreen:()=>call("isFullscreen"),
    setReaderChrome:(hidden,active=true,panorama=false)=>call("setReaderChrome",{hidden,active,panorama}),
    prepareEpubReaderViewport:path=>call("prepareEpubReaderViewport",{key:path}),
  };
  return api;
}
