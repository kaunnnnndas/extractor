import fs from "node:fs/promises";
import path from "node:path";
import { and, asc, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { extractedFiles, extractionLogs, extractions } from "@/db/schema";
import { cancelJobSignal } from "@/lib/extractor/event-bus";
import { toFileDTO, toJobDTO, toLogDTO } from "@/lib/extractor/mappers";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const url = new URL(req.url);
    const afterSeqParam = url.searchParams.get("afterSeq");
    const afterSeq = afterSeqParam ? Number(afterSeqParam) : 0;

    const [job] = await db
      .select()
      .from(extractions)
      .where(eq(extractions.id, id))
      .limit(1);

    if (!job) {
      return Response.json(
        { error: `Extraction job "${id}" not found.` },
        { status: 404 }
      );
    }

    const logRows = await db
      .select()
      .from(extractionLogs)
      .where(
        afterSeq > 0
          ? and(
              eq(extractionLogs.jobId, id),
              gt(extractionLogs.seq, afterSeq)
            )
          : eq(extractionLogs.jobId, id)
      )
      .orderBy(asc(extractionLogs.seq));

    const fileRows = await db
      .select()
      .from(extractedFiles)
      .where(eq(extractedFiles.jobId, id))
      .orderBy(asc(extractedFiles.id));

    return Response.json({
      job: toJobDTO(job),
      logs: logRows.map(toLogDTO),
      files: fileRows.map(toFileDTO),
    });
  } catch (err) {
    console.error("GET /api/extractions/[id] failed:", err);
    return Response.json(
      { error: "Failed to load extraction details." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    cancelJobSignal(id);

    const [deleted] = await db
      .delete(extractions)
      .where(eq(extractions.id, id))
      .returning();

    if (!deleted) {
      return Response.json(
        { error: `Extraction job "${id}" not found.` },
        { status: 404 }
      );
    }

    // Best-effort cleanup of temp artifacts
    if (deleted.zipFilePath) {
      await fs.rm(deleted.zipFilePath, { force: true }).catch(() => {});
    }
    await fs
      .rm(path.join("/tmp/siteforge/files", id), {
        recursive: true,
        force: true,
      })
      .catch(() => {});

    return Response.json({ ok: true, id });
  } catch (err) {
    console.error("DELETE /api/extractions/[id] failed:", err);
    return Response.json(
      { error: "Failed to delete extraction job." },
      { status: 500 }
    );
  }
}
