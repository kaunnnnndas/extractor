import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { ZipArchive } from "archiver";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { extractedFiles, extractionLogs, extractions } from "@/db/schema";
import {
  cleanupJobEmitter,
  emitJobEvent,
  registerJobAbortController,
} from "./event-bus";
import { fetchWithDiagnostics } from "./fetcher";
import {
  parseCssAssets,
  parseHtmlAssets,
  parseJsAssets,
  rewriteCssPaths,
  rewriteHtmlPaths,
} from "./parsers";
import type {
  ExtractedFileDTO,
  ExtractionJobDTO,
  ExtractionLogDTO,
  ExtractionOptions,
  ExtractionSourceMode,
  ExtractionStage,
  ExtractionStats,
  ExtractionStatus,
  FileCategory,
  LogLevel,
} from "./types";
import { EMPTY_STATS } from "./types";
import {
  classifyUrlAndMime,
  getExtensionFromUrl,
  isTextMimeOrCategory,
  makeZipFilename,
  ZipPathAllocator,
} from "./url-utils";

const STORAGE_ROOT = "/tmp/siteforge";
const ZIPS_DIR = path.join(STORAGE_ROOT, "zips");
const FILES_DIR = path.join(STORAGE_ROOT, "files");

interface QueueItem {
  url: string;
  hintCategory: FileCategory;
  referer: string;
  sourceTag: string;
  isHtmlPage?: boolean;
  isRootHtml?: boolean;
  depth?: number;
}

