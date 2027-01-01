import { documentFormats } from "./services/documentFormats";
import { safeRasterImage } from "./services/documentImageSafety";
import { pagePreview } from './services/pagePreviewService';
import { scanLibraryCatalog, scanLibraryCatalogBatch, configureLibraryCatalog, observeCatalogDirectory, cancelLibraryCatalogScans } from './services/libraryCatalog';
import { foregroundWork, setReaderDecoding } from './services/foregroundWork';
import { scanDirectory, listDirectoryImages } from "./services/directoryService";
import { compareWindowsNatural } from "./shared/windowsNaturalSort";
import { normalizePageSort, pageIdentity, resolvePageIndex, sortReaderPages, type PageSort } from "./shared/readerPreferences";
import { 切换阅读页面顺序 } from "./services/appDataService";
import { registerDocumentIpc } from "./services/documentService";
import { warmThumbnailDecoder } from './services/thumbnailDecoder';
import { appendCrashDiagnostic, createCrashRecoveryTracker, isRecoverableRenderGone } from './services/windowRecovery';
import { app, BrowserWindow, dialog, ipcMain, shell, nativeImage, Menu, protocol } from "electron";
import { prepareDesktopImage, readCachedDesktopArchiveBytes, registerDesktopImageProtocol } from './services/desktopImageService';
import { statSignature } from './services/storedZipReader';
import { ReaderImageRequests } from './services/readerImageRequests';
protocol.registerSchemesAsPrivileged([{ scheme: 'omicomic-image', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
import { promises as 文件系统 } from "node:fs";
import path from "node:path";
import { changeLocalResource } from "./services/localFileService";
import { withinPath } from "./services/resourceRecords";
import { 恢复已移除索引 } from "./services/appDataService";
import { 识别外部资源, 外部资源授权路径, 资源所在目录 } from "./services/externalPaths";
import type { 操作结果, 阅读资源结果 } from "./preload";
import {
  读取压缩包单张图片,
  closeStoredZipHandles,
  读取压缩包图片列表,
  读取压缩包快速页数,
  是压缩包服务错误,
} from "./services/archiveService";
import {
  添加或更新根目录,
  添加拖入根目录,
  添加虚拟文件夹项目,
  添加收藏,
  保存阅读进度,
  记录临时打开,
  移除临时打开,
  当前页已书签,
  切换书签,
  创建书架,
  创建虚拟文件夹,
  删除书架,
  删除虚拟文件夹,
  清理失效资源记录,
  清空虚拟文件夹项目,
  移除书签,
  移除根目录,
  移除虚拟文件夹项目,
  移除虚拟文件夹项目列表,
  移动虚拟文件夹项目,
  移动虚拟文件夹项目列表,
  移除收藏,
  移除最近打开,
  重排书签,
  重排书架,
  重排根目录,
  重排收藏,
  重排虚拟文件夹,
  重排虚拟文件夹项目,
  删除标签,
  获取书签列表,
  获取收藏列表,
  获取阅读进度,
  获取最近打开,
  读取应用数据,
  更新收藏整理信息,
  更新标签顺序,
  更新书架,
  更新虚拟文件夹,
  更新资源整理信息,
  批量添加资源标签,
  更新书签整理信息,
  更新设置,
  更新资源库状态,
  获取目录封面表,
  设置目录封面,
  type AppSettings,
  type BookmarkItem,
  type FavoriteItem,
  type ReadingProgress,
} from "./services/appDataService";
import { 获取缩略图, clearThumbnailCache, invalidateFolderCoverCache } from "./services/thumbnailService";
import { isDirectChildPath } from "./shared/folderCovers";
import { configureThumbnailDiskCache } from './services/thumbnailDiskCache';
import { getHomeArtwork, importHomeArtwork, resetHomeArtwork, saveHomeArtwork } from './services/homeArtworkService';
import { registerDataBackupIpc } from './services/dataBackupService';

const 开发服务地址 = process.env.VITE_DEV_SERVER_URL;
// DirectComposition can tear moving panorama images on Windows. Present the
// GPU-composited window through the regular swap path instead. Keep GPU
// decoding/rasterization and the existing reader cache/preload budgets.
if (process.platform === 'win32') app.commandLine.appendSwitch('disable-direct-composition');
app.setAppUserModelId("io.github.lorcinv.omicomic");
// Packaged smoke tests use an isolated profile and never display or focus a window.
const 后台验证 = process.env.OMICOMIC_TEST_HEADLESS === "1" && !!process.env.OMICOMIC_TEST_PROFILE;
if (后台验证) app.setPath("userData", path.resolve(process.env.OMICOMIC_TEST_PROFILE!));
const 已授权根目录 = new Set<string>();
const 图片扩展名 = new Set(["jpg", "jpeg", "png", "apng", "webp", "bmp", "gif"]);
const 压缩包扩展名 = new Set(["zip", "cbz", "rar", "cbr", "7z", "cb7"]);
let 当前阅读器会话Id = 0;
const readerImageRequests = new ReaderImageRequests();
const 待打开外部文件: string[] = [];
let 正在领取外部文件 = false;
let 外部打开序号 = 0;
let 等待外部打开画面: number | undefined;
let 外部打开前的后台限速: boolean | undefined;

function 前置主窗口(窗口: BrowserWindow): void {
  if (后台验证 || 等待外部打开画面 !== undefined) return;
  if (窗口.isMinimized()) 窗口.restore();
  窗口.show();
  窗口.focus();
}

function 准备外部打开画面(窗口: BrowserWindow): void {
  // A minimized window must still be able to paint before being restored.
  外部打开前的后台限速 ??= 窗口.webContents.getBackgroundThrottling();
  窗口.webContents.setBackgroundThrottling(false);
}

function 接收外部文件(文件列表: string[]): void {
  for (const 文件 of 文件列表) {
    if (文件 && !待打开外部文件.includes(文件)) 待打开外部文件.push(文件);
  }
  if (文件列表.length) 等待外部打开画面 = ++外部打开序号;
  if (!app.isReady() || !mainWindow || mainWindow.isDestroyed()) return;
  if (文件列表.length) {
    准备外部打开画面(mainWindow);
    mainWindow.webContents.send("外部文件:待打开", 等待外部打开画面);
  } else {
    前置主窗口(mainWindow);
  }
}

function 接收启动参数(参数: string[], 工作目录: string): void {
  接收外部文件(参数.slice(app.isPackaged ? 1 : 2)
    .filter(项 => 项 && !项.startsWith("-"))
    .map(项 => path.resolve(工作目录, 项)));
}

type 资源类型 = "folder" | "image" | "archive" | "pdf" | "epub" | "mobi" | "unknown";

interface 可阅读页数输入 {
  path: string;
  type: 资源类型;
}

interface 书签页预览输入 {
  sourcePath: string;
  sourceType: "folder" | "image" | "archive";
  pageIndex: number;
  pageName?: string;
  archiveInnerPath?: string;
}

function 规范化路径(目标路径: string): string {
  return path.resolve(目标路径);
}

function 查找所属根目录(目标路径: string): string | null {
  const 规范路径 = 规范化路径(目标路径);

  for (const 根目录 of 已授权根目录) {
    const 相对路径 = path.relative(根目录, 规范路径);
    if (相对路径 === "" || (相对路径 !== ".." && !相对路径.startsWith(`..${path.sep}`) && !path.isAbsolute(相对路径))) {
      return 根目录;
    }
  }

  return null;
}

async function 是已授权实际路径(目标路径: string): Promise<boolean> {
  const 根目录 = 查找所属根目录(目标路径);
  if (!根目录) return false;
  try {
    const [真实目录, 真实路径] = await Promise.all([文件系统.realpath(根目录), 文件系统.realpath(目标路径)]);
    const 相对路径 = path.relative(真实目录, 真实路径);
    return 相对路径 === "" || (相对路径 !== ".." && !相对路径.startsWith(`..${path.sep}`) && !path.isAbsolute(相对路径));
  } catch { return false; }
}


function 授权根目录列表(根目录列表: Array<{ path: string }>): void {
  for (const 根目录 of 根目录列表) {
    if (typeof 根目录.path === "string" && 根目录.path.trim() !== "") {
      已授权根目录.add(规范化路径(根目录.path));
    }
  }
}

function 是支持的图片(名称: string): boolean {
  return 图片扩展名.has(path.extname(名称).slice(1).toLowerCase());
}

function 获取图片媒体类型(名称: string): string {
  const 扩展名 = path.extname(名称).slice(1).toLowerCase();
  if (扩展名 === "jpg" || 扩展名 === "jpeg") return "image/jpeg";
  if (扩展名 === "png" || 扩展名 === "apng") return "image/png";
  if (扩展名 === "webp") return "image/webp";
  if (扩展名 === "bmp") return "image/bmp";
  if (扩展名 === "gif") return "image/gif";
  return "application/octet-stream";
}

function 读取图片像素尺寸(数据: Buffer): { width: number; height: number } | null {
  const 有效尺寸 = (width: number, height: number) => (
    Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
      ? { width, height }
      : null
  );

  if (
    数据.length >= 24
    && 数据.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 有效尺寸(数据.readUInt32BE(16), 数据.readUInt32BE(20));
  }

  if (数据.length >= 10 && (数据.subarray(0, 6).toString("ascii") === "GIF87a" || 数据.subarray(0, 6).toString("ascii") === "GIF89a")) {
    return 有效尺寸(数据.readUInt16LE(6), 数据.readUInt16LE(8));
  }

  if (数据.length >= 26 && 数据.subarray(0, 2).toString("ascii") === "BM") {
    return 有效尺寸(Math.abs(数据.readInt32LE(18)), Math.abs(数据.readInt32LE(22)));
  }

  if (数据.length >= 30 && 数据.subarray(0, 4).toString("ascii") === "RIFF" && 数据.subarray(8, 12).toString("ascii") === "WEBP") {
    const 块类型 = 数据.subarray(12, 16).toString("ascii");
    if (块类型 === "VP8X") {
      const width = 1 + 数据.readUIntLE(24, 3);
      const height = 1 + 数据.readUIntLE(27, 3);
      return 有效尺寸(width, height);
    }
    if (块类型 === "VP8 " && 数据.length >= 30 && 数据[23] === 0x9d && 数据[24] === 0x01 && 数据[25] === 0x2a) {
      return 有效尺寸(数据.readUInt16LE(26) & 0x3fff, 数据.readUInt16LE(28) & 0x3fff);
    }
    if (块类型 === "VP8L" && 数据.length >= 25 && 数据[20] === 0x2f) {
      const width = 1 + 数据[21] + ((数据[22] & 0x3f) << 8);
      const height = 1 + (数据[22] >> 6) + (数据[23] << 2) + ((数据[24] & 0x0f) << 10);
      return 有效尺寸(width, height);
    }
  }

  if (数据.length >= 4 && 数据[0] === 0xff && 数据[1] === 0xd8) {
    const SOF标记 = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
    let 偏移 = 2;
    while (偏移 + 8 < 数据.length) {
      while (偏移 < 数据.length && 数据[偏移] !== 0xff) 偏移 += 1;
      while (偏移 < 数据.length && 数据[偏移] === 0xff) 偏移 += 1;
      if (偏移 >= 数据.length) break;
      const 标记 = 数据[偏移];
      偏移 += 1;
      if (标记 === 0xd8 || 标记 === 0xd9 || (标记 >= 0xd0 && 标记 <= 0xd7)) continue;
      if (偏移 + 2 > 数据.length) break;
      const 段长度 = 数据.readUInt16BE(偏移);
      if (段长度 < 2 || 偏移 + 段长度 > 数据.length) break;
      if (SOF标记.has(标记) && 段长度 >= 7) {
        return 有效尺寸(数据.readUInt16BE(偏移 + 5), 数据.readUInt16BE(偏移 + 3));
      }
      偏移 += 段长度;
    }
  }

  return null;
}

function 是整理信息输入(输入: unknown): 输入 is { note?: string; tags?: string[] } {
  return typeof 输入 === "object"
    && 输入 !== null
    && (!("note" in 输入) || typeof 输入.note === "string")
    && (!("tags" in 输入) || (
      Array.isArray(输入.tags)
      && 输入.tags.every((标签) => typeof 标签 === "string")
    ));
}

function 是资源整理信息输入(输入: unknown): 输入 is {
  resourceKey: string;
  sourcePath: string;
  sourceType: 资源类型;
  title: string;
  note?: string;
  tags?: string[];
} {
  return 是整理信息输入(输入)
    && "resourceKey" in 输入
    && "sourcePath" in 输入
    && "sourceType" in 输入
    && "title" in 输入
    && typeof 输入.resourceKey === "string"
    && typeof 输入.sourcePath === "string"
    && typeof 输入.title === "string"
    && (
      输入.sourceType === "folder"
      || 输入.sourceType === "image"
      || 输入.sourceType === "archive"
      || 输入.sourceType === "pdf"
      || (输入.sourceType === "epub" || 输入.sourceType==="mobi")
      || 输入.sourceType === "unknown"
    );
}

function 是虚拟文件夹项目输入(输入: unknown): 输入 is {
  resourceKey: string;
  sourcePath: string;
  sourceType: 资源类型;
  title: string;
} {
  return typeof 输入 === "object"
    && 输入 !== null
    && "resourceKey" in 输入
    && "sourcePath" in 输入
    && "sourceType" in 输入
    && "title" in 输入
    && typeof 输入.resourceKey === "string"
    && typeof 输入.sourcePath === "string"
    && typeof 输入.title === "string"
    && (
      输入.sourceType === "folder"
      || 输入.sourceType === "image"
      || 输入.sourceType === "archive"
      || 输入.sourceType === "pdf"
      || (输入.sourceType === "epub" || 输入.sourceType==="mobi")
      || 输入.sourceType === "unknown"
    );
}

function 筛选虚拟文件夹项目输入列表(输入: unknown): Array<{
  resourceKey: string;
  sourcePath: string;
  sourceType: 资源类型;
  title: string;
}> {
  if (!Array.isArray(输入)) return [];
  return 输入.filter(是虚拟文件夹项目输入);
}

function 是支持的压缩包(名称: string): boolean {
  return 压缩包扩展名.has(path.extname(名称).slice(1).toLowerCase());
}

async function 统计文件夹第一层图片数量(文件夹路径: string): Promise<number> {
  const 目录项 = await 文件系统.readdir(文件夹路径, { withFileTypes: true });
  return 目录项.filter((项目) => 项目.isFile() && 是支持的图片(项目.name)).length;
}

async function 获取可阅读页数(输入: 可阅读页数输入): Promise<number | null> {
  if (输入.type === "folder") {
    return 统计文件夹第一层图片数量(输入.path);
  }

  if (输入.type === "image") {
    return 统计文件夹第一层图片数量(path.dirname(输入.path));
  }

  if (输入.type === "archive") {
    if (!是支持的压缩包(输入.path)) return null;
    return 读取压缩包快速页数(输入.path);
  }

  return null;
}

function 创建页面DataUrl(图片数据: Buffer, 显示名称: string): string {
  const 媒体类型 = 获取图片媒体类型(显示名称);
  return `data:${媒体类型};base64,${图片数据.toString("base64")}`;
}

function 缩小书签预览回退(图片数据: Buffer, 显示名称: string): string {
  if (图片数据.length > 64 * 1024 * 1024 || !safeRasterImage(图片数据, 100_000_000, 16384)) {
    throw new Error("PREVIEW_TOO_LARGE");
  }
  const 原图 = nativeImage.createFromBuffer(图片数据);
  if (!原图.isEmpty()) {
    const 尺寸 = 原图.getSize();
    const 最大边 = Math.max(尺寸.width, 尺寸.height);
    const 输出图 = 最大边 > 360
      ? 原图.resize({
          width: Math.max(1, Math.round(尺寸.width * (360 / 最大边))),
          height: Math.max(1, Math.round(尺寸.height * (360 / 最大边))),
          quality: "good",
        })
      : 原图;
    return 输出图.toDataURL();
  }
  return 创建页面DataUrl(图片数据, 显示名称);
}

async function 读取文件夹书签页预览(输入: 书签页预览输入, 来源路径: string): Promise<string> {
  const 图片目录 = 输入.sourceType === "folder" ? 来源路径 : path.dirname(来源路径);
  if (!(await 是已授权实际路径(图片目录))) {
    throw new Error("PATH_NOT_ALLOWED");
  }

  let 目标名称 = "";
  let 目标路径 = "";
  let 文件状态: Awaited<ReturnType<typeof 文件系统.stat>> | null = null;

  if (
    typeof 输入.pageName === "string"
    && 输入.pageName.length > 0
    && !输入.pageName.includes("/")
    && !输入.pageName.includes("\\")
    && 输入.pageName !== "."
    && 输入.pageName !== ".."
    && 是支持的图片(输入.pageName)
  ) {
    const 候选路径 = path.join(图片目录, 输入.pageName);
    if (path.dirname(候选路径) === 图片目录 && await 是已授权实际路径(候选路径)) {
      try {
        const 候选状态 = await 文件系统.stat(候选路径);
        if (候选状态.isFile()) {
          目标名称 = 输入.pageName;
          目标路径 = 候选路径;
          文件状态 = 候选状态;
        }
      } catch {
        // Fall back to directory listing if the bookmarked filename moved or changed.
      }
    }
  }

  if (!文件状态) {
    const 目录项 = await 文件系统.readdir(图片目录, { withFileTypes: true });
    const 图片名称 = 目录项
      .filter((项目) => 项目.isFile() && 是支持的图片(项目.name))
      .map((项目) => 项目.name)
      .sort(compareWindowsNatural);

    if (图片名称.length === 0) {
      throw new Error("NO_BOOKMARK_IMAGES");
    }

    const 按名称匹配索引 = 输入.pageName
      ? 图片名称.findIndex((名称) => 名称 === 输入.pageName)
      : -1;
    const 目标索引 = 按名称匹配索引 >= 0
      ? 按名称匹配索引
      : Math.floor(输入.pageIndex);
    if (!Number.isFinite(目标索引) || 目标索引 < 0 || 目标索引 >= 图片名称.length) {
      throw new Error("BOOKMARK_PAGE_OUT_OF_RANGE");
    }

    目标名称 = 图片名称[目标索引];
    目标路径 = path.join(图片目录, 目标名称);
    if (!(await 是已授权实际路径(目标路径))) {
      throw new Error("PATH_NOT_ALLOWED");
    }
    文件状态 = await 文件系统.stat(目标路径);
  }

  if (文件状态.size > 256 * 1024 * 1024) {
    throw new Error("IMAGE_TOO_LARGE");
  }

  try {
    const data = await pagePreview(
      JSON.stringify([目标路径, statSignature(文件状态)]),
      目标路径,
      读取图片像素尺寸,
    );
    return data.url;
  } catch (错误) {
    const 错误消息 = 错误 instanceof Error ? 错误.message : "";
    if (错误消息 === "PREVIEW_TOO_LARGE" || 错误消息 === "IMAGE_TOO_LARGE" || 错误消息 === "PATH_NOT_ALLOWED") {
      throw 错误;
    }
    const 图片数据 = await 文件系统.readFile(目标路径);
    return 缩小书签预览回退(图片数据, 目标名称);
  }
}

async function 读取压缩包书签页预览(输入: 书签页预览输入, 来源路径: string): Promise<string> {
  if (!是支持的压缩包(来源路径)) {
    throw new Error("UNSUPPORTED_ARCHIVE");
  }

  let 内部路径 = typeof 输入.archiveInnerPath === "string" && 输入.archiveInnerPath.trim() !== ""
    ? 输入.archiveInnerPath
    : "";

  if (!内部路径) {
    const 图片列表 = await 读取压缩包图片列表(来源路径);
    const 按名称匹配索引 = 输入.pageName
      ? 图片列表.findIndex((图片) => 图片.virtualPath === 输入.pageName)
      : -1;
    const 目标索引 = 按名称匹配索引 >= 0
      ? 按名称匹配索引
      : Math.floor(输入.pageIndex);
    if (!Number.isFinite(目标索引) || 目标索引 < 0 || 目标索引 >= 图片列表.length) {
      throw new Error("BOOKMARK_PAGE_OUT_OF_RANGE");
    }
    内部路径 = 图片列表[目标索引].virtualPath;
  }

  if (!是支持的图片(内部路径)) {
    throw new Error("INVALID_ARCHIVE_PAGE");
  }

  const mime = 获取图片媒体类型(内部路径);
  const stamp = statSignature(await 文件系统.stat(来源路径));
  const archive = {
    innerPath: 内部路径,
    load: (signal: AbortSignal, priority: "foreground" | "background") =>
      读取压缩包单张图片(来源路径, 内部路径, undefined, priority, false, signal),
  };

  try {
    const data = await pagePreview(
      JSON.stringify([来源路径, stamp, 内部路径]),
      内部路径,
      读取图片像素尺寸,
      (signal) => readCachedDesktopArchiveBytes(来源路径, mime, stamp, archive, signal),
    );
    return data.url;
  } catch (错误) {
    const 错误消息 = 错误 instanceof Error ? 错误.message : "";
    if (
      是压缩包服务错误(错误)
      || 错误消息 === "PREVIEW_TOO_LARGE"
      || 错误消息 === "BOOKMARK_PAGE_OUT_OF_RANGE"
      || 错误消息 === "ARCHIVE_IMAGE_TOO_LARGE"
      || 错误消息 === "ARCHIVE_ENCRYPTED"
    ) {
      throw 错误;
    }
    const 图片数据 = await 读取压缩包单张图片(来源路径, 内部路径);
    return 缩小书签预览回退(图片数据, 内部路径);
  }
}

async function 生成书签页预览(
  预览输入: Omit<书签页预览输入, "sourceType"> & { sourceType: "folder" | "image" | "archive" | "pdf" | "epub" | "mobi" },
  来源路径: string,
): Promise<string> {
  if (预览输入.sourceType === "pdf" || 预览输入.sourceType === "epub" || 预览输入.sourceType === "mobi") {
    return "";
  }
  const 请求: 书签页预览输入 = {
    sourcePath: 预览输入.sourcePath,
    sourceType: 预览输入.sourceType,
    pageIndex: 预览输入.pageIndex,
    pageName: 预览输入.pageName,
    archiveInnerPath: 预览输入.archiveInnerPath,
  };
  return 请求.sourceType === "archive"
    ? 读取压缩包书签页预览(请求, 来源路径)
    : 读取文件夹书签页预览(请求, 来源路径);
}

async function 读取原始阅读资源(输入: unknown): Promise<操作结果<阅读资源结果>> {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("path" in 输入)
      || !("type" in 输入)
      || typeof 输入.path !== "string"
      || (
        输入.type !== "folder"
        && 输入.type !== "image"
        && 输入.type !== "archive"
        && 输入.type !== "pdf"
        && (输入.type !== "epub" && 输入.type!=="mobi")
      )
    ) {
      return {
        ok: false,
        error: { code: "INVALID_RESOURCE", message: "无法打开该阅读资源。" },
      };
    }

    const 资源路径 = 规范化路径(输入.path);
    if (!(await 是已授权实际路径(资源路径))) {
      return {
        ok: false,
        error: { code: "PATH_NOT_ALLOWED", message: "当前文件不在已授权的漫画目录内。" },
      };
    }

    if (输入.type === "pdf" || (输入.type === "epub" || 输入.type==="mobi")) {
      // The document worker discovers pages lazily; never parse a large document on the main thread.
      return { ok: true, data: {
        key: `${输入.type}:${资源路径}`, resourceKey: `${输入.type}:${资源路径}`,
        title: path.basename(资源路径), sourcePath: 资源路径, sourceType: 输入.type,
        pages: [], total: 0,
      } };
    }

    if (输入.type === "archive") {
      if (!是支持的压缩包(资源路径)) {
        return {
          ok: false,
          error: { code: "UNSUPPORTED_ARCHIVE", message: "压缩包格式不受支持。" },
        };
      }

      try {
        const 压缩包图片 = await 读取压缩包图片列表(资源路径);
        if (压缩包图片.length === 0) {
          return {
            ok: false,
            error: { code: "NO_ARCHIVE_IMAGES", message: "压缩包内未找到可阅读图片。" },
          };
        }

        const 页面 = 压缩包图片.map((图片, 索引) => ({
          index: 索引,
          name: 图片.archiveChain?.join(" / ") ?? 图片.virtualPath,
          sourcePath: 资源路径,
          virtualPath: 图片.virtualPath,
          archiveInnerPath: 图片.virtualPath,
          modifiedAt: 图片.modifiedAt,
          type: "archive-image" as const,
        }));

        return {
          ok: true,
          data: {
            key: `archive:${资源路径}`,
            resourceKey: `archive:${资源路径}`,
            title: path.basename(资源路径),
            sourcePath: 资源路径,
            sourceType: "archive" as const,
            pages: 页面,
            total: 页面.length,
          },
        };
      } catch (错误) {
        const 是加密压缩包 = 是压缩包服务错误(错误) && 错误.code === "ARCHIVE_ENCRYPTED";
        return {
          ok: false,
          error: {
            code: 是加密压缩包 ? "ARCHIVE_ENCRYPTED" : "ARCHIVE_READ_FAILED",
            message: 是加密压缩包
              ? "暂不支持加密压缩包。"
              : "压缩包读取失败，文件可能已损坏或格式不受支持。",
          },
        };
      }
    }

    if (输入.type === "image" && !是支持的图片(资源路径)) {
      return {
        ok: false,
        error: { code: "UNSUPPORTED_IMAGE", message: "该图片格式暂不受支持。" },
      };
    }

    const 图片目录 = 输入.type === "folder" ? 资源路径 : path.dirname(资源路径);
    const 图片资源Key = `folder:${图片目录}`;
    if (!(await 是已授权实际路径(图片目录))) {
      return {
        ok: false,
        error: { code: "PATH_NOT_ALLOWED", message: "无法读取未添加目录中的图片。" },
      };
    }

    try {
      const 图片名称 = await listDirectoryImages(图片目录, { authorizedRoot: 查找所属根目录(图片目录)!, sortNames: false });

      if (图片名称.length === 0) {
        return {
          ok: false,
          error: { code: "NO_IMAGES", message: "未在该文件夹中找到可阅读图片。" },
        };
      }

      const 页面 = 图片名称.map((名称, 索引) => ({
        index: 索引,
        name: 名称,
        sourcePath: path.join(图片目录, 名称),
        type: "folder-image" as const,
      }));

      if (输入.type === "image") {
        const 规范资源路径 = process.platform === "win32"
          ? 资源路径.toLocaleLowerCase()
          : 资源路径;
        const 选中图片仍然存在 = 页面.some((项目) => {
          const 页面路径 = process.platform === "win32"
            ? 项目.sourcePath.toLocaleLowerCase()
            : 项目.sourcePath;
          return 页面路径 === 规范资源路径;
        });

        if (!选中图片仍然存在) {
          return {
            ok: false,
            error: { code: "IMAGE_NOT_FOUND", message: "无法打开该图片，文件可能已被移动或删除。" },
          };
        }
      }

      return {
        ok: true,
        data: {
          key: 图片资源Key,
          resourceKey: 图片资源Key,
          title: path.basename(图片目录) || 图片目录,
          sourcePath: 资源路径,
          sourceType: 输入.type,
          pages: 页面,
          total: 页面.length,
        },
      };
    } catch {
      return {
        ok: false,
        error: {
          code: "READ_IMAGES_FAILED",
          message: "无法读取该文件夹中的图片，请检查权限或路径是否存在。",
        },
      };
    }
  }

async function 读取阅读资源(输入: unknown, overrideSort?: PageSort): Promise<操作结果<阅读资源结果>> {
  const result = await foregroundWork(() => 读取原始阅读资源(输入));
  if (!result.ok) return result;
  // The manifest, sort and reader initialization share this fresh snapshot.
  // Avoid sending the complete library back to the reader in another round trip.
  const data = await 读取应用数据();
  const progress = data.readingProgress[result.data.resourceKey] ?? null;
  result.data.readerInit = { settings: data.settings, progress };
  if (result.data.sourceType === "pdf" || (result.data.sourceType === "epub" || result.data.sourceType==="mobi")) return result;
  const mode = overrideSort ?? normalizePageSort(progress?.readerViewState?.pageSort);
  if ((mode.startsWith("time") || progress?.readerViewState?.pageSort?.startsWith("time")) && result.data.sourceType !== "archive") {
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(24, result.data.pages.length) }, async () => {
      while (cursor < result.data.pages.length) {
        const page = result.data.pages[cursor++];
        try { page.modifiedAt = (await 文件系统.stat(page.sourcePath)).mtimeMs; } catch { /* Missing dates sort last, by stable name. */ }
      }
    }));
  }
  result.data.pages = sortReaderPages(result.data.pages, mode);
  return result;
}

