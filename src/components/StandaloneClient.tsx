"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  HardDriveDownload,
  Loader2,
  Smartphone,
} from "lucide-react";

interface SaveFilePickerOptions {
  suggestedName?: string;
  types?: Array<{ description: string; accept: Record<string, string[]> }>;
}
interface FileSystemWritable {
  write(data: Blob | Uint8Array): Promise<void>;
  close(): Promise<void>;
}
interface FileSystemFileHandle {
  createWritable(): Promise<FileSystemWritable>;
}
type PickerWindow = Window & {
  showSaveFilePicker?: (o?: SaveFilePickerOptions) => Promise<FileSystemFileHandle>;
};

function fmtBytes(n: number): string {
  if (!n || n <= 0) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}

type Phase = "idle" | "busy" | "ok" | "blocked";

export function StandaloneClient({ fileSize }: { fileSize: number }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [status, setStatus] = useState<string | null>(null);
  const [srcOpen, setSrcOpen] = useState(false);
  const [source, setSource] = useState("");
  const [copied, setCopied] = useState(false);
  const [hasPicker, setHasPicker] = useState(false);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
    setHasPicker(typeof (window as PickerWindow).showSaveFilePicker === "function");
  }, []);

  const loadSource = useCallback(async () => {
    try {
      const res = await fetch("/extractor.html", { cache: "no-store" });
      if (res.ok) setSource(await res.text());
    } catch {
      setSource("");
    }
  }, []);

  useEffect(() => {
    if (srcOpen) void loadSource();
  }, [srcOpen, loadSource]);

  async function writeViaPicker(blob: Blob, name: string): Promise<"picker" | "cancelled" | "no"> {
    const picker = (window as PickerWindow).showSaveFilePicker;
    if (typeof picker !== "function") return "no";
    try {
      const handle = await picker({
        suggestedName: name,
        types: [{ description: "HTML page", accept: { "text/html": [".html"] } }],
      });
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return "picker";
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return "cancelled";
      return "no";
    }
  }

  async function saveViaAnchor(blob: Blob, name: string): Promise<boolean> {
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(url);
      }, 40000);
      return true;
    } catch {
      return false;
    }
  }

  const handleDownload = async () => {
    setPhase("busy");
    setStatus("Fetching the standalone app file…");
    try {
      const res = await fetch("/extractor.html", { cache: "no-store" });
      if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
      const text = await res.text();
      const blob = new Blob([text], { type: "text/html;charset=utf-8" });
      const name = "siteforge-local.html";

      setStatus("Opening a save dialog — choose where to keep the app…");
      const how = await writeViaPicker(blob, name);

      if (how === "picker") {
        setPhase("ok");
        setStatus(
          `Saved ${name} (${fmtBytes(text.length)}) to your device. Open that file any time — it works offline.`
        );
        return;
      }
      if (how === "cancelled") {
        setPhase("idle");
        setStatus("Save dialog cancelled — nothing was written.");
        return;
      }

      setStatus("Handing the file to your browser's download manager…");
      const ok = await saveViaAnchor(blob, name);
      if (ok) {
        setPhase("ok");
        setStatus(
          `Sent ${name} (${fmtBytes(text.length)}) to your downloads. If nothing appeared, this preview frame is blocking saves — use the steps below.`
        );
      } else {
        setPhase("blocked");
        setStatus("Saving was blocked by this preview frame. Follow the steps below instead.");
      }
    } catch (err) {
      setPhase("blocked");
      setStatus(err instanceof Error ? `Could not prepare the file: ${err.message}` : "Could not prepare the file.");
    }
  };

  const handleCopy = async () => {
    if (!source) await loadSource();
    const text = source || "";
    if (!text) {
      setStatus("Source not loaded yet — tap Copy again in a second.");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
      setStatus("Full source copied. Paste into Notepad / TextEdit and save as siteforge-local.html");
    } catch {
      setSrcOpen(true);
      setStatus("Clipboard blocked — select the text below manually and copy it.");
    }
  };

  return (
    <div className="space-y-4">
      {/* Primary actions */}
      <div className="rounded-2xl border border-emerald-500/50 bg-gradient-to-br from-emerald-950/60 via-[#071927] to-cyan-950/50 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/30">
              <FileCode2 className="h-7 w-7" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-extrabold text-white">siteforge-local.html</span>
                <span className="rounded-md border border-emerald-400/40 bg-emerald-500/20 px-2 py-0.5 text-xs font-bold text-emerald-300">
                  {fmtBytes(fileSize)} · single file
                </span>
              </div>
              <p className="mt-0.5 text-xs text-emerald-200/90">
                The whole extractor in one HTML file. No install, no server, no internet needed to run it.
              </p>
            </div>
          </div>

          <div className="flex w-full flex-col gap-2 sm:w-auto">
            <a
              href="/extractor.html"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-4 py-3 text-xs font-bold text-cyan-200 transition hover:bg-cyan-500/25"
            >
              <ExternalLink className="h-4 w-4" />
              OPEN APP IN NEW TAB
            </a>
            <button
              type="button"
              onClick={() => void handleDownload()}
              disabled={phase === "busy"}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-300 px-6 py-3.5 text-sm font-black text-slate-950 shadow-xl shadow-emerald-500/30 transition hover:brightness-110 active:scale-95 disabled:opacity-60"
            >
              {phase === "busy" ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  Preparing file…
                </>
              ) : (
                <>
                  <Download className="h-5 w-5 stroke-[2.5]" />
                  {hasPicker ? "SAVE HTML TO MY DEVICE" : "DOWNLOAD HTML FILE"}
                </>
              )}
            </button>
          </div>
        </div>

        {status && (
          <div
            className={`mt-4 flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
              phase === "ok"
                ? "border-emerald-500/40 bg-emerald-950/40 text-emerald-200"
                : phase === "blocked"
                ? "border-amber-500/40 bg-amber-950/40 text-amber-200"
                : "border-cyan-500/30 bg-cyan-950/30 text-cyan-200"
            }`}
          >
            {phase === "ok" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            ) : phase === "blocked" ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            ) : (
              <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-cyan-400" />
            )}
            <span className="min-w-0">{status}</span>
          </div>
        )}
      </div>

      {/* Why this works */}
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b111e] p-5">
        <h2 className="text-sm font-bold text-white">Why this file works when the ZIP would not</h2>
        <p className="mt-2 text-xs leading-relaxed text-slate-400">
          Your preview runs inside a sandboxed frame, so the browser silently refuses every save it is asked to
          make from there. An <b className="text-slate-200">HTML page is different</b>: when you open it in its own
          tab it simply <b className="text-slate-200">renders</b> — nothing needs to be saved to display it. Then you
          save it using your browser&apos;s own menu, which is always allowed.
        </p>

        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-[#060a13] p-4">
            <div className="flex items-center gap-2 text-xs font-bold text-cyan-300">
              <Smartphone className="h-4 w-4" />
              ON YOUR PHONE
            </div>
            <ol className="mt-2.5 space-y-1.5 text-xs text-slate-300">
              <li>
                <b>1.</b> Tap <b>OPEN APP IN NEW TAB</b> above.
              </li>
              <li>
                <b>2.</b> Tap <b>⋮</b> (Android Chrome) or <b>⋯</b> / <b>Share</b> (iPhone Safari).
              </li>
              <li>
                <b>3.</b> Choose <b>Download page</b> / <b>Save page</b>, or{" "}
                <b>Add to Home Screen</b> to keep it like an app icon.
              </li>
              <li>
                <b>4.</b> Open the saved file from your Files app — it runs with no internet.
              </li>
            </ol>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#060a13] p-4">
            <div className="flex items-center gap-2 text-xs font-bold text-cyan-300">
              <HardDriveDownload className="h-4 w-4" />
              ON YOUR COMPUTER
            </div>
            <ol className="mt-2.5 space-y-1.5 text-xs text-slate-300">
              <li>
                <b>1.</b> Click <b>OPEN APP IN NEW TAB</b> above.
              </li>
              <li>
                <b>2.</b> Press <b>Ctrl + S</b> (Windows/Linux) or <b>Cmd + S</b> (Mac).
              </li>
              <li>
                <b>3.</b> Pick <b>Webpage, HTML Only</b> → choose a folder → <b>Save</b>.
              </li>
              <li>
                <b>4.</b> Double-click <code className="text-cyan-300">siteforge-local.html</code> to run it.
              </li>
            </ol>
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-indigo-500/35 bg-indigo-950/30 p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-indigo-300">
            <Copy className="h-4 w-4" />
            BULLETPROOF FALLBACK — copy &amp; paste
          </div>
          <p className="mt-2 text-xs text-slate-300">
            If your browser blocks every download, copy the source code instead. It is plain text, so nothing can
            block it.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/40 bg-indigo-500/20 px-3.5 py-2 text-xs font-bold text-indigo-100 hover:bg-indigo-500/30"
            >
              {copied ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  Copied!
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy full source code
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSrcOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            >
              {srcOpen ? "Hide source" : "Show source"}
            </button>
          </div>

          {srcOpen && (
            <textarea
              readOnly
              value={source || "Loading source…"}
              onFocus={(e) => e.currentTarget.select()}
              rows={10}
              className="mt-3 w-full rounded-lg border border-slate-800 bg-[#04070e] p-3 font-mono text-[10.5px] leading-4 text-slate-300"
            />
          )}

          <ol className="mt-3 space-y-1.5 text-xs text-slate-400">
            <li>
              <b>1.</b> Copy the source above.
            </li>
            <li>
              <b>2.</b> Open <b>Notepad</b> (Windows) or <b>TextEdit</b> (Mac, set to plain text).
            </li>
            <li>
              <b>3.</b> Paste, then save as{" "}
              <code className="text-cyan-300">siteforge-local.html</code> — make sure the extension is{" "}
              <code className="text-cyan-300">.html</code>.
            </li>
            <li>
              <b>4.</b> Double-click the file. Done — the full extractor runs from your device.
            </li>
          </ol>
        </div>
      </div>

      {/* What the standalone app does */}
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b111e] p-5">
        <h2 className="text-sm font-bold text-white">What is inside the HTML file</h2>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          {[
            ["No dependencies", "Zero libraries. A ZIP writer is implemented in pure JavaScript, so it works offline."],
            ["Device database", "Extractions are stored in IndexedDB under SiteForgeLocalDB on your phone or computer."],
            ["Full extraction", "Crawls up to 1,000 pages and pulls HTML, CSS, JS, images, fonts, video, audio and 3D models."],
            ["Offline rewriting", "Rewrites every HTML and CSS reference to relative paths so the unzipped site actually runs."],
            ["Real save dialog", "Uses the File System Access API to write the ZIP straight to a folder you choose."],
            ["CORS relays", "Auto-retries through public relays when a browser refuses a direct cross-origin fetch."],
          ].map(([t, d]) => (
            <div key={t} className="rounded-xl border border-slate-800 bg-[#060a13] p-3.5">
              <div className="text-xs font-bold text-cyan-300">{t}</div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-slate-400">{d}</p>
            </div>
          ))}
        </div>

        <p className="mt-4 rounded-xl border border-amber-500/35 bg-amber-950/25 p-3.5 text-[11.5px] leading-relaxed text-amber-200">
          <b>One honest limitation:</b> a pure browser page cannot read other websites directly — browsers enforce
          CORS. The HTML app therefore routes cross-origin fetches through public CORS relays, which are slower and
          size-limited. When you open{" "}
          <code className="text-amber-300">{origin}/extractor.html</code> from this app&apos;s own address it also
          detects the available server engine, and pasting page source into it always works with no network at all.
          For heavy sites, use the full app on the home page.
        </p>
      </div>
    </div>
  );
}
