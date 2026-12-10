import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  hasSupabaseAdminKey,
  resolveServerSupabaseClient,
} from "@/integrations/supabase/client.server";
import { selectUserProfile } from "@/lib/profile-query";
import {
  isTrainingAllowedExt,
  normalizeTrainingCategory,
  normalizeTrainingDescription,
  normalizeTrainingTitle,
  sanitizeTrainingFileName,
  TRAINING_FILE_CATALOG,
  TRAINING_STORAGE_BUCKET,
  MAX_TRAINING_FILE_BYTES,
  validateTrainingFileMeta,
  type TrainingAllowedExt,
  type TrainingFileKind,
  type TrainingMaterial,
} from "@/lib/training-rules";

type TrainingRow = Database["public"]["Tables"]["training_materials"]["Row"];

const MANIFEST_PATH = ".index/training-materials.json";

function isTableMissingError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205") return true;
  const msg = err.message ?? "";
  return /training_materials/i.test(msg) && /(does not exist|schema cache|not found)/i.test(msg);
}

function isObjectMissingError(
  err:
    { statusCode?: string | number | undefined; message?: string | undefined } | null | undefined,
): boolean {
  if (!err) return false;
  if (String(err.statusCode ?? "") === "404") return true;
  return /not found|does not exist|no such/i.test(err.message ?? "");
}

