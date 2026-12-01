import { eq } from "drizzle-orm";
import { db } from "@/db";
import { extractions } from "@/db/schema";
import { cancelJobSignal, emitJobEvent } from "@/lib/extractor/event-bus";
import { toJobDTO } from "@/lib/extractor/mappers";

export const dynamic = "force-dynamic";

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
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

    if (job.status === "completed" || job.status === "failed" || job.status === "cancelled") {
      return Response.json({ job: toJobDTO(job) });
    }

    const signalled = cancelJobSignal(id);

    // If background controller wasn't active (e.g. stale server restart), mark cancelled in DB directly
    if (!signalled) {
      const [updated] = await db
        .update(extractions)
        .set({
          status: "cancelled",
          stage: "cancelled",
          currentAction: "Extraction cancelled by user.",
          errorMessage: "Cancelled by user.",
          updatedAt: new Date(),
          completedAt: new Date(),
        })
        .where(eq(extractions.id, id))
        .returning();

      const dto = toJobDTO(updated);
      emitJobEvent(id, { type: "done", job: dto });
      return Response.json({ job: dto });
    }

    return Response.json({ ok: true, cancelling: true, id });
  } catch (err) {
    console.error("POST /api/extractions/[id]/cancel failed:", err);
    return Response.json(
      { error: "Failed to cancel extraction job." },
      { status: 500 }
    );
  }
}
