export type TrainingFileKind = "video" | "audio" | "pdf" | "excel" | "document";

export type TrainingAllowedExt =
  | "mp4"
  | "mov"
  | "avi"
  | "mkv"
  | "mp3"
  | "wav"
  | "m4a"
  | "pdf"
  | "xls"
  | "xlsx"
  | "csv"
  | "doc"
  | "docx"
  | "ppt"
  | "pptx"
  | "txt";

export interface TrainingMaterial {
  id: string;
  title: string;
  description: string;
  category: string;
  fileName: string;
  fileExt: TrainingAllowedExt;
  fileKind: TrainingFileKind;
  mimeType: string;
  fileSize: number;
  storageBucket: string;
  storagePath: string;
  uploadedBy: string | null;
  uploadedByName: string;
  createdAt: string;
  updatedAt: string;
}

export const TRAINING_STORAGE_BUCKET = "training-files";
export const MAX_TRAINING_FILE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
export const MAX_TRAINING_TITLE_LENGTH = 200;
export const MAX_TRAINING_CATEGORY_LENGTH = 80;
export const MAX_TRAINING_DESCRIPTION_LENGTH = 1000;

export const DEFAULT_TRAINING_CATEGORIES = [
  "General",
  "Onboarding",
  "Matching Rules",
  "QC Guidelines",
  "Tools & Workflows",
] as const;

interface ExtDescriptor {
  kind: TrainingFileKind;
  defaultMime: string;
  allowedMimes: readonly string[];
  label: string;
}

export const TRAINING_FILE_CATALOG: Record<TrainingAllowedExt, ExtDescriptor> = {
  mp4: {
    kind: "video",
    defaultMime: "video/mp4",
    allowedMimes: ["video/mp4", "application/mp4"],
    label: "MP4 Video",
  },
  mov: {
    kind: "video",
    defaultMime: "video/quicktime",
    allowedMimes: ["video/quicktime", "video/mp4"],
    label: "MOV Video",
  },
  avi: {
    kind: "video",
    defaultMime: "video/x-msvideo",
    allowedMimes: ["video/x-msvideo", "video/avi", "video/msvideo"],
    label: "AVI Video",
  },
  mkv: {
    kind: "video",
    defaultMime: "video/x-matroska",
    allowedMimes: ["video/x-matroska", "application/x-matroska", "video/webm"],
    label: "MKV Video",
  },
  mp3: {
    kind: "audio",
    defaultMime: "audio/mpeg",
    allowedMimes: ["audio/mpeg", "audio/mp3", "audio/x-mpeg"],
    label: "MP3 Audio",
  },
  wav: {
    kind: "audio",
    defaultMime: "audio/wav",
    allowedMimes: ["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"],
    label: "WAV Audio",
  },
  m4a: {
    kind: "audio",
    defaultMime: "audio/mp4",
    allowedMimes: ["audio/mp4", "audio/x-m4a", "audio/m4a", "audio/aac", "video/mp4"],
    label: "M4A Audio",
  },
  pdf: {
    kind: "pdf",
    defaultMime: "application/pdf",
    allowedMimes: ["application/pdf"],
    label: "PDF Document",
  },
  xls: {
    kind: "excel",
    defaultMime: "application/vnd.ms-excel",
    allowedMimes: ["application/vnd.ms-excel", "application/msexcel"],
    label: "Excel (XLS)",
  },
  xlsx: {
    kind: "excel",
    defaultMime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    allowedMimes: [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/zip",
    ],
    label: "Excel (XLSX)",
  },
  csv: {
    kind: "excel",
    defaultMime: "text/csv",
    allowedMimes: ["text/csv", "application/csv", "application/vnd.ms-excel", "text/plain"],
    label: "CSV Spreadsheet",
  },
  doc: {
    kind: "document",
    defaultMime: "application/msword",
    allowedMimes: ["application/msword"],
    label: "Word (DOC)",
  },
  docx: {
    kind: "document",
    defaultMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    allowedMimes: [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/zip",
    ],
    label: "Word (DOCX)",
  },
  ppt: {
    kind: "document",
    defaultMime: "application/vnd.ms-powerpoint",
    allowedMimes: ["application/vnd.ms-powerpoint"],
    label: "PowerPoint (PPT)",
  },
  pptx: {
    kind: "document",
    defaultMime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    allowedMimes: [
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "application/zip",
    ],
    label: "PowerPoint (PPTX)",
  },
  txt: {
    kind: "document",
    defaultMime: "text/plain",
    allowedMimes: ["text/plain"],
    label: "Text Document",
  },
};

export const TRAINING_FILE_ACCEPT = Object.keys(TRAINING_FILE_CATALOG)
  .map((ext) => `.${ext}`)
  .join(",");

export function isTrainingAllowedExt(ext: string): ext is TrainingAllowedExt {
  return Object.prototype.hasOwnProperty.call(TRAINING_FILE_CATALOG, ext);
}

