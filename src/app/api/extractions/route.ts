import crypto from "node:crypto";
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { extractions } from "@/db/schema";
import { runExtractionJob } from "@/lib/extractor/engine";
import { toJobDTO } from "@/lib/extractor/mappers";
import {
  DEFAULT_EXTRACTION_OPTIONS,
  EMPTY_STATS,
  type ExtractionOptions,
  type ExtractionSourceMode,
} from "@/lib/extractor/types";
import { normalizeTargetUrl } from "@/lib/extractor/url-utils";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const rows = await db
      .select()
      .from(extractions)
      .orderBy(desc(extractions.createdAt))
      .limit(30);
    return Response.json({
      jobs: rows.map(toJobDTO),
    });
  } catch (err) {
    console.error("GET /api/extractions failed:", err);
    return Response.json(
      { error: "Failed to load extraction history from database." },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => null)) as {
      sourceMode?: ExtractionSourceMode;
      url?: string;
      rawHtml?: string;
      options?: Partial<ExtractionOptions>;
    } | null;

    if (!body) {
      return Response.json(
        { error: "Invalid JSON request payload." },
        { status: 400 }
      );
    }

    const sourceMode: ExtractionSourceMode =
      body.sourceMode === "html_upload" ? "html_upload" : "url";

    const normalized = normalizeTargetUrl(body.url ?? "");
    if (!normalized.ok) {
      return Response.json({ error: normalized.error }, { status: 400 });
    }

    const rawHtml = typeof body.rawHtml === "string" ? body.rawHtml : "";
    if (sourceMode === "html_upload" && rawHtml.trim().length < 10) {
      return Response.json(
        {
          error:
            "Please paste or upload your downloaded initial HTML content before starting extraction.",
        },
        { status: 400 }
      );
    }

    const mergedOptions: ExtractionOptions = {
      ...DEFAULT_EXTRACTION_OPTIONS,
      ...(body.options ?? {}),
      maxSubpages: Math.min(
        1000,
        Math.max(1, Number(body.options?.maxSubpages ?? DEFAULT_EXTRACTION_OPTIONS.maxSubpages))
      ),
      maxFileSizeMb: Math.min(
        500,
        Math.max(1, Number(body.options?.maxFileSizeMb ?? DEFAULT_EXTRACTION_OPTIONS.maxFileSizeMb))
      ),
      maxTotalSizeMb: Math.min(
        2000,
        Math.max(10, Number(body.options?.maxTotalSizeMb ?? DEFAULT_EXTRACTION_OPTIONS.maxTotalSizeMb))
      ),
    };

    const jobId = `job_${Date.now().toString(36)}_${crypto
      .randomBytes(4)
      .toString("hex")}`;

    const [created] = await db
      .insert(extractions)
      .values({
        id: jobId,
        targetUrl: normalized.url,
        sourceMode,
        status: "running",
        stage: "init",
        progress: 2,
        currentAction: `Job ${jobId} created — booting extractor for ${normalized.url}...`,
        errorMessage: null,
        optionsJson: mergedOptions,
        statsJson: { ...EMPTY_STATS },
      })
      .returning();

    // Launch extraction worker asynchronously in background
    void runExtractionJob({
      jobId,
      targetUrl: normalized.url,
      baseOrigin: normalized.origin,
      sourceMode,
      rawHtml: sourceMode === "html_upload" ? rawHtml : undefined,
      options: mergedOptions,
    }).catch((err) => {
      console.error(`Background job ${jobId} crashed unexpectedly:`, err);
    });

    return Response.json({ job: toJobDTO(created) }, { status: 201 });
  } catch (err) {
    console.error("POST /api/extractions failed:", err);
    return Response.json(
      {
        error:
          err instanceof Error
            ? `Failed to start extraction: ${err.message}`
            : "Failed to start extraction job.",
      },
      { status: 500 }
    );
  }
}