function 注册安全通道(): void {
  registerDataBackupIpc(data => {
    已授权根目录.clear();
    data.library.roots.forEach(root => 已授权根目录.add(root.path));
    cancelLibraryCatalogScans();
    clearThumbnailCache();
  });
  ipcMain.handle("阅读:页面排序", async (_event, input: { path?: unknown; type?: unknown; mode?: unknown; currentPageId?: unknown }) => {
    if (!input || typeof input.currentPageId !== "string" || normalizePageSort(input.mode) !== input.mode || !["folder", "image", "archive"].includes(String(input.type))) return { ok: false, error: { code: "INVALID_READER_SORT", message: "此资源不支持图片页面排序。" } };
    try {
      const result = await 读取阅读资源(input, input.mode as PageSort);
      if (!result.ok) return result;
      const progress = await 切换阅读页面顺序(result.data, input.mode as PageSort, input.currentPageId);
      result.data.requestedPageId = progress.currentPageId;
      return { ok: true, data: { resource: result.data, progress } };
    } catch (error) { return { ok: false, error: { code: "READER_SORT_FAILED", message: error instanceof Error ? error.message : "页面排序未保存，请重试。" } }; }
  });
  ipcMain.handle("资源:文件操作", async (event, input: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame) return { ok: false, error: { code: "UNTRUSTED_FRAME", message: "不允许从文档内容操作文件。" } };
    try {
      const result = await changeLocalResource(input as Parameters<typeof changeLocalResource>[0], [...已授权根目录]);
      if (result.newPath) {
        for (const grant of result.appData.externalReadGrants) 已授权根目录.add(grant.sourcePath);
      }
      return { ok: true, data: result };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const message = code === "ENOENT" ? "文件已不存在，请刷新目录。" : code === "EPERM" || code === "EACCES" || code === "EBUSY"
        ? "文件正在使用或没有写入权限，请关闭阅读器或占用文件的程序后重试。" : error instanceof Error ? error.message : "文件操作失败。";
      return { ok: false, error: { code: "LOCAL_FILE_OPERATION_FAILED", message } };
    }
  });
  ipcMain.handle("资源:恢复索引", async () => {
    try { return { ok: true, data: await 恢复已移除索引() }; }
    catch { return { ok: false, error: { code: "RESTORE_INDEX_FAILED", message: "恢复索引失败。" } }; }
  });
  ipcMain.handle("外部文件:领取", async () => {
    if (正在领取外部文件 || 待打开外部文件.length === 0) return { ok: true, data: null };
    正在领取外部文件 = true;
    const 路径 = 待打开外部文件.shift()!;
    try {
      const 输入 = await 识别外部资源(路径);
      已授权根目录.add(外部资源授权路径({ sourcePath: 输入.path, sourceType: 输入.type }));
      const 结果 = await 读取阅读资源(输入);
      if (!结果.ok) return 结果;
      const resource = 结果.data;
      const 数据 = await 读取应用数据();
      const 已有进度 = 数据.readingProgress[resource.resourceKey];
      const 起始页 = 输入.type === "image"
        ? Math.max(0, resource.pages.findIndex(页 => 页.sourcePath === 输入.path))
        : resource.pages.length ? resolvePageIndex(resource.pages, 已有进度?.currentPageId, 已有进度?.currentPageName, 已有进度?.currentPageIndex ?? 0) : 已有进度?.currentPageIndex ?? 0;
      const initialPageIndex = Math.min(起始页, resource.total > 0 ? resource.total - 1 : Number.MAX_SAFE_INTEGER);
      await 记录临时打开({ resourceKey: resource.resourceKey, sourcePath: resource.sourcePath,
        sourceType: resource.sourceType, title: resource.title, currentPageIndex: initialPageIndex,
        totalPages: Math.max(1, resource.total), updatedAt: Date.now() });
      if (resource.total > 0) {
        resource.requestedPageId = pageIdentity(resource.pages[initialPageIndex]);
        await 保存阅读进度({ resourceKey: resource.resourceKey, sourcePath: resource.sourcePath,
          sourceType: resource.sourceType, title: resource.title, currentPageIndex: initialPageIndex,
          currentPageId: resource.requestedPageId,
          totalPages: resource.total, currentPageName: resource.pages[initialPageIndex]?.name,
          percent: Math.round((initialPageIndex + 1) / resource.total * 100),
          completed: initialPageIndex >= resource.total - 1, hasStartedReading: true,
          firstReadAt: 已有进度?.firstReadAt ?? Date.now(), updatedAt: Date.now(),
          readerViewState: 已有进度?.readerViewState });
      }
      return { ok: true, data: { resource, initialPageIndex } };
    } catch {
      return { ok: false, error: { code: "EXTERNAL_OPEN_FAILED", message: `无法打开文件：${path.basename(路径)}。请检查文件是否存在及格式是否受支持。` } };
    } finally {
      正在领取外部文件 = false;
    }
  });
  ipcMain.on("外部文件:监听就绪", 事件 => {
    if (事件.sender === mainWindow?.webContents && 等待外部打开画面 !== undefined) {
      事件.sender.send("外部文件:待打开", 等待外部打开画面);
    }
  });
  ipcMain.on("外部文件:画面就绪", (事件, 序号: unknown) => {
    if (!mainWindow || 事件.sender !== mainWindow.webContents || 等待外部打开画面 === undefined || 序号 !== 等待外部打开画面) return;
    等待外部打开画面 = undefined;
    前置主窗口(mainWindow);
    if (外部打开前的后台限速 !== undefined) mainWindow.webContents.setBackgroundThrottling(外部打开前的后台限速);
    外部打开前的后台限速 = undefined;
  });
  ipcMain.handle('主界面:获取图案', async () => ({ ok: true, data: await getHomeArtwork() }));
  ipcMain.handle('主界面:选择图案', async event => {
    try {
      const options = { title: '选择主界面图案', properties: ['openFile'] as Array<'openFile'>,
        filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }] };
      const parent = BrowserWindow.fromWebContents(event.sender);
      const selection = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
      if (selection.canceled || !selection.filePaths[0]) return { ok: true, data: null };
      const artwork = await importHomeArtwork(selection.filePaths[0], url => event.sender.executeJavaScript(`new Promise((resolve, reject) => {
        const image = new Image();
        const timer = setTimeout(() => { image.src = ''; reject(new Error('IMAGE_TIMEOUT')); }, 15000);
        image.onerror = () => { clearTimeout(timer); reject(new Error('INVALID_IMAGE')); };
        image.onload = () => {
          clearTimeout(timer);
          try {
            const scale = Math.min(1, 2400 / Math.max(image.naturalWidth, image.naturalHeight));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
            canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL('image/png'));
          } catch (error) { reject(error); }
        };
        image.src = ${JSON.stringify(url)};
      })`));
      return { ok: true, data: artwork };
    } catch (error) {
      return { ok: false, error: { code: 'HOME_ARTWORK_IMPORT_FAILED', message: error instanceof Error && ['请选择 20 MB 以内的图片。', '图片无法读取或尺寸过大，请换一张图片。'].includes(error.message) ? error.message : '主界面图案保存失败，请重试。' } };
    }
  });
  ipcMain.handle('主界面:恢复图案', async () => {
    try { return { ok: true, data: await resetHomeArtwork() }; }
    catch { return { ok: false, error: { code: 'HOME_ARTWORK_RESET_FAILED', message: '恢复默认图案失败，请重试。' } }; }
  });
  ipcMain.handle('主界面:保存图案', async (_event, input) => {
    try { return { ok: true, data: await saveHomeArtwork(input) }; }
    catch { return { ok: false, error: { code: 'HOME_ARTWORK_SAVE_FAILED', message: '图案保存失败，请检查裁剪范围后重试。' } }; }
  });
  ipcMain.handle("外部文件:选择", async 事件 => {
    try {
      const 选项 = { title: "直接打开文件", properties: ["openFile", "multiSelections"] as Array<"openFile" | "multiSelections">,
        filters: [{ name: "漫画、图片与文档", extensions: ["jpg", "jpeg", "png", "apng", "webp", "bmp", "gif", "zip", "cbz", "rar", "cbr", "7z", "cb7", ...documentFormats.keys()] }] };
      const 窗口 = BrowserWindow.fromWebContents(事件.sender);
      const 结果 = 窗口 ? await dialog.showOpenDialog(窗口, 选项) : await dialog.showOpenDialog(选项);
      if (!结果.canceled) 接收外部文件(结果.filePaths);
      return { ok: true, data: null };
    } catch { return { ok: false, error: { code: "OPEN_DIALOG_FAILED", message: "无法打开文件选择窗口。" } }; }
  });
  ipcMain.handle("外部文件:移除引用", async (_事件, key: unknown) => {
    if (typeof key !== "string" || !key) return { ok: false, error: { code: "INVALID_KEY", message: "临时记录标识无效。" } };
    try {
      await 移除临时打开(key);
      return { ok: true, data: null };
    } catch { return { ok: false, error: { code: "REMOVE_TEMP_FAILED", message: "临时引用移除失败。" } }; }
  });
  ipcMain.handle("外部文件:加入资源库", async (_事件, key: unknown) => {
    try {
      const 数据 = await 读取应用数据();
      const 项目 = 数据.temporaryOpened.find(项 => 项.resourceKey === key) ?? 数据.recentOpened.find(项 => 项.resourceKey === key);
      if (!项目) throw new Error("记录不存在");
      const 目录 = 资源所在目录(项目);
      if (!(await 文件系统.stat(目录)).isDirectory()) throw new Error("目录不存在");
      await 添加或更新根目录(目录, path.basename(目录) || 目录);
      已授权根目录.add(目录);
      return { ok: true, data: await 读取应用数据() };
    } catch { return { ok: false, error: { code: "PROMOTE_TEMP_FAILED", message: "无法将所在目录加入资源库，请检查原目录是否仍然存在。" } }; }
  });
  ipcMain.handle('外部文件:浏览目录', async (_event, input: unknown) => {
    try {
      if (!input || typeof input !== 'object' || !('sourcePath' in input) || typeof input.sourcePath !== 'string' || !path.isAbsolute(input.sourcePath)) throw new Error('资源路径无效。');
      const sourcePath = 规范化路径(input.sourcePath), data = await 读取应用数据();
      const known = [...data.temporaryOpened,...data.recentOpened,...data.favorites,...data.bookmarks,...Object.values(data.resourceMeta),...Object.values(data.readingProgress),...data.virtualFolders.flatMap(folder=>folder.items)]
        .some(item => 规范化路径(item.sourcePath) === sourcePath);
      if (!known && !await 是已授权实际路径(sourcePath)) throw new Error('请先打开该资源，再浏览所在目录。');
      const exactRoot = data.library.roots.find(root => 规范化路径(root.path) === sourcePath);
      const target = await 文件系统.realpath(exactRoot ? sourcePath : path.dirname(sourcePath));
      if (!(await 文件系统.stat(target)).isDirectory()) throw new Error('所在目录无法访问。');
      const existingRoot = 查找所属根目录(target);
      if (!existingRoot) 已授权根目录.add(target);
      return {ok:true,data:{path:target,rootPath:existingRoot ?? target}};
    } catch (error) { return {ok:false,error:{code:'BROWSE_DIRECTORY_FAILED',message:error instanceof Error?error.message:'所在目录无法打开。'}}; }
  });
  ipcMain.handle("应用:获取信息", async () => {
    const metadata = JSON.parse(await 文件系统.readFile(path.join(app.getAppPath(), "package.json"), "utf8"));
    return { name: "OmiComic", version: metadata.desktopVersion || app.getVersion(), platform: process.platform, arch: process.arch, externalOpenRequestId: 等待外部打开画面 };
  });

  ipcMain.handle("窗口:设置全屏", (事件, enabled: unknown) => {
    if (typeof enabled !== "boolean") {
      return {
        ok: false,
        error: { code: "INVALID_FULLSCREEN_STATE", message: "全屏状态无效。" },
      };
    }

    const 窗口 = BrowserWindow.fromWebContents(事件.sender);
    if (!窗口) {
      return {
        ok: false,
        error: { code: "WINDOW_NOT_FOUND", message: "无法找到当前窗口。" },
      };
    }

    窗口.setFullScreen(enabled);
    return { ok: true, data: 窗口.isFullScreen() };
  });

  ipcMain.handle("窗口:是否全屏", (事件) => {
    const 窗口 = BrowserWindow.fromWebContents(事件.sender);
    if (!窗口) {
      return {
        ok: false,
        error: { code: "WINDOW_NOT_FOUND", message: "无法找到当前窗口。" },
      };
    }

    return { ok: true, data: 窗口.isFullScreen() };
  });

  ipcMain.on("窗口:最小化", (事件) => {
    BrowserWindow.fromWebContents(事件.sender)?.minimize();
  });

  ipcMain.handle("窗口:切换最大化", (事件) => {
    const 窗口 = BrowserWindow.fromWebContents(事件.sender);
    if (!窗口) {
      return {
        ok: false,
        error: { code: "WINDOW_NOT_FOUND", message: "无法找到当前窗口。" },
      };
    }

    if (窗口.isMaximized()) 窗口.unmaximize();
    else 窗口.maximize();
    return { ok: true, data: 窗口.isMaximized() };
  });

  ipcMain.handle("窗口:是否最大化", (事件) => {
    const 窗口 = BrowserWindow.fromWebContents(事件.sender);
    if (!窗口) {
      return {
        ok: false,
        error: { code: "WINDOW_NOT_FOUND", message: "无法找到当前窗口。" },
      };
    }

    return { ok: true, data: 窗口.isMaximized() };
  });

  ipcMain.on("窗口:关闭", (事件) => {
    BrowserWindow.fromWebContents(事件.sender)?.close();
  });

  ipcMain.handle("数据:获取应用数据", async () => {
    try {
      const 数据 = await 读取应用数据();
      授权根目录列表(数据.library.roots);
      for (const 项目 of 数据.externalReadGrants) 已授权根目录.add(外部资源授权路径(项目));
      return { ok: true, data: 数据 };
    } catch {
      return {
        ok: false,
        error: { code: "APP_DATA_READ_FAILED", message: "本地数据读取失败，已使用默认数据启动。" },
      };
    }
  });

  ipcMain.handle("数据:获取阅读初始化", async (_事件, key: unknown) => {
    if (typeof key !== "string" || !key) return { ok: false, error: { code: "INVALID_KEY", message: "阅读资源标识无效。" } };
    try {
      const { settings, readingProgress } = await 读取应用数据();
      const progress = Object.hasOwn(readingProgress, key) ? readingProgress[key] : null;
      return { ok: true, data: { settings, progress } };
    } catch {
      return { ok: false, error: { code: "APP_DATA_READ_FAILED", message: "阅读设置读取失败，请重试。" } };
    }
  });

  ipcMain.handle("数据:更新设置", async (_事件, 输入: unknown) => {
    if (typeof 输入 !== "object" || 输入 === null || Array.isArray(输入)) {
      return {
        ok: false,
        error: { code: "INVALID_SETTINGS", message: "设置数据无效。" },
      };
    }

    try {
      const 设置 = await 更新设置(输入 as Partial<AppSettings>);
      return { ok: true, data: 设置 };
    } catch {
      return {
        ok: false,
        error: { code: "SAVE_SETTINGS_FAILED", message: "设置保存失败，但不影响继续使用。" },
      };
    }
  });

  ipcMain.handle("数据:添加根目录", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("path" in 输入)
      || typeof 输入.path !== "string"
    ) {
      return {
        ok: false,
        error: { code: "INVALID_ROOT", message: "资源库目录信息无效。" },
      };
    }

    try {
      const 根路径 = 规范化路径(输入.path);
      const 名称 = "name" in 输入 && typeof 输入.name === "string"
        ? 输入.name
        : path.basename(根路径) || 根路径;
      const 根目录 = await 添加或更新根目录(根路径, 名称);
      已授权根目录.add(根目录.path);
      return { ok: true, data: 根目录 };
    } catch {
      return {
        ok: false,
        error: { code: "SAVE_ROOT_FAILED", message: "资源库目录保存失败。" },
      };
    }
  });

  ipcMain.handle("目录:拖入添加", async (_事件, 输入: unknown) => {
    if (typeof 输入 !== "string" || 输入.trim() === "" || !path.isAbsolute(输入)) {
      return { ok: false, error: { code: "INVALID_DROP", message: "请从文件管理器拖入单个文件夹。" } };
    }
    try {
      const 结果 = await 添加拖入根目录(输入);
      已授权根目录.add(结果.root.path);
      return { ok: true, data: 结果 };
    } catch (错误) {
      return { ok: false, error: { code: "IMPORT_FOLDER_FAILED", message: 错误 instanceof Error && 错误.message === "DROP_NOT_DIRECTORY"
        ? "请拖入单个文件夹，文件请使用“打开文件”。" : "目录添加失败，请检查文件夹是否存在并且可以访问。" } };
    }
  });

  ipcMain.handle("数据:移除根目录", async (_事件, 根路径输入: unknown) => {
    if (typeof 根路径输入 !== "string" || 根路径输入.trim() === "") {
      return {
        ok: false,
        error: { code: "INVALID_ROOT", message: "资源库目录路径无效。" },
      };
    }

    try {
      const 根路径 = 规范化路径(根路径输入);
      const 数据 = await 移除根目录(根路径);
      已授权根目录.delete(根路径);
      return { ok: true, data: 数据 };
    } catch {
      return {
        ok: false,
        error: { code: "REMOVE_ROOT_FAILED", message: "资源库目录移除失败，未删除任何真实漫画文件。" },
      };
    }
  });

  ipcMain.handle("数据:重排根目录", async (_事件, orderedPaths: unknown) => {
    if (!Array.isArray(orderedPaths) || !orderedPaths.every((根路径) => typeof 根路径 === "string")) {
      return {
        ok: false,
        error: { code: "INVALID_ROOT_ORDER", message: "资源目录排序数据无效。" },
      };
    }

    try {
      return { ok: true, data: await 重排根目录(orderedPaths) };
    } catch {
      return {
        ok: false,
        error: { code: "REORDER_ROOTS_FAILED", message: "资源目录顺序保存失败，未改动任何本地文件。" },
      };
    }
  });

  ipcMain.handle("数据:更新资源库状态", async (_事件, 输入: unknown) => {
    if (typeof 输入 !== "object" || 输入 === null || Array.isArray(输入)) {
      return {
        ok: false,
        error: { code: "INVALID_LIBRARY_STATE", message: "资源库状态无效。" },
      };
    }

    const 状态 = 输入 as { lastActiveRootPath?: unknown; lastCurrentPath?: unknown };
    try {
      await 更新资源库状态({
        lastActiveRootPath: typeof 状态.lastActiveRootPath === "string"
          ? 规范化路径(状态.lastActiveRootPath)
          : undefined,
        lastCurrentPath: typeof 状态.lastCurrentPath === "string"
          ? 规范化路径(状态.lastCurrentPath)
          : undefined,
      });
      return { ok: true, data: null };
    } catch {
      return {
        ok: false,
        error: { code: "SAVE_LIBRARY_STATE_FAILED", message: "资源库状态保存失败。" },
      };
    }
  });

  ipcMain.handle("数据:设置目录封面", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || Array.isArray(输入)
      || !("folderPath" in 输入)
      || typeof 输入.folderPath !== "string"
      || !输入.folderPath.trim()
      || !("targetPath" in 输入)
      || (输入.targetPath !== null && (typeof 输入.targetPath !== "string" || !输入.targetPath.trim()))
    ) {
      return {
        ok: false,
        error: { code: "INVALID_FOLDER_COVER_INPUT", message: "目录封面参数无效。" },
      };
    }

    const folderPath = 规范化路径(输入.folderPath);
    if (!(await 是已授权实际路径(folderPath))) {
      return {
        ok: false,
        error: { code: "PATH_NOT_ALLOWED", message: "当前目录不在已授权的漫画目录内。" },
      };
    }

    let targetPath: string | null = null;
    if (输入.targetPath !== null) {
      targetPath = 规范化路径(输入.targetPath);
      if (!(await 是已授权实际路径(targetPath)) || !isDirectChildPath(folderPath, targetPath)) {
        return {
          ok: false,
          error: { code: "INVALID_FOLDER_COVER_TARGET", message: "封面目标必须是当前文件夹的直接子项。" },
        };
      }
    }

    try {
      const covers = await 设置目录封面(folderPath, targetPath);
      invalidateFolderCoverCache(folderPath);
      return { ok: true, data: covers };
    } catch {
      return {
        ok: false,
        error: { code: "SET_FOLDER_COVER_FAILED", message: "目录封面保存失败。" },
      };
    }
  });

  ipcMain.handle("数据:获取阅读进度", async (_事件, resourceKey: unknown) => {
    if (typeof resourceKey !== "string" || resourceKey.trim() === "") {
      return {
        ok: false,
        error: { code: "INVALID_PROGRESS_KEY", message: "阅读进度标识无效。" },
      };
    }

    try {
      return { ok: true, data: await 获取阅读进度(resourceKey) };
    } catch {
      return {
        ok: false,
        error: { code: "READ_PROGRESS_FAILED", message: "阅读进度读取失败。" },
      };
    }
  });

  ipcMain.handle("数据:保存阅读进度", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("resourceKey" in 输入)
      || !("sourcePath" in 输入)
      || !("sourceType" in 输入)
      || typeof 输入.resourceKey !== "string"
      || typeof 输入.sourcePath !== "string"
      || (
        输入.sourceType !== "folder"
        && 输入.sourceType !== "image"
        && 输入.sourceType !== "archive"
        && 输入.sourceType !== "pdf"
        && (输入.sourceType !== "epub" && 输入.sourceType!=="mobi")
      )
    ) {
      return {
        ok: false,
        error: { code: "INVALID_PROGRESS", message: "阅读进度数据无效。" },
      };
    }

    try {
      const 进度 = await 保存阅读进度(输入 as ReadingProgress & { preservePageProgress?: boolean });
      return { ok: true, data: 进度 };
    } catch {
      return {
        ok: false,
        error: { code: "SAVE_PROGRESS_FAILED", message: "阅读进度保存失败。" },
      };
    }
  });

  ipcMain.handle("数据:获取最近打开", async () => {
    try {
      return { ok: true, data: await 获取最近打开() };
    } catch {
      return {
        ok: false,
        error: { code: "READ_RECENT_FAILED", message: "最近阅读记录读取失败。" },
      };
    }
  });

  ipcMain.handle("数据:移除最近打开", async (_事件, resourceKey: unknown) => {
    if (typeof resourceKey !== "string" || resourceKey.trim() === "") {
      return {
        ok: false,
        error: { code: "INVALID_RECENT_KEY", message: "最近阅读记录标识无效。" },
      };
    }

    try {
      await 移除最近打开(resourceKey);
      return { ok: true, data: null };
    } catch {
      return {
        ok: false,
        error: { code: "REMOVE_RECENT_FAILED", message: "最近阅读记录删除失败。" },
      };
    }
  });

  ipcMain.handle("数据:获取收藏", async () => {
    try {
      return { ok: true, data: await 获取收藏列表() };
    } catch {
      return {
        ok: false,
        error: { code: "READ_FAVORITES_FAILED", message: "收藏列表读取失败。" },
      };
    }
  });

  ipcMain.handle("数据:添加收藏", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("resourceKey" in 输入)
      || !("sourcePath" in 输入)
      || !("sourceType" in 输入)
      || !("title" in 输入)
      || typeof 输入.resourceKey !== "string"
      || typeof 输入.sourcePath !== "string"
      || typeof 输入.title !== "string"
      || (
        输入.sourceType !== "folder"
        && 输入.sourceType !== "image"
        && 输入.sourceType !== "archive"
        && 输入.sourceType !== "pdf"
        && (输入.sourceType !== "epub" && 输入.sourceType!=="mobi")
      )
    ) {
      return {
        ok: false,
        error: { code: "INVALID_FAVORITE", message: "收藏数据无效。" },
      };
    }

    const 资源路径 = 规范化路径(输入.sourcePath);
    if (!查找所属根目录(资源路径)) {
      return {
        ok: false,
        error: { code: "PATH_NOT_ALLOWED", message: "当前资源不在已授权的漫画目录内。" },
      };
    }

    try {
      const 收藏 = await 添加收藏({
        resourceKey: 输入.resourceKey,
        sourcePath: 资源路径,
        sourceType: 输入.sourceType,
        title: 输入.title,
      } satisfies Omit<FavoriteItem, "addedAt" | "updatedAt" | "sortIndex">);
      return { ok: true, data: 收藏 };
    } catch {
      return {
        ok: false,
        error: { code: "SAVE_FAVORITE_FAILED", message: "收藏保存失败。" },
      };
    }
  });

  ipcMain.handle("数据:移除收藏", async (_事件, resourceKey: unknown) => {
    if (typeof resourceKey !== "string" || resourceKey.trim() === "") {
      return {
        ok: false,
        error: { code: "INVALID_FAVORITE_KEY", message: "收藏记录标识无效。" },
      };
    }

    try {
      await 移除收藏(resourceKey);
      return { ok: true, data: null };
    } catch {
      return {
        ok: false,
        error: { code: "REMOVE_FAVORITE_FAILED", message: "收藏移除失败。" },
      };
    }
  });

  ipcMain.handle("数据:更新收藏整理信息", async (_事件, resourceKey: unknown, 输入: unknown) => {
    if (typeof resourceKey !== "string" || resourceKey.trim() === "" || !是整理信息输入(输入)) {
      return {
        ok: false,
        error: { code: "INVALID_FAVORITE_META", message: "收藏备注和标签数据无效。" },
      };
    }

    try {
      const 收藏 = await 更新收藏整理信息(resourceKey, 输入);
      return { ok: true, data: 收藏 };
    } catch {
      return {
        ok: false,
        error: { code: "SAVE_FAVORITE_META_FAILED", message: "收藏备注和标签保存失败。" },
      };
    }
  });

  ipcMain.handle("数据:重排收藏", async (_事件, orderedResourceKeys: unknown) => {
    if (!Array.isArray(orderedResourceKeys) || !orderedResourceKeys.every((key) => typeof key === "string")) {
      return {
        ok: false,
        error: { code: "INVALID_FAVORITE_ORDER", message: "收藏排序数据无效。" },
      };
    }

    try {
      return { ok: true, data: await 重排收藏(orderedResourceKeys) };
    } catch {
      return {
        ok: false,
        error: { code: "REORDER_FAVORITES_FAILED", message: "收藏顺序保存失败，只会影响 OmiComic 内部显示顺序。" },
      };
    }
  });

  ipcMain.handle("数据:更新资源整理信息", async (_事件, 输入: unknown) => {
    if (!是资源整理信息输入(输入) || 输入.resourceKey.trim() === "" || 输入.sourcePath.trim() === "") {
      return {
        ok: false,
        error: { code: "INVALID_RESOURCE_META", message: "资源备注和标签数据无效。" },
      };
    }

    const 资源路径 = 规范化路径(输入.sourcePath);
    if (!查找所属根目录(资源路径)) {
      return {
        ok: false,
        error: { code: "PATH_NOT_ALLOWED", message: "当前资源不在已授权的漫画目录内。" },
      };
    }

    try {
      const 元数据 = await 更新资源整理信息({
        resourceKey: 输入.resourceKey,
        sourcePath: 资源路径,
        sourceType: 输入.sourceType,
        title: 输入.title,
        note: 输入.note,
        tags: 输入.tags,
      });
      return { ok: true, data: 元数据 };
    } catch {
      return {
        ok: false,
        error: { code: "SAVE_RESOURCE_META_FAILED", message: "资源备注和标签保存失败。" },
      };
    }
  });

  ipcMain.handle("数据:批量添加资源标签", async (_事件, inputs: unknown, addedTags: unknown) => {
    if (
      !Array.isArray(inputs)
      || !Array.isArray(addedTags)
      || !addedTags.every((标签) => typeof 标签 === "string")
    ) {
      return {
        ok: false,
        error: { code: "INVALID_RESOURCE_META", message: "批量标签数据无效。" },
      };
    }

    const 规范输入: Array<{
      resourceKey: string;
      sourcePath: string;
      sourceType: 资源类型;
      title: string;
    }> = [];
    for (const 项 of inputs) {
      if (!是资源整理信息输入(项) || 项.resourceKey.trim() === "" || 项.sourcePath.trim() === "") {
        return {
          ok: false,
          error: { code: "INVALID_RESOURCE_META", message: "资源备注和标签数据无效。" },
        };
      }
      const 资源路径 = 规范化路径(项.sourcePath);
      if (!查找所属根目录(资源路径)) {
        return {
          ok: false,
          error: { code: "PATH_NOT_ALLOWED", message: "当前资源不在已授权的漫画目录内。" },
        };
      }
      规范输入.push({
        resourceKey: 项.resourceKey,
        sourcePath: 资源路径,
        sourceType: 项.sourceType,
        title: 项.title,
      });
    }

    try {
      const 结果 = await 批量添加资源标签(规范输入, addedTags);
      return { ok: true, data: 结果 };
    } catch {
      return {
        ok: false,
        error: { code: "SAVE_RESOURCE_META_FAILED", message: "批量添加标签失败。" },
      };
    }
  });

  ipcMain.handle("数据:更新标签顺序", async (_事件, 输入: unknown) => {
    if (!Array.isArray(输入) || !输入.every((标签) => typeof 标签 === "string")) {
      return {
        ok: false,
        error: { code: "INVALID_TAG_ORDER", message: "标签顺序数据无效。" },
      };
    }

    try {
      const 标签顺序 = await 更新标签顺序(输入);
      return { ok: true, data: 标签顺序 };
    } catch {
      return {
        ok: false,
        error: { code: "SAVE_TAG_ORDER_FAILED", message: "标签顺序保存失败。" },
      };
    }
  });

  ipcMain.handle("数据:删除标签", async (_事件, 输入: unknown) => {
    if (!Array.isArray(输入) || !输入.every((标签) => typeof 标签 === "string")) {
      return {
        ok: false,
        error: { code: "INVALID_TAGS", message: "标签数据无效。" },
      };
    }

    try {
      const 数据 = await 删除标签(输入);
      return { ok: true, data: 数据 };
    } catch {
      return {
        ok: false,
        error: { code: "DELETE_TAGS_FAILED", message: "标签删除失败。" },
      };
    }
  });

  ipcMain.handle("数据:创建书架", async (_事件, 输入: unknown) => {
    if (typeof 输入 !== "object" || 输入 === null || !("name" in 输入) || typeof 输入.name !== "string") {
      return {
        ok: false,
        error: { code: "INVALID_BOOKSHELF_NAME", message: "书架栏名称不能为空。" },
      };
    }

    try {
      return { ok: true, data: await 创建书架({ name: 输入.name }) };
    } catch (错误) {
      const code = 错误 instanceof Error ? 错误.message : "CREATE_BOOKSHELF_FAILED";
      return {
        ok: false,
        error: {
          code,
          message: code === "BOOKSHELF_NAME_EXISTS" ? "已存在同名书架栏。" : "书架栏创建失败。",
        },
      };
    }
  });

  ipcMain.handle("数据:更新书架", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("id" in 输入)
      || !("name" in 输入)
      || typeof 输入.id !== "string"
      || typeof 输入.name !== "string"
    ) {
      return {
        ok: false,
        error: { code: "INVALID_BOOKSHELF", message: "书架栏数据无效。" },
      };
    }

    try {
      return { ok: true, data: await 更新书架({ id: 输入.id, name: 输入.name }) };
    } catch (错误) {
      const code = 错误 instanceof Error ? 错误.message : "UPDATE_BOOKSHELF_FAILED";
      return {
        ok: false,
        error: {
          code,
          message: code === "BOOKSHELF_NAME_EXISTS"
            ? "已存在同名书架栏。"
            : code === "INVALID_BOOKSHELF_NAME"
              ? "书架栏名称不能为空。"
              : "书架栏保存失败。",
        },
      };
    }
  });

  ipcMain.handle("数据:重排书架", async (_事件, orderedIds: unknown) => {
    if (!Array.isArray(orderedIds) || !orderedIds.every((id) => typeof id === "string")) {
      return {
        ok: false,
        error: { code: "INVALID_BOOKSHELF_ORDER", message: "书架栏排序数据无效。" },
      };
    }

    try {
      return { ok: true, data: await 重排书架(orderedIds) };
    } catch {
      return {
        ok: false,
        error: { code: "REORDER_BOOKSHELF_FAILED", message: "书架栏排序保存失败。" },
      };
    }
  });

  ipcMain.handle("数据:删除书架", async (_事件, id: unknown) => {
    if (typeof id !== "string" || id.trim() === "") {
      return {
        ok: false,
        error: { code: "INVALID_BOOKSHELF", message: "书架栏数据无效。" },
      };
    }

    try {
      return { ok: true, data: await 删除书架(id) };
    } catch (错误) {
      const code = 错误 instanceof Error ? 错误.message : "DELETE_BOOKSHELF_FAILED";
      return {
        ok: false,
        error: {
          code,
          message: code === "BOOKSHELF_MINIMUM_REQUIRED"
            ? "至少需要保留一个书架栏。"
            : "书架栏删除失败。此操作不会删除任何真实漫画文件。",
        },
      };
    }
  });

  ipcMain.handle("数据:创建虚拟文件夹", async (_事件, 输入: unknown) => {
    if (typeof 输入 !== "object" || 输入 === null || !("name" in 输入) || typeof 输入.name !== "string") {
      return {
        ok: false,
        error: { code: "INVALID_VIRTUAL_FOLDER_NAME", message: "书架名称不能为空。" },
      };
    }

    try {
      const 文件夹 = await 创建虚拟文件夹({
        name: 输入.name,
        note: "note" in 输入 && typeof 输入.note === "string" ? 输入.note : undefined,
        bookshelfId: "bookshelfId" in 输入 && typeof 输入.bookshelfId === "string" ? 输入.bookshelfId : undefined,
      });
      return { ok: true, data: 文件夹 };
    } catch (错误) {
      const code = 错误 instanceof Error ? 错误.message : "CREATE_VIRTUAL_FOLDER_FAILED";
      return {
        ok: false,
        error: {
          code,
          message: code === "VIRTUAL_FOLDER_NAME_EXISTS" ? "已存在同名书架。" : "书架创建失败。",
        },
      };
    }
  });

  ipcMain.handle("数据:更新虚拟文件夹", async (_事件, 输入: unknown) => {
    if (typeof 输入 !== "object" || 输入 === null || !("id" in 输入) || typeof 输入.id !== "string") {
      return {
        ok: false,
        error: { code: "INVALID_VIRTUAL_FOLDER", message: "书架数据无效。" },
      };
    }

    try {
      const 文件夹 = await 更新虚拟文件夹({
        id: 输入.id,
        name: "name" in 输入 && typeof 输入.name === "string" ? 输入.name : undefined,
        note: "note" in 输入 && typeof 输入.note === "string" ? 输入.note : undefined,
        coverResourceKey: "coverResourceKey" in 输入 && (typeof 输入.coverResourceKey === "string" || 输入.coverResourceKey === null)
          ? 输入.coverResourceKey
          : undefined,
      });
      return { ok: true, data: 文件夹 };
    } catch (错误) {
      const code = 错误 instanceof Error ? 错误.message : "UPDATE_VIRTUAL_FOLDER_FAILED";
      return {
        ok: false,
        error: {
          code,
          message: code === "VIRTUAL_FOLDER_NAME_EXISTS"
            ? "已存在同名书架。"
            : code === "INVALID_VIRTUAL_FOLDER_NAME"
              ? "书架名称不能为空。"
              : code === "INVALID_VIRTUAL_FOLDER_COVER"
                ? "只能将当前书架内的资源设为封面。"
                : "书架保存失败。",
        },
      };
    }
  });

  ipcMain.handle("数据:重排虚拟文件夹", async (_事件, orderedIds: unknown) => {
    if (!Array.isArray(orderedIds) || !orderedIds.every((id) => typeof id === "string")) {
      return {
        ok: false,
        error: { code: "INVALID_VIRTUAL_FOLDER_ORDER", message: "书架排序数据无效。" },
      };
    }

    try {
      return { ok: true, data: await 重排虚拟文件夹(orderedIds) };
    } catch {
      return {
        ok: false,
        error: { code: "REORDER_VIRTUAL_FOLDER_FAILED", message: "书架排序保存失败。" },
      };
    }
  });

  ipcMain.handle("数据:删除虚拟文件夹", async (_事件, id: unknown) => {
    if (typeof id !== "string" || id.trim() === "") {
      return {
        ok: false,
        error: { code: "INVALID_VIRTUAL_FOLDER", message: "书架数据无效。" },
      };
    }

    try {
      return { ok: true, data: await 删除虚拟文件夹(id) };
    } catch (错误) {
      const code = 错误 instanceof Error ? 错误.message : "DELETE_VIRTUAL_FOLDER_FAILED";
      return {
        ok: false,
        error: {
          code,
          message: code === "VIRTUAL_FOLDER_MINIMUM_REQUIRED"
            ? "至少需要保留一个书架。"
            : "书架删除失败。此操作不会删除任何真实漫画文件。",
        },
      };
    }
  });

  ipcMain.handle("数据:加入虚拟文件夹", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("folderId" in 输入)
      || !("items" in 输入)
      || typeof 输入.folderId !== "string"
      || !Array.isArray(输入.items)
    ) {
      return {
        ok: false,
        error: { code: "INVALID_VIRTUAL_FOLDER_ITEMS", message: "加入书架的数据无效。" },
      };
    }

    const 项目列表 = 筛选虚拟文件夹项目输入列表(输入.items);

    try {
      return { ok: true, data: await 添加虚拟文件夹项目(输入.folderId, 项目列表) };
    } catch (错误) {
      const code = 错误 instanceof Error ? 错误.message : "ADD_VIRTUAL_FOLDER_ITEMS_FAILED";
      return {
        ok: false,
        error: {
          code,
          message: code === "VIRTUAL_FOLDER_NOT_FOUND" ? "未找到目标书架。" : "加入书架失败。",
        },
      };
    }
  });

  ipcMain.handle("数据:移除虚拟文件夹项目", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("folderId" in 输入)
      || !("resourceKey" in 输入)
      || typeof 输入.folderId !== "string"
      || typeof 输入.resourceKey !== "string"
    ) {
      return {
        ok: false,
        error: { code: "INVALID_VIRTUAL_FOLDER_ITEM", message: "书架项目数据无效。" },
      };
    }

    try {
      return { ok: true, data: await 移除虚拟文件夹项目(输入.folderId, 输入.resourceKey) };
    } catch (错误) {
      const code = 错误 instanceof Error ? 错误.message : "REMOVE_VIRTUAL_FOLDER_ITEM_FAILED";
      return {
        ok: false,
        error: {
          code,
          message: code === "VIRTUAL_FOLDER_NOT_FOUND"
            ? "未找到目标书架。"
            : "从书架移除失败。此操作不会删除真实漫画文件。",
        },
      };
    }
  });

  ipcMain.handle("数据:批量移除虚拟文件夹项目", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("folderId" in 输入)
      || !("resourceKeys" in 输入)
      || typeof 输入.folderId !== "string"
      || !Array.isArray(输入.resourceKeys)
      || !输入.resourceKeys.every((key) => typeof key === "string")
    ) {
      return {
        ok: false,
        error: { code: "INVALID_VIRTUAL_FOLDER_ITEMS", message: "书架项目数据无效。" },
      };
    }

    try {
      return { ok: true, data: await 移除虚拟文件夹项目列表(输入.folderId, 输入.resourceKeys) };
    } catch (错误) {
      const code = 错误 instanceof Error ? 错误.message : "REMOVE_VIRTUAL_FOLDER_ITEMS_FAILED";
      return {
        ok: false,
        error: {
          code,
          message: code === "VIRTUAL_FOLDER_NOT_FOUND"
            ? "未找到目标书架。"
            : "从书架批量移除失败。此操作只修改 OmiComic 内部引用，不会删除真实漫画文件。",
        },
      };
    }
  });

  ipcMain.handle("数据:清空虚拟文件夹项目", async (_事件, folderId: unknown) => {
    if (typeof folderId !== "string" || folderId.trim() === "") {
      return {
        ok: false,
        error: { code: "INVALID_VIRTUAL_FOLDER", message: "书架数据无效。" },
      };
    }

    try {
      return { ok: true, data: await 清空虚拟文件夹项目(folderId) };
    } catch (错误) {
      const code = 错误 instanceof Error ? 错误.message : "CLEAR_VIRTUAL_FOLDER_FAILED";
      return {
        ok: false,
        error: {
          code,
          message: code === "VIRTUAL_FOLDER_NOT_FOUND"
            ? "未找到目标书架。"
            : "清空书架失败。此操作只修改 OmiComic 内部引用，不会删除真实漫画文件。",
        },
      };
    }
  });

  ipcMain.handle("数据:清理失效资源记录", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("sourcePaths" in 输入)
      || !("resourceKeys" in 输入)
      || !Array.isArray(输入.sourcePaths)
      || !Array.isArray(输入.resourceKeys)
      || !输入.sourcePaths.every((项目) => typeof 项目 === "string")
      || !输入.resourceKeys.every((项目) => typeof 项目 === "string")
    ) {
      return {
        ok: false,
        error: { code: "INVALID_INVALID_RESOURCE_INPUT", message: "失效资源清理数据无效。" },
      };
    }

    try {
      return {
        ok: true,
        data: await 清理失效资源记录({
          sourcePaths: 输入.sourcePaths,
          resourceKeys: 输入.resourceKeys,
        }),
      };
    } catch {
      return {
        ok: false,
        error: {
          code: "CLEAR_INVALID_RESOURCE_RECORDS_FAILED",
          message: "清理失效资源记录失败。此操作只修改 OmiComic 内部记录，不会删除、移动或复制真实漫画文件。",
        },
      };
    }
  });

  ipcMain.handle("数据:重排虚拟文件夹项目", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("folderId" in 输入)
      || !("orderedResourceKeys" in 输入)
      || typeof 输入.folderId !== "string"
      || !Array.isArray(输入.orderedResourceKeys)
      || !输入.orderedResourceKeys.every((key) => typeof key === "string")
    ) {
      return {
        ok: false,
        error: { code: "INVALID_VIRTUAL_FOLDER_ITEM_ORDER", message: "书架内部排序数据无效。" },
      };
    }

    try {
      return { ok: true, data: await 重排虚拟文件夹项目(输入.folderId, 输入.orderedResourceKeys) };
    } catch (错误) {
      const code = 错误 instanceof Error ? 错误.message : "REORDER_VIRTUAL_FOLDER_ITEMS_FAILED";
      return {
        ok: false,
        error: {
          code,
          message: code === "VIRTUAL_FOLDER_NOT_FOUND"
            ? "未找到目标书架。"
            : "书架内部排序保存失败。",
        },
      };
    }
  });

  ipcMain.handle("数据:移动虚拟文件夹项目", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("fromFolderId" in 输入)
      || !("toFolderId" in 输入)
      || !("item" in 输入)
      || typeof 输入.fromFolderId !== "string"
      || typeof 输入.toFolderId !== "string"
      || typeof 输入.item !== "object"
      || 输入.item === null
      || !("resourceKey" in 输入.item)
      || !("sourcePath" in 输入.item)
      || !("sourceType" in 输入.item)
      || !("title" in 输入.item)
      || typeof 输入.item.resourceKey !== "string"
      || typeof 输入.item.sourcePath !== "string"
      || typeof 输入.item.title !== "string"
      || (
        输入.item.sourceType !== "folder"
        && 输入.item.sourceType !== "image"
        && 输入.item.sourceType !== "archive"
        && 输入.item.sourceType !== "pdf"
        && (输入.item.sourceType !== "epub" && 输入.item.sourceType!=="mobi")
        && 输入.item.sourceType !== "unknown"
      )
    ) {
      return {
        ok: false,
        error: { code: "INVALID_VIRTUAL_FOLDER_ITEM", message: "书架项目数据无效。" },
      };
    }

    try {
      return {
        ok: true,
        data: await 移动虚拟文件夹项目({
          fromFolderId: 输入.fromFolderId,
          toFolderId: 输入.toFolderId,
          item: {
            resourceKey: 输入.item.resourceKey,
            sourcePath: 输入.item.sourcePath,
            sourceType: 输入.item.sourceType,
            title: 输入.item.title,
          },
        }),
      };
    } catch (错误) {
      const code = 错误 instanceof Error ? 错误.message : "MOVE_VIRTUAL_FOLDER_ITEM_FAILED";
      return {
        ok: false,
        error: {
          code,
          message: code === "VIRTUAL_FOLDER_NOT_FOUND"
            ? "未找到目标书架。"
            : code === "SAME_VIRTUAL_FOLDER"
              ? "请选择其他书架。"
              : code === "INVALID_VIRTUAL_FOLDER_MOVE_TARGET"
                ? "请选择有效的目标书架。"
                : code === "VIRTUAL_FOLDER_ITEM_NOT_FOUND"
                  ? "当前书架中已没有该资源。"
                  : "移动到书架失败。此操作不会移动或删除真实漫画文件。",
        },
      };
    }
  });

  ipcMain.handle("数据:批量移动虚拟文件夹项目", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("fromFolderId" in 输入)
      || !("toFolderId" in 输入)
      || !("items" in 输入)
      || typeof 输入.fromFolderId !== "string"
      || typeof 输入.toFolderId !== "string"
      || !Array.isArray(输入.items)
    ) {
      return {
        ok: false,
        error: { code: "INVALID_VIRTUAL_FOLDER_ITEM", message: "书架项目数据无效。" },
      };
    }

    const 项目列表 = 筛选虚拟文件夹项目输入列表(输入.items);
    try {
      return {
        ok: true,
        data: await 移动虚拟文件夹项目列表({
          fromFolderId: 输入.fromFolderId,
          toFolderId: 输入.toFolderId,
          items: 项目列表,
        }),
      };
    } catch (错误) {
      const code = 错误 instanceof Error ? 错误.message : "MOVE_VIRTUAL_FOLDER_ITEMS_FAILED";
      return {
        ok: false,
        error: {
          code,
          message: code === "VIRTUAL_FOLDER_NOT_FOUND"
            ? "未找到目标书架。"
            : code === "SAME_VIRTUAL_FOLDER"
              ? "请选择其他书架。"
              : code === "VIRTUAL_FOLDER_ITEM_NOT_FOUND"
                ? "当前书架中已没有这些资源。"
                : "批量移动到书架失败。此操作只修改 OmiComic 内部引用，不会移动或删除真实漫画文件。",
        },
      };
    }
  });

  ipcMain.handle("数据:获取书签", async () => {
    try {
      return { ok: true, data: await 获取书签列表() };
    } catch {
      return {
        ok: false,
        error: { code: "READ_BOOKMARKS_FAILED", message: "书签列表读取失败。" },
      };
    }
  });

  ipcMain.handle("数据:切换书签", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("resourceKey" in 输入)
      || !("sourcePath" in 输入)
      || !("sourceType" in 输入)
      || !("title" in 输入)
      || !("pageIndex" in 输入)
      || !("totalPages" in 输入)
      || typeof 输入.resourceKey !== "string"
      || typeof 输入.sourcePath !== "string"
      || typeof 输入.title !== "string"
      || typeof 输入.pageIndex !== "number"
      || typeof 输入.totalPages !== "number"
      || !Number.isFinite(输入.pageIndex)
      || !Number.isFinite(输入.totalPages)
      || (
        输入.sourceType !== "folder"
        && 输入.sourceType !== "image"
        && 输入.sourceType !== "archive"
        && 输入.sourceType !== "pdf"
        && (输入.sourceType !== "epub" && 输入.sourceType!=="mobi")
      )
    ) {
      return {
        ok: false,
        error: { code: "INVALID_BOOKMARK", message: "书签数据无效。" },
      };
    }

    const 资源路径 = 规范化路径(输入.sourcePath);
    if (!查找所属根目录(资源路径)) {
      return {
        ok: false,
        error: { code: "PATH_NOT_ALLOWED", message: "当前资源不在已授权的漫画目录内。" },
      };
    }

    try {
      const 结果 = await 切换书签({
        resourceKey: 输入.resourceKey,
        sourcePath: 资源路径,
        sourceType: 输入.sourceType,
        title: 输入.title,
        pageIndex: 输入.pageIndex,
        totalPages: 输入.totalPages,
        pageName: "pageName" in 输入 && typeof 输入.pageName === "string"
          ? 输入.pageName
          : undefined,
        pageId: "pageId" in 输入 && typeof 输入.pageId === "string" ? 输入.pageId : undefined,
        archiveInnerPath: "archiveInnerPath" in 输入 && typeof 输入.archiveInnerPath === "string"
          ? 输入.archiveInnerPath
          : undefined,
        thumbnailUrl: "thumbnailUrl" in 输入 && typeof 输入.thumbnailUrl === "string"
          ? 输入.thumbnailUrl
          : undefined,
      } satisfies Omit<BookmarkItem, "id" | "createdAt" | "updatedAt" | "sortIndex">);
      if (
        结果.bookmarked
        && 结果.bookmark
        && (
          结果.bookmark.sourceType === "folder"
          || 结果.bookmark.sourceType === "image"
          || 结果.bookmark.sourceType === "archive"
        )
      ) {
        const bookmark = 结果.bookmark;
        void (async () => {
          if (!(await 是已授权实际路径(资源路径))) return;
          await 生成书签页预览(
            {
              sourcePath: 资源路径,
              sourceType: bookmark.sourceType,
              pageIndex: bookmark.pageIndex,
              pageName: bookmark.pageName,
              archiveInnerPath: bookmark.archiveInnerPath,
            },
            资源路径,
          );
        })().catch(() => undefined);
      }
      return { ok: true, data: 结果 };
    } catch {
      return {
        ok: false,
        error: { code: "SAVE_BOOKMARK_FAILED", message: "书签保存失败。" },
      };
    }
  });

  ipcMain.handle("数据:移除书签", async (_事件, id: unknown) => {
    if (typeof id !== "string" || id.trim() === "") {
      return {
        ok: false,
        error: { code: "INVALID_BOOKMARK_ID", message: "书签标识无效。" },
      };
    }

    try {
      await 移除书签(id);
      return { ok: true, data: null };
    } catch {
      return {
        ok: false,
        error: { code: "REMOVE_BOOKMARK_FAILED", message: "书签删除失败。" },
      };
    }
  });

  ipcMain.handle("数据:更新书签整理信息", async (_事件, id: unknown, 输入: unknown) => {
    if (typeof id !== "string" || id.trim() === "" || !是整理信息输入(输入)) {
      return {
        ok: false,
        error: { code: "INVALID_BOOKMARK_META", message: "书签备注和标签数据无效。" },
      };
    }

    try {
      const 书签 = await 更新书签整理信息(id, 输入);
      return { ok: true, data: 书签 };
    } catch {
      return {
        ok: false,
        error: { code: "SAVE_BOOKMARK_META_FAILED", message: "书签备注和标签保存失败。" },
      };
    }
  });

  ipcMain.handle("数据:重排书签", async (_事件, orderedIds: unknown) => {
    if (!Array.isArray(orderedIds) || !orderedIds.every((id) => typeof id === "string")) {
      return {
        ok: false,
        error: { code: "INVALID_BOOKMARK_ORDER", message: "书签排序数据无效。" },
      };
    }

    try {
      return { ok: true, data: await 重排书签(orderedIds) };
    } catch {
      return {
        ok: false,
        error: { code: "REORDER_BOOKMARKS_FAILED", message: "书签顺序保存失败，只会影响 OmiComic 内部显示顺序。" },
      };
    }
  });

  ipcMain.handle("数据:当前页是否书签", async (_事件, resourceKey: unknown, pageIndex: unknown, pageId: unknown) => {
    if (
      typeof resourceKey !== "string"
      || resourceKey.trim() === ""
      || typeof pageIndex !== "number"
      || !Number.isFinite(pageIndex)
    ) {
      return {
        ok: false,
        error: { code: "INVALID_BOOKMARK_QUERY", message: "书签状态查询无效。" },
      };
    }

    try {
      return { ok: true, data: await 当前页已书签(resourceKey, pageIndex, typeof pageId === "string" ? pageId : undefined) };
    } catch {
      return {
        ok: false,
        error: { code: "READ_BOOKMARK_STATE_FAILED", message: "书签状态读取失败。" },
      };
    }
  });

  ipcMain.handle("书签:获取页面预览", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("sourcePath" in 输入)
      || !("sourceType" in 输入)
      || !("pageIndex" in 输入)
      || typeof 输入.sourcePath !== "string"
      || typeof 输入.pageIndex !== "number"
      || !Number.isFinite(输入.pageIndex)
      || (
        输入.sourceType !== "folder"
        && 输入.sourceType !== "image"
        && 输入.sourceType !== "archive"
        && 输入.sourceType !== "pdf"
        && (输入.sourceType !== "epub" && 输入.sourceType!=="mobi")
      )
    ) {
      return {
        ok: false,
        error: { code: "INVALID_BOOKMARK_PREVIEW", message: "书签页预览请求无效。" },
      };
    }

    const 来源路径 = 规范化路径(输入.sourcePath);
    if (!(await 是已授权实际路径(来源路径))) {
      return {
        ok: false,
        error: { code: "PATH_NOT_ALLOWED", message: "当前书签资源不在已授权的漫画目录内。" },
      };
    }

    // Document cards retain their format placeholder; opening the bookmark uses
    // the same on-demand page/chapter source as ordinary reading.
    if (输入.sourceType === "pdf" || (输入.sourceType === "epub" || 输入.sourceType==="mobi")) {
      return { ok: true, data: { dataUrl: "" } };
    }
    const 预览输入: 书签页预览输入 = {
      sourcePath: 来源路径,
      sourceType: 输入.sourceType,
      pageIndex: 输入.pageIndex,
      pageName: "pageName" in 输入 && typeof 输入.pageName === "string"
        ? 输入.pageName
        : undefined,
      archiveInnerPath: "archiveInnerPath" in 输入 && typeof 输入.archiveInnerPath === "string"
        ? 输入.archiveInnerPath
        : undefined,
    };

    try {
      const dataUrl = await 生成书签页预览(预览输入, 来源路径);
      return { ok: true, data: { dataUrl } };
    } catch (错误) {
      const 错误代码 = 是压缩包服务错误(错误)
        ? 错误.code
        : (错误 as Error)?.message ?? "BOOKMARK_PREVIEW_FAILED";
      const 错误信息 = 错误代码 === "ARCHIVE_ENCRYPTED"
        ? "暂不支持加密压缩包书签预览。"
        : 错误代码 === "ARCHIVE_IMAGE_TOO_LARGE" || 错误代码 === "PREVIEW_TOO_LARGE"
          ? "书签页图片过大，暂时无法安全预览。"
          : 错误代码 === "BOOKMARK_PAGE_OUT_OF_RANGE"
            ? "书签页码已超出当前资源页数。"
            : "书签页预览生成失败，资源可能已移动、删除或损坏。";
      return {
        ok: false,
        error: { code: 错误代码, message: 错误信息 },
      };
    }
  });

  ipcMain.handle("目录:选择根目录", async (事件) => {
    try {
      const 所属窗口 = BrowserWindow.fromWebContents(事件.sender) ?? undefined;
      const 选择结果 = 所属窗口
        ? await dialog.showOpenDialog(所属窗口, {
            title: "选择资源库目录",
            buttonLabel: "添加此目录",
            properties: ["openDirectory"],
          })
        : await dialog.showOpenDialog({
            title: "选择资源库目录",
            buttonLabel: "添加此目录",
            properties: ["openDirectory"],
          });

      if (选择结果.canceled || 选择结果.filePaths.length === 0) {
        return { ok: true, data: null };
      }

      const 根目录 = 规范化路径(选择结果.filePaths[0]);
      已授权根目录.add(根目录);
      return { ok: true, data: 根目录 };
    } catch {
      return {
        ok: false,
        error: {
          code: "SELECT_FOLDER_FAILED",
          message: "无法打开文件夹选择框，请稍后重试。",
        },
      };
    }
  });

  ipcMain.on("目录:取消资源库索引", () => cancelLibraryCatalogScans());
  ipcMain.handle("目录:资源库索引", async (_event, input: unknown, refresh: unknown, booksOnly: unknown, options: import('./services/libraryCatalog').CatalogBatchOptions = {}) => {
    if (typeof input !== "string" || !input.trim()) return { ok: false, error: { code: "INVALID_PATH", message: "资源库目录无效。" } };
    const target = 规范化路径(input), root = 查找所属根目录(target);
    if (!root) return { ok: false, error: { code: "PATH_NOT_ALLOWED", message: "无法读取未添加的目录。" } };
    try {
      const hidden = (await 读取应用数据()).excludedResourcePaths ?? [];
      const catalog = options.incremental ? await scanLibraryCatalogBatch(target, root, { ...options, excludedPaths: hidden }) : await scanLibraryCatalog(target, root, refresh === true);
      return { ok: true, data: options.incremental ? catalog : { ...catalog, items: catalog.items.filter(item => !hidden.some(p => withinPath(item.path, p)) && (booksOnly !== true || (item.type === 'folder' ? item.containsImages : ['archive','pdf','epub','mobi'].includes(item.type)))) } };
    } catch (error) { return { ok: false, error: { code: "LIBRARY_SCAN_FAILED", message: error instanceof Error ? error.message : "资源库索引读取失败。" } }; }
  });

  const 目录扫描任务 = new Map<number, AbortController>();
  ipcMain.handle("目录:读取", async (事件, 输入路径: unknown, options: unknown) => {
    if (typeof 输入路径 !== "string" || 输入路径.trim() === "") {
      return {
        ok: false,
        error: { code: "INVALID_PATH", message: "目录路径无效。" },
      };
    }

    const 目标路径 = 规范化路径(输入路径);
    const 所属根目录 = 查找所属根目录(目标路径);
    if (!所属根目录) {
      return {
        ok: false,
        error: { code: "PATH_NOT_ALLOWED", message: "无法读取未添加的目录。" },
      };
    }

    // Background inventory reads may overlap; foreground navigation keeps its
    // existing latest-request-wins cancellation without losing random candidates.
    const 后台扫描 = typeof options === "object" && options !== null && "background" in options && options.background === true;
    if (!后台扫描) 目录扫描任务.get(事件.sender.id)?.abort();
    const 扫描控制器 = new AbortController();
    if (!后台扫描) 目录扫描任务.set(事件.sender.id, 扫描控制器);
    const 取消扫描 = () => 扫描控制器.abort();
    事件.sender.once("destroyed", 取消扫描);
    try {
      const 扫描列表 = await foregroundWork(() => scanDirectory(目标路径, { authorizedRoot: 所属根目录, signal: 扫描控制器.signal }));
      void observeCatalogDirectory(目标路径, 扫描列表);
      const 隐藏路径 = (await 读取应用数据()).excludedResourcePaths ?? [];
      const 文件列表 = 扫描列表.filter(item => !隐藏路径.some(p => withinPath(item.path, p)));

      const 是否位于根目录 = path.relative(所属根目录, 目标路径) === "";
      return {
        ok: true,
        data: {
          path: 目标路径,
          parentPath: 是否位于根目录 ? null : path.dirname(目标路径),
          items: 文件列表,
          total: 文件列表.length,
        },
      };
    } catch {
      if (扫描控制器.signal.aborted) return { ok: false, error: { code: "SCAN_CANCELLED", message: "目录扫描已取消。" } };
      return {
        ok: false,
        error: {
          code: "READ_DIRECTORY_FAILED",
          message: "无法读取该文件夹，请检查权限或路径是否存在。",
        },
      };
    } finally {
      事件.sender.removeListener("destroyed", 取消扫描);
      if (目录扫描任务.get(事件.sender.id) === 扫描控制器) 目录扫描任务.delete(事件.sender.id);
    }
  });

  ipcMain.handle("阅读:获取图片列表", (_事件, 输入: unknown) => 读取阅读资源(输入));

  ipcMain.handle("阅读:设置会话", async (_事件, 输入: unknown) => {
    const 会话Id = typeof 输入 === "number" && Number.isFinite(输入) ? Math.floor(输入) : 0;
    当前阅读器会话Id = Math.max(当前阅读器会话Id, 会话Id);
    readerImageRequests.retire(当前阅读器会话Id);
    return { ok: true, data: null };
  });

  ipcMain.on('阅读:取消页面图片', (event, id: unknown) => readerImageRequests.cancel(event.sender.id, id));
  ipcMain.on('阅读:正文解码', (event, busy: unknown) => {
    if (event.sender === mainWindow?.webContents && typeof busy === 'boolean') setReaderDecoding(busy);
  });
  ipcMain.handle("阅读:获取页面图片", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("sourcePath" in 输入)
      || !("type" in 输入)
      || typeof 输入.sourcePath !== "string"
      || (
        输入.type !== "folder-image"
        && 输入.type !== "archive-image"
      )
    ) {
      return {
        ok: false,
        error: { code: "INVALID_IMAGE_PATH", message: "图片路径无效。" },
      };
    }

    const 请求会话Id = "readerSessionId" in 输入
      && typeof 输入.readerSessionId === "number"
      && Number.isFinite(输入.readerSessionId)
      ? Math.floor(输入.readerSessionId)
      : null;
    if (请求会话Id !== null && 请求会话Id > 当前阅读器会话Id) {
      当前阅读器会话Id = 请求会话Id;
      readerImageRequests.retire(当前阅读器会话Id);
    }
    const 会话已过期 = (): boolean => 请求会话Id !== null && 请求会话Id < 当前阅读器会话Id;
    const 创建过期会话结果 = () => ({
      ok: false,
      error: { code: "STALE_READER_SESSION", message: "旧阅读请求已被忽略。" },
    });
    if (会话已过期()) return 创建过期会话结果();

    const request = 'readerRequestId' in 输入 && typeof 输入.readerRequestId === 'number' && Number.isSafeInteger(输入.readerRequestId)
      ? readerImageRequests.begin(_事件.sender.id, 输入.readerRequestId, 请求会话Id ?? 当前阅读器会话Id) : undefined;
    try {

    const 来源路径 = 规范化路径(输入.sourcePath);
    if (!(await 是已授权实际路径(来源路径))) {
      return {
        ok: false,
        error: { code: "PATH_NOT_ALLOWED", message: "当前文件不在已授权的漫画目录内。" },
      };
    }

    if (输入.type === "archive-image") {
      const 内部路径 = "archiveInnerPath" in 输入 && typeof 输入.archiveInnerPath === "string"
        ? 输入.archiveInnerPath
        : "virtualPath" in 输入 && typeof 输入.virtualPath === "string"
          ? 输入.virtualPath
          : "";
      if (
        内部路径.trim() === ""
        || !是支持的压缩包(来源路径)
        || !是支持的图片(内部路径)
      ) {
        return {
          ok: false,
          error: { code: "INVALID_ARCHIVE_PAGE", message: "当前图片读取失败，请尝试重新打开。" },
        };
      }

      try {
        const 是预览 = "preview" in 输入 && 输入.preview === true;
        const mime = 获取图片媒体类型(内部路径);
        const archive = {
          innerPath: 内部路径,
          load: (signal: AbortSignal, priority: 'foreground' | 'background') =>
            读取压缩包单张图片(来源路径, 内部路径, undefined, priority, false, signal),
        };
        if (!是预览) {
          const data = await prepareDesktopImage(来源路径, mime, 读取图片像素尺寸, archive, request?.signal,
            "prefetch" in 输入 && 输入.prefetch === true ? 'background' : 'foreground');
          return 会话已过期() ? 创建过期会话结果() : { ok: true, data };
        }
        const stamp = statSignature(await 文件系统.stat(来源路径));
        const data = await pagePreview(JSON.stringify([来源路径, stamp, 内部路径]), 内部路径, 读取图片像素尺寸,
          signal => readCachedDesktopArchiveBytes(来源路径, mime, stamp, archive, signal), request?.signal);
        return 会话已过期()?创建过期会话结果():{ok:true,data};
      } catch (错误) {
        const 错误代码 = 是压缩包服务错误(错误)
          ? 错误.code
          : (错误 instanceof Error && 错误.message === "PREVIEW_TOO_LARGE" ? "PREVIEW_TOO_LARGE" : "ARCHIVE_PAGE_READ_FAILED");
        const 错误信息 = 错误代码 === "ARCHIVE_ENCRYPTED"
          ? "暂不支持加密压缩包。"
          : 错误代码 === "ARCHIVE_IMAGE_TOO_LARGE"
            ? "当前图片超过 256 MiB 读取上限，请缩小后打开。"
            : 错误代码 === "PREVIEW_TOO_LARGE"
              ? "当前图片过大，暂时无法安全预览。"
              : "当前图片读取失败，请尝试重新打开。";
        return {
          ok: false,
          error: {
            code: 错误代码,
            message: 错误信息,
          },
        };
      }
    }

    if (!是支持的图片(来源路径)) {
      return {
        ok: false,
        error: { code: "UNSUPPORTED_IMAGE", message: "该图片格式暂不受支持。" },
      };
    }

    try {
      const 文件状态 = await 文件系统.stat(来源路径);
      const 是预览 = "preview" in 输入 && 输入.preview === true;
      if (文件状态.size > 256 * 1024 * 1024) throw new Error("IMAGE_TOO_LARGE");
      if (!是预览) {
        const data = await prepareDesktopImage(来源路径, 获取图片媒体类型(来源路径), 读取图片像素尺寸, undefined, request?.signal,
          "prefetch" in 输入 && 输入.prefetch === true ? 'background' : 'foreground');
        return 会话已过期() ? 创建过期会话结果() : { ok: true, data };
      }
      const data = await pagePreview(JSON.stringify([来源路径, statSignature(文件状态)]), 来源路径, 读取图片像素尺寸, undefined, request?.signal);
      return 会话已过期()?创建过期会话结果():{ok:true,data};
    } catch (错误) {
      return {
        ok: false,
        error: {
          code: 错误 instanceof Error && 错误.message === "IMAGE_TOO_LARGE" ? "IMAGE_TOO_LARGE" : "READ_IMAGE_FAILED",
          message: 错误 instanceof Error && 错误.message === "IMAGE_TOO_LARGE" ? "当前图片超过 256 MiB 读取上限，请缩小后打开。" : "无法读取该图片，文件可能不存在或没有访问权限。",
        },
      };
    }
    } finally { request?.end(); }
  });

  ipcMain.handle('缩略图:刷新', async () => {
    await clearThumbnailCache(); return { ok: true, data: null };
  });
  ipcMain.handle("缩略图:获取", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("path" in 输入)
      || !("type" in 输入)
      || typeof 输入.path !== "string"
      || (
        输入.type !== "folder"
        && 输入.type !== "image"
        && 输入.type !== "archive"
        && 输入.type !== "pdf"
        && (输入.type !== "epub" && 输入.type!=="mobi")
        && 输入.type !== "unknown"
      )
    ) {
      return {
        ok: false,
        error: { code: "INVALID_THUMBNAIL_INPUT", message: "缩略图请求无效。" },
      };
    }

    const 目标路径 = 规范化路径(输入.path);
    if (!(await 是已授权实际路径(目标路径))) {
      return {
        ok: false,
        error: { code: "PATH_NOT_ALLOWED", message: "当前文件不在已授权的漫画目录内。" },
      };
    }

    try {
      const 缩略图类型 = 输入.type;
      const folderCovers = 缩略图类型 === "folder" ? await 获取目录封面表() : undefined;
      const 结果 = await foregroundWork(() => 获取缩略图({
        path: 目标路径,
        type: 缩略图类型,
        ...(folderCovers ? { folderCovers } : {}),
      }));
      return { ok: true, data: 结果 };
    } catch {
      return {
        ok: false,
        error: { code: "THUMBNAIL_READ_FAILED", message: "缩略图读取失败。" },
      };
    }
  });

  ipcMain.handle("资源:检查路径状态", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("path" in 输入)
      || typeof 输入.path !== "string"
    ) {
      return {
        ok: false,
        error: { code: "INVALID_RESOURCE_PATH", message: "资源路径无效。" },
      };
    }

    const 目标路径 = 规范化路径(输入.path);
    if (!(await 是已授权实际路径(目标路径))) {
      return {
        ok: true,
        data: {
          path: 目标路径,
          exists: false,
          readable: false,
          reason: "当前资源不在已授权的漫画目录内。",
        },
      };
    }

    try {
      await 文件系统.access(目标路径);
      const 状态 = await 文件系统.stat(目标路径);
      return {
        ok: true,
        data: {
          path: 目标路径,
          exists: true,
          readable: true,
          isDirectory: 状态.isDirectory(),
        },
      };
    } catch {
      return {
        ok: true,
        data: {
          path: 目标路径,
          exists: false,
          readable: false,
          reason: "资源原路径不存在或当前不可读取。",
        },
      };
    }
  });

  ipcMain.handle("资源:获取可阅读页数", async (_事件, 输入: unknown) => {
    if (
      typeof 输入 !== "object"
      || 输入 === null
      || !("path" in 输入)
      || !("type" in 输入)
      || typeof 输入.path !== "string"
      || (
        输入.type !== "folder"
        && 输入.type !== "image"
        && 输入.type !== "archive"
        && 输入.type !== "pdf"
        && (输入.type !== "epub" && 输入.type!=="mobi")
        && 输入.type !== "unknown"
      )
    ) {
      return {
        ok: false,
        error: { code: "INVALID_PAGE_COUNT_INPUT", message: "页数统计请求无效。" },
      };
    }

    const 目标路径 = 规范化路径(输入.path);
    if (!(await 是已授权实际路径(目标路径))) {
      return {
        ok: false,
        error: { code: "PATH_NOT_ALLOWED", message: "当前文件不在已授权的漫画目录内。" },
      };
    }

    if (输入.type === "pdf" || (输入.type === "epub" || 输入.type==="mobi") || 输入.type === "unknown") {
      return { ok: true, data: null };
    }

    try {
      const 页数 = await 获取可阅读页数({
        path: 目标路径,
        type: 输入.type,
      });
      return { ok: true, data: 页数 !== null && 页数 > 0 ? 页数 : null };
    } catch {
      return {
        ok: false,
        error: { code: "PAGE_COUNT_READ_FAILED", message: "页数统计失败。" },
      };
    }
  });

  ipcMain.handle("阅读:释放资源", async (_事件, 输入路径: unknown) => {
    if (typeof 输入路径 !== "string" || 输入路径.trim() === "") {
      return {
        ok: false,
        error: { code: "INVALID_RESOURCE_PATH", message: "阅读资源路径无效。" },
      };
    }

    const 目标路径 = 规范化路径(输入路径);
    if (!(await 是已授权实际路径(目标路径))) {
      return {
        ok: false,
        error: { code: "PATH_NOT_ALLOWED", message: "当前文件不在已授权的漫画目录内。" },
      };
    }

    return { ok: true, data: null };
  });
}

