import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { extractedFiles, extractionLogs, extractions } from "@/db/schema";
import { getJobEmitter } from "@/lib/extractor/event-bus";
import { toFileDTO, toJobDTO, toLogDTO } from "@/lib/extractor/mappers";
import type { StreamPayload } from "@/lib/extractor/types";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;

  const [jobRow] = await db
    .select()
    .from(extractions)
    .where(eq(extractions.id, id))
    .limit(1);

  if (!jobRow) {
    return Response.json(
      { error: `Extraction job "${id}" not found.` },
      { status: 404 }
    );
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;

      const safeEnqueue = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
        }
      };

      const sendPayload = (payload: StreamPayload) => {
        safeEnqueue(`data: ${JSON.stringify(payload)}\n\n`);
      };

      // Send immediate snapshot from PostgreSQL
      const [latestJob] = await db
        .select()
        .from(extractions)
        .where(eq(extractions.id, id))
        .limit(1);

      const logRows = await db
        .select()
        .from(extractionLogs)
        .where(eq(extractionLogs.jobId, id))
        .orderBy(asc(extractionLogs.seq));

      const fileRows = await db
        .select()
        .from(extractedFiles)
        .where(eq(extractedFiles.jobId, id))
        .orderBy(asc(extractedFiles.id));

      const jobDto = toJobDTO(latestJob ?? jobRow);
      sendPayload({
        type: "snapshot",
        job: jobDto,
        logs: logRows.map(toLogDTO),
        files: fileRows.map(toFileDTO),
      });

      if (
        jobDto.status === "completed" ||
        jobDto.status === "failed" ||
        jobDto.status === "cancelled"
      ) {
        sendPayload({ type: "done", job: jobDto });
        closed = true;
        try {
          controller.close();
        } catch {
          // ignore
        }
        return;
      }

      const emitter = getJobEmitter(id);
      let keepAliveTimer: ReturnType<typeof setInterval> | null = null;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        emitter.off("event", onEvent);
        if (keepAliveTimer) {
          clearInterval(keepAliveTimer);
          keepAliveTimer = null;
        }
        try {
          controller.close();
        } catch {
          // ignore
        }
      };

      const onEvent = (payload: StreamPayload) => {
        sendPayload(payload);
        if (payload.type === "done") {
          setTimeout(cleanup, 100);
        }
      };

      emitter.on("event", onEvent);

      keepAliveTimer = setInterval(() => {
        safeEnqueue(`: keepalive ${Date.now()}\n\n`);
      }, 5000);

      req.signal.addEventListener("abort", cleanup);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
