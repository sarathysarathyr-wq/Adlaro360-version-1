import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isValidBackupEntityType, validateSafeId } from "@/lib/backup-rules";

export const getDataProtectionOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getDataProtectionOverviewServer } = await import("@/lib/backup.server");
    return getDataProtectionOverviewServer(context.userId, {
      ensureAutoBackup: true,
      client: context.supabase,
    });
  });

export const createWorkspaceBackup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { createWorkspaceBackupServer, getDataProtectionOverviewServer } =
      await import("@/lib/backup.server");
    const created = await createWorkspaceBackupServer(context.userId, "manual", context.supabase);
    const overview = await getDataProtectionOverviewServer(context.userId, {
      ensureAutoBackup: false,
      client: context.supabase,
    });
    return { created, overview };
  });

export const downloadWorkspaceBackup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const raw = (input ?? {}) as { backupId?: unknown };
    return { backupId: validateSafeId(raw.backupId ?? "live", "backup ID") };
  })
  .handler(async ({ data, context }) => {
    const { downloadWorkspaceBackupServer } = await import("@/lib/backup.server");
    return downloadWorkspaceBackupServer(context.userId, data.backupId, context.supabase);
  });

export const archiveDeletedRecords = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const raw = (input ?? {}) as {
      entityType?: unknown;
      ids?: unknown;
      date?: unknown;
    };
    if (!isValidBackupEntityType(raw.entityType)) {
      throw new Error("Invalid archive entity type.");
    }
    const ids = Array.isArray(raw.ids)
      ? raw.ids
          .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
          .slice(0, 500)
      : undefined;
    const date =
      typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : undefined;
    return {
      entityType: raw.entityType,
      ...(ids ? { ids } : {}),
      ...(date ? { date } : {}),
    };
  })
  .handler(async ({ data, context }) => {
    const { archiveRecordsBeforeDeleteServer } = await import("@/lib/backup.server");
    return archiveRecordsBeforeDeleteServer({
      actorUserId: context.userId,
      entityType: data.entityType,
      ...(data.ids ? { ids: data.ids } : {}),
      ...(data.date ? { date: data.date } : {}),
      client: context.supabase,
    });
  });

export const restoreArchivedItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const raw = (input ?? {}) as { archiveId?: unknown };
    return { archiveId: validateSafeId(raw.archiveId, "archive ID") };
  })
  .handler(async ({ data, context }) => {
    const { restoreArchivedItemServer } = await import("@/lib/backup.server");
    return restoreArchivedItemServer(context.userId, data.archiveId, context.supabase);
  });

export const restoreWorkspaceBackup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const raw = (input ?? {}) as { backupId?: unknown };
    return { backupId: validateSafeId(raw.backupId, "backup ID") };
  })
  .handler(async ({ data, context }) => {
    const { restoreWorkspaceBackupServer } = await import("@/lib/backup.server");
    return restoreWorkspaceBackupServer(context.userId, data.backupId, context.supabase);
  });
