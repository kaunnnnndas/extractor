import type {
  ExtractionOptionsRecord,
  ExtractionStatsRecord,
} from "@/db/schema";

export type ExtractionSourceMode = "url" | "html_upload";
export type ExtractionStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type ExtractionStage =
  | "init"
  | "fetching_html"
  | "parsing_dom"
  | "extracting_css"
  | "extracting_js"
  | "downloading_assets"
  | "rewriting_paths"
  | "building_zip"
  | "done"
  | "error"
  | "cancelled";

export type FileCategory =
  | "html"
  | "css"
  | "js"
  | "font"
  | "image"
  | "media"
  | "data"
  | "meta";

export type LogLevel = "info" | "step" | "success" | "warn" | "error";

export interface ExtractionOptions extends ExtractionOptionsRecord {}
export interface ExtractionStats extends ExtractionStatsRecord {}

export const DEFAULT_EXTRACTION_OPTIONS: ExtractionOptions = {
  includeCss: true,
  includeJs: true,
  includeFonts: true,
  includeImages: true,
  includeMedia: true, // Enabled by default as requested!
  extractInlineToFiles: true,
  crawlSubpages: true,
  maxSubpages: 50, // Supports up to 1000 pages!
  probeSourceMaps: false,
  rewritePaths: true,
  userAgentProfile: "chrome",
  maxFileSizeMb: 80,
  maxTotalSizeMb: 500,
};

export const EMPTY_STATS: ExtractionStats = {
  discoveredCount: 0,
  downloadedCount: 0,
  generatedCount: 0,
  skippedCount: 0,
  failedCount: 0,
  htmlCount: 0,
  cssCount: 0,
  jsCount: 0,
  fontCount: 0,
  imageCount: 0,
  mediaCount: 0,
  dataCount: 0,
  totalBytes: 0,
};

export interface ExtractionLogDTO {
  id: number;
  jobId: string;
  seq: number;
  level: LogLevel;
  stage: ExtractionStage;
  message: string;
  detail: string | null;
  createdAt: string;
}

export interface ExtractedFileDTO {
  id: number;
  jobId: string;
  originalUrl: string;
  zipPath: string;
  category: FileCategory;
  mimeType: string;
  sizeBytes: number;
  httpStatus: number | null;
  status: "downloaded" | "generated" | "skipped" | "failed";
  errorMessage: string | null;
  hasTextPreview: boolean;
  createdAt: string;
}

export interface ExtractionJobDTO {
  id: string;
  targetUrl: string;
  sourceMode: ExtractionSourceMode;
  status: ExtractionStatus;
  stage: ExtractionStage;
  progress: number;
  currentAction: string;
  errorMessage: string | null;
  optionsJson: ExtractionOptions;
  statsJson: ExtractionStats;
  zipFileName: string | null;
  zipSizeBytes: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export type StreamPayload =
  | {
      type: "snapshot";
      job: ExtractionJobDTO;
      logs: ExtractionLogDTO[];
      files: ExtractedFileDTO[];
    }
  | {
      type: "log";
      log: ExtractionLogDTO;
    }
  | {
      type: "progress";
      stage: ExtractionStage;
      progress: number;
      currentAction: string;
      stats: ExtractionStats;
      status: ExtractionStatus;
    }
  | {
      type: "file";
      file: ExtractedFileDTO;
    }
  | {
      type: "done";
      job: ExtractionJobDTO;
    };

export const STAGE_PIPELINE: Array<{
  key: ExtractionStage;
  label: string;
  shortLabel: string;
}> = [
  { key: "init", label: "Initialize Engine", shortLabel: "Init" },
  { key: "fetching_html", label: "Fetch Initial HTML", shortLabel: "HTML" },
  { key: "parsing_dom", label: "Parse DOM & Links", shortLabel: "DOM" },
  { key: "extracting_css", label: "Extract CSS & Fonts", shortLabel: "CSS" },
  { key: "extracting_js", label: "Extract JS & Modules", shortLabel: "JS" },
  {
    key: "downloading_assets",
    label: "Fetch Assets & Pages",
    shortLabel: "Assets",
  },
  {
    key: "rewriting_paths",
    label: "Rewrite Offline Paths",
    shortLabel: "Rewrite",
  },
  { key: "building_zip", label: "Build ZIP Archive", shortLabel: "ZIP" },
];
