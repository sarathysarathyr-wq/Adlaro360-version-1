import crypto from "node:crypto";
import {
  hasSupabaseAdminKey,
  resolveServerSupabaseClient,
  supabaseAdmin,
} from "@/integrations/supabase/client.server";
import { isMissingColumnError, selectUserProfile } from "@/lib/profile-query";
import { usernameToLoginEmail } from "@/lib/username";
import {
  AUTO_BACKUP_INTERVAL_HOURS,
  AUTO_BACKUP_INTERVAL_MS,
  MAX_ARCHIVE_ITEMS,
  MAX_BACKUP_SNAPSHOTS,
  WORKSPACE_BACKUPS_BUCKET,
  type ArchivedRecoveryItem,
  type BackupEntityType,
  type DataProtectionOverview,
  type WorkspaceBackupSummary,
} from "@/lib/backup-rules";
import type { Database } from "@/integrations/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";

const FALLBACK_BUCKET = "query-desk-files";
const FALLBACK_PREFIX = ".workspace-backups/";
const SNAPSHOTS_INDEX_FILE = "snapshots/index.json";
const ARCHIVE_INDEX_FILE = "recovery/archive.json";

const BACKUP_TABLES = [
  "profiles",
  "user_roles",
  "projects",
  "project_members",
  "sheets",
  "match_logs",
  "qd_messages",
  "qd_reactions",
  "qd_saved_items",
  "qd_chat_logo",
  "qd_screenshot_logs",
  "qd_verifications",
  "qd_verification_events",
  "qd_action_permissions",
  "monthly_summaries",
  "training_materials",
] as const;

type BackupTableName = (typeof BACKUP_TABLES)[number];

interface StoredArchiveEntry extends ArchivedRecoveryItem {
  payload: Record<string, unknown>;
}

interface WorkspaceBackupPayload {
  version: 1;
  id: string;
  createdAt: string;
  createdBy: string | null;
  createdByName: string;
  kind: "auto" | "manual";
  tables: Record<BackupTableName, Record<string, unknown>[]>;
}

interface BackupStorageLocation {
  bucket: string;
  prefix: string;
}

function isObjectMissingError(
  err:
    { statusCode?: string | number | undefined; message?: string | undefined } | null | undefined,
): boolean {
  if (!err) return false;
  if (String(err.statusCode ?? "") === "404") return true;
  return /not found|does not exist|no such/i.test(err.message ?? "");
}

function isOptionalTableMissingError(
  err: { code?: string | undefined; message?: string | undefined } | null | undefined,
): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205") return true;
  return /does not exist|schema cache|relation .* does not exist/i.test(err.message ?? "");
}

export async function assertBackupAdmin(
  actorUserId: string,
  client?: SupabaseClient<Database>,
): Promise<{
  userId: string;
  displayName: string;
}> {
  if (!actorUserId) {
    throw new Error("Sign in as an administrator to manage backups and data recovery.");
  }

  const db = resolveServerSupabaseClient(client);
  const [{ data: roles, error: roleError }, { data: profile }] = await Promise.all([
    db.from("user_roles").select("role").eq("user_id", actorUserId),
    selectUserProfile(db, actorUserId),
  ]);

  if (roleError || !roles || !roles.some((r) => r.role === "admin")) {
    throw new Error("Only administrators can manage workspace backups and data recovery.");
  }

  if (profile && profile.is_active === false) {
    throw new Error("Your administrator account is inactive.");
  }

  const displayName =
    (profile?.full_name ?? "").trim() || (profile?.username ?? "").trim() || "Admin";
  return { userId: actorUserId, displayName };
}

export async function resolveBackupStorageLocation(
  client?: SupabaseClient<Database>,
): Promise<BackupStorageLocation> {
  const db = resolveServerSupabaseClient(client);
  try {
    const { data, error } = await db.storage.getBucket(WORKSPACE_BACKUPS_BUCKET);
    if (data && !error) {
      return { bucket: WORKSPACE_BACKUPS_BUCKET, prefix: "" };
    }
    if (hasSupabaseAdminKey()) {
      const { error: createError } = await db.storage.createBucket(WORKSPACE_BACKUPS_BUCKET, {
        public: false,
      });
      if (!createError || /already exists|duplicate/i.test(createError.message)) {
        return { bucket: WORKSPACE_BACKUPS_BUCKET, prefix: "" };
      }
    }
  } catch {
    // Fall back to existing private workspace bucket if bucket provisioning is restricted.
  }

  return { bucket: FALLBACK_BUCKET, prefix: FALLBACK_PREFIX };
}

