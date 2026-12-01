import { desc, sql } from "drizzle-orm";
import { db } from "@/db";
import { extractions } from "@/db/schema";
import { toJobDTO } from "@/lib/extractor/mappers";
import type { ExtractionJobDTO } from "@/lib/extractor/types";
import { ExtractorStudio } from "@/components/ExtractorStudio";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let initialJobs: ExtractionJobDTO[] = [];

  try {
    await db.execute(sql`select 1`);
    const rows = await db
      .select()
      .from(extractions)
      .orderBy(desc(extractions.createdAt))
      .limit(20);
    initialJobs = rows.map(toJobDTO);
  } catch (err) {
    console.warn("Initial extraction history query skipped:", err);
  }

  return (
    <main className="min-h-screen bg-[#070b14]">
      <ExtractorStudio initialJobs={initialJobs} />
    </main>
  );
}
