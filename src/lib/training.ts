import { useEffect } from "react";
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  createTrainingMaterial,
  deleteTrainingMaterial,
  getTrainingAccessUrl,
  listTrainingMaterials,
  prepareTrainingUpload,
  replaceTrainingMaterial,
  updateTrainingMaterial,
} from "@/lib/training.functions";
import { validateTrainingFileMeta, type TrainingMaterial } from "@/lib/training-rules";

const TRAINING_UPDATED_EVENT = "matchqa:training-updated";
const TRAINING_CHANNEL_NAME = "matchqa-training";

export interface TrainingUploadProgress {
  loaded: number;
  total: number;
  percent: number;
}

export function notifyTrainingUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(TRAINING_UPDATED_EVENT));
  }
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const bc = new BroadcastChannel(TRAINING_CHANNEL_NAME);
      bc.postMessage({ type: "updated" });
      bc.close();
    } catch {
      // Ignore BroadcastChannel errors in restricted contexts
    }
  }
}

export const trainingMaterialsQuery = () =>
  queryOptions({
    queryKey: ["training-materials"],
    staleTime: 0,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<TrainingMaterial[]> => {
      return listTrainingMaterials();
    },
  });

export function useLiveTrainingMaterials() {
  const queryClient = useQueryClient();

  useEffect(() => {
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: ["training-materials"] });
    };

    const channel = supabase
      .channel(`training-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "training_materials" },
        refresh,
      )
      .subscribe();

    if (typeof window !== "undefined") {
      window.addEventListener(TRAINING_UPDATED_EVENT, refresh);
    }

    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        bc = new BroadcastChannel(TRAINING_CHANNEL_NAME);
        bc.addEventListener("message", refresh);
      } catch {
        bc = null;
      }
    }

    return () => {
      void supabase.removeChannel(channel);
      if (typeof window !== "undefined") {
        window.removeEventListener(TRAINING_UPDATED_EVENT, refresh);
      }
      if (bc) {
        bc.removeEventListener("message", refresh);
        bc.close();
      }
    };
  }, [queryClient]);
}

function uploadViaSignedXhr(
  signedUrl: string,
  file: File,
  onProgress?: (progress: TrainingUploadProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof XMLHttpRequest === "undefined") {
      reject(new Error("Browser file upload is unavailable."));
      return;
    }

    const xhr = new XMLHttpRequest();
    let settled = false;

    const cleanupAbort = () => {
      signal?.removeEventListener("abort", handleAbort);
    };

    const handleAbort = () => {
      if (!settled) {
        settled = true;
        xhr.abort();
        reject(new Error("Upload cancelled."));
      }
    };

    if (signal) {
      if (signal.aborted) {
        reject(new Error("Upload cancelled."));
        return;
      }
      signal.addEventListener("abort", handleAbort, { once: true });
    }

    xhr.open("PUT", signedUrl);
    xhr.setRequestHeader("x-upsert", "false");

    xhr.upload.onprogress = (event) => {
      if (!onProgress) return;
      const total = event.lengthComputable && event.total > 0 ? event.total : file.size;
      const loaded = Math.min(event.loaded, total);
      const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
      onProgress({ loaded, total, percent });
    };

    xhr.onload = () => {
      if (settled) return;
      settled = true;
      cleanupAbort();
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.({ loaded: file.size, total: file.size, percent: 100 });
        resolve();
        return;
      }
      let message = `Upload failed (${xhr.status}).`;
      try {
        const parsed = JSON.parse(xhr.responseText) as { message?: string; error?: string };
        if (parsed.message || parsed.error) {
          message = parsed.message || parsed.error || message;
        }
      } catch {
        // Keep status-based message
      }
      reject(new Error(message));
    };

    xhr.onerror = () => {
      if (settled) return;
      settled = true;
      cleanupAbort();
      reject(new Error("Network error while uploading file to storage."));
    };

    xhr.onabort = () => {
      if (settled) return;
      settled = true;
      cleanupAbort();
      reject(new Error("Upload cancelled."));
    };

    const formData = new FormData();
    formData.append("cacheControl", "3600");
    formData.append("", file);
    xhr.send(formData);
  });
}

async function uploadPreparedFile(
  file: File,
  onProgress?: (progress: TrainingUploadProgress) => void,
  signal?: AbortSignal,
) {
  const valid = validateTrainingFileMeta({
    fileName: file.name,
    fileSize: file.size,
    mimeType: file.type,
  });
  if (!valid.ok) {
    throw new Error(valid.error);
  }

  onProgress?.({ loaded: 0, total: file.size, percent: 2 });

  const prepared = await prepareTrainingUpload({
    data: {
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type,
    },
  });

  if (signal?.aborted) {
    throw new Error("Upload cancelled.");
  }

  if (prepared.signedUrl.startsWith("/__mock-supabase/")) {
    onProgress?.({
      loaded: Math.round(file.size * 0.5),
      total: file.size,
      percent: 50,
    });
    const { error } = await supabase.storage
      .from(prepared.storageBucket)
      .uploadToSignedUrl(prepared.storagePath, prepared.token, file, {
        contentType: prepared.mimeType,
      });
    if (error) {
      throw new Error(error.message || "Could not upload training file.");
    }
    onProgress?.({ loaded: file.size, total: file.size, percent: 100 });
  } else {
    await uploadViaSignedXhr(prepared.signedUrl, file, onProgress, signal);
  }

  return prepared;
}

export async function uploadNewTrainingMaterial(input: {
  file: File;
  title: string;
  category: string;
  description: string;
  onProgress?: (progress: TrainingUploadProgress) => void;
  signal?: AbortSignal;
}): Promise<TrainingMaterial> {
  const prepared = await uploadPreparedFile(input.file, input.onProgress, input.signal);

  const created = await createTrainingMaterial({
    data: {
      title: input.title,
      description: input.description,
      category: input.category,
      fileName: prepared.fileName,
      fileSize: prepared.fileSize,
      mimeType: prepared.mimeType,
      storagePath: prepared.storagePath,
    },
  });

  notifyTrainingUpdated();
  return created;
}

export async function replaceTrainingMaterialFile(input: {
  id: string;
  file: File;
  title?: string;
  category?: string;
  description?: string;
  onProgress?: (progress: TrainingUploadProgress) => void;
  signal?: AbortSignal;
}): Promise<TrainingMaterial> {
  const prepared = await uploadPreparedFile(input.file, input.onProgress, input.signal);

  const updated = await replaceTrainingMaterial({
    data: {
      id: input.id,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      fileName: prepared.fileName,
      fileSize: prepared.fileSize,
      mimeType: prepared.mimeType,
      storagePath: prepared.storagePath,
    },
  });

  notifyTrainingUpdated();
  return updated;
}

export async function updateTrainingMaterialDetails(input: {
  id: string;
  title: string;
  category: string;
  description: string;
  fileName?: string;
}): Promise<TrainingMaterial> {
  const updated = await updateTrainingMaterial({ data: input });
  notifyTrainingUpdated();
  return updated;
}

export async function removeTrainingMaterial(id: string): Promise<void> {
  await deleteTrainingMaterial({ data: { id } });
  notifyTrainingUpdated();
}

export async function fetchTrainingAccessUrl(
  id: string,
  download = false,
): Promise<{ url: string; material: TrainingMaterial }> {
  return getTrainingAccessUrl({ data: { id, download } });
}

export async function triggerTrainingDownload(material: TrainingMaterial): Promise<void> {
  const { url } = await fetchTrainingAccessUrl(material.id, true);
  if (typeof document === "undefined") return;
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = material.fileName;
  anchor.rel = "noopener noreferrer";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}
