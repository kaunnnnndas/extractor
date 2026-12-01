import fs from "node:fs";
import fsp from "node:fs/promises";
import { Readable } from "node:stream";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { extractions } from "@/db/schema";

export const dynamic = "force-dynamic";

async function resolveZipFile(id: string) {
  const [job] = await db
    .select()
    .from(extractions)
    .where(eq(extractions.id, id))
    .limit(1);

  if (!job) {
    return { error: `Extraction job "${id}" not found.`, status: 404 };
  }

  if (job.status !== "completed" || !job.zipFilePath) {
    return {
      error:
        job.status === "running" || job.status === "queued"
          ? "ZIP archive is still building. Please wait a moment until extraction finishes."
          : "ZIP archive is not available for this job.",
      status: 409,
    };
  }

  const stat = await fsp.stat(job.zipFilePath).catch(() => null);
  if (!stat || !stat.isFile()) {
    return {
      error:
        "The ZIP file is no longer on disk. Click 'Re-Run Extraction' to build it again.",
      status: 410,
    };
  }

  const cleanAsciiName = (job.zipFileName || "website-source.zip").replace(
    /[^a-zA-Z0-9._-]/g,
    "_"
  );

  return {
    job,
    stat,
    filePath: job.zipFilePath,
    fileName: cleanAsciiName,
    rawName: job.zipFileName || "website-source.zip",
  };
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const resolved = await resolveZipFile(id);

    if ("error" in resolved) {
      return Response.json({ error: resolved.error }, { status: resolved.status });
    }

    const { stat, filePath, fileName, rawName } = resolved;
    const nodeStream = fs.createReadStream(/*turbopackIgnore: true*/ filePath);
    const webStream = Readable.toWeb(nodeStream) as ReadableStream;

    return new Response(webStream, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(rawName)}`,
        "Content-Length": String(stat.size),
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-cache, no-store, must-revalidate",
        "Pragma": "no-cache",
        "Expires": "0",
        "Access-Control-Expose-Headers": "Content-Disposition, Content-Length",
      },
    });
  } catch (err) {
    console.error("GET /api/extractions/[id]/download failed:", err);
    return Response.json(
      { error: "Failed to download ZIP file." },
      { status: 500 }
    );
  }
}

export async function HEAD(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const resolved = await resolveZipFile(id);

    if ("error" in resolved) {
      return new Response(null, { status: resolved.status });
    }

    const { stat, fileName, rawName } = resolved;
    return new Response(null, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(rawName)}`,
        "Content-Length": String(stat.size),
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-cache, no-store, must-revalidate",
      },
    });
  } catch {
    return new Response(null, { status: 500 });
  }
}
