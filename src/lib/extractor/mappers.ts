import type {
  extractedFiles,
  extractionLogs,
  extractions,
} from "@/db/schema";
import type {
  ExtractedFileDTO,
  ExtractionJobDTO,
  ExtractionLogDTO,
  ExtractionSourceMode,
  ExtractionStage,
  ExtractionStatus,
  FileCategory,
  LogLevel,
} from "./types";

export function toJobDTO(row: typeof extractions.$inferSelect): ExtractionJobDTO {
  return {
    id: row.id,
    targetUrl: row.targetUrl,
    sourceMode: row.sourceMode as ExtractionSourceMode,
    status: row.status as ExtractionStatus,
    stage: row.stage as ExtractionStage,
    progress: row.progress,
    currentAction: row.currentAction,
    errorMessage: row.errorMessage,
    optionsJson: row.optionsJson,
    statsJson: row.statsJson,
    zipFileName: row.zipFileName,
    zipSizeBytes: row.zipSizeBytes ?? 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

export function toLogDTO(
  row: typeof extractionLogs.$inferSelect
): ExtractionLogDTO {
  return {
    id: row.id,
    jobId: row.jobId,
    seq: row.seq,
    level: row.level as LogLevel,
    stage: row.stage as ExtractionStage,
    message: row.message,
    detail: row.detail,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toFileDTO(
  row: typeof extractedFiles.$inferSelect
): ExtractedFileDTO {
  return {
    id: row.id,
    jobId: row.jobId,
    originalUrl: row.originalUrl,
    zipPath: row.zipPath,
    category: row.category as FileCategory,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    httpStatus: row.httpStatus,
    status: row.status as ExtractedFileDTO["status"],
    errorMessage: row.errorMessage,
    hasTextPreview: Boolean(row.textContent),
    createdAt: row.createdAt.toISOString(),
  };
}
