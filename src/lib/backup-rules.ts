export type BackupEntityType =
  | "project"
  | "sheet"
  | "qd_message"
  | "screenshot_logs"
  | "training_material"
  | "user_profile"
  | "monthly_summary";

export interface WorkspaceBackupSummary {
  id: string;
  createdAt: string;
  createdBy: string | null;
  createdByName: string;
  kind: "auto" | "manual";
  storageBucket: string;
  storagePath: string;
  totalRecords: number;
  sizeBytes: number;
  tableCounts: Record<string, number>;
}

export interface ArchivedRecoveryItem {
  id: string;
  entityType: BackupEntityType;
  entityId: string;
  label: string;
  deletedAt: string;
  deletedBy: string | null;
  deletedByName: string;
  restoredAt: string | null;
  restoredBy: string | null;
  recordCount: number;
}

export interface DataProtectionOverview {
  lastBackupAt: string | null;
  autoBackupIntervalHours: number;
  backups: WorkspaceBackupSummary[];
  archivedItems: ArchivedRecoveryItem[];
}

export const WORKSPACE_BACKUPS_BUCKET = "workspace-backups";
export const AUTO_BACKUP_INTERVAL_HOURS = 24;
export const AUTO_BACKUP_INTERVAL_MS = AUTO_BACKUP_INTERVAL_HOURS * 60 * 60 * 1000;
export const MAX_BACKUP_SNAPSHOTS = 30;
export const MAX_ARCHIVE_ITEMS = 200;

export function entityTypeLabel(type: BackupEntityType): string {
  switch (type) {
    case "project":
      return "Project";
    case "sheet":
      return "Google Sheet";
    case "qd_message":
      return "Query Chat Message";
    case "screenshot_logs":
      return "Screenshot Records";
    case "training_material":
      return "Training Material";
    case "user_profile":
      return "User Account";
    case "monthly_summary":
      return "Monthly Summary";
  }
}

export function isValidBackupEntityType(raw: unknown): raw is BackupEntityType {
  return (
    raw === "project" ||
    raw === "sheet" ||
    raw === "qd_message" ||
    raw === "screenshot_logs" ||
    raw === "training_material" ||
    raw === "user_profile" ||
    raw === "monthly_summary"
  );
}

export function validateSafeId(raw: unknown, label = "ID"): string {
  const clean = typeof raw === "string" ? raw.trim() : "";
  if (!clean || clean.length > 160 || clean.includes("..") || clean.includes("\0")) {
    throw new Error(`Invalid ${label}.`);
  }
  return clean;
}