async function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === "function") {
    return blob.text();
  }
  if (typeof blob.arrayBuffer === "function") {
    const buf = await blob.arrayBuffer();
    return new TextDecoder().decode(buf);
  }
  if (typeof FileReader !== "undefined") {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          resolve(reader.result);
        } else {
          reject(new Error("Could not read file text"));
        }
      };
      reader.onerror = () => reject(reader.error ?? new Error("Could not read file text"));
      reader.readAsText(blob);
    });
  }
  return new Response(blob).text();
}

async function readStorageJson<T>(
  loc: BackupStorageLocation,
  relativePath: string,
  client?: SupabaseClient<Database>,
): Promise<T | null> {
  const db = resolveServerSupabaseClient(client);
  const objectPath = `${loc.prefix}${relativePath}`;
  const { data, error } = await db.storage.from(loc.bucket).download(objectPath);
  if (error || !data) {
    if (isObjectMissingError(error)) return null;
    throw new Error(error?.message || `Could not read protected storage file (${relativePath}).`);
  }
  const text = await readBlobText(data);
  return JSON.parse(text) as T;
}

async function writeStorageJson(
  loc: BackupStorageLocation,
  relativePath: string,
  payload: unknown,
  client?: SupabaseClient<Database>,
): Promise<number> {
  const db = resolveServerSupabaseClient(client);
  const objectPath = `${loc.prefix}${relativePath}`;
  const jsonText = JSON.stringify(payload, null, 2);
  const bytes = new TextEncoder().encode(jsonText);
  const blob = new Blob([bytes], { type: "application/json" });
  const { error } = await db.storage.from(loc.bucket).upload(objectPath, blob, {
    contentType: "application/json",
    upsert: true,
  });
  if (error) {
    throw new Error(`Could not write protected storage file: ${error.message}`);
  }
  return bytes.byteLength;
}

export async function readCloudJsonFile<T>(
  relativePath: string,
  client?: SupabaseClient<Database>,
): Promise<T | null> {
  const loc = await resolveBackupStorageLocation(client);
  return readStorageJson<T>(loc, relativePath, client);
}

export async function writeCloudJsonFile(
  relativePath: string,
  payload: unknown,
  client?: SupabaseClient<Database>,
): Promise<void> {
  const loc = await resolveBackupStorageLocation(client);
  await writeStorageJson(loc, relativePath, payload, client);
}