interface StoredAssetEntry {
  url: string;
  zipPath: string;
  category: FileCategory;
  mimeType: string;
  sizeBytes: number;
  httpStatus: number | null;
  status: "downloaded" | "generated" | "skipped" | "failed";
  errorMessage: string | null;
  isText: boolean;
  textData?: string;
  diskPath?: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function sanitizePgText(input: string): string {
  return input.replace(/\u0000/g, "");
}

export async function runExtractionJob(params: {
  jobId: string;
  targetUrl: string;
  baseOrigin: string;
  sourceMode: ExtractionSourceMode;
  rawHtml?: string;
  options: ExtractionOptions;
}): Promise<void> {
  const { jobId, targetUrl, baseOrigin, sourceMode, rawHtml, options } = params;
  const abortController = registerJobAbortController(jobId);
  const signal = abortController.signal;

  const jobFilesDir = path.join(FILES_DIR, jobId);
  await fsp.mkdir(ZIPS_DIR, { recursive: true });
  await fsp.mkdir(jobFilesDir, { recursive: true });

  let logSeq = 1;
  let currentStage: ExtractionStage = "init";
  let currentProgress = 2;
  let currentAction = "Initializing extraction engine...";
  const stats: ExtractionStats = { ...EMPTY_STATS };

  const allocator = new ZipPathAllocator(baseOrigin);
  const assetRecords: StoredAssetEntry[] = [];
  const textContentMap = new Map<string, { url: string; content: string; category: FileCategory }>();
  const visitedUrls = new Set<string>();
  const crawledPages = new Set<string>();
  let queuedPageCount = 0;

  const emitProgressSnapshot = async (
    stage: ExtractionStage,
    progress: number,
    action: string,
    status: ExtractionStatus = "running"
  ) => {
    currentStage = stage;
    currentProgress = Math.max(0, Math.min(100, Math.round(progress)));
    currentAction = action;
    await db
      .update(extractions)
      .set({
        status,
        stage: currentStage,
        progress: currentProgress,
        currentAction,
        statsJson: { ...stats },
        updatedAt: new Date(),
      })
      .where(eq(extractions.id, jobId));

    emitJobEvent(jobId, {
      type: "progress",
      stage: currentStage,
      progress: currentProgress,
      currentAction,
      stats: { ...stats },
      status,
    });
  };

  const log = async (
    level: LogLevel,
    stage: ExtractionStage,
    message: string,
    detail: string | null = null
  ) => {
    const seq = logSeq++;
    const cleanMsg = sanitizePgText(message);
    const cleanDetail = detail ? sanitizePgText(detail) : null;
    const [inserted] = await db
      .insert(extractionLogs)
      .values({
        jobId,
        seq,
        level,
        stage,
        message: cleanMsg,
        detail: cleanDetail,
      })
      .returning();

    const dto: ExtractionLogDTO = {
      id: inserted.id,
      jobId: inserted.jobId,
      seq: inserted.seq,
      level: inserted.level as LogLevel,
      stage: inserted.stage as ExtractionStage,
      message: inserted.message,
      detail: inserted.detail,
      createdAt: inserted.createdAt.toISOString(),
    };

    emitJobEvent(jobId, { type: "log", log: dto });
  };

  const persistFileRecord = async (
    entry: StoredAssetEntry,
    rawBuffer?: Buffer
  ) => {
    let diskPath: string | null = null;
    if (entry.status === "downloaded" || entry.status === "generated") {
      const safeRelative = entry.zipPath.replace(/^\/+/, "");
      const fullDiskPath = path.join(jobFilesDir, safeRelative);
      await fsp.mkdir(path.dirname(fullDiskPath), { recursive: true });
      if (rawBuffer) {
        await fsp.writeFile(fullDiskPath, rawBuffer);
      } else if (entry.textData !== undefined) {
        await fsp.writeFile(fullDiskPath, entry.textData, "utf8");
      }
      diskPath = fullDiskPath;
      entry.diskPath = diskPath;
    }

    assetRecords.push(entry);

    let textPreview: string | null = null;
    if (entry.isText && entry.textData !== undefined) {
      const cleaned = sanitizePgText(entry.textData);
      textPreview =
        cleaned.length > 1_500_000
          ? `${cleaned.slice(0, 1_500_000)}\n/* ... Truncated preview in UI; full file (${formatBytes(entry.sizeBytes)}) is in the ZIP archive ... */`
          : cleaned;
    }

    const [inserted] = await db
      .insert(extractedFiles)
      .values({
        jobId,
        originalUrl: entry.url,
        zipPath: entry.zipPath,
        category: entry.category,
        mimeType: entry.mimeType,
        sizeBytes: entry.sizeBytes,
        httpStatus: entry.httpStatus,
        status: entry.status,
        errorMessage: entry.errorMessage ? sanitizePgText(entry.errorMessage) : null,
        textContent: textPreview,
        diskPath,
      })
      .returning();

    const dto: ExtractedFileDTO = {
      id: inserted.id,
      jobId: inserted.jobId,
      originalUrl: inserted.originalUrl,
      zipPath: inserted.zipPath,
      category: inserted.category as FileCategory,
      mimeType: inserted.mimeType,
      sizeBytes: inserted.sizeBytes,
      httpStatus: inserted.httpStatus,
      status: inserted.status as ExtractedFileDTO["status"],
      errorMessage: inserted.errorMessage,
      hasTextPreview: Boolean(inserted.textContent),
      createdAt: inserted.createdAt.toISOString(),
    };

    emitJobEvent(jobId, { type: "file", file: dto });
  };

  const bumpCategoryStat = (category: FileCategory, bytes: number) => {
    stats.totalBytes += bytes;
    if (category === "html") stats.htmlCount++;
    else if (category === "css") stats.cssCount++;
    else if (category === "js") stats.jsCount++;
    else if (category === "font") stats.fontCount++;
    else if (category === "image") stats.imageCount++;
    else if (category === "media") stats.mediaCount++;
    else stats.dataCount++;
  };

  const shouldDownloadCategory = (category: FileCategory): { allowed: boolean; reason?: string } => {
    if (category === "css" && !options.includeCss) {
      return { allowed: false, reason: "Skipped (CSS extraction disabled)" };
    }
    if (category === "js" && !options.includeJs) {
      return { allowed: false, reason: "Skipped (JavaScript extraction disabled)" };
    }
    if (category === "font" && !options.includeFonts) {
      return { allowed: false, reason: "Skipped (Fonts extraction disabled)" };
    }
    if (category === "image" && !options.includeImages) {
      return { allowed: false, reason: "Skipped (Images extraction disabled)" };
    }
    if (category === "media" && !options.includeMedia) {
      return {
        allowed: false,
        reason: "Skipped (Media toggle is off)",
      };
    }
    return { allowed: true };
  };

  try {
    const maxSubpages = Math.min(1000, Math.max(1, Number(options.maxSubpages || 50)));

    await emitProgressSnapshot(
      "init",
      4,
      `Engine started for ${targetUrl} (Up to ${maxSubpages} pages + Videos & Media enabled)`
    );
    await log(
      "step",
      "init",
      `Extraction engine initialized for ${targetUrl}`,
      `Mode: ${sourceMode} | CSS=${options.includeCss} JS=${options.includeJs} Media/Videos=${options.includeMedia} Fonts=${options.includeFonts} MaxPages=${maxSubpages}`
    );

    const queue: QueueItem[] = [];
    let inlineStyleCounter = 1;
    let inlineScriptCounter = 1;
    let jsonLdCounter = 1;

    const enqueueAsset = (item: QueueItem) => {
      if (visitedUrls.has(item.url)) return;
      visitedUrls.add(item.url);
      stats.discoveredCount++;
      if (item.isHtmlPage) {
        queuedPageCount++;
      }
      queue.push(item);
    };

    const processHtmlDocument = async (
      htmlText: string,
      pageUrl: string,
      pageZipPath: string,
      httpStatus: number | null,
      isRoot: boolean,
      depth: number
    ) => {
      crawledPages.add(pageUrl);
      textContentMap.set(pageZipPath, {
        url: pageUrl,
        content: htmlText,
        category: "html",
      });

      bumpCategoryStat("html", Buffer.byteLength(htmlText, "utf8"));
      stats.downloadedCount++;

      await persistFileRecord(
        {
          url: pageUrl,
          zipPath: pageZipPath,
          category: "html",
          mimeType: "text/html",
          sizeBytes: Buffer.byteLength(htmlText, "utf8"),
          httpStatus,
          status: "downloaded",
          errorMessage: null,
          isText: true,
          textData: htmlText,
        }
      );

      // Keep original unmodified copy of root index.html
      if (isRoot) {
        const rawCopyPath = allocator.assignCustom(
          "__raw_original_html__",
          "_extraction-report/original-index.html"
        );
        stats.generatedCount++;
        await persistFileRecord(
          {
            url: pageUrl,
            zipPath: rawCopyPath,
            category: "meta",
            mimeType: "text/html",
            sizeBytes: Buffer.byteLength(htmlText, "utf8"),
            httpStatus,
            status: "generated",
            errorMessage: null,
            isText: true,
            textData: htmlText,
          }
        );
      }

      const parsed = parseHtmlAssets(htmlText, pageUrl, baseOrigin);
      await log(
        "info",
        "parsing_dom",
        `Parsed [Page ${crawledPages.size}/${maxSubpages}] "${parsed.title}" (${pageZipPath})`,
        `Assets: ${parsed.assets.length} linked, ${parsed.inlineStyles.length} inline <style>, ${parsed.inlineScripts.length} inline <script>, ${parsed.subpageLinks.length} internal links`
      );

      // Extract inline CSS / JS / JSON-LD to standalone files
      if (options.extractInlineToFiles) {
        for (const block of parsed.inlineStyles) {
          const zPath = allocator.assignCustom(
            `__inline_css_${inlineStyleCounter}`,
            `inline-extracted/css/inline-style-${inlineStyleCounter}.css`
          );
          inlineStyleCounter++;
          const size = Buffer.byteLength(block.content, "utf8");
          textContentMap.set(zPath, {
            url: pageUrl,
            content: block.content,
            category: "css",
          });
          bumpCategoryStat("css", size);
          stats.generatedCount++;
          await persistFileRecord(
            {
              url: `${pageUrl}#inline-style-${block.index}`,
              zipPath: zPath,
              category: "css",
              mimeType: "text/css",
              sizeBytes: size,
              httpStatus: null,
              status: "generated",
              errorMessage: null,
              isText: true,
              textData: block.content,
            }
          );
        }

        for (const block of parsed.inlineScripts) {
          if (block.isJsonLd) {
            const zPath = allocator.assignCustom(
              `__inline_jsonld_${jsonLdCounter}`,
              `inline-extracted/data/structured-data-${jsonLdCounter}.json`
            );
            jsonLdCounter++;
            const size = Buffer.byteLength(block.content, "utf8");
            bumpCategoryStat("data", size);
            stats.generatedCount++;
            await persistFileRecord(
              {
                url: `${pageUrl}#jsonld-${block.index}`,
                zipPath: zPath,
                category: "data",
                mimeType: "application/ld+json",
                sizeBytes: size,
                httpStatus: null,
                status: "generated",
                errorMessage: null,
                isText: true,
                textData: block.content,
              }
            );
          } else {
            const zPath = allocator.assignCustom(
              `__inline_js_${inlineScriptCounter}`,
              `inline-extracted/js/inline-script-${inlineScriptCounter}.js`
            );
            inlineScriptCounter++;
            const size = Buffer.byteLength(block.content, "utf8");
            bumpCategoryStat("js", size);
            stats.generatedCount++;
            await persistFileRecord(
              {
                url: `${pageUrl}#inline-script-${block.index}`,
                zipPath: zPath,
                category: "js",
                mimeType: "text/javascript",
                sizeBytes: size,
                httpStatus: null,
                status: "generated",
                errorMessage: null,
                isText: true,
                textData: block.content,
              }
            );
          }
        }
      }

      // Enqueue linked assets
      for (const asset of parsed.assets) {
        enqueueAsset({
          url: asset.url,
          hintCategory: asset.hintCategory,
          referer: pageUrl,
          sourceTag: asset.sourceTag,
        });
      }

      // Recursive subpage crawling up to maxSubpages (supports up to 1000 pages!)
      if (options.crawlSubpages && crawledPages.size < maxSubpages) {
        for (const linkUrl of parsed.subpageLinks) {
          if (crawledPages.size + queuedPageCount >= maxSubpages) break;
          if (!visitedUrls.has(linkUrl)) {
            enqueueAsset({
              url: linkUrl,
              hintCategory: "html",
              referer: pageUrl,
              sourceTag: `<a href> subpage (depth ${depth + 1})`,
              isHtmlPage: true,
              depth: depth + 1,
            });
          }
        }
      }
    };

    // STAGE 1: Initial HTML
    if (sourceMode === "html_upload" && rawHtml && rawHtml.trim().length > 0) {
      await emitProgressSnapshot(
        "fetching_html",
        10,
        `Loading uploaded initial HTML (${formatBytes(Buffer.byteLength(rawHtml, "utf8"))})...`
      );
      const rootZipPath = allocator.assign(targetUrl, "html", "text/html", true);
      visitedUrls.add(targetUrl);
      stats.discoveredCount++;
      await log(
        "success",
        "fetching_html",
        `Loaded initial HTML supplied by user (${formatBytes(Buffer.byteLength(rawHtml, "utf8"))})`,
        `Extracting all CSS, JS, Videos, Fonts, and Media referencing ${baseOrigin}`
      );
      await processHtmlDocument(rawHtml, targetUrl, rootZipPath, 200, true, 0);
    } else {
      await emitProgressSnapshot(
        "fetching_html",
        8,
        `Connecting to ${targetUrl}...`
      );
      await log("step", "fetching_html", `Fetching entry HTML: ${targetUrl}`);

      const res = await fetchWithDiagnostics(targetUrl, {
        userAgentProfile: options.userAgentProfile,
        timeoutMs: 30000,
        maxBytes: options.maxFileSizeMb * 1024 * 1024,
        signal,
        onRetry: (attempt, reason) => {
          void log(
            "warn",
            "fetching_html",
            `Retrying entry URL (attempt ${attempt}/2) after: ${reason}`
          );
        },
      });

      if (!res.ok || !res.buffer) {
        const errText = res.error || "Failed to fetch entry HTML";
        await log("error", "fetching_html", errText, res.diagnosticDetail);
        throw new Error(errText);
      }

      const finalPageUrl = res.finalUrl || targetUrl;
      visitedUrls.add(targetUrl);
      visitedUrls.add(finalPageUrl);
      stats.discoveredCount++;

      const htmlStr = res.buffer.toString("utf8");
      const rootZipPath = allocator.assign(finalPageUrl, "html", res.mimeType, true);
      if (finalPageUrl !== targetUrl) {
        allocator.assignCustom(targetUrl, rootZipPath);
      }

      await log(
        "success",
        "fetching_html",
        `HTTP ${res.status} OK — Downloaded entry HTML (${formatBytes(res.sizeBytes)})`,
        finalPageUrl !== targetUrl ? `Redirected to ${finalPageUrl}` : `Content-Type: ${res.mimeType}`
      );

      await processHtmlDocument(htmlStr, finalPageUrl, rootZipPath, res.status, true, 0);
    }

    // STAGE 2..4: Concurrent recursive discovery & download loop
    const maxTotalBytes = options.maxTotalSizeMb * 1024 * 1024;
    const maxFileBytes = options.maxFileSizeMb * 1024 * 1024;
    const CONCURRENCY = 8;
    let processedCount = 0;

    const categoryPriority = (cat: FileCategory): number => {
      if (cat === "css") return 1;
      if (cat === "js") return 2;
      if (cat === "html") return 3;
      if (cat === "font") return 4;
      if (cat === "image") return 5;
      if (cat === "media") return 6;
      return 7;
    };

    const processSingleItem = async (item: QueueItem) => {
      if (signal.aborted) return;

      const preCheck = shouldDownloadCategory(item.hintCategory);
      if (!preCheck.allowed) {
        stats.skippedCount++;
        const skippedZipPath = allocator.assign(item.url, item.hintCategory);
        await persistFileRecord({
          url: item.url,
          zipPath: skippedZipPath,
          category: item.hintCategory,
          mimeType: "application/octet-stream",
          sizeBytes: 0,
          httpStatus: null,
          status: "skipped",
          errorMessage: preCheck.reason ?? "Skipped by user options",
          isText: false,
        });
        return;
      }

      if (stats.totalBytes >= maxTotalBytes) {
        stats.skippedCount++;
        const skippedZipPath = allocator.assign(item.url, item.hintCategory);
        await persistFileRecord({
          url: item.url,
          zipPath: skippedZipPath,
          category: item.hintCategory,
          mimeType: "application/octet-stream",
          sizeBytes: 0,
          httpStatus: null,
          status: "skipped",
          errorMessage: `Skipped: total extraction cap (${options.maxTotalSizeMb} MB) reached`,
          isText: false,
        });
        return;
      }

      const stageForCat: ExtractionStage =
        item.hintCategory === "css"
          ? "extracting_css"
          : item.hintCategory === "js"
          ? "extracting_js"
          : "downloading_assets";

      const shortName = item.url.replace(baseOrigin, "") || item.url;
      await emitProgressSnapshot(
        stageForCat,
        Math.min(84, 15 + Math.round((processedCount / Math.max(queue.length + processedCount, 1)) * 65)),
        `Fetching [${item.hintCategory.toUpperCase()}] ${shortName.slice(0, 70)}...`
      );

      const res = await fetchWithDiagnostics(item.url, {
        userAgentProfile: options.userAgentProfile,
        referer: item.referer,
        accept:
          item.hintCategory === "css"
            ? "text/css,*/*;q=0.1"
            : item.hintCategory === "js"
            ? "application/javascript,text/javascript,*/*;q=0.1"
            : item.isHtmlPage
            ? "text/html,application/xhtml+xml,*/*;q=0.8"
            : "*/*",
        timeoutMs: 30000,
        maxBytes: maxFileBytes,
        signal,
      });

      if (!res.ok || !res.buffer) {
        if (signal.aborted) return;
        const isSkipped = Boolean(res.error?.startsWith("Skipped:") || res.error?.startsWith("Aborted stream:"));
        if (isSkipped) {
          stats.skippedCount++;
          await log("warn", stageForCat, `${shortName}: ${res.error}`);
        } else {
          stats.failedCount++;
          await log("warn", stageForCat, `Failed ${shortName}: ${res.error}`, res.diagnosticDetail);
        }

        const failedZipPath = allocator.assign(item.url, item.hintCategory, res.mimeType);
        await persistFileRecord({
          url: item.url,
          zipPath: failedZipPath,
          category: item.hintCategory,
          mimeType: res.mimeType || "application/octet-stream",
          sizeBytes: res.sizeBytes,
          httpStatus: res.status,
          status: isSkipped ? "skipped" : "failed",
          errorMessage: res.error,
          isText: false,
        });
        return;
      }

      const resolvedCategory = classifyUrlAndMime(
        item.url,
        res.mimeType,
        item.hintCategory
      );

      const postCheck = shouldDownloadCategory(resolvedCategory);
      if (!postCheck.allowed) {
        stats.skippedCount++;
        const skippedZipPath = allocator.assign(item.url, resolvedCategory, res.mimeType);
        await persistFileRecord({
          url: item.url,
          zipPath: skippedZipPath,
          category: resolvedCategory,
          mimeType: res.mimeType,
          sizeBytes: res.sizeBytes,
          httpStatus: res.status,
          status: "skipped",
          errorMessage: postCheck.reason ?? "Skipped by category filter",
          isText: false,
        });
        return;
      }

      // If crawled subpage turned out to be HTML
      if (item.isHtmlPage && (resolvedCategory === "html" || res.mimeType.includes("text/html"))) {
        if (crawledPages.size >= maxSubpages) {
          stats.skippedCount++;
          return;
        }
        const pageZip = allocator.assign(item.url, "html", res.mimeType, false);
        await log(
          "success",
          "downloading_assets",
          `Crawled subpage [${crawledPages.size + 1}/${maxSubpages}] ${pageZip} (${formatBytes(res.sizeBytes)})`
        );
        await processHtmlDocument(
          res.buffer.toString("utf8"),
          res.finalUrl || item.url,
          pageZip,
          res.status,
          false,
          (item.depth ?? 1)
        );
        return;
      }

      const zipPath = allocator.assign(item.url, resolvedCategory, res.mimeType);
      const ext = getExtensionFromUrl(item.url);
      const isText = isTextMimeOrCategory(resolvedCategory, res.mimeType, ext);

      bumpCategoryStat(resolvedCategory, res.sizeBytes);
      stats.downloadedCount++;

      if (isText) {
        const textStr = res.buffer.toString("utf8");
        textContentMap.set(zipPath, {
          url: item.url,
          content: textStr,
          category: resolvedCategory,
        });

        await persistFileRecord(
          {
            url: item.url,
            zipPath,
            category: resolvedCategory,
            mimeType: res.mimeType,
            sizeBytes: res.sizeBytes,
            httpStatus: res.status,
            status: "downloaded",
            errorMessage: null,
            isText: true,
            textData: textStr,
          },
          res.buffer
        );

        await log(
          "success",
          stageForCat,
          `Extracted [${resolvedCategory.toUpperCase()}] ${zipPath} (${formatBytes(res.sizeBytes)})`,
          `From ${item.sourceTag}`
        );

        // Recursive discovery inside CSS & JS
        if (resolvedCategory === "css") {
          const cssDeps = parseCssAssets(textStr, res.finalUrl || item.url);
          if (cssDeps.length > 0) {
            for (const dep of cssDeps) {
              enqueueAsset({
                url: dep.url,
                hintCategory: dep.hintCategory,
                referer: res.finalUrl || item.url,
                sourceTag: `${zipPath} (${dep.sourceTag})`,
              });
            }
          }
        } else if (resolvedCategory === "js") {
          const jsDeps = parseJsAssets(
            textStr,
            res.finalUrl || item.url,
            baseOrigin,
            options.probeSourceMaps
          );
          if (jsDeps.length > 0) {
            for (const dep of jsDeps) {
              enqueueAsset({
                url: dep.url,
                hintCategory: dep.hintCategory,
                referer: res.finalUrl || item.url,
                sourceTag: `${zipPath} (${dep.sourceTag})`,
              });
            }
          }
        }
      } else {
        // Binary files (Video, Audio, Images, 3D glb, Fonts, etc.)
        await persistFileRecord(
          {
            url: item.url,
            zipPath,
            category: resolvedCategory,
            mimeType: res.mimeType,
            sizeBytes: res.sizeBytes,
            httpStatus: res.status,
            status: "downloaded",
            errorMessage: null,
            isText: false,
          },
          res.buffer
        );

        await log(
          "success",
          stageForCat,
          `Downloaded [${resolvedCategory.toUpperCase()}] ${zipPath} (${formatBytes(res.sizeBytes)})`
        );
      }
    };

    await log(
      "step",
      "extracting_css",
      `Starting concurrent extraction across all media, code, and pages (${queue.length} items queued)...`
    );

    while (queue.length > 0) {
      if (signal.aborted) {
        throw new Error("Cancelled by user");
      }
      queue.sort(
        (a, b) => categoryPriority(a.hintCategory) - categoryPriority(b.hintCategory)
      );
      const batch = queue.splice(0, CONCURRENCY);
      await Promise.all(
        batch.map(async (item) => {
          processedCount++;
          await processSingleItem(item);
        })
      );
    }

    if (signal.aborted) {
      throw new Error("Cancelled by user");
    }

    // STAGE 5: Rewrite HTML & CSS paths for offline viewing
    if (options.rewritePaths) {
      await emitProgressSnapshot(
        "rewriting_paths",
        85,
        "Rewriting HTML and CSS URLs to relative offline ZIP paths..."
      );
      await log(
        "step",
        "rewriting_paths",
        "Rewriting HTML and CSS URLs to local relative paths for offline archive integrity"
      );

      const urlMap = allocator.getAllMappings();
      let rewrittenCount = 0;

      for (const [zipPath, meta] of textContentMap.entries()) {
        if (meta.category === "css") {
          const rewritten = rewriteCssPaths(
            meta.content,
            zipPath,
            meta.url,
            urlMap
          );
          if (rewritten !== meta.content) {
            rewrittenCount++;
            const fullDiskPath = path.join(jobFilesDir, zipPath);
            await fsp.writeFile(fullDiskPath, rewritten, "utf8");
            await db
              .update(extractedFiles)
              .set({
                textContent: sanitizePgText(
                  rewritten.length > 1_500_000
                    ? rewritten.slice(0, 1_500_000)
                    : rewritten
                ),
              })
              .where(
                and(
                  eq(extractedFiles.jobId, jobId),
                  eq(extractedFiles.zipPath, zipPath)
                )
              );
          }
        } else if (meta.category === "html") {
          const rewritten = rewriteHtmlPaths(
            meta.content,
            zipPath,
            meta.url,
            urlMap
          );
          rewrittenCount++;
          const fullDiskPath = path.join(jobFilesDir, zipPath);
          await fsp.writeFile(fullDiskPath, rewritten, "utf8");
          await db
            .update(extractedFiles)
            .set({
              textContent: sanitizePgText(
                rewritten.length > 1_500_000
                  ? rewritten.slice(0, 1_500_000)
                  : rewritten
              ),
            })
            .where(
              and(
                eq(extractedFiles.jobId, jobId),
                eq(extractedFiles.zipPath, zipPath)
              )
            );
        }
      }

      await log(
        "success",
        "rewriting_paths",
        `Rewrote relative paths across ${rewrittenCount} HTML & CSS files`
      );
    }

    // Generate manifest.json and README.txt inside _extraction-report/
    const manifestJson = JSON.stringify(
      {
        extractedAt: new Date().toISOString(),
        targetUrl,
        sourceMode,
        options,
        stats,
        files: assetRecords.map((f) => ({
          zipPath: f.zipPath,
          originalUrl: f.url,
          category: f.category,
          mimeType: f.mimeType,
          sizeBytes: f.sizeBytes,
          httpStatus: f.httpStatus,
          status: f.status,
          errorMessage: f.errorMessage,
        })),
      },
      null,
      2
    );

    const readmeTxt = [
      `SiteForge Extracted Website Archive`,
      `===================================`,
      `Target URL: ${targetUrl}`,
      `Extracted At: ${new Date().toISOString()}`,
      `Source Mode: ${sourceMode}`,
      ``,
      `Summary:`,
      `- Total Downloaded/Generated Files: ${stats.downloadedCount + stats.generatedCount}`,
      `- HTML Pages: ${stats.htmlCount}`,
      `- CSS Stylesheets: ${stats.cssCount}`,
      `- JavaScript Files & Chunks: ${stats.jsCount}`,
      `- Fonts: ${stats.fontCount}`,
      `- Images & Icons: ${stats.imageCount}`,
      `- Videos, Audio & 3D Models: ${stats.mediaCount}`,
      `- Data/Documents: ${stats.dataCount}`,
      `- Skipped Assets: ${stats.skippedCount}`,
      `- Failed Requests: ${stats.failedCount}`,
      `- Total Uncompressed Size: ${formatBytes(stats.totalBytes)}`,
      ``,
      `How to Run / Preview Offline:`,
      `1. Unzip this archive into any folder.`,
      `2. Serve the unzipped folder with any static HTTP server (recommended for modern ES modules):`,
      `     npx serve .`,
      `   or`,
      `     python3 -m http.server 8080`,
      `3. Open http://localhost:3000 (or :8080) in your web browser.`,
      ``,
      `Full inventory available in: _extraction-report/manifest.json`,
    ].join("\n");

    const manifestPath = "_extraction-report/manifest.json";
    const readmePath = "_extraction-report/README.txt";
    stats.generatedCount += 2;

    await persistFileRecord({
      url: targetUrl,
      zipPath: manifestPath,
      category: "meta",
      mimeType: "application/json",
      sizeBytes: Buffer.byteLength(manifestJson, "utf8"),
      httpStatus: null,
      status: "generated",
      errorMessage: null,
      isText: true,
      textData: manifestJson,
    });

    await persistFileRecord({
      url: targetUrl,
      zipPath: readmePath,
      category: "meta",
      mimeType: "text/plain",
      sizeBytes: Buffer.byteLength(readmeTxt, "utf8"),
      httpStatus: null,
      status: "generated",
      errorMessage: null,
      isText: true,
      textData: readmeTxt,
    });

    // STAGE 6: Stream ZIP Archive creation directly to disk using archiver
    await emitProgressSnapshot(
      "building_zip",
      88,
      `Packaging ${stats.downloadedCount + stats.generatedCount} files into ZIP archive...`
    );
    await log(
      "step",
      "building_zip",
      `Compressing ${stats.downloadedCount + stats.generatedCount} files into .zip archive...`
    );

    const zipFileName = makeZipFilename(targetUrl);
    const zipFilePath = path.join(ZIPS_DIR, `${jobId}.zip`);

    await new Promise<void>((resolve, reject) => {
      const output = fs.createWriteStream(zipFilePath);
      const archive = new ZipArchive({
        zlib: { level: 6 },
      });

      output.on("close", () => resolve());
      output.on("error", (err: Error) => reject(err));
      archive.on("error", (err: Error) => reject(err));

      let lastReported = 88;
      archive.on("progress", (p: { entries: { total: number; processed: number } }) => {
        if (p.entries.total > 0) {
          const pct = 88 + Math.round((p.entries.processed / p.entries.total) * 11);
          if (pct > lastReported) {
            lastReported = pct;
            void emitProgressSnapshot(
              "building_zip",
              pct,
              `Compressing ZIP: ${p.entries.processed} of ${p.entries.total} files...`
            );
          }
        }
      });

      archive.pipe(output);
      archive.directory(jobFilesDir, false);
      archive.finalize().catch(reject);
    });

    const zipStat = await fsp.stat(zipFilePath);
    const zipSizeBytes = zipStat.size;

    await log(
      "success",
      "done",
      `Extraction complete! ZIP ready: ${zipFileName} (${formatBytes(zipSizeBytes)})`,
      `${stats.downloadedCount} downloaded, ${stats.generatedCount} generated, ${stats.skippedCount} skipped, ${stats.failedCount} failed`
    );

    const [updatedJob] = await db
      .update(extractions)
      .set({
        status: "completed",
        stage: "done",
        progress: 100,
        currentAction: `Complete — ${zipFileName} (${formatBytes(zipSizeBytes)}) ready for 1-click download`,
        statsJson: { ...stats },
        zipFilePath,
        zipFileName,
        zipSizeBytes,
        completedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(extractions.id, jobId))
      .returning();

    const finalDto: ExtractionJobDTO = {
      id: updatedJob.id,
      targetUrl: updatedJob.targetUrl,
      sourceMode: updatedJob.sourceMode as ExtractionSourceMode,
      status: "completed",
      stage: "done",
      progress: 100,
      currentAction: updatedJob.currentAction,
      errorMessage: updatedJob.errorMessage,
      optionsJson: updatedJob.optionsJson,
      statsJson: updatedJob.statsJson,
      zipFileName: updatedJob.zipFileName,
      zipSizeBytes: updatedJob.zipSizeBytes ?? 0,
      createdAt: updatedJob.createdAt.toISOString(),
      updatedAt: updatedJob.updatedAt.toISOString(),
      completedAt: updatedJob.completedAt?.toISOString() ?? null,
    };

    emitJobEvent(jobId, {
      type: "progress",
      stage: "done",
      progress: 100,
      currentAction: finalDto.currentAction,
      stats: finalDto.statsJson,
      status: "completed",
    });
    emitJobEvent(jobId, { type: "done", job: finalDto });
  } catch (err) {
    const isCancel =
      signal.aborted ||
      (err instanceof Error && err.message.toLowerCase().includes("cancelled"));

    const finalStatus: ExtractionStatus = isCancel ? "cancelled" : "failed";
    const finalStage: ExtractionStage = isCancel ? "cancelled" : "error";
    const errMsg = isCancel
      ? "Extraction cancelled by user."
      : err instanceof Error
      ? err.message
      : "Unexpected extraction failure";

    await log(
      isCancel ? "warn" : "error",
      finalStage,
      errMsg
    );

    const [updatedJob] = await db
      .update(extractions)
      .set({
        status: finalStatus,
        stage: finalStage,
        currentAction: errMsg,
        errorMessage: errMsg,
        statsJson: { ...stats },
        updatedAt: new Date(),
        completedAt: new Date(),
      })
      .where(eq(extractions.id, jobId))
      .returning();

    if (updatedJob) {
      const dto: ExtractionJobDTO = {
        id: updatedJob.id,
        targetUrl: updatedJob.targetUrl,
        sourceMode: updatedJob.sourceMode as ExtractionSourceMode,
        status: finalStatus,
        stage: finalStage,
        progress: updatedJob.progress,
        currentAction: updatedJob.currentAction,
        errorMessage: updatedJob.errorMessage,
        optionsJson: updatedJob.optionsJson,
        statsJson: updatedJob.statsJson,
        zipFileName: updatedJob.zipFileName,
        zipSizeBytes: updatedJob.zipSizeBytes ?? 0,
        createdAt: updatedJob.createdAt.toISOString(),
        updatedAt: updatedJob.updatedAt.toISOString(),
        completedAt: updatedJob.completedAt?.toISOString() ?? null,
      };
      emitJobEvent(jobId, {
        type: "progress",
        stage: finalStage,
        progress: dto.progress,
        currentAction: dto.currentAction,
        stats: dto.statsJson,
        status: finalStatus,
      });
      emitJobEvent(jobId, { type: "done", job: dto });
    }
  } finally {
    setTimeout(() => {
      cleanupJobEmitter(jobId);
    }, 3000);
  }
}