function mapRowToMaterial(row: TrainingRow): TrainingMaterial {
  const extCandidate = row.file_ext.toLowerCase();
  const fileExt: TrainingAllowedExt = isTrainingAllowedExt(extCandidate) ? extCandidate : "txt";
  const desc = TRAINING_FILE_CATALOG[fileExt];
  const validKinds: readonly TrainingFileKind[] = ["video", "audio", "pdf", "excel", "document"];
  const fileKind: TrainingFileKind = validKinds.includes(row.file_kind as TrainingFileKind)
    ? (row.file_kind as TrainingFileKind)
    : desc.kind;

  return {
    id: row.id,
    title: row.title,
    description: row.description ?? "",
    category: normalizeTrainingCategory(row.category),
    fileName: row.file_name,
    fileExt,
    fileKind,
    mimeType: row.mime_type || desc.defaultMime,
    fileSize: Number(row.file_size) || 0,
    storageBucket: row.storage_bucket || TRAINING_STORAGE_BUCKET,
    storagePath: row.storage_path,
    uploadedBy: row.uploaded_by ?? null,
    uploadedByName: row.uploaded_by_name ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function assertValidTrainingStoragePath(path: string): string {
  const clean = path.trim();
  if (
    !clean ||
    !clean.startsWith("materials/") ||
    clean.includes("..") ||
    clean.includes("\0") ||
    clean.length > 320
  ) {
    throw new Error("Invalid training file storage path.");
  }
  return clean;
}

function buildStoredFileName(
  rawName: unknown,
  ext: TrainingAllowedExt,
  fallbackName: string,
): string {
  const raw = typeof rawName === "string" ? rawName.trim() : "";
  if (!raw) return fallbackName;
  const cleanBase = raw.replace(/\.[^.]+$/, "");
  const sanitized = sanitizeTrainingFileName(`${cleanBase || "training-material"}.${ext}`, ext);
  const dot = sanitized.lastIndexOf(".");
  const stem = dot > 0 ? sanitized.slice(0, dot) : sanitized;
  return `${stem || "training-material"}.${ext}`;
}

async function getActorAccess(
  actorUserId: string,
  client?: SupabaseClient<Database>,
): Promise<{
  userId: string;
  role: string;
  displayName: string;
}> {
  if (!actorUserId) {
    throw new Error("Sign in to access Training materials.");
  }

  const db = resolveServerSupabaseClient(client);
  const [{ data: profile }, { data: roles, error: rolesError }] = await Promise.all([
    selectUserProfile(db, actorUserId),
    db.from("user_roles").select("role").eq("user_id", actorUserId),
  ]);

  if (rolesError || !roles || roles.length === 0) {
    throw new Error("Only active team members can access Training materials.");
  }

  if (profile && profile.is_active === false) {
    throw new Error("Your account is inactive. Contact your administrator.");
  }

  const isAdmin = roles.some((r) => r.role === "admin");
  const isQc = roles.some((r) => r.role === "qc");
  const role = isAdmin ? "admin" : isQc ? "qc" : String(roles[0]?.role ?? "user");
  const displayName =
    (profile?.full_name ?? "").trim() || (profile?.username ?? "").trim() || "Team Member";

  return { userId: actorUserId, role, displayName };
}

async function assertTeamMember(actorUserId: string, client?: SupabaseClient<Database>) {
  return getActorAccess(actorUserId, client);
}

async function assertAdmin(actorUserId: string, client?: SupabaseClient<Database>) {
  const actor = await getActorAccess(actorUserId, client);
  if (actor.role !== "admin") {
    throw new Error("Only administrators can manage training materials.");
  }
  return actor;
}

export async function ensureTrainingBucket(client?: SupabaseClient<Database>): Promise<void> {
  if (!hasSupabaseAdminKey()) {
    // Migration 0009 provisions the private 'training-files' bucket; Storage admin bucket APIs
    // require service_role so user-scoped callers rely on the provisioned bucket directly.
    return;
  }
  const db = resolveServerSupabaseClient(client);
  const { data, error } = await db.storage.getBucket(TRAINING_STORAGE_BUCKET);
  if (data && !error) return;

  const { error: createError } = await db.storage.createBucket(TRAINING_STORAGE_BUCKET, {
    public: false,
    fileSizeLimit: MAX_TRAINING_FILE_BYTES,
  });

  if (createError && !/already exists|duplicate/i.test(createError.message)) {
    throw new Error(`Training storage bucket unavailable: ${createError.message}`);
  }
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

export async function readManifestMaterials(
  client?: SupabaseClient<Database>,
): Promise<TrainingMaterial[]> {
  await ensureTrainingBucket(client);
  const db = resolveServerSupabaseClient(client);
  const { data, error } = await db.storage.from(TRAINING_STORAGE_BUCKET).download(MANIFEST_PATH);

  if (error || !data) {
    if (isObjectMissingError(error)) return [];
    throw new Error(error?.message || "Could not load training materials index.");
  }

  try {
    const raw = await readBlobText(data);
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      throw new Error("Training materials index has an invalid format.");
    }
    return (parsed as TrainingMaterial[]).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (err) {
    if (err instanceof Error && /invalid format/i.test(err.message)) throw err;
    throw new Error("Could not parse training materials index safely without risking data loss.");
  }
}

async function writeManifestMaterials(
  items: TrainingMaterial[],
  client?: SupabaseClient<Database>,
): Promise<void> {
  await ensureTrainingBucket(client);
  const db = resolveServerSupabaseClient(client);
  const payload = new Blob([JSON.stringify(items, null, 2)], {
    type: "application/json",
  });
  const { error } = await db.storage.from(TRAINING_STORAGE_BUCKET).upload(MANIFEST_PATH, payload, {
    contentType: "application/json",
    upsert: true,
  });

  if (error) {
    throw new Error(`Could not save training materials index: ${error.message}`);
  }
}

export async function listTrainingMaterialsServer(
  actorUserId: string,
  client?: SupabaseClient<Database>,
): Promise<TrainingMaterial[]> {
  await assertTeamMember(actorUserId, client);
  const db = resolveServerSupabaseClient(client);

  const { data, error } = await db
    .from("training_materials")
    .select("*")
    .order("created_at", { ascending: false });

  if (!error) {
    return (data ?? []).map(mapRowToMaterial);
  }

  if (isTableMissingError(error)) {
    return readManifestMaterials(client);
  }

  throw new Error(error.message || "Could not load training materials.");
}

export async function prepareTrainingUploadServer(
  actorUserId: string,
  input: { fileName: string; fileSize: number; mimeType?: string },
  client?: SupabaseClient<Database>,
): Promise<{
  storageBucket: string;
  storagePath: string;
  signedUrl: string;
  token: string;
  fileName: string;
  fileExt: TrainingAllowedExt;
  fileKind: TrainingFileKind;
  mimeType: string;
  fileSize: number;
}> {
  await assertAdmin(actorUserId, client);

  const valid = validateTrainingFileMeta(input);
  if (!valid.ok) {
    throw new Error(valid.error);
  }

  await ensureTrainingBucket(client);
  const db = resolveServerSupabaseClient(client);

  const storagePath = `materials/${crypto.randomUUID()}-${valid.fileName}`;
  const { data, error } = await db.storage
    .from(TRAINING_STORAGE_BUCKET)
    .createSignedUploadUrl(storagePath);

  if (error || !data?.signedUrl) {
    throw new Error(error?.message || "Could not prepare upload session.");
  }

  return {
    storageBucket: TRAINING_STORAGE_BUCKET,
    storagePath,
    signedUrl: data.signedUrl,
    token: data.token,
    fileName: valid.fileName,
    fileExt: valid.fileExt,
    fileKind: valid.fileKind,
    mimeType: valid.mimeType,
    fileSize: valid.fileSize,
  };
}

async function removeStorageFileQuietly(
  bucket: string,
  path: string,
  client?: SupabaseClient<Database>,
): Promise<void> {
  if (!path) return;
  try {
    const db = resolveServerSupabaseClient(client);
    await db.storage.from(bucket || TRAINING_STORAGE_BUCKET).remove([path]);
  } catch {
    // Cleanup failure should not break primary operation
  }
}

export async function createTrainingMaterialServer(
  actorUserId: string,
  input: {
    title?: string;
    description?: string;
    category?: string;
    fileName: string;
    fileSize: number;
    mimeType?: string;
    storagePath: string;
  },
  client?: SupabaseClient<Database>,
): Promise<TrainingMaterial> {
  const actor = await assertAdmin(actorUserId, client);
  const db = resolveServerSupabaseClient(client);
  const storagePath = assertValidTrainingStoragePath(input.storagePath);
  const valid = validateTrainingFileMeta({
    fileName: input.fileName,
    fileSize: input.fileSize,
    ...(input.mimeType !== undefined ? { mimeType: input.mimeType } : {}),
  });

  if (!valid.ok) {
    await removeStorageFileQuietly(TRAINING_STORAGE_BUCKET, storagePath, client);
    throw new Error(valid.error);
  }

  const title = normalizeTrainingTitle(input.title, valid.fileName);
  const category = normalizeTrainingCategory(input.category);
  const description = normalizeTrainingDescription(input.description);

  const { data, error } = await db
    .from("training_materials")
    .insert({
      title,
      description,
      category,
      file_name: valid.fileName,
      file_ext: valid.fileExt,
      file_kind: valid.fileKind,
      mime_type: valid.mimeType,
      file_size: valid.fileSize,
      storage_bucket: TRAINING_STORAGE_BUCKET,
      storage_path: storagePath,
      uploaded_by: actor.userId,
      uploaded_by_name: actor.displayName,
    })
    .select("*")
    .single();

  if (!error && data) {
    return mapRowToMaterial(data);
  }

  if (isTableMissingError(error)) {
    const now = new Date().toISOString();
    const record: TrainingMaterial = {
      id: crypto.randomUUID(),
      title,
      description,
      category,
      fileName: valid.fileName,
      fileExt: valid.fileExt,
      fileKind: valid.fileKind,
      mimeType: valid.mimeType,
      fileSize: valid.fileSize,
      storageBucket: TRAINING_STORAGE_BUCKET,
      storagePath,
      uploadedBy: actor.userId,
      uploadedByName: actor.displayName,
      createdAt: now,
      updatedAt: now,
    };
    const current = await readManifestMaterials(client);
    await writeManifestMaterials([record, ...current], client);
    return record;
  }

  await removeStorageFileQuietly(TRAINING_STORAGE_BUCKET, storagePath, client);
  throw new Error(error?.message || "Could not save training material.");
}

export async function updateTrainingMaterialServer(
  actorUserId: string,
  input: {
    id: string;
    title: string;
    description?: string;
    category?: string;
    fileName?: string;
  },
  client?: SupabaseClient<Database>,
): Promise<TrainingMaterial> {
  await assertAdmin(actorUserId, client);
  const db = resolveServerSupabaseClient(client);

  const id = input.id.trim();
  if (!id) throw new Error("Training material ID is required.");

  const title = normalizeTrainingTitle(input.title);
  const category = normalizeTrainingCategory(input.category);
  const description = normalizeTrainingDescription(input.description);

  const { data: existing, error: fetchError } = await db
    .from("training_materials")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!fetchError) {
    if (!existing) {
      throw new Error("Training material not found.");
    }
    const ext = isTrainingAllowedExt(existing.file_ext) ? existing.file_ext : "txt";
    const nextFileName = buildStoredFileName(input.fileName, ext, existing.file_name);

    const { data: updated, error: updateError } = await db
      .from("training_materials")
      .update({
        title,
        description,
        category,
        file_name: nextFileName,
      })
      .eq("id", id)
      .select("*")
      .single();

    if (updateError || !updated) {
      throw new Error(updateError?.message || "Could not update training material.");
    }
    return mapRowToMaterial(updated);
  }

  if (isTableMissingError(fetchError)) {
    const items = await readManifestMaterials(client);
    const idx = items.findIndex((item) => item.id === id);
    if (idx < 0) throw new Error("Training material not found.");
    const current = items[idx]!;
    const updatedItem: TrainingMaterial = {
      ...current,
      title,
      description,
      category,
      fileName: buildStoredFileName(input.fileName, current.fileExt, current.fileName),
      updatedAt: new Date().toISOString(),
    };
    items[idx] = updatedItem;
    await writeManifestMaterials(items, client);
    return updatedItem;
  }

  throw new Error(fetchError.message || "Could not update training material.");
}

export async function replaceTrainingMaterialServer(
  actorUserId: string,
  input: {
    id: string;
    title?: string;
    description?: string;
    category?: string;
    fileName: string;
    fileSize: number;
    mimeType?: string;
    storagePath: string;
  },
  client?: SupabaseClient<Database>,
): Promise<TrainingMaterial> {
  const actor = await assertAdmin(actorUserId, client);
  const db = resolveServerSupabaseClient(client);
  const id = input.id.trim();
  if (!id) throw new Error("Training material ID is required.");

  const newStoragePath = assertValidTrainingStoragePath(input.storagePath);
  const valid = validateTrainingFileMeta({
    fileName: input.fileName,
    fileSize: input.fileSize,
    ...(input.mimeType !== undefined ? { mimeType: input.mimeType } : {}),
  });

  if (!valid.ok) {
    await removeStorageFileQuietly(TRAINING_STORAGE_BUCKET, newStoragePath, client);
    throw new Error(valid.error);
  }

  const { data: existing, error: fetchError } = await db
    .from("training_materials")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!fetchError) {
    if (!existing) {
      await removeStorageFileQuietly(TRAINING_STORAGE_BUCKET, newStoragePath, client);
      throw new Error("Training material not found.");
    }

    const oldBucket = existing.storage_bucket || TRAINING_STORAGE_BUCKET;
    const oldPath = existing.storage_path;
    try {
      const { archiveRecordsBeforeDeleteServer } = await import("@/lib/backup.server");
      await archiveRecordsBeforeDeleteServer({
        actorUserId: actor.userId,
        entityType: "training_material",
        customRecords: existing as unknown as Record<string, unknown>,
        label: `Replaced training: ${existing.title}`,
        client,
      });
    } catch {
      // Best-effort archive snapshot before replacement.
    }
    const nextTitle =
      input.title !== undefined
        ? normalizeTrainingTitle(input.title, valid.fileName)
        : existing.title;
    const nextCategory =
      input.category !== undefined ? normalizeTrainingCategory(input.category) : existing.category;
    const nextDescription =
      input.description !== undefined
        ? normalizeTrainingDescription(input.description)
        : existing.description;

    const { data: updated, error: updateError } = await db
      .from("training_materials")
      .update({
        title: nextTitle,
        description: nextDescription,
        category: nextCategory,
        file_name: valid.fileName,
        file_ext: valid.fileExt,
        file_kind: valid.fileKind,
        mime_type: valid.mimeType,
        file_size: valid.fileSize,
        storage_bucket: TRAINING_STORAGE_BUCKET,
        storage_path: newStoragePath,
        uploaded_by: actor.userId,
        uploaded_by_name: actor.displayName,
      })
      .eq("id", id)
      .select("*")
      .single();

    if (updateError || !updated) {
      await removeStorageFileQuietly(TRAINING_STORAGE_BUCKET, newStoragePath, client);
      throw new Error(updateError?.message || "Could not replace training material.");
    }

    if (oldPath && oldPath !== newStoragePath) {
      await removeStorageFileQuietly(oldBucket, oldPath, client);
    }

    return mapRowToMaterial(updated);
  }

  if (isTableMissingError(fetchError)) {
    const items = await readManifestMaterials(client);
    const idx = items.findIndex((item) => item.id === id);
    if (idx < 0) {
      await removeStorageFileQuietly(TRAINING_STORAGE_BUCKET, newStoragePath, client);
      throw new Error("Training material not found.");
    }
    const existingItem = items[idx]!;
    const oldBucket = existingItem.storageBucket;
    const oldPath = existingItem.storagePath;
    const updatedItem: TrainingMaterial = {
      ...existingItem,
      title:
        input.title !== undefined
          ? normalizeTrainingTitle(input.title, valid.fileName)
          : existingItem.title,
      category:
        input.category !== undefined
          ? normalizeTrainingCategory(input.category)
          : existingItem.category,
      description:
        input.description !== undefined
          ? normalizeTrainingDescription(input.description)
          : existingItem.description,
      fileName: valid.fileName,
      fileExt: valid.fileExt,
      fileKind: valid.fileKind,
      mimeType: valid.mimeType,
      fileSize: valid.fileSize,
      storageBucket: TRAINING_STORAGE_BUCKET,
      storagePath: newStoragePath,
      uploadedBy: actor.userId,
      uploadedByName: actor.displayName,
      updatedAt: new Date().toISOString(),
    };
    items[idx] = updatedItem;
    await writeManifestMaterials(items, client);

    if (oldPath && oldPath !== newStoragePath) {
      await removeStorageFileQuietly(oldBucket, oldPath, client);
    }
    return updatedItem;
  }

  await removeStorageFileQuietly(TRAINING_STORAGE_BUCKET, newStoragePath, client);
  throw new Error(fetchError.message || "Could not replace training material.");
}

export async function deleteTrainingMaterialServer(
  actorUserId: string,
  id: string,
  client?: SupabaseClient<Database>,
): Promise<{ id: string }> {
  await assertAdmin(actorUserId, client);
  const db = resolveServerSupabaseClient(client);
  const targetId = id.trim();
  if (!targetId) throw new Error("Training material ID is required.");

  const { data: existing, error: fetchError } = await db
    .from("training_materials")
    .select("*")
    .eq("id", targetId)
    .maybeSingle();

  if (!fetchError) {
    if (!existing) throw new Error("Training material not found.");
    try {
      const { archiveRecordsBeforeDeleteServer } = await import("@/lib/backup.server");
      await archiveRecordsBeforeDeleteServer({
        actorUserId,
        entityType: "training_material",
        customRecords: existing as unknown as Record<string, unknown>,
        label: `Training: ${existing.title}`,
        client,
      });
    } catch {
      // Best-effort archive snapshot before deletion.
    }

    const { error: deleteError } = await db.from("training_materials").delete().eq("id", targetId);

    if (deleteError) {
      throw new Error(deleteError.message || "Could not delete training material.");
    }

    await removeStorageFileQuietly(
      existing.storage_bucket || TRAINING_STORAGE_BUCKET,
      existing.storage_path,
      client,
    );
    return { id: targetId };
  }

  if (isTableMissingError(fetchError)) {
    const items = await readManifestMaterials(client);
    const target = items.find((item) => item.id === targetId);
    if (!target) throw new Error("Training material not found.");
    try {
      const { archiveRecordsBeforeDeleteServer } = await import("@/lib/backup.server");
      await archiveRecordsBeforeDeleteServer({
        actorUserId,
        entityType: "training_material",
        customRecords: {
          id: target.id,
          title: target.title,
          description: target.description,
          category: target.category,
          file_name: target.fileName,
          file_ext: target.fileExt,
          file_kind: target.fileKind,
          mime_type: target.mimeType,
          file_size: target.fileSize,
          storage_bucket: target.storageBucket,
          storage_path: target.storagePath,
          uploaded_by: target.uploadedBy,
          uploaded_by_name: target.uploadedByName,
          created_at: target.createdAt,
          updated_at: target.updatedAt,
        },
        label: `Training: ${target.title}`,
        client,
      });
    } catch {
      // Best-effort archive snapshot before deletion.
    }
    const next = items.filter((item) => item.id !== targetId);
    await writeManifestMaterials(next, client);
    await removeStorageFileQuietly(target.storageBucket, target.storagePath, client);
    return { id: targetId };
  }

  throw new Error(fetchError.message || "Could not delete training material.");
}

export async function getTrainingAccessUrlServer(
  actorUserId: string,
  input: { id: string; download?: boolean },
  client?: SupabaseClient<Database>,
): Promise<{ url: string; material: TrainingMaterial }> {
  await assertTeamMember(actorUserId, client);
  const db = resolveServerSupabaseClient(client);
  const id = input.id.trim();
  if (!id) throw new Error("Training material ID is required.");

  let material: TrainingMaterial | null = null;
  const { data, error } = await db
    .from("training_materials")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!error) {
    material = data ? mapRowToMaterial(data) : null;
  } else if (isTableMissingError(error)) {
    const items = await readManifestMaterials(client);
    material = items.find((item) => item.id === id) ?? null;
  } else {
    throw new Error(error.message || "Could not load training material.");
  }

  if (!material) {
    throw new Error("Training material not found.");
  }

  const bucket = material.storageBucket || TRAINING_STORAGE_BUCKET;
  const { data: signed, error: signError } = await db.storage
    .from(bucket)
    .createSignedUrl(
      material.storagePath,
      3600,
      input.download ? { download: material.fileName } : undefined,
    );

  if (signError || !signed?.signedUrl) {
    throw new Error(signError?.message || "Could not open the requested training file.");
  }

  return { url: signed.signedUrl, material };
}
