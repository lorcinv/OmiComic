import { open, type FileHandle } from "node:fs/promises";

const MAX_PDF_BYTES = 8 * 1024 ** 3;

/** Only byte ranges cross IPC; pdf.js parses in its dedicated renderer worker. */
export class PDFDocumentSource {
  private constructor(private file: FileHandle, readonly size: number) {}
  static async open(filePath: string): Promise<PDFDocumentSource> {
    const file = await open(filePath, "r");
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size < 5) throw new Error("PDF 文件为空或无效。");
      if (stat.size > MAX_PDF_BYTES) throw new Error("PDF 文件超过 8 GB 安全上限。");
      const signature = Buffer.alloc(5);
      await file.read(signature, 0, 5, 0);
      if (signature.toString() !== "%PDF-") throw new Error("文件不是有效的 PDF。");
      return new PDFDocumentSource(file, stat.size);
    } catch (error) { await file.close(); throw error; }
  }
  async range(begin: number, end: number): Promise<Uint8Array> {
    if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin < 0 || end <= begin || end > this.size || end - begin > 1024 * 1024) throw new Error("PDF 读取范围无效。");
    const bytes = Buffer.alloc(end - begin);
    let offset = 0;
    while (offset < bytes.length) {
      const result = await this.file.read(bytes, offset, bytes.length - offset, begin + offset);
      if (!result.bytesRead) throw new Error("PDF 文件读取中断。");
      offset += result.bytesRead;
    }
    return bytes;
  }
  close(): Promise<void> { return this.file.close(); }
}
// Thumbnails are optional and must never trigger whole-document rasterization.
export async function 渲染PDF首页缩略图(): Promise<null> { return null; }
