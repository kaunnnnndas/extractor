import * as cheerio from "cheerio";
import type { FileCategory } from "./types";
import {
  classifyUrlAndMime,
  getExtensionFromUrl,
  relativeZipPath,
  resolveSafeUrl,
} from "./url-utils";

export interface DiscoveredAsset {
  url: string;
  hintCategory: FileCategory;
  sourceTag: string;
}

export interface InlineBlock {
  index: number;
  content: string;
  scriptType?: string;
  isJsonLd?: boolean;
}

export interface ParsedHtmlResult {
  title: string;
  assets: DiscoveredAsset[];
  inlineStyles: InlineBlock[];
  inlineScripts: InlineBlock[];
  subpageLinks: string[];
}

const MEDIA_DOC_EXTS = new Set([
  ".mp4",
  ".webm",
  ".ogv",
  ".mov",
  ".mkv",
  ".m4v",
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
  ".aac",
  ".glb",
  ".gltf",
  ".bin",
  ".obj",
  ".usdz",
  ".pdf",
  ".zip",
  ".wasm",
]);

const NON_HTML_EXTS = new Set([
  ".css",
  ".js",
  ".mjs",
  ".json",
  ".webmanifest",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".ico",
  ".avif",
  ".bmp",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ...MEDIA_DOC_EXTS,
  ".xml",
]);

function parseSrcsetUrls(srcset: string): string[] {
  return srcset
    .split(",")
    .map((part) => part.trim().split(/\s+/)[0])
    .filter(Boolean);
}

