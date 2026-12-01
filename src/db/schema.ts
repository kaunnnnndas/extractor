import {
  pgTable,
  text,
  integer,
  timestamp,
  jsonb,
  serial,
  index,
} from "drizzle-orm/pg-core";

export interface ExtractionOptionsRecord {
  includeCss: boolean;
  includeJs: boolean;
  includeFonts: boolean;
  includeImages: boolean;
  includeMedia: boolean;
  extractInlineToFiles: boolean;
  crawlSubpages: boolean;
  maxSubpages: number;
  probeSourceMaps: boolean;
  rewritePaths: boolean;
  userAgentProfile: "chrome" | "mobile" | "bot";
  maxFileSizeMb: number;
  maxTotalSizeMb: number;
}

export interface ExtractionStatsRecord {
  discoveredCount: number;
  downloadedCount: number;
  generatedCount: number;
  skippedCount: number;
  failedCount: number;
  htmlCount: number;
  cssCount: number;
  jsCount: number;
  fontCount: number;
  imageCount: number;
  mediaCount: number;
  dataCount: number;
  totalBytes: number;
}

export const extractions = pgTable("extractions", {
  id: text("id").primaryKey(),
  targetUrl: text("target_url").notNull(),
  sourceMode: text("source_mode").notNull().default("url"),
  status: text("status").notNull().default("queued"),
  stage: text("stage").notNull().default("init"),
  progress: integer("progress").notNull().default(0),
  currentAction: text("current_action").notNull().default("Queued for extraction..."),
  errorMessage: text("error_message"),
  optionsJson: jsonb("options_json").$type<ExtractionOptionsRecord>().notNull(),
  statsJson: jsonb("stats_json").$type<ExtractionStatsRecord>().notNull(),
  zipFilePath: text("zip_file_path"),
  zipFileName: text("zip_file_name"),
  zipSizeBytes: integer("zip_size_bytes").default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
});

export const extractedFiles = pgTable(
  "extracted_files",
  {
    id: serial("id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => extractions.id, { onDelete: "cascade" }),
    originalUrl: text("original_url").notNull(),
    zipPath: text("zip_path").notNull(),
    category: text("category").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    httpStatus: integer("http_status"),
    status: text("status").notNull().default("downloaded"),
    errorMessage: text("error_message"),
    textContent: text("text_content"),
    diskPath: text("disk_path"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("extracted_files_job_id_idx").on(table.jobId)]
);

export const extractionLogs = pgTable(
  "extraction_logs",
  {
    id: serial("id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => extractions.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    level: text("level").notNull().default("info"),
    stage: text("stage").notNull().default("init"),
    message: text("message").notNull(),
    detail: text("detail"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("extraction_logs_job_seq_idx").on(table.jobId, table.seq)]
);
