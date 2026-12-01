import fsp from "node:fs/promises";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { extractedFiles } from "@/db/schema";
import { toFileDTO } from "@/lib/extractor/mappers";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string; fileId: string }> }
) {
  try {
    const { id, fileId } = await context.params;
    const numericId = Number(fileId);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      return Response.json({ error: "Invalid file ID." }, { status: 400 });
    }

    const [row] = await db
      .select()
      .from(extractedFiles)
      .where(
        and(eq(extractedFiles.jobId, id), eq(extractedFiles.id, numericId))
      )
      .limit(1);

    if (!row) {
      return Response.json({ error: "Extracted file not found." }, { status: 404 });
    }

    const url = new URL(req.url);
    const rawMode = url.searchParams.get("raw") === "1";

    if (rawMode) {
      const baseName = path.posix.basename(row.zipPath) || "file";
      const downloadMode = url.searchParams.get("download") === "1";

      if (row.diskPath) {
        const buf = await fsp.readFile(row.diskPath).catch(() => null);
        if (buf) {
          return new Response(buf, {
            status: 200,
            headers: {
              "Content-Type": row.mimeType || "application/octet-stream",
              ...(downloadMode
                ? {
                    "Content-Disposition": `attachment; filename="${baseName.replace(/[^a-zA-Z0-9._-]/g, "_")}"`,
                  }
                : {}),
              "Cache-Control": "no-store",
            },
          });
        }
      }

      if (row.textContent !== null) {
        return new Response(row.textContent, {
          status: 200,
          headers: {
            "Content-Type": `${row.mimeType || "text/plain"}; charset=utf-8`,
            ...(downloadMode
              ? {
                  "Content-Disposition": `attachment; filename="${baseName.replace(/[^a-zA-Z0-9._-]/g, "_")}"`,
                }
              : {}),
            "Cache-Control": "no-store",
          },
        });
      }

      return Response.json(
        { error: "Raw file data is no longer stored on disk." },
        { status: 404 }
      );
    }

    // JSON metadata + text content for Code Inspector
    let textContent = row.textContent;
    if (textContent === null && row.diskPath) {
      const isTextLike =
        row.category === "html" ||
        row.category === "css" ||
        row.category === "js" ||
        row.category === "data" ||
        row.category === "meta" ||
        row.mimeType.includes("svg");
      if (isTextLike) {
        const buf = await fsp.readFile(row.diskPath).catch(() => null);
        if (buf) {
          textContent = buf.toString("utf8").slice(0, 1_500_000);
        }
      }
    }

    return Response.json({
      file: toFileDTO(row),
      textContent,
    });
  } catch (err) {
    console.error("GET /api/extractions/[id]/files/[fileId] failed:", err);
    return Response.json(
      { error: "Failed to load extracted file." },
      { status: 500 }
    );
  }
}