export function parseCssAssets(
  cssText: string,
  cssUrl: string
): DiscoveredAsset[] {
  const discovered: DiscoveredAsset[] = [];
  const seen = new Set<string>();

  const addCandidate = (raw: string, hint: FileCategory, sourceTag: string) => {
    const resolved = resolveSafeUrl(raw, cssUrl);
    if (!resolved || seen.has(resolved)) return;
    seen.add(resolved);
    discovered.push({
      url: resolved,
      hintCategory: classifyUrlAndMime(resolved, null, hint),
      sourceTag,
    });
  };

  // @import url("...") or @import "..."
  const importRegex =
    /@import\s+(?:url\(\s*(['"]?)([^'")]+)\1\s*\)|(['"])([^'"]+)\3)/gi;
  let match: RegExpExecArray | null;
  while ((match = importRegex.exec(cssText)) !== null) {
    const raw = (match[2] || match[4] || "").trim();
    if (raw) addCandidate(raw, "css", "@import");
  }

  // url(...)
  const urlRegex = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
  while ((match = urlRegex.exec(cssText)) !== null) {
    const raw = (match[2] || "").trim();
    if (!raw || raw.startsWith("#")) continue;
    addCandidate(raw, "image", "css url()");
  }

  return discovered;
}

export function rewriteCssPaths(
  cssText: string,
  cssZipPath: string,
  cssUrl: string,
  urlToZipPath: Map<string, string>
): string {
  // Rewrite @import "..."
  let out = cssText.replace(
    /@import\s+(['"])([^'"]+)\1/gi,
    (full, quote: string, raw: string) => {
      const resolved = resolveSafeUrl(raw, cssUrl);
      if (!resolved) return full;
      const targetZip = urlToZipPath.get(resolved);
      if (!targetZip) return full;
      const rel = relativeZipPath(cssZipPath, targetZip);
      return `@import ${quote}${rel}${quote}`;
    }
  );

  // Rewrite url(...)
  out = out.replace(
    /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
    (full, quote: string, raw: string) => {
      const cleaned = raw.trim();
      if (!cleaned || cleaned.startsWith("data:") || cleaned.startsWith("#")) {
        return full;
      }
      const resolved = resolveSafeUrl(cleaned, cssUrl);
      if (!resolved) return full;
      const targetZip = urlToZipPath.get(resolved);
      if (!targetZip) return full;
      const rel = relativeZipPath(cssZipPath, targetZip);
      const q = quote || '"';
      return `url(${q}${rel}${q})`;
    }
  );

  return out;
}

export function parseHtmlAssets(
  html: string,
  pageUrl: string,
  baseOrigin: string
): ParsedHtmlResult {
  const $ = cheerio.load(html);
  const assets: DiscoveredAsset[] = [];
  const seenAssets = new Set<string>();
  const subpageLinks: string[] = [];
  const seenPages = new Set<string>();

  const addAsset = (
    raw: string | undefined,
    hint: FileCategory,
    sourceTag: string
  ) => {
    if (!raw) return;
    const resolved = resolveSafeUrl(raw, pageUrl);
    if (!resolved || seenAssets.has(resolved)) return;
    seenAssets.add(resolved);
    assets.push({
      url: resolved,
      hintCategory: classifyUrlAndMime(resolved, null, hint),
      sourceTag,
    });
  };

  // <link> tags
  $("link").each((_, el) => {
    const rel = ($(el).attr("rel") ?? "").toLowerCase();
    const asAttr = ($(el).attr("as") ?? "").toLowerCase();
    const href = $(el).attr("href");
    if (!href) return;

    if (rel.includes("stylesheet")) {
      addAsset(href, "css", "<link rel=stylesheet>");
    } else if (rel.includes("modulepreload")) {
      addAsset(href, "js", "<link rel=modulepreload>");
    } else if (rel.includes("manifest")) {
      addAsset(href, "data", "<link rel=manifest>");
    } else if (rel.includes("icon") || rel.includes("apple-touch-icon")) {
      addAsset(href, "image", `<link rel=${rel}>`);
    } else if (rel.includes("preload") || rel.includes("prefetch")) {
      if (asAttr === "style") addAsset(href, "css", "<link rel=preload as=style>");
      else if (asAttr === "script") addAsset(href, "js", "<link rel=preload as=script>");
      else if (asAttr === "font") addAsset(href, "font", "<link rel=preload as=font>");
      else if (asAttr === "image") addAsset(href, "image", "<link rel=preload as=image>");
      else if (asAttr === "video") addAsset(href, "media", "<link rel=preload as=video>");
      else if (asAttr === "audio") addAsset(href, "media", "<link rel=preload as=audio>");
      else if (asAttr === "fetch") addAsset(href, "media", "<link rel=preload as=fetch>");
      else addAsset(href, "data", `<link rel=${rel}>`);
    }
  });

  // <script src>
  $("script[src]").each((_, el) => {
    addAsset($(el).attr("src"), "js", "<script src>");
  });

  // <img src / srcset / data-src>
  $("img").each((_, el) => {
    addAsset($(el).attr("src"), "image", "<img src>");
    addAsset($(el).attr("data-src"), "image", "<img data-src>");
    const srcset = $(el).attr("srcset");
    if (srcset) {
      for (const s of parseSrcsetUrls(srcset)) {
        addAsset(s, "image", "<img srcset>");
      }
    }
  });

  // <source>, <video>, <audio>, <track>
  $("source").each((_, el) => {
    const src = $(el).attr("src");
    const type = ($(el).attr("type") ?? "").toLowerCase();
    const hint: FileCategory =
      type.includes("video") || type.includes("audio") ? "media" : "image";
    addAsset(src, hint, "<source src>");
    const srcset = $(el).attr("srcset");
    if (srcset) {
      for (const s of parseSrcsetUrls(srcset)) {
        addAsset(s, hint, "<source srcset>");
      }
    }
  });

  $("video").each((_, el) => {
    addAsset($(el).attr("src"), "media", "<video src>");
    addAsset($(el).attr("poster"), "image", "<video poster>");
  });

  $("audio").each((_, el) => {
    addAsset($(el).attr("src"), "media", "<audio src>");
  });

  $("track").each((_, el) => {
    addAsset($(el).attr("src"), "data", "<track src>");
  });

  $("object[data]").each((_, el) => {
    addAsset($(el).attr("data"), "data", "<object data>");
  });

  $("embed[src]").each((_, el) => {
    addAsset($(el).attr("src"), "data", "<embed src>");
  });

  // OpenGraph / Twitter meta
  $(
    'meta[property="og:image"], meta[name="twitter:image"], meta[property="og:image:url"]'
  ).each((_, el) => {
    addAsset($(el).attr("content"), "image", "<meta og:image>");
  });

  $(
    'meta[property="og:video"], meta[name="twitter:player:stream"], meta[property="og:video:url"]'
  ).each((_, el) => {
    addAsset($(el).attr("content"), "media", "<meta og:video>");
  });

  // Inline <style> blocks
  const inlineStyles: InlineBlock[] = [];
  $("style").each((idx, el) => {
    const content = $(el).html() ?? "";
    if (content.trim()) {
      inlineStyles.push({ index: idx + 1, content });
      const cssDeps = parseCssAssets(content, pageUrl);
      for (const dep of cssDeps) {
        if (!seenAssets.has(dep.url)) {
          seenAssets.add(dep.url);
          assets.push(dep);
        }
      }
    }
  });

  // Inline style="" attributes
  $("[style]").each((_, el) => {
    const inlineCss = $(el).attr("style") ?? "";
    if (inlineCss.includes("url(")) {
      const deps = parseCssAssets(inlineCss, pageUrl);
      for (const dep of deps) {
        if (!seenAssets.has(dep.url)) {
          seenAssets.add(dep.url);
          assets.push(dep);
        }
      }
    }
  });

  // Inline <script> blocks (without src)
  const inlineScripts: InlineBlock[] = [];
  $("script:not([src])").each((idx, el) => {
    const content = $(el).html() ?? "";
    const scriptType = ($(el).attr("type") ?? "text/javascript").trim();
    if (content.trim()) {
      const isJsonLd = scriptType.toLowerCase().includes("ld+json");
      inlineScripts.push({
        index: idx + 1,
        content,
        scriptType,
        isJsonLd,
      });
    }
  });

  // <a> links: either subpages to crawl or direct downloadable media / documents
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href");
    if (!href) return;
    const resolved = resolveSafeUrl(href, pageUrl);
    if (!resolved) return;

    try {
      const u = new URL(resolved);
      const ext = getExtensionFromUrl(resolved);

      // If the link directly targets a video, audio, 3D model, PDF or binary file:
      if (ext && MEDIA_DOC_EXTS.has(ext)) {
        addAsset(resolved, "media", `<a href> media`);
        return;
      }

      // Check if subpage is eligible for crawling
      if (u.origin !== baseOrigin) return;
      if (ext && NON_HTML_EXTS.has(ext)) return;
      if (resolved === pageUrl) return;

      if (!seenPages.has(resolved)) {
        seenPages.add(resolved);
        subpageLinks.push(resolved);
      }
    } catch {
      // ignore invalid
    }
  });

  const title = $("title").first().text().trim() || pageUrl;

  return {
    title,
    assets,
    inlineStyles,
    inlineScripts,
    subpageLinks,
  };
}

export function rewriteHtmlPaths(
  html: string,
  pageZipPath: string,
  pageUrl: string,
  urlToZipPath: Map<string, string>
): string {
  const $ = cheerio.load(html);

  const rewriteAttr = (selector: string, attr: string) => {
    $(selector).each((_, el) => {
      const raw = $(el).attr(attr);
      if (!raw) return;
      const resolved = resolveSafeUrl(raw, pageUrl);
      if (!resolved) return;
      const targetZip = urlToZipPath.get(resolved);
      if (!targetZip) return;
      $(el).attr(attr, relativeZipPath(pageZipPath, targetZip));
    });
  };

  rewriteAttr("link[href]", "href");
  rewriteAttr("script[src]", "src");
  rewriteAttr("img[src]", "src");
  rewriteAttr("img[data-src]", "data-src");
  rewriteAttr("source[src]", "src");
  rewriteAttr("video[src]", "src");
  rewriteAttr("video[poster]", "poster");
  rewriteAttr("audio[src]", "src");
  rewriteAttr("track[src]", "src");
  rewriteAttr("object[data]", "data");
  rewriteAttr("embed[src]", "src");
  rewriteAttr("a[href]", "href");

  // Rewrite srcset attributes
  $("img[srcset], source[srcset]").each((_, el) => {
    const srcset = $(el).attr("srcset");
    if (!srcset) return;
    const rewritten = srcset
      .split(",")
      .map((entry) => {
        const trimmed = entry.trim();
        if (!trimmed) return trimmed;
        const parts = trimmed.split(/\s+/);
        const resolved = resolveSafeUrl(parts[0], pageUrl);
        if (resolved && urlToZipPath.has(resolved)) {
          parts[0] = relativeZipPath(pageZipPath, urlToZipPath.get(resolved)!);
        }
        return parts.join(" ");
      })
      .join(", ");
    $(el).attr("srcset", rewritten);
  });

  // Rewrite inline <style> tags
  $("style").each((_, el) => {
    const css = $(el).html();
    if (css) {
      $(el).html(rewriteCssPaths(css, pageZipPath, pageUrl, urlToZipPath));
    }
  });

  // Rewrite inline style="..." attributes
  $("[style]").each((_, el) => {
    const inlineCss = $(el).attr("style");
    if (inlineCss && inlineCss.includes("url(")) {
      $(el).attr(
        "style",
        rewriteCssPaths(inlineCss, pageZipPath, pageUrl, urlToZipPath)
      );
    }
  });

  return $.html();
}

export function parseJsAssets(
  jsText: string,
  jsUrl: string,
  baseOrigin: string,
  probeSourceMaps: boolean
): DiscoveredAsset[] {
  const discovered: DiscoveredAsset[] = [];
  const seen = new Set<string>();

  const addUrl = (raw: string, baseForResolve: string, hint: FileCategory, sourceTag: string) => {
    const resolved = resolveSafeUrl(raw, baseForResolve);
    if (!resolved || seen.has(resolved)) return;
    try {
      const u = new URL(resolved);
      if (u.origin !== baseOrigin && sourceTag.includes("literal")) {
        return;
      }
    } catch {
      return;
    }
    seen.add(resolved);
    discovered.push({
      url: resolved,
      hintCategory: classifyUrlAndMime(resolved, null, hint),
      sourceTag,
    });
  };

  let m: RegExpExecArray | null;

  // 1. Static ES module imports: import ... from "./foo.js" or import "./foo.js"
  const esImportRegex =
    /(?:from|import)\s*\(?\s*(['"])(\.\.?\/[^'"`\s]+?\.(?:js|mjs|cjs|css)(?:\?[^'"`\s]*)?)\1/g;
  while ((m = esImportRegex.exec(jsText)) !== null) {
    const target = m[2];
    const hint: FileCategory = target.includes(".css") ? "css" : "js";
    addUrl(target, jsUrl, hint, "es module import");
  }

  // 2. Vite / bundler chunk strings: "assets/chunk-XYZ.js" or "assets/style.css"
  const viteChunkRegex =
    /(['"`])((?:assets|static|chunks|_next\/static)\/[A-Za-z0-9_./-]+\.(?:js|mjs|css|woff2?|ttf|otf|svg|png|jpe?g|webp|gif|ico|json|wasm|mp3|mp4|webm|glb|gltf)(?:\?[^'"`\s]*)?)\1/g;
  while ((m = viteChunkRegex.exec(jsText)) !== null) {
    const relFromOrigin = `/${m[2]}`;
    addUrl(relFromOrigin, baseOrigin, "data", "bundler chunk string");
  }

  // 3. Root-relative and directory asset strings inside JS (including video, audio, 3D glb, fonts, images)
  const rootAssetRegex =
    /(['"`])(\/(?:assets|fonts|models|images|img|media|audio|video|videos|static|_next\/static)\/[A-Za-z0-9_./-]+\.(?:js|mjs|css|woff2?|ttf|otf|eot|svg|png|jpe?g|webp|gif|ico|avif|bmp|json|webmanifest|mp3|mp4|webm|ogg|ogv|mov|m4v|wav|m4a|aac|flac|glb|gltf|bin|obj|usdz|wasm|pdf)(?:\?[^'"`\s]*)?)\1/gi;
  while ((m = rootAssetRegex.exec(jsText)) !== null) {
    addUrl(m[2], baseOrigin, "media", "js media/asset literal");
  }

  // 4. Source map probe
  if (probeSourceMaps) {
    const smRegex = /\/\/[#@]\s*sourceMappingURL=([^\s'"]+)/g;
    while ((m = smRegex.exec(jsText)) !== null) {
      const rawMap = m[1].trim();
      if (!rawMap.startsWith("data:")) {
        addUrl(rawMap, jsUrl, "data", "sourceMappingURL");
      }
    }
  }

  return discovered;
}
