"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  HardDriveDownload,
  Link2,
  Loader2,
} from "lucide-react";

interface SaveFilePickerOptions {
  suggestedName?: string;
  types?: Array<{ description: string; accept: Record<string, string[]> }>;
}

interface FileSystemWritable {
  write(data: Uint8Array | ArrayBuffer): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: string): Promise<void>;
}

interface FileSystemFileHandle {
  createWritable(): Promise<FileSystemWritable>;
}

type PickerWindow = Window & {
  showSaveFilePicker?: (
    options?: SaveFilePickerOptions
  ) => Promise<FileSystemFileHandle>;
};

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

interface ZipDownloadPanelProps {
  jobId: string;
  zipFileName: string;
  zipSizeBytes: number;
  compact?: boolean;
  autoAttempt?: boolean;
}

type Phase = "idle" | "saving-picker" | "downloading" | "assembling" | "done" | "blocked" | "error";

export function ZipDownloadPanel({
  jobId,
  zipFileName,
  zipSizeBytes,
  compact = false,
  autoAttempt = false,
}: ZipDownloadPanelProps) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [receivedBytes, setReceivedBytes] = useState(0);
  const [speedLabel, setSpeedLabel] = useState("");
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [absoluteUrl, setAbsoluteUrl] = useState("");
  const [copiedLink, setCopiedLink] = useState(false);
  const [inIframe, setInIframe] = useState(false);
  const [hasPickerSupport, setHasPickerSupport] = useState(false);
  const autoAttemptedRef = useRef(false);

  const downloadPath = `/api/extractions/${jobId}/download`;

  useEffect(() => {
    setAbsoluteUrl(`${window.location.origin}${downloadPath}`);
    try {
      setInIframe(window.self !== window.top);
    } catch {
      // Cross-origin access throwing means we ARE inside a cross-origin iframe
      setInIframe(true);
    }
    setHasPickerSupport(
      typeof (window as PickerWindow).showSaveFilePicker === "function"
    );
  }, [downloadPath]);

  // Core streaming download: writes bytes straight to disk when the File System
  // Access API is available (real "Save As" dialog), otherwise buffers to a Blob.
  const runDownload = useCallback(async () => {
    setErrorText(null);
    setStatusText(null);
    setReceivedBytes(0);
    setSpeedLabel("");

    const picker = (window as PickerWindow).showSaveFilePicker;

    if (typeof picker === "function") {
      setPhase("saving-picker");
      setStatusText(
        "Choose where to save the ZIP on your computer (a native Save dialog will open)…"
      );

      let fileHandle: FileSystemFileHandle;
      try {
        fileHandle = await picker({
          suggestedName: zipFileName,
          types: [
            {
              description: "ZIP Archive",
              accept: { "application/zip": [".zip"] },
            },
          ],
        });
      } catch (err) {
        const name = err instanceof Error ? err.name : "";
        if (name === "AbortError") {
          setPhase("idle");
          setStatusText("Save dialog cancelled. Nothing was saved.");
          return;
        }
        setErrorText(
          "Your browser refused the Save dialog. Use the 'Copy Direct Link' button below and paste it into a new browser tab instead."
        );
        setPhase("error");
        return;
      }

      setPhase("downloading");
      setStatusText(`Saving "${zipFileName}" directly to disk…`);

      try {
        const res = await fetch(downloadPath, { cache: "no-store" });
        if (!res.ok || !res.body) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error || `Server returned HTTP ${res.status}`);
        }

        const writable = await fileHandle.createWritable();
        const reader = res.body.getReader();
        const startedAt = Date.now();
        let total = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            await writable.write(value);
            total += value.byteLength;
            setReceivedBytes(total);

            const elapsedSec = (Date.now() - startedAt) / 1000;
            if (elapsedSec > 0.4) {
              setSpeedLabel(`${(total / 1024 / 1024 / elapsedSec).toFixed(1)} MB/s`);
            }
          }
        }

        await writable.close();

        setPhase("done");
        setSpeedLabel("");
        setStatusText(
          `✓ Saved "${zipFileName}" (${formatBytes(total)}) to your computer.`
        );
      } catch (err) {
        setPhase("error");
        setErrorText(
          err instanceof Error
            ? `Save failed: ${err.message}`
            : "Save failed while writing the file to disk."
        );
      }
      return;
    }

    // Fallback path: stream into memory with live progress, then hand the Blob
    // to the browser's download manager.
    setPhase("downloading");
    setStatusText(`Downloading "${zipFileName}"…`);

    try {
      const res = await fetch(downloadPath, { cache: "no-store" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `Server returned HTTP ${res.status}`);
      }

      const contentLengthHeader = res.headers.get("content-length");
      const declaredTotal = contentLengthHeader ? Number(contentLengthHeader) : 0;

      const reader = res.body ? res.body.getReader() : null;
      const chunks: Uint8Array[] = [];
      const startedAt = Date.now();
      let total = 0;

      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            total += value.byteLength;
            setReceivedBytes(total);

            const elapsedSec = (Date.now() - startedAt) / 1000;
            if (elapsedSec > 0.4) {
              setSpeedLabel(`${(total / 1024 / 1024 / elapsedSec).toFixed(1)} MB/s`);
            }
          }
        }
      } else {
        const buf = await res.arrayBuffer();
        chunks.push(new Uint8Array(buf));
        total = buf.byteLength;
        setReceivedBytes(total);
      }

      setPhase("assembling");
      setStatusText("Finishing the file for your download manager…");

      const blob = new Blob(chunks as unknown as BlobPart[], {
        type: "application/zip",
      });
      const blobUrl = URL.createObjectURL(blob);

      const anchor = document.createElement("a");
      anchor.href = blobUrl;
      anchor.download = zipFileName;
      anchor.rel = "noopener noreferrer";
      document.body.appendChild(anchor);
      anchor.click();

      setTimeout(() => {
        anchor.remove();
        URL.revokeObjectURL(blobUrl);
      }, 30000);

      // If we are sandboxed inside an iframe the click is often swallowed, so
      // surface the guaranteed-working escape hatch instead of a false success.
      if (inIframe) {
        setPhase("blocked");
        setStatusText(
          "The ZIP was assembled, but this preview frame blocks saving files. Use 'Copy Direct Link' below and open it in a normal browser tab — it will then save to your computer."
        );
      } else {
        setPhase("done");
        setStatusText(
          `✓ Handed "${zipFileName}" (${formatBytes(total)}) to your browser's download manager.`
        );
      }
      void declaredTotal;
    } catch (err) {
      setPhase("error");
      setErrorText(
        err instanceof Error
          ? `Download failed: ${err.message}`
          : "Download failed."
      );
    }
  }, [downloadPath, inIframe, zipFileName]);

  // One automatic attempt when this panel is opened as a standalone page in a
  // real browser tab (safe: it is the same-origin attachment endpoint).
  useEffect(() => {
    if (!autoAttempt || autoAttemptedRef.current) return;
    if (!absoluteUrl) return;
    autoAttemptedRef.current = true;

    const anchor = document.createElement("a");
    anchor.href = downloadPath;
    anchor.download = zipFileName;
    anchor.rel = "noopener noreferrer";
    document.body.appendChild(anchor);
    anchor.click();
    setTimeout(() => anchor.remove(), 3000);

    setStatusText(
      "If nothing saved automatically, click the big button below to pick a folder and save."
    );
  }, [autoAttempt, absoluteUrl, downloadPath, zipFileName]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(absoluteUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      const el = document.createElement("textarea");
      el.value = absoluteUrl;
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      el.remove();
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    }
  };

  const busy =
    phase === "saving-picker" || phase === "downloading" || phase === "assembling";

  const percent =
    zipSizeBytes > 0 ? Math.min(100, Math.round((receivedBytes / zipSizeBytes) * 100)) : 0;

  return (
    <div
      className={`rounded-2xl border ${
        phase === "done"
          ? "border-emerald-500/60 bg-emerald-950/40"
          : phase === "error" || phase === "blocked"
          ? "border-amber-500/50 bg-amber-950/30"
          : "border-emerald-500/50 bg-gradient-to-br from-emerald-950/60 via-[#071927] to-cyan-950/50"
      } ${compact ? "p-4" : "p-5"}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        {/* Left: file identity */}
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/30">
            {phase === "done" ? (
              <CheckCircle2 className="h-7 w-7" />
            ) : phase === "blocked" ? (
              <AlertTriangle className="h-7 w-7" />
            ) : (
              <HardDriveDownload className="h-7 w-7" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-base font-extrabold text-white">
                {zipFileName}
              </span>
              <span className="rounded-md border border-emerald-400/40 bg-emerald-500/20 px-2 py-0.5 text-xs font-bold text-emerald-300">
                {formatBytes(zipSizeBytes)}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-emerald-200/90">
              {phase === "done"
                ? "Saved to your computer — you can unzip and serve it with `npx serve .`"
                : phase === "blocked"
                ? "Preview sandbox blocked the save. Follow the steps on the right."
                : phase === "error"
                ? "Something went wrong while saving."
                : "Click the button to open a real Save dialog and store the ZIP on your disk."}
            </p>
          </div>
        </div>

        {/* Right: actions */}
        <div className="flex flex-col items-stretch gap-2.5">
          <button
            type="button"
            onClick={() => void runDownload()}
            disabled={busy}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-300 px-6 py-3.5 text-sm font-black text-slate-950 shadow-xl shadow-emerald-500/30 transition hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                {phase === "saving-picker"
                  ? "Waiting for Save dialog…"
                  : phase === "assembling"
                  ? "Finishing file…"
                  : `Saving… ${formatBytes(receivedBytes)}`}
              </>
            ) : (
              <>
                <Download className="h-5 w-5 stroke-[2.5]" />
                {hasPickerSupport
                  ? "SAVE ZIP TO MY COMPUTER"
                  : "DOWNLOAD ZIP FILE"}
              </>
            )}
          </button>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {/* Opens the endpoint in a brand-new top-level tab: guaranteed save */}
            <a
              href={downloadPath}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open in New Tab
            </a>

            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/90 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-600 hover:text-white"
            >
              {copiedLink ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  Link Copied!
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-cyan-400" />
                  Copy Direct Link
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Live download progress bar */}
      {busy && (
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-emerald-200">
            <span>
              {receivedBytes > 0
                ? `${formatBytes(receivedBytes)} of ${formatBytes(zipSizeBytes)}`
                : "Connecting…"}
            </span>
            <span className="flex items-center gap-2">
              {speedLabel && <span className="text-cyan-300">{speedLabel}</span>}
              <span className="font-mono">{percent}%</span>
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-900 ring-1 ring-slate-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-cyan-300 to-emerald-400 transition-all duration-200"
              style={{ width: `${Math.max(2, percent)}%` }}
            />
          </div>
        </div>
      )}

      {/* Status / error / blocked messaging */}
      {(statusText || errorText) && (
        <div
          className={`mt-3 flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
            errorText
              ? "border-rose-500/40 bg-rose-950/40 text-rose-200"
              : phase === "blocked"
              ? "border-amber-500/40 bg-amber-950/40 text-amber-200"
              : "border-emerald-500/30 bg-emerald-950/30 text-emerald-200"
          }`}
        >
          {errorText ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          ) : phase === "blocked" ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          )}
          <span className="min-w-0">{errorText ?? statusText}</span>
        </div>
      )}

      {/* Sandboxed-preview escape hatch */}
      {(inIframe || phase === "blocked") && (
        <div className="mt-3 rounded-xl border border-cyan-500/30 bg-cyan-950/25 p-3.5">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-cyan-300">
            <Link2 className="h-3.5 w-3.5" />
            This preview runs inside a sandboxed frame — do this to save the file
          </div>
          <ol className="mt-2 space-y-1.5 text-xs text-cyan-100/90">
            <li>
              <b>1.</b> Click <b>Copy Direct Link</b> above.
            </li>
            <li>
              <b>2.</b> Open a <b>new browser tab</b> (outside this preview) and paste
              the link into the address bar.
            </li>
            <li>
              <b>3.</b> Press <b>Enter</b> — your browser will save{" "}
              <b>{zipFileName}</b> to your normal Downloads folder.
            </li>
          </ol>
          <div className="mt-2.5 flex items-center gap-2">
            <input
              readOnly
              value={absoluteUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-cyan-200"
            />
            <a
              href={`/download/${jobId}`}
              target="_blank"
              rel="noreferrer"
              className="shrink-0 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25"
            >
              Open Download Page
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
