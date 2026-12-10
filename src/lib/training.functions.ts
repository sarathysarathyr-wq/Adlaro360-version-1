import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const listTrainingMaterials = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { listTrainingMaterialsServer } = await import("@/lib/training.server");
    return listTrainingMaterialsServer(context.userId, context.supabase);
  });

export const prepareTrainingUpload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const raw = (input ?? {}) as {
      fileName?: unknown;
      fileSize?: unknown;
      mimeType?: unknown;
    };
    return {
      fileName: typeof raw.fileName === "string" ? raw.fileName : "",
      fileSize: typeof raw.fileSize === "number" ? raw.fileSize : 0,
      mimeType: typeof raw.mimeType === "string" ? raw.mimeType : "",
    };
  })
  .handler(async ({ data, context }) => {
    const { prepareTrainingUploadServer } = await import("@/lib/training.server");
    return prepareTrainingUploadServer(context.userId, data, context.supabase);
  });

export const createTrainingMaterial = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const raw = (input ?? {}) as {
      title?: unknown;
      description?: unknown;
      category?: unknown;
      fileName?: unknown;
      fileSize?: unknown;
      mimeType?: unknown;
      storagePath?: unknown;
    };
    return {
      title: typeof raw.title === "string" ? raw.title : "",
      description: typeof raw.description === "string" ? raw.description : "",
      category: typeof raw.category === "string" ? raw.category : "General",
      fileName: typeof raw.fileName === "string" ? raw.fileName : "",
      fileSize: typeof raw.fileSize === "number" ? raw.fileSize : 0,
      mimeType: typeof raw.mimeType === "string" ? raw.mimeType : "",
      storagePath: typeof raw.storagePath === "string" ? raw.storagePath : "",
    };
  })
  .handler(async ({ data, context }) => {
    const { createTrainingMaterialServer } = await import("@/lib/training.server");
    return createTrainingMaterialServer(context.userId, data, context.supabase);
  });

export const updateTrainingMaterial = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const raw = (input ?? {}) as {
      id?: unknown;
      title?: unknown;
      description?: unknown;
      category?: unknown;
      fileName?: unknown;
    };
    return {
      id: typeof raw.id === "string" ? raw.id : "",
      title: typeof raw.title === "string" ? raw.title : "",
      description: typeof raw.description === "string" ? raw.description : "",
      category: typeof raw.category === "string" ? raw.category : "General",
      ...(typeof raw.fileName === "string" ? { fileName: raw.fileName } : {}),
    };
  })
  .handler(async ({ data, context }) => {
    const { updateTrainingMaterialServer } = await import("@/lib/training.server");
    return updateTrainingMaterialServer(context.userId, data, context.supabase);
  });

export const replaceTrainingMaterial = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const raw = (input ?? {}) as {
      id?: unknown;
      title?: unknown;
      description?: unknown;
      category?: unknown;
      fileName?: unknown;
      fileSize?: unknown;
      mimeType?: unknown;
      storagePath?: unknown;
    };
    return {
      id: typeof raw.id === "string" ? raw.id : "",
      ...(typeof raw.title === "string" ? { title: raw.title } : {}),
      ...(typeof raw.description === "string" ? { description: raw.description } : {}),
      ...(typeof raw.category === "string" ? { category: raw.category } : {}),
      fileName: typeof raw.fileName === "string" ? raw.fileName : "",
      fileSize: typeof raw.fileSize === "number" ? raw.fileSize : 0,
      mimeType: typeof raw.mimeType === "string" ? raw.mimeType : "",
      storagePath: typeof raw.storagePath === "string" ? raw.storagePath : "",
    };
  })
  .handler(async ({ data, context }) => {
    const { replaceTrainingMaterialServer } = await import("@/lib/training.server");
    return replaceTrainingMaterialServer(context.userId, data, context.supabase);
  });

export const deleteTrainingMaterial = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const raw = (input ?? {}) as { id?: unknown };
    return { id: typeof raw.id === "string" ? raw.id : "" };
  })
  .handler(async ({ data, context }) => {
    const { deleteTrainingMaterialServer } = await import("@/lib/training.server");
    return deleteTrainingMaterialServer(context.userId, data.id, context.supabase);
  });

export const getTrainingAccessUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const raw = (input ?? {}) as { id?: unknown; download?: unknown };
    return {
      id: typeof raw.id === "string" ? raw.id : "",
      download: raw.download === true,
    };
  })
  .handler(async ({ data, context }) => {
    const { getTrainingAccessUrlServer } = await import("@/lib/training.server");
    return getTrainingAccessUrlServer(context.userId, data, context.supabase);
  });
