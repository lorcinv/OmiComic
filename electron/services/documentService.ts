import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { PDFDocumentSource } from "./pdfService";
import { EPUBDocumentSource, type EPUBChapter } from "./epubService";
import { MobiBinarySource } from './mobiBinarySource';
import { documentFormats } from './documentFormats';

type Source = PDFDocumentSource | EPUBDocumentSource | MobiBinarySource;
interface Session { owner: number; purpose: "reader" | "thumbnail"; closed: boolean; source?: Source; cleanup?: () => void }
const sessions = new Map<string, Session>();
const closedRequests = new Map<string, number>();
function key(event: IpcMainInvokeEvent, id: unknown) {
  if (typeof id !== "string" || !/^[a-zA-Z\d-]{8,80}$/.test(id)) throw new Error("文档会话无效。");
  return `${event.sender.id}:${id}`;
}
async function close(session: Session) { session.closed = true; session.cleanup?.(); await session.source?.close(); }
export function registerDocumentIpc(findRoot: (filePath: string) => string | null) {
  const handle = (name: string, fn: (event: IpcMainInvokeEvent, ...args: any[]) => Promise<unknown>) => ipcMain.handle(name, async (event, ...args) => {
    try {
      if (event.senderFrame !== event.sender.mainFrame) throw new Error("文档子页面无权访问本地文件。");
      return { ok: true, data: await fn(event, ...args) };
    } catch (error) { return { ok: false, error: { code: "DOCUMENT_READ_FAILED", message: error instanceof Error ? error.message : "文档读取失败。" } }; }
  });
  handle("document:purpose",async(event,id:unknown,purpose:unknown)=>{
    if(purpose!=="reader"&&purpose!=="thumbnail")throw Error("文档用途无效。");
    const currentKey=key(event,id),session=sessions.get(currentKey);if(!session||session.closed||!session.source)throw Error("文档会话已关闭。");
    session.purpose=purpose;
    if(purpose==='reader')for(const [other,owned] of sessions)if(other!==currentKey&&owned.owner===event.sender.id){sessions.delete(other);await close(owned);}
    return null;
  });
  handle("document:open", async (event, input: unknown) => {
    if (!input || typeof input !== "object" || !("path" in input) || typeof input.path !== "string" || !("type" in input) || !["pdf", "epub", "mobi"].includes(String(input.type)) || !("id" in input)) throw new Error("文档参数无效。");
    const id = key(event, input.id);
    for (const [old, time] of closedRequests) if (time < Date.now() - 60000) closedRequests.delete(old);
    if (closedRequests.has(id)) throw new Error("文档会话已取消。");
    if (sessions.has(id)) throw new Error("文档会话已存在。");
    const purpose = "purpose" in input && input.purpose === "thumbnail" ? "thumbnail" : "reader";
    const owned = [...sessions.values()].filter(session => session.owner === event.sender.id && !session.closed);
    if (purpose === "thumbnail" && (owned.some(session => session.purpose === "reader") || owned.length >= 2)) throw new Error("正在阅读，请稍后生成封面。");
    // A cover must never close the active book. Opening a book cancels background
    // cover sessions immediately, keeping foreground reads independent.
    if (purpose === "reader") for (const [oldId, session] of sessions) if (session.owner === event.sender.id) { sessions.delete(oldId); void close(session).catch(() => undefined); }
    const session: Session = { owner: event.sender.id, purpose, closed: false };
    sessions.set(id, session);
    const onDestroyed = () => { sessions.delete(id); void close(session); };
    event.sender.once("destroyed", onDestroyed);
    session.cleanup = () => event.sender.removeListener("destroyed", onDestroyed);
    try {
      const target = path.resolve(input.path); const root = findRoot(target);
      if (!root || documentFormats.get(path.extname(target).slice(1).toLowerCase()) !== input.type) throw new Error("文档不在已授权目录中，或格式不匹配。");
      const [realTarget, realRoot] = await Promise.all([realpath(target), realpath(root)]);
      const relative = path.relative(realRoot, realTarget);
      if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error("文档链接指向未授权目录。");
      const info = await stat(realTarget);
      if (!info.isFile()) throw new Error("文档路径不是文件。");
      if (input.type !== "pdf" && info.size > 2 * 1024 ** 3) throw new Error("文档超过 2 GB 安全上限。");
      if (session.closed) throw new Error("文档会话已取消。");
      const source = input.type === "pdf" ? await PDFDocumentSource.open(realTarget) : input.type==='mobi'?await MobiBinarySource.open(realTarget):new EPUBDocumentSource(realTarget);
      session.source = source;
      if (session.closed) { await source.close(); throw new Error("文档会话已取消。"); }
      if (source instanceof PDFDocumentSource || source instanceof MobiBinarySource) return { size: source.size, chapters: [], ...(source instanceof MobiBinarySource?{recordSignatures:await source.signatures()}:{}) };
      const chapters = await source.request<EPUBChapter[]>("index");
      return { size: info.size, chapters };
    } catch (error) { if (sessions.get(id) === session) sessions.delete(id); await close(session); event.sender.removeListener("destroyed", onDestroyed); throw error; }
  });
  const source = (event: IpcMainInvokeEvent, id: unknown) => {
    const session = sessions.get(key(event, id));
    if (!session?.source || session.closed) throw new Error("文档会话已关闭。");
    return session.source;
  };
  handle("document:range", async (event, id, begin, end) => {
    const document = source(event, id);
    if (!(document instanceof PDFDocumentSource || document instanceof MobiBinarySource)) throw new Error("该文档不支持范围读取。");
    return document.range(begin, end);
  });
  handle("document:chapter", async (event, id, index) => {
    const document = source(event, id);
    if (!(document instanceof EPUBDocumentSource)) throw new Error("该文档不是 EPUB。");
    return document.request<string>("chapter", index);
  });
  handle("document:navigation", async (event, id) => {
    const document = source(event, id);
    if (!(document instanceof EPUBDocumentSource)) throw new Error("该文档不是 EPUB。");
    return document.request("navigation");
  });
  handle("document:close", async (event, requestId) => {
    const id = key(event, requestId); const session = sessions.get(id);
    closedRequests.set(id, Date.now());
    if (closedRequests.size > 1000) closedRequests.delete(closedRequests.keys().next().value!);
    sessions.delete(id); if (session) await close(session);
    return null;
  });
}