let mainWindow: BrowserWindow | null = null;
function 加载主窗口页面(窗口: BrowserWindow): void {
  if (窗口.isDestroyed()) return;
  if (开发服务地址) {
    void 窗口.loadURL(开发服务地址);
  } else {
    void 窗口.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
}

function 重绘主窗口(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.invalidate();
}

function 创建主窗口(): void {
  const 主窗口 = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: "OmiComic 本地漫画阅读器",
    icon: app.isPackaged ? path.join(process.resourcesPath, "icon.ico") : path.join(__dirname, "..", "resources", "icon.ico"),
    backgroundColor: "#e9ebee",
    autoHideMenuBar: true,
    frame: process.platform === 'darwin',
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 16 } } : {}),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow = 主窗口;
  const 恢复追踪 = createCrashRecoveryTracker();
  let 恢复处理中 = false;
  const 触发主窗口恢复 = (kind: "render-process-gone" | "did-fail-load", info: Record<string, unknown>): void => {
    if (mainWindow === 主窗口) {
      setReaderDecoding(false);
      if (等待外部打开画面 !== undefined) {
        等待外部打开画面 = undefined;
        if (外部打开前的后台限速 !== undefined && !主窗口.isDestroyed()) {
          主窗口.webContents.setBackgroundThrottling(外部打开前的后台限速);
        }
        外部打开前的后台限速 = undefined;
      }
    }
    if (主窗口.isDestroyed()) return;
    const diagnostic = { kind, version: app.getVersion(), ...info };
    console.error(`[OmiComic] ${kind}`, diagnostic);
    void appendCrashDiagnostic(app.getPath("userData"), diagnostic);
    const { shouldReload } = 恢复追踪.recordCrash();
    if (shouldReload) {
      setTimeout(() => {
        if (主窗口.isDestroyed()) return;
        加载主窗口页面(主窗口);
        if (!后台验证 && !主窗口.isVisible()) 主窗口.show();
      }, 80);
      return;
    }
    if (后台验证 || 恢复处理中) return;
    恢复处理中 = true;
    const reasonText = typeof info.reason === "string"
      ? `原因：${info.reason}${typeof info.exitCode === "number" ? `（错误码 ${info.exitCode}）` : ""}`
      : typeof info.errorDescription === "string"
        ? `原因：${info.errorDescription}${typeof info.errorCode === "number" ? `（错误码 ${info.errorCode}）` : ""}`
        : "原因：未知错误";
    void dialog.showMessageBox(主窗口, {
      type: "error",
      title: "OmiComic 界面异常",
      message: "界面渲染连续异常退出，未能自动恢复。",
      detail: `${reasonText}\n\n可点击“重新加载”重试；如果持续出现，建议重启电脑或重新安装 OmiComic。诊断日志已写入用户数据目录的 crash-log.jsonl。`,
      buttons: ["重新加载", "关闭窗口"],
      defaultId: 0,
      cancelId: 1,
    }).then(({ response }) => {
      恢复处理中 = false;
      if (主窗口.isDestroyed()) return;
      if (response === 0) {
        恢复追踪.reset();
        加载主窗口页面(主窗口);
      } else {
        主窗口.close();
      }
    }).catch(() => {
      恢复处理中 = false;
    });
  };

  主窗口.webContents.on("render-process-gone", (_事件, details) => {
    if (!isRecoverableRenderGone(details.reason)) {
      if (mainWindow === 主窗口) setReaderDecoding(false);
      return;
    }
    触发主窗口恢复("render-process-gone", { reason: details.reason, exitCode: details.exitCode });
  });

  主窗口.webContents.on("did-fail-load", (_事件, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    触发主窗口恢复("did-fail-load", { errorCode, errorDescription, validatedURL });
  });

  主窗口.on('closed', () => {
    if (mainWindow !== 主窗口) return;
    setReaderDecoding(false);
    mainWindow = null;
    外部打开前的后台限速 = undefined;
    if (!待打开外部文件.length) 等待外部打开画面 = undefined;
  });
  主窗口.once("ready-to-show", () => {
    if (!后台验证 && 等待外部打开画面 === undefined) 主窗口.show();
  });

  主窗口.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  主窗口.webContents.on("will-navigate", (事件, url) => {
    const 当前地址 = 主窗口.webContents.getURL();
    if (url !== 当前地址) {
      事件.preventDefault();
    }
  });

  if (等待外部打开画面 === undefined) 主窗口.webContents.once('did-finish-load', warmThumbnailDecoder);
  else 准备外部打开画面(主窗口);
  加载主窗口页面(主窗口);
}

