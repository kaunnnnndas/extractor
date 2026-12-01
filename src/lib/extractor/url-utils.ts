import path from "node:path";
import crypto from "node:crypto";
import type { FileCategory } from "./types";

const BLOCKED_HOSTS = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "0.0.0.0",
]);

export function normalizeTargetUrl(raw: string): {
  ok: true;
  url: string;
  origin: string;
  hostname: string;
} | {
  ok: false;
  error: string;
} {
  let trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Please enter a website URL (for example: https://fightkaro.com/)." };
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    if (/^[a-zA-Z]+:/.test(trimmed)) {
      return { ok: false, error: "Only http:// and https:// URLs are supported." };
    }
    trimmed = `https://${trimmed}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: `Invalid URL format: "${raw}".` };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Only http:// and https:// protocols are supported." };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    BLOCKED_HOSTS.has(host) ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.startsWith("169.254.")
  ) {
    return {
      ok: false,
      error: `Blocked host "${host}" for security reasons. Please enter a public website URL.`,
    };
  }

  parsed.hash = "";
  return {
    ok: true,
    url: parsed.toString(),
    origin: parsed.origin,
    hostname: host,
  };
}

export function resolveSafeUrl(
  candidate: string,
  baseUrl: string
): string | null {
  const cleaned = candidate.trim();
  if (
    !cleaned ||
    cleaned.startsWith("#") ||
    /^data:/i.test(cleaned) ||
    /^blob:/i.test(cleaned) ||
    /^javascript:/i.test(cleaned) ||
    /^mailto:/i.test(cleaned) ||
    /^tel:/i.test(cleaned)
  ) {
    return null;
  }

  try {
    const resolved = new URL(cleaned, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      return null;
    }
    resolved.hash = "";
    return resolved.toString();
  } catch {
    return null;
  }
}

export function getExtensionFromUrl(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    const ext = path.posix.extname(u.pathname).toLowerCase();
    return ext;
  } catch {
    return "";
  }
}

export function classifyUrlAndMime(
  urlStr: string,
  mimeType?: string | null,
  hintCategory?: FileCategory
): FileCategory {
  if (hintCategory) {
    if (hintCategory === "css" || hintCategory === "js" || hintCategory === "font" || hintCategory === "media") {
      return hintCategory;
    }
  }
  const ext = getExtensionFromUrl(urlStr);
  const mime = (mimeType ?? "").toLowerCase().split(";")[0].trim();

  if (ext === ".css" || mime === "text/css") return "css";
  if (
    ext === ".js" ||
    ext === ".mjs" ||
    ext === ".cjs" ||
    mime === "application/javascript" ||
    mime === "text/javascript" ||
    mime === "application/x-javascript"
  ) {
    return "js";
  }
  if (
    ext === ".woff2" ||
    ext === ".woff" ||
    ext === ".ttf" ||
    ext === ".otf" ||
    ext === ".eot" ||
    mime.startsWith("font/") ||
    mime.includes("font-woff")
  ) {
    return "font";
  }
  if (
    ext === ".png" ||
    ext === ".jpg" ||
    ext === ".jpeg" ||
    ext === ".gif" ||
    ext === ".webp" ||
    ext === ".svg" ||
    ext === ".ico" ||
    ext === ".avif" ||
    ext === ".bmp" ||
    ext === ".tiff" ||
    mime.startsWith("image/")
  ) {
    return "image";
  }
  if (
    // Videos
    ext === ".mp4" ||
    ext === ".webm" ||
    ext === ".ogv" ||
    ext === ".mov" ||
    ext === ".mkv" ||
    ext === ".m4v" ||
    ext === ".flv" ||
    ext === ".avi" ||
    // Audios
    ext === ".mp3" ||
    ext === ".wav" ||
    ext === ".ogg" ||
    ext === ".oga" ||
    ext === ".m4a" ||
    ext === ".aac" ||
    ext === ".flac" ||
    ext === ".opus" ||
    ext === ".weba" ||
    // 3D Models
    ext === ".glb" ||
    ext === ".gltf" ||
    ext === ".bin" ||
    ext === ".obj" ||
    ext === ".mtl" ||
    ext === ".fbx" ||
    ext === ".usdz" ||
    mime.startsWith("audio/") ||
    mime.startsWith("video/") ||
    mime === "model/gltf-binary" ||
    mime === "model/gltf+json"
  ) {
    return "media";
  }
  if (
    ext === ".json" ||
    ext === ".webmanifest" ||
    ext === ".xml" ||
    ext === ".txt" ||
    ext === ".map" ||
    ext === ".wasm" ||
    ext === ".pdf" ||
    ext === ".zip" ||
    mime === "application/json" ||
    mime === "application/manifest+json" ||
    mime === "application/pdf"
  ) {
    return "data";
  }
  if (
    ext === ".html" ||
    ext === ".htm" ||
    mime === "text/html" ||
    mime === "application/xhtml+xml"
  ) {
    return "html";
  }
  return hintCategory ?? "data";
}

export function isTextMimeOrCategory(
  category: FileCategory,
  mimeType: string,
  ext: string
): boolean {
  if (category === "html" || category === "css" || category === "js") {
    return true;
  }
  if (category === "data" && ext !== ".wasm" && ext !== ".pdf" && ext !== ".zip") return true;
  if (ext === ".svg" || mimeType.includes("svg")) return true;
  if (
    mimeType.startsWith("text/") ||
    mimeType.includes("json") ||
    mimeType.includes("javascript") ||
    mimeType.includes("xml")
  ) {
    return true;
  }
  return false;
}

export function sanitizeSegment(seg: string): string {
  return seg
    .replace(/[<>:"|?*\\]/g, "_")
    .replace(/\.\./g, "__")
    .trim();
}

export function inferExtensionFromMime(mimeType: string): string {
  const clean = mimeType.toLowerCase().split(";")[0].trim();
  const map: Record<string, string> = {
    "text/html": ".html",
    "text/css": ".css",
    "text/javascript": ".js",
    "application/javascript": ".js",
    "application/json": ".json",
    "application/manifest+json": ".webmanifest",
    "image/svg+xml": ".svg",
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/x-icon": ".ico",
    "font/woff2": ".woff2",
    "font/woff": ".woff",
    "font/ttf": ".ttf",
    "audio/mpeg": ".mp3",
    "audio/wav": ".wav",
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "video/ogg": ".ogv",
    "model/gltf-binary": ".glb",
    "application/pdf": ".pdf",
  };
  return map[clean] ?? "";
}

export class ZipPathAllocator {
  private urlToPath = new Map<string, string>();
  private usedPaths = new Set<string>();

  constructor(private readonly baseOrigin: string) {}

  get(url: string): string | undefined {
    return this.urlToPath.get(url);
  }

  has(url: string): boolean {
    return this.urlToPath.has(url);
  }

  assign(
    rawUrl: string,
    category: FileCategory,
    mimeType = "",
    isRootHtml = false
  ): string {
    const existing = this.urlToPath.get(rawUrl);
    if (existing) return existing;

    let candidatePath = "";
    const parsed = new URL(rawUrl);
    const sameOrigin = parsed.origin === this.baseOrigin;

    let pathname = decodeURIComponent(parsed.pathname || "/");
    pathname = pathname.replace(/^\/+/, "");

    if (category === "html") {
      if (isRootHtml || pathname === "" || pathname === "index.html") {
        candidatePath = "index.html";
      } else {
        const cleanParts = pathname
          .split("/")
          .filter(Boolean)
          .map(sanitizeSegment);
        let joined = cleanParts.join("/");
        if (!joined.endsWith(".html") && !joined.endsWith(".htm")) {
          joined = `${joined}.html`;
        }
        candidatePath = sameOrigin
          ? `pages/${joined}`
          : `external/${sanitizeSegment(parsed.hostname)}/${joined}`;
      }
    } else {
      const cleanParts = pathname
        .split("/")
        .filter(Boolean)
        .map(sanitizeSegment);
      let fileName = cleanParts.pop() || "index";
      const ext = path.posix.extname(fileName);
      if (!ext) {
        const inferred = inferExtensionFromMime(mimeType);
        if (inferred) {
          fileName += inferred;
        }
      }

      if (parsed.search) {
        const hash = crypto
          .createHash("sha1")
          .update(parsed.search)
          .digest("hex")
          .slice(0, 6);
        const dotIdx = fileName.lastIndexOf(".");
        if (dotIdx > 0) {
          fileName = `${fileName.slice(0, dotIdx)}_${hash}${fileName.slice(dotIdx)}`;
        } else {
          fileName = `${fileName}_${hash}`;
        }
      }

      if (sameOrigin) {
        if (cleanParts.length > 0) {
          // Preserve origin folders like assets/, fonts/, models/, static/ so relative ES imports & root paths match!
          candidatePath = `${cleanParts.join("/")}/${fileName}`;
        } else {
          const folderByCategory: Record<FileCategory, string> = {
            html: "pages",
            css: "css",
            js: "js",
            font: "fonts",
            image: "images",
            media: "media",
            data: "data",
            meta: "_extraction-report",
          };
          candidatePath = `${folderByCategory[category]}/${fileName}`;
        }
      } else {
        const host = sanitizeSegment(parsed.hostname);
        const dir = cleanParts.length > 0 ? `${cleanParts.join("/")}/` : "";
        candidatePath = `external/${host}/${dir}${fileName}`;
      }
    }

    candidatePath = this.deduplicate(candidatePath);
    this.urlToPath.set(rawUrl, candidatePath);
    return candidatePath;
  }

  assignCustom(key: string, desiredPath: string): string {
    const existing = this.urlToPath.get(key);
    if (existing) return existing;
    const deduped = this.deduplicate(desiredPath);
    this.urlToPath.set(key, deduped);
    return deduped;
  }

  private deduplicate(candidate: string): string {
    if (!this.usedPaths.has(candidate)) {
      this.usedPaths.add(candidate);
      return candidate;
    }
    const ext = path.posix.extname(candidate);
    const stem = ext ? candidate.slice(0, -ext.length) : candidate;
    let i = 2;
    while (this.usedPaths.has(`${stem}_${i}${ext}`)) {
      i++;
    }
    const finalPath = `${stem}_${i}${ext}`;
    this.usedPaths.add(finalPath);
    return finalPath;
  }

  getAllMappings(): Map<string, string> {
    return this.urlToPath;
  }
}

export function relativeZipPath(fromZipPath: string, toZipPath: string): string {
  const fromDir = path.posix.dirname(fromZipPath);
  const rel = path.posix.relative(fromDir === "." ? "" : fromDir, toZipPath);
  return rel || path.posix.basename(toZipPath);
}

export function makeZipFilename(targetUrl: string): string {
  try {
    const u = new URL(targetUrl);
    const cleanHost = u.hostname.replace(/[^a-zA-Z0-9.-]/g, "_");
    return `${cleanHost}-source-code.zip`;
  } catch {
    return "website-source-code.zip";
  }
}
