// Shared by desktop main, renderer, and Android. Pure path helpers (no Node fs).

function isWindowsPath(value: string): boolean {
  return /^[a-z]:(?:[\\/]|$)/i.test(value) || value.startsWith("\\\\") || value.startsWith("//");
}

/** Trim trailing separators except filesystem roots (e.g. "/", "C:\\"). */
export function cleanCoverPath(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/^[a-z]:[\\/]+$/i.test(trimmed)) return `${trimmed.slice(0, 2)}${trimmed[2]}`;
  if (trimmed === "/" || trimmed === "\\") return trimmed;
  return trimmed.replace(/[\\/]+$/, "");
}

/** Canonical comparison key: slashes unified, trailing slash removed, Windows case-folded. */
export function normalizeCoverPath(value: string): string {
  const cleaned = cleanCoverPath(value);
  if (!cleaned) return "";
  const unified = cleaned.replace(/\\/g, "/");
  if (/^[a-z]:$/i.test(unified)) return `${unified.toLowerCase()}/`;
  const trimmed = unified === "/" ? "/" : unified.replace(/\/+$/, "");
  return isWindowsPath(trimmed) ? trimmed.toLowerCase() : trimmed;
}

export function parentCoverPath(value: string): string | null {
  const cleaned = cleanCoverPath(value);
  if (!cleaned || cleaned.includes("\0")) return null;
  if (/^[a-z]:[\\/]?$/i.test(cleaned) || cleaned === "/" || cleaned === "\\") return null;
  const unified = cleaned.replace(/\\/g, "/").replace(/\/+$/, "");
  const slash = unified.lastIndexOf("/");
  if (slash < 0) return null;
  if (slash === 0) return "/";
  const parentRaw = cleaned.slice(0, slash);
  if (/^[a-z]:$/i.test(parentRaw)) return `${parentRaw}${cleaned[slash]}`;
  // Guard UNC root \\server\share
  if (unified.startsWith("//") && slash <= unified.indexOf("/", 2)) return null;
  return parentRaw;
}

function hasInvalidSegment(value: string): boolean {
  if (!value || value.includes("\0")) return true;
  return value.replace(/\\/g, "/").split("/").some((part) => part === "." || part === "..");
}

export function isDirectChildPath(parentPath: string, childPath: string): boolean {
  if (hasInvalidSegment(parentPath) || hasInvalidSegment(childPath)) return false;
  const parent = parentCoverPath(childPath);
  if (!parent) return false;
  return normalizeCoverPath(parent) === normalizeCoverPath(parentPath);
}

export function isSameOrAncestorPath(ancestorPath: string, targetPath: string): boolean {
  const ancestor = normalizeCoverPath(ancestorPath);
  const target = normalizeCoverPath(targetPath);
  if (!ancestor || !target) return false;
  if (ancestor === "/") return target.startsWith("/");
  return target === ancestor || target.startsWith(`${ancestor}/`);
}

export function normalizeFolderCovers(input: unknown): Record<string, string> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const byNormalized = new Map<string, [string, string]>();
  for (const [rawFolder, rawTarget] of Object.entries(input as Record<string, unknown>)) {
    if (typeof rawFolder !== "string" || typeof rawTarget !== "string") continue;
    const folder = cleanCoverPath(rawFolder);
    const target = cleanCoverPath(rawTarget);
    if (!folder || !target || !isDirectChildPath(folder, target)) continue;
    byNormalized.set(normalizeCoverPath(folder), [folder, target]);
  }
  const out: Record<string, string> = {};
  for (const [folder, target] of byNormalized.values()) out[folder] = target;
  return out;
}

export function getFolderCoverTarget(
  covers: Record<string, string> | undefined,
  folderPath: string,
): string | undefined {
  if (!covers) return undefined;
  const cleaned = cleanCoverPath(folderPath);
  if (!cleaned) return undefined;
  if (typeof covers[cleaned] === "string") return covers[cleaned];
  if (typeof covers[folderPath] === "string") return covers[folderPath];
  const key = normalizeCoverPath(cleaned);
  for (const [folder, target] of Object.entries(covers)) {
    if (normalizeCoverPath(folder) === key && typeof target === "string") return target;
  }
  return undefined;
}

export function setFolderCoverEntry(
  covers: Record<string, string> | undefined,
  folderPath: string,
  targetPath: string | null,
): Record<string, string> {
  const next = normalizeFolderCovers(covers);
  const cleanedFolder = cleanCoverPath(folderPath);
  const normFolder = normalizeCoverPath(cleanedFolder);
  for (const existing of Object.keys(next)) {
    if (normalizeCoverPath(existing) === normFolder) delete next[existing];
  }
  if (targetPath !== null) {
    const cleanedTarget = cleanCoverPath(targetPath);
    if (!isDirectChildPath(cleanedFolder, cleanedTarget)) {
      throw new Error("封面目标必须是当前文件夹的直接子项。");
    }
    next[cleanedFolder] = cleanedTarget;
  }
  return next;
}

export function subtreeFolderCovers(
  covers: Record<string, string> | undefined,
  folderPath: string,
): Record<string, string> {
  if (!covers) return {};
  const out: Record<string, string> = {};
  for (const [folder, target] of Object.entries(covers)) {
    if (isSameOrAncestorPath(folderPath, folder)) out[folder] = target;
  }
  return out;
}

export function subtreeCoverSignature(
  covers: Record<string, string> | undefined,
  folderPath: string,
): string {
  const subset = subtreeFolderCovers(covers, folderPath);
  const pairs = Object.entries(subset)
    .map(([folder, target]) => `${normalizeCoverPath(folder)}=>${normalizeCoverPath(target)}`)
    .sort();
  return pairs.join("|");
}
