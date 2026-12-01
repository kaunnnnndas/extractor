import { eq } from "drizzle-orm";
import Link from "next/link";
import { ArrowLeft, FileArchive } from "lucide-react";
import { db } from "@/db";
import { extractions } from "@/db/schema";
import { toJobDTO } from "@/lib/extractor/mappers";
import { ZipDownloadPanel } from "@/components/ZipDownloadPanel";

export const dynamic = "force-dynamic";

export default async function DownloadJobPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [row] = await db
    .select()
    .from(extractions)
    .where(eq(extractions.id, id))
    .limit(1);

  if (!row) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#070b14] px-6">
        <div className="max-w-lg rounded-2xl border border-rose-500/40 bg-rose-950/40 p-8 text-center">
          <FileArchive className="mx-auto h-10 w-10 text-rose-400" />
          <h1 className="mt-4 text-xl font-bold text-white">
            Extraction not found
          </h1>
          <p className="mt-2 text-sm text-rose-200/90">
            No extraction exists with ID{" "}
            <span className="font-mono text-xs">{id}</span>. Run a new extraction
            and try again.
          </p>
          <Link
            href="/"
            className="mt-5 inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Extractor
          </Link>
        </div>
      </main>
    );
  }

  const job = toJobDTO(row);

  if (job.status !== "completed" || !job.zipFileName) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#070b14] px-6">
        <div className="max-w-lg rounded-2xl border border-amber-500/40 bg-amber-950/30 p-8 text-center">
          <FileArchive className="mx-auto h-10 w-10 text-amber-400" />
          <h1 className="mt-4 text-xl font-bold text-white">
            ZIP is not ready yet
          </h1>
          <p className="mt-2 text-sm text-amber-200/90">
            This extraction is currently{" "}
            <span className="font-bold uppercase">{job.status}</span>:{" "}
            {job.currentAction}
          </p>
          <Link
            href="/"
            className="mt-5 inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Extractor
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#070b14] px-4 py-10 sm:px-8">
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-white">
              Save Your ZIP Archive
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Opened as a real browser tab, so saving to disk works normally.
            </p>
          </div>
          <Link
            href="/"
            className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Extractor
          </Link>
        </div>

        <ZipDownloadPanel
          jobId={job.id}
          zipFileName={job.zipFileName}
          zipSizeBytes={job.zipSizeBytes}
          autoAttempt
        />

        <div className="rounded-2xl border border-slate-800/80 bg-[#0a101d] p-5">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-300">
            Extraction Summary
          </h2>
          <p className="mt-1 font-mono text-xs text-cyan-300">
            {job.targetUrl}
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {[
              { label: "HTML Pages", val: job.statsJson.htmlCount },
              { label: "CSS Sheets", val: job.statsJson.cssCount },
              { label: "JavaScript", val: job.statsJson.jsCount },
              { label: "Media/Video", val: job.statsJson.mediaCount },
              { label: "Images", val: job.statsJson.imageCount },
              { label: "Fonts", val: job.statsJson.fontCount },
              { label: "Data/Docs", val: job.statsJson.dataCount },
              { label: "Total Files", val: job.statsJson.downloadedCount + job.statsJson.generatedCount },
            ].map((card) => (
              <div
                key={card.label}
                className="rounded-xl border border-slate-800/80 bg-[#060a13] px-3 py-2"
              >
                <div className="text-[10.5px] font-medium uppercase text-slate-500">
                  {card.label}
                </div>
                <div className="mt-0.5 font-mono text-base font-bold text-white">
                  {card.val}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-5 rounded-xl border border-slate-800 bg-[#060a13] p-3.5">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-300">
              How to run the extracted site locally
            </div>
            <ol className="mt-2 space-y-1 text-xs text-slate-400">
              <li>1. Unzip <span className="font-mono text-slate-200">{job.zipFileName}</span> into any folder.</li>
              <li>2. Open a terminal inside that folder.</li>
              <li>3. Run <span className="font-mono text-cyan-300">npx serve .</span> (or <span className="font-mono text-cyan-300">python3 -m http.server 8080</span>).</li>
              <li>4. Open the printed localhost URL in your browser.</li>
              <li>5. The full inventory lives in <span className="font-mono text-slate-200">_extraction-report/manifest.json</span>.</li>
            </ol>
          </div>
        </div>
      </div>
    </main>
  );
}
