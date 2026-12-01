"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Box,
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileJson,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Music,
  Search,
  Type,
} from "lucide-react";
import type { ExtractedFileDTO, FileCategory } from "@/lib/extractor/types";

interface CodeInspectorProps {
  jobId: string;
  files: ExtractedFileDTO[];
}

type CategoryFilter = "all" | FileCategory | "issues";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function getFileIcon(file: ExtractedFileDTO) {
  const p = file.zipPath.toLowerCase();
  const m = file.mimeType.toLowerCase();

  if (p.endsWith(".glb") || p.endsWith(".gltf") || p.endsWith(".bin") || p.endsWith(".obj") || p.endsWith(".usdz")) {
    return Box;
  }
  if (m.startsWith("video/") || p.endsWith(".mp4") || p.endsWith(".webm") || p.endsWith(".mov")) {
    return Film;
  }
  if (m.startsWith("audio/") || p.endsWith(".mp3") || p.endsWith(".wav") || p.endsWith(".ogg")) {
    return Music;
  }

  switch (file.category) {
    case "html":
      return FileCode2;
    case "css":
      return Code2;
    case "js":
      return FileCode2;
    case "font":
      return Type;
    case "image":
      return ImageIcon;
    case "media":
      return Film;
    case "data":
      return FileJson;
    default:
      return FileText;
  }
}

