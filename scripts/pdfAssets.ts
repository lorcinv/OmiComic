import { cpSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { desktopPdfWorker, desktopPdfWorkerName } from "./desktopPdfWorker";

const desktopPdfWorkerId = "\0omicomic:desktop-pdf-worker-url";
const desktopPdfWorkerDevPath = `/pdfjs/${desktopPdfWorkerName}`;

/** Keep runtime PDF dependencies local, including CJK maps and JPX decoders. */
export function pdfAssets(desktop: boolean): Plugin {
  let building = false;
  return {
    name: "local-pdf-assets",
    enforce: "pre",
    configResolved(config) {
      building = config.command === "build";
    },
    resolveId(id) {
      if (desktop && id === "pdfjs-dist/build/pdf.worker.min.mjs?url") return desktopPdfWorkerId;
    },
    load(id) {
      if (id === desktopPdfWorkerId) {
        if (!building) return `export default ${JSON.stringify(desktopPdfWorkerDevPath)};`;
        const ref = this.emitFile({ type: "asset", name: desktopPdfWorkerName, source: desktopPdfWorker() });
        return `export default import.meta.ROLLUP_FILE_URL_${ref};`;
      }
    },
    configureServer(server) {
      if (!desktop) return;
      server.middlewares.use(desktopPdfWorkerDevPath, (_request, response) => {
        response.setHeader("Content-Type", "text/javascript");
        response.end(desktopPdfWorker());
      });
    },
    buildStart() {
      const destination = path.resolve("public/pdfjs");
      mkdirSync(destination, { recursive: true });
      for (const folder of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
        cpSync(path.resolve("node_modules/pdfjs-dist", folder), path.join(destination, folder), { recursive: true });
      }
      const compatibleDestination = path.resolve('public/pdfjs-compat');
      mkdirSync(compatibleDestination, {recursive:true});
      for(const folder of ['cmaps','standard_fonts','image_decoders']) {
        cpSync(path.resolve('node_modules/pdfjs-compat',folder),path.join(compatibleDestination,folder),{recursive:true});
      }
    },
  };
}
