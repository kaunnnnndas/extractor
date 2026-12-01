import fs from "node:fs/promises";
import path from "node:path";
import Link from "next/link";
import { ArrowLeft, FileCode2 } from "lucide-react";
import { StandaloneClient } from "@/components/StandaloneClient";

export const dynamic = "force-dynamic";

async function getAppFileSize(): Promise<number> {
  try {
    const filePath = path.join(process.cwd(), "public", "extractor.html");
    const stat = await fs.stat(filePath);
    return stat.size;
  } catch {
    return 0;
  }
}

export default async function StandalonePage() {
  const size = await getAppFileSize();

  return (
    <main className="min-h-screen bg-[#070b14] px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-4xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-5">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/20 to-cyan-500/20">
              <FileCode2 className="h-6 w-6 text-emerald-400" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-white sm:text-2xl">
                Standalone HTML Extractor
              </h1>
              <p className="mt-0.5 text-xs text-slate-400 sm:text-sm">
                The entire extractor converted into one portable HTML file for your phone or computer.
              </p>
            </div>
          </div>
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Extractor
          </Link>
        </div>

        <StandaloneClient fileSize={size} />
      </div>
    </main>
  );
}