export function CodeInspector({ jobId, files }: CodeInspectorProps) {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [selectedFileId, setSelectedFileId] = useState<number | null>(null);
  const [loadingContent, setLoadingContent] = useState(false);
  const [fileText, setFileText] = useState<string | null>(null);
  const [contentError, setContentError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const counts = useMemo(() => {
    const map: Record<string, number> = {
      all: files.length,
      html: 0,
      css: 0,
      js: 0,
      font: 0,
      image: 0,
      media: 0,
      data: 0,
      meta: 0,
      issues: 0,
    };
    for (const f of files) {
      map[f.category] = (map[f.category] ?? 0) + 1;
      if (f.status === "failed" || f.status === "skipped") {
        map.issues++;
      }
    }
    return map;
  }, [files]);

  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return files.filter((f) => {
      if (categoryFilter === "issues") {
        if (f.status !== "failed" && f.status !== "skipped") return false;
      } else if (categoryFilter !== "all") {
        if (f.category !== categoryFilter) return false;
      }
      if (!q) return true;
      return (
        f.zipPath.toLowerCase().includes(q) ||
        f.originalUrl.toLowerCase().includes(q)
      );
    });
  }, [files, categoryFilter, search]);

  // Auto-select index.html or first downloaded file
  useEffect(() => {
    if (files.length === 0) {
      setSelectedFileId(null);
      return;
    }
    if (
      selectedFileId !== null &&
      files.some((f) => f.id === selectedFileId)
    ) {
      return;
    }
    const indexHtml = files.find((f) => f.zipPath === "index.html");
    const firstValid =
      indexHtml ?? files.find((f) => f.status === "downloaded") ?? files[0];
    setSelectedFileId(firstValid.id);
  }, [files, selectedFileId]);

  const selectedFile = useMemo(
    () => files.find((f) => f.id === selectedFileId) ?? null,
    [files, selectedFileId]
  );

  useEffect(() => {
    if (!selectedFile) {
      setFileText(null);
      setContentError(null);
      return;
    }

    if (
      selectedFile.status === "failed" ||
      selectedFile.status === "skipped"
    ) {
      setFileText(null);
      setContentError(null);
      return;
    }

    const isTextLike =
      selectedFile.hasTextPreview ||
      selectedFile.category === "html" ||
      selectedFile.category === "css" ||
      selectedFile.category === "js" ||
      selectedFile.category === "data" ||
      selectedFile.category === "meta" ||
      selectedFile.mimeType.includes("svg");

    if (!isTextLike) {
      setFileText(null);
      setContentError(null);
      return;
    }

    let cancelled = false;
    setLoadingContent(true);
    setContentError(null);
    setFileText(null);

    fetch(`/api/extractions/${jobId}/files/${selectedFile.id}`)
      .then(async (res) => {
        const data = (await res.json()) as {
          textContent?: string | null;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || "Failed to load file preview");
        }
        if (!cancelled) {
          setFileText(data.textContent ?? null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setContentError(
            err instanceof Error ? err.message : "Failed to load file preview"
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingContent(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [jobId, selectedFile]);

  const handleCopyCode = async () => {
    if (!fileText) return;
    try {
      await navigator.clipboard.writeText(fileText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const filterChips: Array<{ id: CategoryFilter; label: string }> = [
    { id: "all", label: `All (${counts.all})` },
    { id: "html", label: `HTML (${counts.html})` },
    { id: "css", label: `CSS (${counts.css})` },
    { id: "js", label: `JS (${counts.js})` },
    { id: "media", label: `Video/Audio/3D (${counts.media})` },
    { id: "image", label: `Images (${counts.image})` },
    { id: "font", label: `Fonts (${counts.font})` },
    { id: "data", label: `Data (${counts.data})` },
    { id: "meta", label: `Reports (${counts.meta})` },
    { id: "issues", label: `Issues (${counts.issues})` },
  ];

  const lines = useMemo(() => {
    if (fileText === null) return [];
    const split = fileText.split("\n");
    return split.slice(0, 2500);
  }, [fileText]);

  const isTruncatedLines = useMemo(() => {
    if (fileText === null) return false;
    return fileText.split("\n").length > 2500;
  }, [fileText]);

  const selectedPathLower = selectedFile?.zipPath.toLowerCase() ?? "";
  const isVideo =
    selectedFile?.mimeType.startsWith("video/") ||
    selectedPathLower.endsWith(".mp4") ||
    selectedPathLower.endsWith(".webm") ||
    selectedPathLower.endsWith(".mov") ||
    selectedPathLower.endsWith(".ogv");

  const isAudio =
    selectedFile?.mimeType.startsWith("audio/") ||
    selectedPathLower.endsWith(".mp3") ||
    selectedPathLower.endsWith(".wav") ||
    selectedPathLower.endsWith(".ogg") ||
    selectedPathLower.endsWith(".m4a");

  const is3DModel =
    selectedPathLower.endsWith(".glb") ||
    selectedPathLower.endsWith(".gltf") ||
    selectedPathLower.endsWith(".obj") ||
    selectedPathLower.endsWith(".usdz") ||
    selectedFile?.mimeType.includes("gltf");

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-800/90 bg-[#070c16] shadow-2xl">
      {/* Category & search bar */}
      <div className="flex flex-col gap-3 border-b border-slate-800/80 bg-[#0b1220] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-slate-200 uppercase">
            <FolderOpen className="h-4 w-4 text-cyan-400" />
            <span>Extracted Source Files, Video &amp; Assets ({files.length})</span>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by file name or extension..."
              className="w-full rounded-lg border border-slate-800 bg-slate-950 py-1.5 pr-3 pl-8 text-xs text-slate-200 placeholder:text-slate-500 focus:border-cyan-500/60 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {filterChips.map((chip) => {
            const active = categoryFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setCategoryFilter(chip.id)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  active
                    ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-200"
                    : "border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Split Pane */}
      <div className="grid min-h-[480px] grid-cols-1 lg:grid-cols-12">
        {/* Left File Tree */}
        <div className="max-h-[520px] overflow-y-auto border-b border-slate-800/80 bg-[#060a13] lg:col-span-5 lg:border-r lg:border-b-0">
          {filteredFiles.length === 0 ? (
            <div className="flex h-full min-h-[200px] flex-col items-center justify-center p-6 text-center text-xs text-slate-500">
              No extracted files match your current filter.
            </div>
          ) : (
            <div className="divide-y divide-slate-800/50">
              {filteredFiles.map((file) => {
                const Icon = getFileIcon(file);
                const selected = file.id === selectedFileId;
                const statusBadge =
                  file.status === "failed"
                    ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                    : file.status === "skipped"
                    ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                    : file.status === "generated"
                    ? "bg-indigo-500/15 text-indigo-300 border-indigo-500/30"
                    : "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";

                return (
                  <button
                    key={file.id}
                    type="button"
                    onClick={() => setSelectedFileId(file.id)}
                    className={`flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition ${
                      selected
                        ? "bg-cyan-500/10 ring-1 ring-inset ring-cyan-500/40"
                        : "hover:bg-slate-900/70"
                    }`}
                  >
                    <Icon
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        selected ? "text-cyan-400" : "text-slate-400"
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-xs font-medium text-slate-100">
                          {file.zipPath}
                        </span>
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.2 text-[10px] font-semibold uppercase ${statusBadge}`}
                        >
                          {file.status === "downloaded" && file.httpStatus
                            ? file.httpStatus
                            : file.status}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span className="truncate">{file.mimeType}</span>
                        <span className="shrink-0 font-mono">
                          {formatBytes(file.sizeBytes)}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Previewer */}
        <div className="flex max-h-[520px] flex-col bg-[#04070e] lg:col-span-7">
          {!selectedFile ? (
            <div className="flex h-full min-h-[260px] items-center justify-center p-6 text-sm text-slate-500">
              Select a file from the explorer to inspect its extracted source or media.
            </div>
          ) : (
            <>
              {/* Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-[#0a101d] px-4 py-2.5">
                <div className="min-w-0">
                  <div className="truncate font-mono text-xs font-semibold text-cyan-200">
                    {selectedFile.zipPath}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-slate-400">
                    <span>{selectedFile.mimeType}</span>
                    <span>•</span>
                    <span>{formatBytes(selectedFile.sizeBytes)}</span>
                    {selectedFile.originalUrl.startsWith("http") && (
                      <>
                        <span>•</span>
                        <a
                          href={selectedFile.originalUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-cyan-400 hover:underline"
                        >
                          Original URL
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {fileText !== null && (
                    <button
                      type="button"
                      onClick={handleCopyCode}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy Code
                        </>
                      )}
                    </button>
                  )}

                  {(selectedFile.status === "downloaded" ||
                    selectedFile.status === "generated") && (
                    <a
                      href={`/api/extractions/${jobId}/files/${selectedFile.id}?raw=1&download=1`}
                      download
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/20"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download File
                    </a>
                  )}
                </div>
              </div>

              {/* Body */}
              <div className="flex-1 overflow-auto p-0">
                {selectedFile.status === "failed" ||
                selectedFile.status === "skipped" ? (
                  <div className="p-6">
                    <div
                      className={`rounded-xl border p-4 ${
                        selectedFile.status === "failed"
                          ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                          : "border-amber-500/40 bg-amber-950/30 text-amber-200"
                      }`}
                    >
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        <AlertCircle className="h-4 w-4" />
                        {selectedFile.status === "failed"
                          ? "Asset Download Failed"
                          : "Asset Skipped"}
                      </div>
                      <p className="mt-2 text-xs leading-relaxed opacity-90">
                        {selectedFile.errorMessage || "No diagnostic message recorded."}
                      </p>
                      <p className="mt-2 break-all font-mono text-[11px] opacity-75">
                        URL: {selectedFile.originalUrl}
                      </p>
                    </div>
                  </div>
                ) : isVideo ? (
                  <div className="flex h-full min-h-[300px] flex-col items-center justify-center gap-3 p-6">
                    <video
                      controls
                      src={`/api/extractions/${jobId}/files/${selectedFile.id}?raw=1`}
                      className="max-h-80 w-full max-w-lg rounded-xl border border-slate-800 bg-black shadow-lg"
                    />
                    <span className="text-xs text-slate-400">
                      Extracted Video Player ({formatBytes(selectedFile.sizeBytes)})
                    </span>
                  </div>
                ) : isAudio ? (
                  <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-3 p-6 text-center">
                    <Music className="h-10 w-10 text-cyan-400" />
                    <audio
                      controls
                      src={`/api/extractions/${jobId}/files/${selectedFile.id}?raw=1`}
                      className="w-full max-w-md"
                    />
                    <span className="text-xs text-slate-400">
                      Extracted Audio ({formatBytes(selectedFile.sizeBytes)})
                    </span>
                  </div>
                ) : is3DModel ? (
                  <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-3 p-6 text-center">
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
                      <Box className="h-8 w-8" />
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-white">
                        3D Asset Model File ({selectedPathLower.split(".").pop()?.toUpperCase()})
                      </div>
                      <p className="mt-1 text-xs text-slate-400">
                        File Size: {formatBytes(selectedFile.sizeBytes)} • Packaged in your offline ZIP
                      </p>
                    </div>
                    <a
                      href={`/api/extractions/${jobId}/files/${selectedFile.id}?raw=1&download=1`}
                      download
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-400"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download 3D Model
                    </a>
                  </div>
                ) : selectedFile.category === "image" &&
                  !selectedFile.mimeType.includes("svg") ? (
                  <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-3 p-6">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/api/extractions/${jobId}/files/${selectedFile.id}?raw=1`}
                      alt={selectedFile.zipPath}
                      className="max-h-72 rounded-xl border border-slate-800 bg-[radial-gradient(#1e293b_1px,transparent_1px)] [background-size:12px_12px] object-contain p-3"
                    />
                    <span className="text-xs text-slate-400">
                      Image preview ({formatBytes(selectedFile.sizeBytes)})
                    </span>
                  </div>
                ) : loadingContent ? (
                  <div className="flex h-full min-h-[260px] items-center justify-center text-xs text-cyan-300">
                    Loading extracted source preview...
                  </div>
                ) : contentError ? (
                  <div className="p-6 text-xs text-rose-300">
                    {contentError}
                  </div>
                ) : fileText !== null ? (
                  <div className="font-mono text-[12px] leading-5">
                    {isTruncatedLines && (
                      <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-[11px] text-amber-200">
                        Preview truncated to first 2,500 lines for responsiveness. Download file or complete ZIP archive for entire content.
                      </div>
                    )}
                    <table className="w-full border-collapse">
                      <tbody>
                        {lines.map((line, i) => (
                          <tr
                            key={i}
                            className="hover:bg-slate-900/50"
                          >
                            <td className="w-12 select-none border-r border-slate-800/70 px-3 py-0.5 text-right text-[11px] text-slate-600">
                              {i + 1}
                            </td>
                            <td className="px-3 py-0.5 whitespace-pre text-slate-200">
                              {line}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-3 p-6 text-center text-xs text-slate-400">
                    <p>
                      Binary asset ({selectedFile.mimeType} •{" "}
                      {formatBytes(selectedFile.sizeBytes)}) stored inside the ZIP archive.
                    </p>
                    <a
                      href={`/api/extractions/${jobId}/files/${selectedFile.id}?raw=1&download=1`}
                      download
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download Asset
                    </a>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