async function readBackupIndex(
  loc: BackupStorageLocation,
  client?: SupabaseClient<Database>,
): Promise<WorkspaceBackupSummary[]> {
  const raw = await readStorageJson<unknown>(loc, SNAPSHOTS_INDEX_FILE, client);
  if (raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new Error("Backup snapshot index has an unexpected format.");
  }
  return (raw as WorkspaceBackupSummary[]).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function readArchiveIndex(
  loc: BackupStorageLocation,
  client?: SupabaseClient<Database>,
): Promise<StoredArchiveEntry[]> {
  const raw = await readStorageJson<unknown>(loc, ARCHIVE_INDEX_FILE, client);
  if (raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new Error("Recovery archive index has an unexpected format.");
  }
  return (raw as StoredArchiveEntry[]).sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

async function fetchTableSnapshotRows(
  table: BackupTableName,
  client?: SupabaseClient<Database>,
): Promise<Record<string, unknown>[]> {
  const db = resolveServerSupabaseClient(client);
  const pageSize = 1000;
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from(table)
      .select("*")
      .range(from, from + pageSize - 1);
    if (error) {
      if (isOptionalTableMissingError(error)) {
        return [];
      }
      throw new Error(`Could not read ${table} for backup: ${error.message}`);
    }
    const batch = (data ?? []) as Record<string, unknown>[];
    rows.push(...batch);
    if (batch.length < pageSize) return rows;
  }
}

export async function createWorkspaceBackupServer(
  actorUserId: string,
  kind: "auto" | "manual" = "manual",
  client?: SupabaseClient<Database>,
): Promise<WorkspaceBackupSummary> {
  const actor = await assertBackupAdmin(actorUserId, client);
  const loc = await resolveBackupStorageLocation(client);

  const tables = {} as Record<BackupTableName, Record<string, unknown>[]>;
  const tableCounts: Record<string, number> = {};
  let totalRecords = 0;

  for (const table of BACKUP_TABLES) {
    const rows = await fetchTableSnapshotRows(table, client);
    tables[table] = rows;
    tableCounts[table] = rows.length;
    totalRecords += rows.length;
  }

  const id = `bkp-${crypto.randomUUID()}`;
  const createdAt = new Date().toISOString();
  const payload: WorkspaceBackupPayload = {
    version: 1,
    id,
    createdAt,
    createdBy: actor.userId,
    createdByName: actor.displayName,
    kind,
    tables,
  };

  const relativePath = `snapshots/${createdAt.slice(0, 10)}-${id}.json`;
  const sizeBytes = await writeStorageJson(loc, relativePath, payload, client);

  const summary: WorkspaceBackupSummary = {
    id,
    createdAt,
    createdBy: actor.userId,
    createdByName: actor.displayName,
    kind,
    storageBucket: loc.bucket,
    storagePath: `${loc.prefix}${relativePath}`,
    totalRecords,
    sizeBytes,
    tableCounts,
  };

  const currentIndex = await readBackupIndex(loc, client);
  const nextIndex = [summary, ...currentIndex].slice(0, MAX_BACKUP_SNAPSHOTS);
  await writeStorageJson(loc, SNAPSHOTS_INDEX_FILE, nextIndex, client);

  return summary;
}

export async function ensureAutomaticBackupServer(
  actorUserId: string,
  client?: SupabaseClient<Database>,
): Promise<void> {
  await assertBackupAdmin(actorUserId, client);
  const loc = await resolveBackupStorageLocation(client);
  const existing = await readBackupIndex(loc, client);
  const latest = existing[0];
  if (latest) {
    const elapsedMs = Date.now() - new Date(latest.createdAt).getTime();
    if (Number.isFinite(elapsedMs) && elapsedMs < AUTO_BACKUP_INTERVAL_MS) {
      return;
    }
  }
  await createWorkspaceBackupServer(actorUserId, "auto", client);
}

function stripArchivedPayloads(items: StoredArchiveEntry[]): ArchivedRecoveryItem[] {
  return items.map((entry) => ({
    id: entry.id,
    entityType: entry.entityType,
    entityId: entry.entityId,
    label: entry.label,
    deletedAt: entry.deletedAt,
    deletedBy: entry.deletedBy,
    deletedByName: entry.deletedByName,
    restoredAt: entry.restoredAt,
    restoredBy: entry.restoredBy,
    recordCount: entry.recordCount,
  }));
}

export async function getDataProtectionOverviewServer(
  actorUserId: string,
  options?: { ensureAutoBackup?: boolean; client?: SupabaseClient<Database> },
): Promise<DataProtectionOverview> {
  const client = options?.client;
  await assertBackupAdmin(actorUserId, client);
  if (options?.ensureAutoBackup !== false) {
    try {
      await ensureAutomaticBackupServer(actorUserId, client);
    } catch {
      // Do not fail overview listing if automatic snapshot encounters a transient issue.
    }
  }
  const loc = await resolveBackupStorageLocation(client);
  const [backups, archive] = await Promise.all([
    readBackupIndex(loc, client).catch(() => [] as WorkspaceBackupSummary[]),
    readArchiveIndex(loc, client).catch(() => [] as StoredArchiveEntry[]),
  ]);
  return {
    lastBackupAt: backups[0]?.createdAt ?? null,
    autoBackupIntervalHours: AUTO_BACKUP_INTERVAL_HOURS,
    backups,
    archivedItems: stripArchivedPayloads(archive),
  };
}

export async function downloadWorkspaceBackupServer(
  actorUserId: string,
  backupId: string,
  client?: SupabaseClient<Database>,
): Promise<{ filename: string; jsonText: string }> {
  await assertBackupAdmin(actorUserId, client);
  const db = resolveServerSupabaseClient(client);
  const loc = await resolveBackupStorageLocation(client);
  const backups = await readBackupIndex(loc, client);

  if (backupId === "live") {
    const created = await createWorkspaceBackupServer(actorUserId, "manual", client);
    const { data, error } = await db.storage
      .from(created.storageBucket)
      .download(created.storagePath);
    if (error || !data) {
      throw new Error(error?.message || "Could not export workspace backup.");
    }
    return {
      filename: `adlaro-365-backup-${created.createdAt.slice(0, 10)}.json`,
      jsonText: await readBlobText(data),
    };
  }

  const target = backups.find((b) => b.id === backupId);
  if (!target) {
    throw new Error("Backup snapshot not found.");
  }

  const { data, error } = await db.storage.from(target.storageBucket).download(target.storagePath);
  if (error || !data) {
    throw new Error(error?.message || "Could not download backup snapshot.");
  }

  return {
    filename: `adlaro-365-backup-${target.createdAt.slice(0, 10)}-${target.id.slice(0, 8)}.json`,
    jsonText: await readBlobText(data),
  };
}

async function appendArchiveEntry(
  loc: BackupStorageLocation,
  entry: StoredArchiveEntry,
  client?: SupabaseClient<Database>,
): Promise<void> {
  const db = resolveServerSupabaseClient(client);
  const existing = await readArchiveIndex(loc, client);
  const next = [entry, ...existing].slice(0, MAX_ARCHIVE_ITEMS);
  await writeStorageJson(loc, ARCHIVE_INDEX_FILE, next, client);

  // Also persist into SQL recovery table if migration 0010 is applied.
  try {
    const untyped = db as unknown as {
      from: (table: string) => {
        insert: (row: Record<string, unknown>) => PromiseLike<{ error: unknown }>;
      };
    };
    await untyped.from("workspace_recovery_archive").insert({
      id: entry.id,
      entity_type: entry.entityType,
      entity_id: entry.entityId,
      label: entry.label,
      payload: entry.payload,
      deleted_by: entry.deletedBy,
      deleted_by_name: entry.deletedByName,
      deleted_at: entry.deletedAt,
      restored_at: entry.restoredAt,
      restored_by: entry.restoredBy,
    });
  } catch {
    // Recovery archive storage file remains authoritative when migration 0010 is pending.
  }
}

export async function archiveRecordsBeforeDeleteServer(params: {
  actorUserId: string;
  entityType: BackupEntityType;
  ids?: string[] | undefined;
  date?: string | undefined;
  customRecords?: Record<string, unknown> | undefined;
  label?: string | undefined;
  client?: SupabaseClient<Database> | undefined;
}): Promise<{ archivedCount: number; archiveId: string | null }> {
  const actor = await assertBackupAdmin(params.actorUserId, params.client);
  const db = resolveServerSupabaseClient(params.client);
  const loc = await resolveBackupStorageLocation(params.client);
  const ids = (params.ids ?? []).filter((id) => typeof id === "string" && id.trim().length > 0);
  const now = new Date().toISOString();

  if (params.entityType === "project" && ids.length > 0) {
    const [{ data: projects }, { data: members }] = await Promise.all([
      db.from("projects").select("*").in("id", ids),
      db.from("project_members").select("*").in("project_id", ids),
    ]);
    if (!projects || projects.length === 0) return { archivedCount: 0, archiveId: null };
    const archiveId = crypto.randomUUID();
    const first = projects[0]!;
    await appendArchiveEntry(
      loc,
      {
        id: archiveId,
        entityType: "project",
        entityId: ids.join(","),
        label:
          projects.length === 1
            ? `Project: ${String(first.name ?? first.id)}`
            : `${projects.length} projects`,
        deletedAt: now,
        deletedBy: actor.userId,
        deletedByName: actor.displayName,
        restoredAt: null,
        restoredBy: null,
        recordCount: projects.length,
        payload: { projects, project_members: members ?? [] },
      },
      params.client,
    );
    return { archivedCount: projects.length, archiveId };
  }

  if (params.entityType === "sheet" && ids.length > 0) {
    const { data: sheets } = await db.from("sheets").select("*").in("id", ids);
    if (!sheets || sheets.length === 0) return { archivedCount: 0, archiveId: null };
    const archiveId = crypto.randomUUID();
    const first = sheets[0]!;
    await appendArchiveEntry(
      loc,
      {
        id: archiveId,
        entityType: "sheet",
        entityId: ids.join(","),
        label:
          sheets.length === 1
            ? `Sheet: ${String(first.name ?? first.id)}`
            : `${sheets.length} sheets`,
        deletedAt: now,
        deletedBy: actor.userId,
        deletedByName: actor.displayName,
        restoredAt: null,
        restoredBy: null,
        recordCount: sheets.length,
        payload: { sheets },
      },
      params.client,
    );
    return { archivedCount: sheets.length, archiveId };
  }

  if (params.entityType === "qd_message" && ids.length > 0) {
    const [{ data: messages }, { data: reactions }] = await Promise.all([
      db.from("qd_messages").select("*").in("id", ids),
      db.from("qd_reactions").select("*").in("message_id", ids),
    ]);
    if (!messages || messages.length === 0) return { archivedCount: 0, archiveId: null };
    const archiveId = crypto.randomUUID();
    const first = messages[0]!;
    const preview =
      String(first.body ?? "")
        .trim()
        .slice(0, 60) || String(first.attachment_name ?? "Attachment");
    await appendArchiveEntry(
      loc,
      {
        id: archiveId,
        entityType: "qd_message",
        entityId: ids.join(","),
        label:
          messages.length === 1
            ? `Chat message (${first.author_username}): ${preview}`
            : `${messages.length} Query Chat messages`,
        deletedAt: now,
        deletedBy: actor.userId,
        deletedByName: actor.displayName,
        restoredAt: null,
        restoredBy: null,
        recordCount: messages.length,
        payload: { qd_messages: messages, qd_reactions: reactions ?? [] },
      },
      params.client,
    );
    return { archivedCount: messages.length, archiveId };
  }

  if (params.entityType === "screenshot_logs" && params.date) {
    const { data: logs } = await db
      .from("qd_screenshot_logs")
      .select("*")
      .eq("upload_date", params.date);
    if (!logs || logs.length === 0) return { archivedCount: 0, archiveId: null };
    const archiveId = crypto.randomUUID();
    await appendArchiveEntry(
      loc,
      {
        id: archiveId,
        entityType: "screenshot_logs",
        entityId: params.date,
        label: `Screenshot records (${params.date}, ${logs.length} items)`,
        deletedAt: now,
        deletedBy: actor.userId,
        deletedByName: actor.displayName,
        restoredAt: null,
        restoredBy: null,
        recordCount: logs.length,
        payload: { qd_screenshot_logs: logs },
      },
      params.client,
    );
    return { archivedCount: logs.length, archiveId };
  }

  if (params.entityType === "user_profile" && ids.length > 0) {
    const targetUserId = ids[0]!;
    const [{ data: profiles }, { data: roles }, { data: memberships }] = await Promise.all([
      db.from("profiles").select("*").eq("id", targetUserId),
      db.from("user_roles").select("*").eq("user_id", targetUserId),
      db.from("project_members").select("*").eq("user_id", targetUserId),
    ]);
    if (!profiles || profiles.length === 0) return { archivedCount: 0, archiveId: null };
    const prof = profiles[0]!;
    const archiveId = crypto.randomUUID();
    await appendArchiveEntry(
      loc,
      {
        id: archiveId,
        entityType: "user_profile",
        entityId: targetUserId,
        label: `User: ${String(prof.full_name || prof.username)} (@${String(prof.username)})`,
        deletedAt: now,
        deletedBy: actor.userId,
        deletedByName: actor.displayName,
        restoredAt: null,
        restoredBy: null,
        recordCount: 1,
        payload: {
          profiles,
          user_roles: roles ?? [],
          project_members: memberships ?? [],
        },
      },
      params.client,
    );
    return { archivedCount: 1, archiveId };
  }

  if (params.entityType === "training_material" && params.customRecords) {
    const archiveId = crypto.randomUUID();
    const recordId =
      typeof params.customRecords["id"] === "string" ? params.customRecords["id"] : archiveId;
    await appendArchiveEntry(
      loc,
      {
        id: archiveId,
        entityType: "training_material",
        entityId: recordId,
        label:
          params.label ||
          `Training: ${String(params.customRecords["title"] ?? params.customRecords["file_name"] ?? recordId)}`,
        deletedAt: now,
        deletedBy: actor.userId,
        deletedByName: actor.displayName,
        restoredAt: null,
        restoredBy: null,
        recordCount: 1,
        payload: { training_materials: [params.customRecords] },
      },
      params.client,
    );
    return { archivedCount: 1, archiveId };
  }

  return { archivedCount: 0, archiveId: null };
}

async function restoreTableRowsNonDestructive(
  table: BackupTableName,
  rows: Record<string, unknown>[],
  conflictKey: string,
  client?: SupabaseClient<Database>,
): Promise<number> {
  if (rows.length === 0) return 0;
  const db = resolveServerSupabaseClient(client);
  let restored = 0;
  for (let i = 0; i < rows.length; i += 100) {
    const batch = rows.slice(i, i + 100);
    const { data, error } = await db
      .from(table)
      .upsert(batch as never[], { onConflict: conflictKey, ignoreDuplicates: true })
      .select("*");
    if (error) {
      if (isOptionalTableMissingError(error)) continue;
      throw new Error(`Could not restore ${table}: ${error.message}`);
    }
    restored += (data ?? batch).length;
  }
  return restored;
}

export async function restoreArchivedItemServer(
  actorUserId: string,
  archiveId: string,
  client?: SupabaseClient<Database>,
): Promise<{ restoredCount: number; message: string }> {
  const actor = await assertBackupAdmin(actorUserId, client);
  const loc = await resolveBackupStorageLocation(client);
  const archive = await readArchiveIndex(loc, client);
  const entry = archive.find((a) => a.id === archiveId);
  if (!entry) {
    throw new Error("Archived item not found.");
  }

  let restoredCount = 0;
  let note = "";

  if (entry.entityType === "project") {
    const projects = Array.isArray(entry.payload["projects"])
      ? (entry.payload["projects"] as Record<string, unknown>[])
      : [];
    const members = Array.isArray(entry.payload["project_members"])
      ? (entry.payload["project_members"] as Record<string, unknown>[])
      : [];
    restoredCount += await restoreTableRowsNonDestructive("projects", projects, "id", client);
    restoredCount += await restoreTableRowsNonDestructive("project_members", members, "id", client);
  } else if (entry.entityType === "sheet") {
    const sheets = Array.isArray(entry.payload["sheets"])
      ? (entry.payload["sheets"] as Record<string, unknown>[])
      : [];
    restoredCount += await restoreTableRowsNonDestructive("sheets", sheets, "id", client);
  } else if (entry.entityType === "qd_message") {
    const messages = Array.isArray(entry.payload["qd_messages"])
      ? (entry.payload["qd_messages"] as Record<string, unknown>[])
      : [];
    const reactions = Array.isArray(entry.payload["qd_reactions"])
      ? (entry.payload["qd_reactions"] as Record<string, unknown>[])
      : [];
    restoredCount += await restoreTableRowsNonDestructive("qd_messages", messages, "id", client);
    restoredCount += await restoreTableRowsNonDestructive("qd_reactions", reactions, "id", client);
  } else if (entry.entityType === "screenshot_logs") {
    const logs = Array.isArray(entry.payload["qd_screenshot_logs"])
      ? (entry.payload["qd_screenshot_logs"] as Record<string, unknown>[])
      : [];
    restoredCount += await restoreTableRowsNonDestructive("qd_screenshot_logs", logs, "id", client);
  } else if (entry.entityType === "training_material") {
    const materials = Array.isArray(entry.payload["training_materials"])
      ? (entry.payload["training_materials"] as Record<string, unknown>[])
      : [];
    restoredCount += await restoreTableRowsNonDestructive(
      "training_materials",
      materials,
      "id",
      client,
    );
  } else if (entry.entityType === "user_profile") {
    if (!hasSupabaseAdminKey()) {
      throw new Error(
        "Restoring deleted user accounts requires SUPABASE_SERVICE_ROLE_KEY to be configured on the server.",
      );
    }
    const profiles = Array.isArray(entry.payload["profiles"])
      ? (entry.payload["profiles"] as Record<string, unknown>[])
      : [];
    const roles = Array.isArray(entry.payload["user_roles"])
      ? (entry.payload["user_roles"] as Record<string, unknown>[])
      : [];
    const members = Array.isArray(entry.payload["project_members"])
      ? (entry.payload["project_members"] as Record<string, unknown>[])
      : [];

    const prof = profiles[0];
    if (prof && typeof prof["username"] === "string") {
      const username = prof["username"];
      const { data: existing } = await supabaseAdmin
        .from("profiles")
        .select("id")
        .ilike("username", username)
        .maybeSingle();

      if (existing) {
        throw new Error(`An active user with username @${username} already exists.`);
      }

      const tempPassword = `Recover-${crypto.randomUUID().slice(0, 12)}!`;
      const email = usernameToLoginEmail(username);
      const { data: createdAuth, error: authErr } = await supabaseAdmin.auth.admin.createUser({
        email,
        password: tempPassword,
        email_confirm: true,
        user_metadata: { username },
      });
      if (authErr || !createdAuth.user) {
        throw new Error(authErr?.message || "Could not recreate user auth account.");
      }

      const newId = createdAuth.user.id;
      const sourceUserId =
        typeof prof["source_user_id"] === "string"
          ? prof["source_user_id"]
          : `USR-${newId.slice(0, 6).toUpperCase()}`;
      let { error: profInsertErr } = await supabaseAdmin.from("profiles").insert({
        id: newId,
        username,
        full_name: typeof prof["full_name"] === "string" ? prof["full_name"] : username,
        source_user_id: sourceUserId,
        is_active: prof["is_active"] !== false,
      });
      if (profInsertErr && isMissingColumnError(profInsertErr)) {
        ({ error: profInsertErr } = await supabaseAdmin.from("profiles").insert({
          id: newId,
          username,
          source_user_id: sourceUserId,
        }));
      }
      if (profInsertErr) {
        await supabaseAdmin.auth.admin.deleteUser(newId);
        throw new Error(profInsertErr.message || "Could not restore user profile.");
      }

      const primaryRole =
        typeof roles[0]?.["role"] === "string"
          ? (roles[0]["role"] as "admin" | "qc" | "user")
          : "user";
      await supabaseAdmin.from("user_roles").insert({ user_id: newId, role: primaryRole });
      if (members.length > 0) {
        const remapped = members
          .map((m) =>
            typeof m["project_id"] === "string"
              ? { project_id: m["project_id"], user_id: newId }
              : null,
          )
          .filter((v): v is { project_id: string; user_id: string } => v !== null);
        if (remapped.length > 0) {
          await supabaseAdmin.from("project_members").insert(remapped);
        }
      }
      restoredCount = 1;
      note = " Account recovered — set a new password in Edit user before signing in.";
    }
  }

  const now = new Date().toISOString();
  const nextArchive = archive.map((item) =>
    item.id === archiveId ? { ...item, restoredAt: now, restoredBy: actor.userId } : item,
  );
  await writeStorageJson(loc, ARCHIVE_INDEX_FILE, nextArchive, client);

  return {
    restoredCount,
    message: `Restored ${entry.label}.${note}`,
  };
}

export async function restoreWorkspaceBackupServer(
  actorUserId: string,
  backupId: string,
  client?: SupabaseClient<Database>,
): Promise<{ restoredRecords: number }> {
  await assertBackupAdmin(actorUserId, client);
  const db = resolveServerSupabaseClient(client);
  const loc = await resolveBackupStorageLocation(client);
  const backups = await readBackupIndex(loc, client);
  const target = backups.find((b) => b.id === backupId);
  if (!target) {
    throw new Error("Backup snapshot not found.");
  }

  const { data, error } = await db.storage.from(target.storageBucket).download(target.storagePath);
  if (error || !data) {
    throw new Error(error?.message || "Could not read backup snapshot.");
  }

  const parsed = JSON.parse(await readBlobText(data)) as WorkspaceBackupPayload;
  if (!parsed || typeof parsed !== "object" || !parsed.tables) {
    throw new Error("Invalid backup snapshot format.");
  }

  // Non-destructive recovery: only restore missing records; never overwrite or delete live rows.
  let restoredRecords = 0;
  restoredRecords += await restoreTableRowsNonDestructive(
    "projects",
    parsed.tables.projects ?? [],
    "id",
    client,
  );
  restoredRecords += await restoreTableRowsNonDestructive(
    "sheets",
    parsed.tables.sheets ?? [],
    "id",
    client,
  );
  restoredRecords += await restoreTableRowsNonDestructive(
    "monthly_summaries",
    parsed.tables.monthly_summaries ?? [],
    "id",
    client,
  );
  restoredRecords += await restoreTableRowsNonDestructive(
    "training_materials",
    parsed.tables.training_materials ?? [],
    "id",
    client,
  );
  restoredRecords += await restoreTableRowsNonDestructive(
    "qd_messages",
    parsed.tables.qd_messages ?? [],
    "id",
    client,
  );
  restoredRecords += await restoreTableRowsNonDestructive(
    "qd_screenshot_logs",
    parsed.tables.qd_screenshot_logs ?? [],
    "id",
    client,
  );
  restoredRecords += await restoreTableRowsNonDestructive(
    "qd_reactions",
    parsed.tables.qd_reactions ?? [],
    "id",
    client,
  );
  restoredRecords += await restoreTableRowsNonDestructive(
    "qd_verifications",
    parsed.tables.qd_verifications ?? [],
    "screenshot_id",
    client,
  );

  return { restoredRecords };
}