const 获得单实例锁 = app.requestSingleInstanceLock();
if (!获得单实例锁) app.quit();
else {
接收启动参数(process.argv, process.cwd());
app.on("second-instance", (_事件, 参数, 工作目录) => 接收启动参数(参数, 工作目录));
app.on("open-file", (事件, 文件) => { 事件.preventDefault(); 接收外部文件([文件]); });
app.on("child-process-gone", (_事件, details) => {
  if (details.reason === "clean-exit") return;
  const diagnostic = {
    kind: "child-process-gone",
    type: details.type,
    reason: details.reason,
    exitCode: details.exitCode,
    serviceName: details.serviceName,
    name: details.name,
    version: app.getVersion(),
  };
  console.error("[OmiComic] child-process-gone", diagnostic);
  void appendCrashDiagnostic(app.getPath("userData"), diagnostic);
  if (details.type === "GPU") {
    setTimeout(重绘主窗口, 150);
  }
});
app.whenReady().then(() => {
  configureLibraryCatalog(path.join(app.getPath('userData'), 'library-catalog-v1'));
  configureThumbnailDiskCache(path.join(app.getPath('userData'), 'thumbnail-cache-v1'));
  registerDesktopImageProtocol();
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([
    { role: 'appMenu' }, { role: 'fileMenu' }, { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'togglefullscreen' }] }, { role: 'windowMenu' },
  ]) : null);
  注册安全通道();
  registerDocumentIpc(查找所属根目录);
  void 读取应用数据().catch(error => console.error("预读应用数据失败", error));
  创建主窗口();

  app.on("activate", () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      创建主窗口();
    } else { 前置主窗口(mainWindow); }
  });
});
}

app.on("will-quit", closeStoredZipHandles);
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
