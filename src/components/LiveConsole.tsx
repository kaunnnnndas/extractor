"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Info,
  Terminal,
  XCircle,
  Zap,
} from "lucide-react";
import type { ExtractionLogDTO, ExtractionStatus } from "@/lib/extractor/types";

interface LiveConsoleProps {
  logs: ExtractionLogDTO[];
  jobStatus: ExtractionStatus | null;
  streamConnected: boolean;
  currentAction: string | null;
}

type LogFilter = "all" | "steps" | "issues";

function formatClockTime(iso: string): string {
  try {
    const d = new Date(iso);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    const ms = String(d.getMilliseconds()).padStart(3, "0");
    return `${hh}:${mm}:${ss}.${ms}`;
  } catch {
    return "--:--:--";
  }
}

export function LiveConsole({
  logs,
  jobStatus,
  streamConnected,
  currentAction,
}: LiveConsoleProps) {
  const [filter, setFilter] = useState<LogFilter>("all");
  const [autoScroll, setAutoScroll] = useState(true);
  const [copied, setCopied] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const filteredLogs = useMemo(() => {
    if (filter === "all") return logs;
    if (filter === "steps") {
      return logs.filter(
        (l) =>
          l.level === "step" ||
          l.level === "success" ||
          l.level === "warn" ||
          l.level === "error"
      );
    }
    return logs.filter((l) => l.level === "warn" || l.level === "error");
  }, [logs, filter]);

  useEffect(() => {
    if (!autoScroll) return;
    const el = scrollContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [filteredLogs.length, autoScroll]);

  const handleCopyAll = async () => {
    const text = logs
      .map(
        (l) =>
          `[${formatClockTime(l.createdAt)}] [${l.level.toUpperCase()}] [${l.stage}] ${l.message}${
            l.detail ? `\n    -> ${l.detail}` : ""
          }`
      )
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const issueCount = useMemo(
    () => logs.filter((l) => l.level === "warn" || l.level === "error").length,
    [logs]
  );

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-800/90 bg-[#05080f] shadow-2xl">
      {/* Console toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 bg-[#0a101d] px-4 py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-slate-200 uppercase">
            <Terminal className="h-4 w-4 text-cyan-400" />
            <span>Real-Time Execution Stream</span>
          </div>

          {jobStatus === "running" || jobStatus === "queued" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-medium text-cyan-300">
              <span className="h-1.5 w-1.5 animate-ping rounded-full bg-cyan-400" />
              {streamConnected ? "SSE Live Stream" : "Live Sync Active"}
            </span>
          ) : jobStatus === "completed" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
              <CheckCircle2 className="h-3 w-3" />
              Completed
            </span>
          ) : jobStatus === "failed" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-medium text-rose-300">
              <XCircle className="h-3 w-3" />
              Failed
            </span>
          ) : jobStatus === "cancelled" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">
              Cancelled
            </span>
          ) : (
            <span className="text-xs text-slate-500">Idle</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-slate-800 bg-slate-900/80 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setFilter("all")}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                filter === "all"
                  ? "bg-slate-800 text-cyan-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              All ({logs.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter("steps")}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                filter === "steps"
                  ? "bg-slate-800 text-cyan-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Milestones
            </button>
            <button
              type="button"
              onClick={() => setFilter("issues")}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                filter === "issues"
                  ? "bg-slate-800 text-amber-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Warnings/Errors ({issueCount})
            </button>
          </div>

          <button
            type="button"
            onClick={() => setAutoScroll((v) => !v)}
            className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              autoScroll
                ? "border-cyan-500/40 bg-cyan-500/10 text-cyan-300"
                : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
            }`}
          >
            Auto-scroll: {autoScroll ? "ON" : "OFF"}
          </button>

          <button
            type="button"
            onClick={handleCopyAll}
            disabled={logs.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:bg-slate-800 disabled:opacity-40"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy Log
              </>
            )}
          </button>
        </div>
      </div>

      {/* Scrollable terminal log feed */}
      <div
        ref={scrollContainerRef}
        className="h-[440px] overflow-y-auto px-4 py-3 font-mono text-[12.5px] leading-relaxed"
      >
        {filteredLogs.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-slate-500">
            <Terminal className="mb-2 h-7 w-7 text-slate-700" />
            <p className="text-sm text-slate-400">
              {logs.length === 0
                ? "Click \"EXTRACT & BUILD ZIP\" above to watch real-time fetching, CSS/JS discovery, and packaging logs stream live."
                : "No logs match the selected filter."}
            </p>
          </div>
        ) : (
          <div className="space-y-1.5">
            {filteredLogs.map((entry) => {
              const badgeStyle =
                entry.level === "error"
                  ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                  : entry.level === "warn"
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                  : entry.level === "success"
                  ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                  : entry.level === "step"
                  ? "border-cyan-500/40 bg-cyan-500/15 text-cyan-300"
                  : "border-slate-700/80 bg-slate-800/70 text-slate-300";

              const msgColor =
                entry.level === "error"
                  ? "text-rose-200 font-semibold"
                  : entry.level === "warn"
                  ? "text-amber-200"
                  : entry.level === "success"
                  ? "text-emerald-100"
                  : entry.level === "step"
                  ? "text-cyan-100 font-semibold"
                  : "text-slate-300";

              const Icon =
                entry.level === "error"
                  ? XCircle
                  : entry.level === "warn"
                  ? AlertTriangle
                  : entry.level === "success"
                  ? CheckCircle2
                  : entry.level === "step"
                  ? Zap
                  : Info;

              return (
                <div
                  key={`${entry.id}-${entry.seq}`}
                  className="group flex items-start gap-2.5 rounded-lg px-2 py-1 transition hover:bg-slate-900/70"
                >
                  <span className="shrink-0 pt-0.5 text-[11px] text-slate-500">
                    {formatClockTime(entry.createdAt)}
                  </span>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${badgeStyle}`}
                  >
                    <Icon className="h-3 w-3" />
                    {entry.stage.replace("_", " ")}
                  </span>
                  <div className="min-w-0 flex-1 break-words">
                    <span className={msgColor}>{entry.message}</span>
                    {entry.detail && (
                      <div className="mt-0.5 text-[11.5px] text-slate-400">
                        ↳ {entry.detail}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {(jobStatus === "running" || jobStatus === "queued") && currentAction && (
              <div className="flex items-center gap-2.5 rounded-lg border border-cyan-500/20 bg-cyan-950/20 px-2.5 py-1.5 text-cyan-300">
                <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-cyan-400" />
                <span className="truncate">{currentAction}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
