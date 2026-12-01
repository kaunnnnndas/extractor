"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertOctagon,
  Archive,
  Check,
  CheckCircle2,
  Clock,
  Code2,
  Copy,
  Database,
  Download,
  FileCode2,
  Film,
  FolderArchive,
  Globe,
  HardDrive,
  History,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Upload,
} from "lucide-react";
import {
  DEFAULT_EXTRACTION_OPTIONS,
  STAGE_PIPELINE,
  type ExtractedFileDTO,
  type ExtractionJobDTO,
  type ExtractionLogDTO,
  type ExtractionOptions,
  type ExtractionSourceMode,
  type StreamPayload,
} from "@/lib/extractor/types";
import { CodeInspector } from "./CodeInspector";
import { LiveConsole } from "./LiveConsole";
import { ZipDownloadPanel } from "./ZipDownloadPanel";

interface ExtractorStudioProps {
  initialJobs: ExtractionJobDTO[];
}

type WorkspaceTab = "console" | "files" | "history";

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function ExtractorStudio({ initialJobs }: ExtractorStudioProps) {
  const [sourceMode, setSourceMode] = useState<ExtractionSourceMode>("url");
  const [targetUrl, setTargetUrl] = useState("https://fightkaro.com/");
  const [rawHtml, setRawHtml] = useState("");
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [options, setOptions] = useState<ExtractionOptions>({
    ...DEFAULT_EXTRACTION_OPTIONS,
  });
  const [showAdvanced, setShowAdvanced] = useState(true);

  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [showDownloadPanel, setShowDownloadPanel] = useState(false);

  const [historyJobs, setHistoryJobs] =
    useState<ExtractionJobDTO[]>(initialJobs);
  const [activeJob, setActiveJob] = useState<ExtractionJobDTO | null>(
    initialJobs[0] ?? null
  );
  const [logs, setLogs] = useState<ExtractionLogDTO[]>([]);
  const [files, setFiles] = useState<ExtractedFileDTO[]>([]);
  const [streamConnected, setStreamConnected] = useState(false);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("console");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [copiedServeCmd, setCopiedServeCmd] = useState(false);

  const maxLogSeqRef = useRef(0);
  const eventSourceRef = useRef<EventSource | null>(null);

  const refreshHistory = useCallback(async () => {
    try {
      const res = await fetch("/api/extractions", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as { jobs: ExtractionJobDTO[] };
        setHistoryJobs(data.jobs);
      }
    } catch {
      // ignore
    }
  }, []);

  const loadFullJob = useCallback(async (jobId: string) => {
    try {
      const res = await fetch(`/api/extractions/${jobId}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        job: ExtractionJobDTO;
        logs: ExtractionLogDTO[];
        files: ExtractedFileDTO[];
      };
      setActiveJob(data.job);
      setLogs(data.logs);
      setFiles(data.files);
      maxLogSeqRef.current =
        data.logs.length > 0 ? data.logs[data.logs.length - 1].seq : 0;
    } catch {
      // ignore
    }
  }, []);

  // Load initial job on mount
  useEffect(() => {
    if (initialJobs[0]) {
      void loadFullJob(initialJobs[0].id);
    }
  }, [initialJobs, loadFullJob]);

  // Elapsed timer
  useEffect(() => {
    if (!activeJob) {
      setElapsedMs(0);
      return;
    }
    const startMs = new Date(activeJob.createdAt).getTime();
    if (
      activeJob.status === "completed" ||
      activeJob.status === "failed" ||
      activeJob.status === "cancelled"
    ) {
      const endMs = activeJob.completedAt
        ? new Date(activeJob.completedAt).getTime()
        : new Date(activeJob.updatedAt).getTime();
      setElapsedMs(Math.max(0, endMs - startMs));
      return;
    }

    const update = () => setElapsedMs(Math.max(0, Date.now() - startMs));
    update();
    const timer = setInterval(update, 150);
    return () => clearInterval(timer);
  }, [activeJob]);

  // Subscribe to SSE + polling fallback
  const activeJobId = activeJob?.id ?? null;
  const activeJobStatus = activeJob?.status ?? null;

  useEffect(() => {
    if (!activeJobId) return;
    const isLive =
      activeJobStatus === "running" || activeJobStatus === "queued";
    if (!isLive) {
      setStreamConnected(false);
      return;
    }

    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }

    const es = new EventSource(`/api/extractions/${activeJobId}/stream`);
    eventSourceRef.current = es;

    es.onopen = () => {
      setStreamConnected(true);
    };

    es.onerror = () => {
      setStreamConnected(false);
    };

    es.onmessage = (evt) => {
      try {
        const payload = JSON.parse(evt.data) as StreamPayload;
        if (payload.type === "snapshot") {
          setActiveJob(payload.job);
          setLogs(payload.logs);
          setFiles(payload.files);
          maxLogSeqRef.current =
            payload.logs.length > 0
              ? payload.logs[payload.logs.length - 1].seq
              : 0;
        } else if (payload.type === "log") {
          setLogs((prev) => {
            if (prev.some((l) => l.seq === payload.log.seq)) return prev;
            maxLogSeqRef.current = Math.max(
              maxLogSeqRef.current,
              payload.log.seq
            );
            return [...prev, payload.log];
          });
        } else if (payload.type === "progress") {
          setActiveJob((prev) =>
            prev && prev.id === activeJobId
              ? {
                  ...prev,
                  stage: payload.stage,
                  progress: payload.progress,
                  currentAction: payload.currentAction,
                  statsJson: payload.stats,
                  status: payload.status,
                }
              : prev
          );
        } else if (payload.type === "file") {
          setFiles((prev) => {
            if (prev.some((f) => f.id === payload.file.id)) return prev;
            return [...prev, payload.file];
          });
        } else if (payload.type === "done") {
          setActiveJob(payload.job);
          setStreamConnected(false);
          es.close();
          void loadFullJob(activeJobId);
          void refreshHistory();
        }
      } catch {
        // ignore malformed frame
      }
    };

    const pollTimer = setInterval(async () => {
      try {
        const res = await fetch(
          `/api/extractions/${activeJobId}?afterSeq=${maxLogSeqRef.current}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          job: ExtractionJobDTO;
          logs: ExtractionLogDTO[];
          files: ExtractedFileDTO[];
        };

        setActiveJob(data.job);
        if (data.logs.length > 0) {
          setLogs((prev) => {
            const existingSeqs = new Set(prev.map((x) => x.seq));
            const additions = data.logs.filter((x) => !existingSeqs.has(x.seq));
            if (additions.length === 0) return prev;
            const merged = [...prev, ...additions].sort(
              (a, b) => a.seq - b.seq
            );
            maxLogSeqRef.current = merged[merged.length - 1].seq;
            return merged;
          });
        }
        if (data.files.length > 0) {
          setFiles(data.files);
        }

        if (
          data.job.status === "completed" ||
          data.job.status === "failed" ||
          data.job.status === "cancelled"
        ) {
          void refreshHistory();
        }
      } catch {
        // ignore
      }
    }, 1200);

    return () => {
      es.close();
      eventSourceRef.current = null;
      clearInterval(pollTimer);
    };
  }, [activeJobId, activeJobStatus, loadFullJob, refreshHistory]);

  const startExtraction = async (override?: {
    url?: string;
    mode?: ExtractionSourceMode;
    optionsPatch?: Partial<ExtractionOptions>;
  }) => {
    setFormError(null);
    setStarting(true);

    const effectiveMode = override?.mode ?? sourceMode;
    const effectiveUrl = (override?.url ?? targetUrl).trim();
    const effectiveOptions: ExtractionOptions = {
      ...options,
      ...(override?.optionsPatch ?? {}),
    };

    try {
      const res = await fetch("/api/extractions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceMode: effectiveMode,
          url: effectiveUrl,
          rawHtml: effectiveMode === "html_upload" ? rawHtml : undefined,
          options: effectiveOptions,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        job?: ExtractionJobDTO;
        error?: string;
      };

      if (!res.ok || !data.job) {
        const msg =
          data.error ||
          `Server returned HTTP ${res.status}. Please check your inputs and try again.`;
        setFormError(msg);
        return;
      }

      maxLogSeqRef.current = 0;
      setLogs([]);
      setFiles([]);
      setActiveJob(data.job);
      setActiveTab("console");
      void refreshHistory();
    } catch (err) {
      setFormError(
        err instanceof Error
          ? `Network failure starting extraction: ${err.message}`
          : "Network failure starting extraction."
      );
    } finally {
      setStarting(false);
    }
  };

  const handleCancel = async () => {
    if (!activeJob) return;
    setCancelling(true);
    try {
      await fetch(`/api/extractions/${activeJob.id}/cancel`, {
        method: "POST",
      });
      await loadFullJob(activeJob.id);
      await refreshHistory();
    } catch {
      // ignore
    } finally {
      setCancelling(false);
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    try {
      const res = await fetch(`/api/extractions/${jobId}`, {
        method: "DELETE",
      });
      if (res.ok) {
        if (activeJob?.id === jobId) {
          setActiveJob(null);
          setLogs([]);
          setFiles([]);
        }
        await refreshHistory();
      }
    } catch {
      // ignore
    }
  };

  const handleHtmlFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setRawHtml(text);
      setUploadedFileName(file.name);
      setFormError(null);
    } catch {
      setFormError("Could not read the selected HTML file.");
    }
  };

  const isRunning =
    activeJob?.status === "running" || activeJob?.status === "queued";

  const activeStageIndex = useMemo(() => {
    if (!activeJob) return -1;
    if (activeJob.stage === "done") return STAGE_PIPELINE.length;
    return STAGE_PIPELINE.findIndex((s) => s.key === activeJob.stage);
  }, [activeJob]);

  const handleCopyServeCommand = async () => {
    try {
      await navigator.clipboard.writeText("npx serve .");
      setCopiedServeCmd(true);
      setTimeout(() => setCopiedServeCmd(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      {/* Top Banner / Studio Header */}
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-cyan-500/30 bg-gradient-to-br from-cyan-500/20 to-indigo-500/20 shadow-lg shadow-cyan-500/10">
            <FolderArchive className="h-6 w-6 text-cyan-400" />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
                SiteForge Extractor
              </h1>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                Up to 1000 Pages + Videos + 1-Click ZIP
              </span>
            </div>
            <p className="text-xs text-slate-400 sm:text-sm">
              Extract HTML, CSS, JavaScript, ES Modules, Videos, Audio, 3D Models &amp; Assets into an offline-ready ZIP with real-time streaming logs.
            </p>
          </div>
        </div>

        {/* Quick Presets */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSourceMode("url");
              setTargetUrl("https://fightkaro.com/");
              setOptions((prev) => ({
                ...prev,
                includeMedia: true,
                includeCss: true,
                includeJs: true,
                includeFonts: true,
                includeImages: true,
                maxSubpages: 50,
                maxFileSizeMb: 80,
                maxTotalSizeMb: 500,
              }));
              setFormError(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/20"
          >
            <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
            Preset: fightkaro.com Full (Code + Media)
          </button>

          <button
            type="button"
            onClick={() => {
              setOptions((prev) => ({
                ...prev,
                crawlSubpages: true,
                maxSubpages: 1000,
                maxTotalSizeMb: 1500,
                maxFileSizeMb: 100,
                includeMedia: true,
              }));
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-purple-500/30 bg-purple-500/10 px-3 py-1.5 text-xs font-semibold text-purple-200 transition hover:bg-purple-500/20"
          >
            <Layers className="h-3.5 w-3.5 text-purple-400" />
            1000-Page Deep Crawler
          </button>

          <a
            href="/standalone"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-200 transition hover:bg-emerald-500/25"
            title="Download the whole extractor as one offline HTML file for your phone or computer"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            GET OFFLINE HTML APP
          </a>

          <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs text-slate-400">
            <Database className="h-3.5 w-3.5 text-emerald-400" />
            {historyJobs.length} Saved in Postgres
          </span>
        </div>
      </header>

      {/* Extraction Command Deck */}
      <section className="mb-6 rounded-2xl border border-slate-800/90 bg-[#0b111e] p-5 shadow-2xl">
        {/* Mode Tabs */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl border border-slate-800 bg-[#060a12] p-1">
            <button
              type="button"
              onClick={() => {
                setSourceMode("url");
                setFormError(null);
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
                sourceMode === "url"
                  ? "bg-cyan-500/15 text-cyan-200 ring-1 ring-cyan-500/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Globe className="h-4 w-4" />
              Live URL Extractor
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceMode("html_upload");
                setFormError(null);
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
                sourceMode === "html_upload"
                  ? "bg-indigo-500/15 text-indigo-200 ring-1 ring-indigo-500/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Upload className="h-4 w-4" />
              Upload / Paste Initial HTML
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-white"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-cyan-400" />
            {showAdvanced ? "Hide Extraction Settings" : "Configure 1000 Pages & Video Settings"}
          </button>
        </div>

        {/* Input Form Area */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void startExtraction();
          }}
          className="space-y-4"
        >
          {sourceMode === "url" ? (
            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="relative flex-1">
                <Globe className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-cyan-400" />
                <input
                  type="text"
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                  placeholder="https://fightkaro.com/"
                  aria-label="Target Website URL"
                  className="w-full rounded-xl border border-slate-700/90 bg-[#050811] py-3.5 pr-4 pl-10 font-mono text-sm text-white placeholder:text-slate-500 focus:border-cyan-400 focus:ring-2 focus:ring-cyan-500/20 focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={starting || isRunning}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 via-teal-400 to-emerald-500 px-6 py-3.5 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
                >
                  {starting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Launching Engine...
                    </>
                  ) : isRunning ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Extracting Live...
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 fill-current" />
                      EXTRACT &amp; BUILD ZIP
                    </>
                  )}
                </button>

                {isRunning && (
                  <button
                    type="button"
                    onClick={handleCancel}
                    disabled={cancelling}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-3.5 text-sm font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-50"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    {cancelling ? "Stopping..." : "Cancel"}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3 rounded-xl border border-indigo-500/25 bg-[#060913] p-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                    Origin / Base URL (used to download linked CSS, JS, Videos, Fonts &amp; Assets)
                  </label>
                  <input
                    type="text"
                    value={targetUrl}
                    onChange={(e) => setTargetUrl(e.target.value)}
                    placeholder="https://fightkaro.com/"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                    Upload Downloaded Initial HTML File (.html / .htm / .txt)
                  </label>
                  <label className="flex cursor-pointer items-center justify-between rounded-lg border border-dashed border-indigo-500/40 bg-indigo-950/20 px-3 py-2 text-xs text-indigo-200 transition hover:bg-indigo-950/35">
                    <span className="inline-flex items-center gap-2 truncate">
                      <Upload className="h-4 w-4 shrink-0 text-indigo-400" />
                      {uploadedFileName
                        ? `Loaded: ${uploadedFileName} (${formatBytes(
                            rawHtml.length
                          )})`
                        : "Choose downloaded initial HTML file..."}
                    </span>
                    <input
                      type="file"
                      accept=".html,.htm,.txt,text/html,text/plain"
                      onChange={handleHtmlFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-300">
                    Or Paste Initial HTML Source Code Below
                  </label>
                  <span className="text-[11px] text-slate-500">
                    {rawHtml.length > 0
                      ? `${formatBytes(rawHtml.length)} loaded`
                      : "Waiting for HTML"}
                  </span>
                </div>
                <textarea
                  value={rawHtml}
                  onChange={(e) => setRawHtml(e.target.value)}
                  rows={5}
                  placeholder="<!doctype html><html>... paste the initial HTML here ..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-200 placeholder:text-slate-600 focus:border-indigo-400 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="submit"
                  disabled={starting || isRunning}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 via-cyan-500 to-emerald-500 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-indigo-500/20 transition hover:brightness-110 disabled:opacity-50"
                >
                  {starting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Starting...
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 fill-current" />
                      PARSE HTML, FETCH ASSETS &amp; BUILD ZIP
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Configurable Scope & 1000-Page Crawler Settings */}
          {showAdvanced && (
            <div className="space-y-3.5 rounded-xl border border-slate-800/80 bg-[#060a13] p-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {[
                  {
                    key: "includeCss" as const,
                    label: "CSS & @imports",
                    sub: "Stylesheets + url()",
                  },
                  {
                    key: "includeJs" as const,
                    label: "JavaScript & Modules",
                    sub: "ES imports & Vite chunks",
                  },
                  {
                    key: "includeMedia" as const,
                    label: "Videos, Audio & 3D",
                    sub: ".mp4 / .webm / .glb / .mp3",
                  },
                  {
                    key: "includeImages" as const,
                    label: "Images & Icons",
                    sub: ".svg / .png / .webp / .ico",
                  },
                  {
                    key: "includeFonts" as const,
                    label: "Web Fonts",
                    sub: ".woff2 / .ttf / .otf",
                  },
                ].map((item) => (
                  <label
                    key={item.key}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 transition ${
                      options[item.key]
                        ? "border-cyan-500/35 bg-cyan-500/5 ring-1 ring-cyan-500/20"
                        : "border-slate-800 bg-slate-900/40 opacity-75"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={options[item.key]}
                      onChange={(e) =>
                        setOptions((prev) => ({
                          ...prev,
                          [item.key]: e.target.checked,
                        }))
                      }
                      className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-cyan-500 focus:ring-cyan-500"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-200">
                        {item.label}
                      </div>
                      <div className="text-[10.5px] text-slate-500">
                        {item.sub}
                      </div>
                    </div>
                  </label>
                ))}
              </div>

              {/* Crawler & Size Limit Controls */}
              <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-800/80 bg-[#080d19] p-3 text-xs md:grid-cols-3">
                {/* Max Pages (Up to 1000) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="font-semibold text-slate-200">
                      Crawl Depth (Max Pages):
                    </label>
                    <span className="font-mono text-cyan-300 font-bold">
                      {options.maxSubpages} pages
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={options.maxSubpages}
                      onChange={(e) =>
                        setOptions((prev) => ({
                          ...prev,
                          maxSubpages: Math.min(
                            1000,
                            Math.max(1, Number(e.target.value) || 1)
                          ),
                        }))
                      }
                      className="w-24 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-xs text-white"
                    />
                    <div className="flex flex-wrap gap-1">
                      {[10, 50, 100, 250, 500, 1000].map((num) => (
                        <button
                          key={num}
                          type="button"
                          onClick={() =>
                            setOptions((prev) => ({
                              ...prev,
                              maxSubpages: num,
                              crawlSubpages: true,
                            }))
                          }
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            options.maxSubpages === num
                              ? "bg-cyan-500 text-slate-950"
                              : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                          }`}
                        >
                          {num}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Per-File Limit (supports large video) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="font-semibold text-slate-200">
                      Max Per-File Size:
                    </label>
                    <span className="font-mono text-cyan-300 font-bold">
                      {options.maxFileSizeMb} MB
                    </span>
                  </div>
                  <select
                    value={options.maxFileSizeMb}
                    onChange={(e) =>
                      setOptions((prev) => ({
                        ...prev,
                        maxFileSizeMb: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
                  >
                    <option value={20}>20 MB (Code &amp; Images)</option>
                    <option value={50}>50 MB (Standard Web)</option>
                    <option value={80}>80 MB (3D Models &amp; Audio)</option>
                    <option value={150}>150 MB (HD Video &amp; Big Models)</option>
                    <option value={300}>300 MB (Large Video)</option>
                    <option value={500}>500 MB (Maximum High-Res)</option>
                  </select>
                </div>

                {/* Total ZIP Cap */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="font-semibold text-slate-200">
                      Max Total ZIP Capacity:
                    </label>
                    <span className="font-mono text-cyan-300 font-bold">
                      {options.maxTotalSizeMb} MB
                    </span>
                  </div>
                  <select
                    value={options.maxTotalSizeMb}
                    onChange={(e) =>
                      setOptions((prev) => ({
                        ...prev,
                        maxTotalSizeMb: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
                  >
                    <option value={200}>200 MB (Quick Archive)</option>
                    <option value={500}>500 MB (Standard Site)</option>
                    <option value={1000}>1000 MB / 1 GB (Deep Site + Video)</option>
                    <option value={2000}>2000 MB / 2 GB (Full Media Archive)</option>
                  </select>
                </div>
              </div>

              {/* Toggles */}
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={options.crawlSubpages}
                    onChange={(e) =>
                      setOptions((prev) => ({
                        ...prev,
                        crawlSubpages: e.target.checked,
                      }))
                    }
                    className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-cyan-500"
                  />
                  Recursive Internal Page Crawler
                </label>

                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={options.extractInlineToFiles}
                    onChange={(e) =>
                      setOptions((prev) => ({
                        ...prev,
                        extractInlineToFiles: e.target.checked,
                      }))
                    }
                    className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-cyan-500"
                  />
                  Export Inline CSS/JS to Files
                </label>

                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={options.rewritePaths}
                    onChange={(e) =>
                      setOptions((prev) => ({
                        ...prev,
                        rewritePaths: e.target.checked,
                      }))
                    }
                    className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-cyan-500"
                  />
                  Rewrite Paths for Offline ZIP
                </label>

                <label className="inline-flex items-center gap-1.5 text-slate-400">
                  User Agent:
                  <select
                    value={options.userAgentProfile}
                    onChange={(e) =>
                      setOptions((prev) => ({
                        ...prev,
                        userAgentProfile: e.target
                          .value as ExtractionOptions["userAgentProfile"],
                      }))
                    }
                    className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-xs text-slate-200"
                  >
                    <option value="chrome">Chrome 131 Desktop</option>
                    <option value="mobile">iOS Safari Mobile</option>
                    <option value="bot">SiteForge Crawler</option>
                  </select>
                </label>
              </div>
            </div>
          )}

          {/* Error Banner */}
          {formError && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">
              <div className="flex items-center gap-2.5">
                <AlertOctagon className="h-5 w-5 shrink-0 text-rose-400" />
                <span>{formError}</span>
              </div>
              {sourceMode === "url" && (
                <button
                  type="button"
                  onClick={() => {
                    setSourceMode("html_upload");
                    setFormError(null);
                  }}
                  className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1 text-xs font-semibold text-rose-100 hover:bg-rose-500/30"
                >
                  Use Upload/Paste Initial HTML Mode
                </button>
              )}
            </div>
          )}
        </form>
      </section>

      {/* Prominent Sticky Download Callout when completed */}
      {activeJob?.status === "completed" && activeJob.zipFileName && (
        <div className="mb-6 rounded-2xl border-2 border-emerald-500/60 bg-gradient-to-r from-emerald-950 via-[#071927] to-cyan-950 p-5 shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/30">
                <Archive className="h-7 w-7" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-base font-extrabold text-white">
                    {activeJob.zipFileName}
                  </span>
                  <span className="rounded-md border border-emerald-400/40 bg-emerald-500/20 px-2 py-0.5 text-xs font-bold text-emerald-300">
                    ZIP Ready ({formatBytes(activeJob.zipSizeBytes)})
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-emerald-200/90">
                  {activeJob.statsJson.downloadedCount + activeJob.statsJson.generatedCount}{" "}
                  total files packaged ({activeJob.statsJson.htmlCount} HTML pages,{" "}
                  {activeJob.statsJson.cssCount} CSS, {activeJob.statsJson.jsCount} JS,{" "}
                  {activeJob.statsJson.mediaCount} Media/Videos,{" "}
                  {activeJob.statsJson.imageCount} Images).
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleCopyServeCommand}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/90 px-3 py-2.5 font-mono text-xs text-slate-300 transition hover:border-slate-600 hover:text-white"
                title="Serve unzipped directory locally so ES modules work without file:// CORS errors"
              >
                {copiedServeCmd ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    Copied: npx serve .
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-cyan-400" />
                    npx serve .
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("files")}
                className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-4 py-2.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
              >
                <Code2 className="h-4 w-4" />
                Browse Code ({files.length})
              </button>

              {/* Real save-to-disk panel (Save dialog + streaming to file) */}
              <button
                type="button"
                onClick={() => setShowDownloadPanel((v) => !v)}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-300 px-6 py-3 text-sm font-black text-slate-950 shadow-xl shadow-emerald-500/30 transition hover:brightness-110 active:scale-95"
              >
                <Download className="h-5 w-5 stroke-[2.5]" />
                {showDownloadPanel ? "HIDE SAVE PANEL" : "SAVE ZIP TO MY COMPUTER"}
              </button>
            </div>
          </div>

          {/* Expanded real save-to-disk interface */}
          {showDownloadPanel && (
            <div className="mt-4">
              <ZipDownloadPanel
                jobId={activeJob.id}
                zipFileName={activeJob.zipFileName ?? "website-source-code.zip"}
                zipSizeBytes={activeJob.zipSizeBytes}
              />
            </div>
          )}
        </div>
      )}

      {/* Active Job Telemetry */}
      {activeJob && (
        <section className="mb-6 space-y-4 rounded-2xl border border-slate-800/90 bg-[#0a101d] p-5 shadow-2xl">
          {/* Status Top Row */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                {activeJob.status === "running" ||
                activeJob.status === "queued" ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/40 bg-cyan-500/15 px-3 py-1 text-xs font-bold text-cyan-300">
                    <Activity className="h-3.5 w-3.5 animate-pulse" />
                    RUNNING LIVE
                  </span>
                ) : activeJob.status === "completed" ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    EXTRACTION COMPLETE
                  </span>
                ) : activeJob.status === "failed" ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/15 px-3 py-1 text-xs font-bold text-rose-300">
                    <AlertOctagon className="h-3.5 w-3.5" />
                    EXTRACTION FAILED
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-300">
                    CANCELLED
                  </span>
                )}

                <span className="truncate font-mono text-sm font-semibold text-white">
                  {activeJob.targetUrl}
                </span>
                <span className="rounded bg-slate-800/90 px-2 py-0.5 font-mono text-[11px] text-slate-400">
                  {activeJob.id}
                </span>
              </div>

              <p className="mt-1.5 truncate text-xs text-slate-300">
                {activeJob.currentAction}
              </p>
            </div>

            <div className="flex items-center gap-4">
              <div className="text-right">
                <div className="flex items-center justify-end gap-1.5 text-xs text-slate-400">
                  <Clock className="h-3.5 w-3.5" />
                  <span className="font-mono">{formatDurationMs(elapsedMs)}</span>
                </div>
                <div className="font-mono text-2xl font-bold text-cyan-300">
                  {activeJob.progress}%
                </div>
              </div>
            </div>
          </div>

          {/* Progress Bar */}
          <div className="h-3 w-full overflow-hidden rounded-full bg-slate-900 ring-1 ring-slate-800">
            <div
              className={`h-full transition-all duration-300 ${
                activeJob.status === "failed"
                  ? "bg-rose-500"
                  : activeJob.status === "cancelled"
                  ? "bg-amber-500"
                  : activeJob.status === "completed"
                  ? "bg-gradient-to-r from-emerald-500 to-cyan-400"
                  : "animate-progress-shimmer bg-gradient-to-r from-cyan-500 via-emerald-400 to-cyan-500"
              }`}
              style={{ width: `${Math.max(3, activeJob.progress)}%` }}
            />
          </div>

          {/* Stepper */}
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
            {STAGE_PIPELINE.map((st, idx) => {
              const isDone =
                activeJob.status === "completed" ||
                (activeStageIndex > idx && activeJob.status !== "failed");
              const isActive =
                activeJob.status === "running" && activeStageIndex === idx;
              const isErrorAt =
                activeJob.status === "failed" && activeStageIndex === idx;

              return (
                <div
                  key={st.key}
                  className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition ${
                    isErrorAt
                      ? "border-rose-500/50 bg-rose-500/15 text-rose-200"
                      : isActive
                      ? "border-cyan-400/60 bg-cyan-500/15 text-cyan-200 shadow-sm shadow-cyan-500/20"
                      : isDone
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                      : "border-slate-800/80 bg-slate-900/60 text-slate-500"
                  }`}
                >
                  {isDone ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                  ) : isActive ? (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                  ) : (
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-60" />
                  )}
                  <span className="truncate">{st.shortLabel}</span>
                </div>
              );
            })}
          </div>

          {/* Stats Grid */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
            {[
              {
                label: "Total Extracted",
                val:
                  activeJob.statsJson.downloadedCount +
                  activeJob.statsJson.generatedCount,
                color: "text-white",
              },
              {
                label: "HTML Pages",
                val: activeJob.statsJson.htmlCount,
                color: "text-cyan-300",
              },
              {
                label: "CSS Sheets",
                val: activeJob.statsJson.cssCount,
                color: "text-sky-300",
              },
              {
                label: "JavaScript",
                val: activeJob.statsJson.jsCount,
                color: "text-amber-300",
              },
              {
                label: "Media & Video",
                val: activeJob.statsJson.mediaCount,
                color: "text-pink-300",
              },
              {
                label: "Images",
                val: activeJob.statsJson.imageCount,
                color: "text-emerald-300",
              },
              {
                label: "Fonts",
                val: activeJob.statsJson.fontCount,
                color: "text-purple-300",
              },
              {
                label: "Total Size",
                val: formatBytes(activeJob.statsJson.totalBytes),
                color: "text-cyan-200",
              },
            ].map((card) => (
              <div
                key={card.label}
                className="rounded-xl border border-slate-800/80 bg-[#060a13] px-3 py-2"
              >
                <div className="text-[10.5px] font-medium text-slate-500 uppercase">
                  {card.label}
                </div>
                <div className={`mt-0.5 font-mono text-base font-bold ${card.color}`}>
                  {card.val}
                </div>
              </div>
            ))}
          </div>

          {/* Error Banner if failed */}
          {activeJob.status === "failed" && activeJob.errorMessage && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-950/35 p-4 text-sm text-rose-200">
              <div className="flex items-start gap-3">
                <AlertOctagon className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
                <div>
                  <div className="font-semibold text-rose-100">
                    Extraction encountered an issue
                  </div>
                  <p className="mt-0.5 text-xs text-rose-200/90">
                    {activeJob.errorMessage}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSourceMode("html_upload");
                    setTargetUrl(activeJob.targetUrl);
                  }}
                  className="rounded-lg border border-indigo-400/40 bg-indigo-500/20 px-3 py-1.5 text-xs font-semibold text-indigo-100 hover:bg-indigo-500/30"
                >
                  Paste Downloaded HTML
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void startExtraction({
                      url: activeJob.targetUrl,
                      mode: "url",
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry URL
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Workspace Tabs */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setActiveTab("console")}
          className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold transition sm:text-sm ${
            activeTab === "console"
              ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-200"
              : "border-slate-800 bg-[#0b111e] text-slate-400 hover:text-slate-200"
          }`}
        >
          <Terminal className="h-4 w-4" />
          Live Extraction Console ({logs.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("files")}
          className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold transition sm:text-sm ${
            activeTab === "files"
              ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-200"
              : "border-slate-800 bg-[#0b111e] text-slate-400 hover:text-slate-200"
          }`}
        >
          <FileCode2 className="h-4 w-4" />
          Extracted Code, Video &amp; Files ({files.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("history")}
          className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold transition sm:text-sm ${
            activeTab === "history"
              ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-200"
              : "border-slate-800 bg-[#0b111e] text-slate-400 hover:text-slate-200"
          }`}
        >
          <History className="h-4 w-4" />
          Extraction History ({historyJobs.length})
        </button>
      </div>

      {/* Tab Panels */}
      {activeTab === "console" ? (
        <LiveConsole
          logs={logs}
          jobStatus={activeJob?.status ?? null}
          streamConnected={streamConnected}
          currentAction={activeJob?.currentAction ?? null}
        />
      ) : activeTab === "files" ? (
        activeJob ? (
          <CodeInspector jobId={activeJob.id} files={files} />
        ) : (
          <div className="rounded-2xl border border-slate-800 bg-[#070c16] p-12 text-center text-sm text-slate-400">
            Start an extraction above or select a job from History to inspect files.
          </div>
        )
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-800/90 bg-[#070c16] shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-800/80 bg-[#0a101d] px-4 py-3">
            <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-slate-200 uppercase">
              <History className="h-4 w-4 text-cyan-400" />
              <span>Saved Extractions (PostgreSQL)</span>
            </div>
            <button
              type="button"
              onClick={() => void refreshHistory()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>

          {historyJobs.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500">
              No extractions recorded yet. Click &quot;EXTRACT &amp; BUILD ZIP&quot; above to start!
            </div>
          ) : (
            <div className="divide-y divide-slate-800/60">
              {historyJobs.map((job) => {
                const isSelected = activeJob?.id === job.id;
                const badgeClass =
                  job.status === "completed"
                    ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                    : job.status === "failed"
                    ? "border-rose-500/30 bg-rose-500/15 text-rose-300"
                    : job.status === "cancelled"
                    ? "border-amber-500/30 bg-amber-500/15 text-amber-300"
                    : "border-cyan-500/30 bg-cyan-500/15 text-cyan-300";

                return (
                  <div
                    key={job.id}
                    className={`flex flex-wrap items-center justify-between gap-4 px-4 py-3.5 transition ${
                      isSelected ? "bg-cyan-500/5" : "hover:bg-slate-900/50"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10.5px] font-bold uppercase ${badgeClass}`}
                        >
                          {job.status}
                        </span>
                        <span className="truncate font-mono text-sm font-semibold text-slate-100">
                          {job.targetUrl}
                        </span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                          {job.sourceMode === "url" ? "Live URL" : "HTML Upload"}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-400">
                        <span>{new Date(job.createdAt).toLocaleString()}</span>
                        <span>•</span>
                        <span>
                          {job.statsJson.downloadedCount +
                            job.statsJson.generatedCount}{" "}
                          files
                        </span>
                        {job.zipSizeBytes > 0 && (
                          <>
                            <span>•</span>
                            <span>ZIP: {formatBytes(job.zipSizeBytes)}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          void loadFullJob(job.id);
                          setActiveTab("console");
                        }}
                        className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                      >
                        Inspect Logs &amp; Code
                      </button>

                      {job.status === "completed" && (
                        <a
                          href={`/download/${job.id}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
                          title="Open the save-to-disk page in a new browser tab"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download ZIP
                        </a>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleDeleteJob(job.id)}
                        className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                        title="Delete extraction record"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