export function extractFileExtension(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop()?.trim() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function sanitizeTrainingFileName(fileName: string, fallbackExt?: string): string {
  const base = fileName.split(/[\\/]/).pop()?.trim() ?? "";
  const cleaned = base
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^_+/, "")
    .slice(0, 140);
  if (cleaned) return cleaned;
  return fallbackExt ? `training-material.${fallbackExt}` : "training-material";
}

export function validateTrainingFileMeta(input: {
  fileName: string;
  fileSize: number;
  mimeType?: string;
}):
  | {
      ok: true;
      fileName: string;
      fileExt: TrainingAllowedExt;
      fileKind: TrainingFileKind;
      mimeType: string;
      fileSize: number;
    }
  | { ok: false; error: string } {
  const ext = extractFileExtension(input.fileName);
  if (!isTrainingAllowedExt(ext)) {
    return {
      ok: false,
      error:
        "Unsupported file type. Upload MP4, MOV, AVI, MKV, MP3, WAV, M4A, PDF, XLS, XLSX, CSV, DOC, DOCX, PPT, PPTX, or TXT.",
    };
  }

  if (!Number.isFinite(input.fileSize) || input.fileSize <= 0) {
    return { ok: false, error: "The selected file is empty." };
  }
  if (input.fileSize > MAX_TRAINING_FILE_BYTES) {
    return { ok: false, error: "Files must be 2 GB or smaller." };
  }

  const desc = TRAINING_FILE_CATALOG[ext];
  const rawMime = (input.mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  const mimeAllowed =
    !rawMime || rawMime === "application/octet-stream" || desc.allowedMimes.includes(rawMime);

  if (!mimeAllowed) {
    return {
      ok: false,
      error: `File MIME type (${rawMime}) does not match .${ext.toUpperCase()} training material.`,
    };
  }

  return {
    ok: true,
    fileName: sanitizeTrainingFileName(input.fileName, ext),
    fileExt: ext,
    fileKind: desc.kind,
    mimeType: rawMime && rawMime !== "application/octet-stream" ? rawMime : desc.defaultMime,
    fileSize: Math.round(input.fileSize),
  };
}

export function normalizeTrainingTitle(raw: unknown, fallbackFileName?: string): string {
  const candidate = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (candidate) return candidate.slice(0, MAX_TRAINING_TITLE_LENGTH);
  if (fallbackFileName) {
    const clean = fallbackFileName
      .replace(/\.[^.]+$/, "")
      .replace(/[_-]+/g, " ")
      .trim();
    if (clean) return clean.slice(0, MAX_TRAINING_TITLE_LENGTH);
  }
  return "Untitled Training Material";
}

export function normalizeTrainingCategory(raw: unknown): string {
  const candidate = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!candidate) return "General";
  return candidate.slice(0, MAX_TRAINING_CATEGORY_LENGTH);
}

export function normalizeTrainingDescription(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, MAX_TRAINING_DESCRIPTION_LENGTH);
}

export function canManageTraining(role: string | null | undefined): boolean {
  return role === "admin";
}

export function formatTrainingFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const precision = idx === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(precision)} ${units[idx]}`;
}

export function formatTrainingMediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

export function trainingKindLabel(kind: TrainingFileKind): string {
  switch (kind) {
    case "video":
      return "Video";
    case "audio":
      return "Audio";
    case "pdf":
      return "PDF";
    case "excel":
      return "Spreadsheet";
    case "document":
      return "Document";
  }
}

export type TrainingSortOption = "newest" | "oldest" | "name" | "largest";

export function filterAndSortTrainingMaterials(
  items: TrainingMaterial[],
  filters: {
    search?: string;
    category?: string;
    kind?: "all" | TrainingFileKind;
    sort?: TrainingSortOption;
  },
): TrainingMaterial[] {
  const term = (filters.search ?? "").trim().toLowerCase();
  const category = (filters.category ?? "all").trim();
  const kind = filters.kind ?? "all";
  const sort = filters.sort ?? "newest";

  const filtered = items.filter((item) => {
    if (category && category !== "all" && item.category !== category) {
      return false;
    }
    if (kind !== "all" && item.fileKind !== kind) {
      return false;
    }
    if (term) {
      const hay = [
        item.title,
        item.fileName,
        item.description,
        item.category,
        item.uploadedByName,
        item.fileExt,
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(term)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (sort === "oldest") return a.createdAt.localeCompare(b.createdAt);
    if (sort === "name") return a.title.localeCompare(b.title);
    if (sort === "largest") return b.fileSize - a.fileSize;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

export function collectTrainingCategories(items: TrainingMaterial[]): string[] {
  const seen = new Set<string>(DEFAULT_TRAINING_CATEGORIES);
  for (const item of items) {
    const cat = normalizeTrainingCategory(item.category);
    seen.add(cat);
  }
  return Array.from(seen);
}
