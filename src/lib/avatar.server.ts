import fs from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { isSafeStoredAvatarDataUrl, validateAndNormalizeAvatarDataUrl } from "@/lib/avatar-rules";

interface AvatarStoreData {
  avatars: Record<string, string>;
}

type GlobalWithAvatars = typeof globalThis & {
  __matchqaUserAvatars?: AvatarStoreData;
  __matchqaAvatarsCloudHydrated?: boolean;
};

const DATA_FILE = path.resolve(process.cwd(), ".data", "user-avatars.json");
const CLOUD_AVATARS_PATH = "state/user-avatars.json";

function shouldPersistToDisk(): boolean {
  return (
    typeof process !== "undefined" &&
    process.env["VITEST"] !== "true" &&
    process.env["NODE_ENV"] !== "test"
  );
}

function readDiskStore(): AvatarStoreData | null {
  if (!shouldPersistToDisk()) return null;
  try {
    if (!fs.existsSync(DATA_FILE)) return null;
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<AvatarStoreData>;
    const avatars: Record<string, string> = {};
    if (parsed.avatars && typeof parsed.avatars === "object") {
      for (const [userId, url] of Object.entries(parsed.avatars)) {
        if (typeof userId === "string" && userId.trim() && isSafeStoredAvatarDataUrl(url)) {
          avatars[userId] = url;
        }
      }
    }
    return { avatars };
  } catch {
    return null;
  }
}

function persistStore(store: AvatarStoreData): void {
  if (!shouldPersistToDisk()) return;
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2), "utf8");
  } catch {
    // Keep serving from in-memory store if filesystem persistence is unavailable.
  }
}

function getStore(): AvatarStoreData {
  const g = globalThis as GlobalWithAvatars;
  if (!g.__matchqaUserAvatars) {
    g.__matchqaUserAvatars = readDiskStore() ?? { avatars: {} };
  }
  return g.__matchqaUserAvatars;
}

export function __resetAvatarsForTests(): void {
  const g = globalThis as GlobalWithAvatars;
  g.__matchqaUserAvatars = { avatars: {} };
  g.__matchqaAvatarsCloudHydrated = false;
}

export async function hydrateAvatarsFromCloud(client?: SupabaseClient<Database>): Promise<void> {
  if (!shouldPersistToDisk()) return;
  const g = globalThis as GlobalWithAvatars;
  if (g.__matchqaAvatarsCloudHydrated) return;
  try {
    const { readCloudJsonFile } = await import("@/lib/backup.server");
    const parsed = await readCloudJsonFile<Partial<AvatarStoreData>>(CLOUD_AVATARS_PATH, client);
    if (parsed?.avatars && typeof parsed.avatars === "object") {
      const store = getStore();
      for (const [userId, url] of Object.entries(parsed.avatars)) {
        if (
          typeof userId === "string" &&
          userId.trim() &&
          isSafeStoredAvatarDataUrl(url) &&
          !store.avatars[userId]
        ) {
          store.avatars[userId] = url;
        }
      }
      persistStore(store);
    }
    g.__matchqaAvatarsCloudHydrated = true;
  } catch {
    // Cloud storage may not be configured yet; retain disk/memory store cleanly.
  }
}

async function syncAvatarsToCloud(
  store: AvatarStoreData,
  client?: SupabaseClient<Database>,
): Promise<void> {
  if (!shouldPersistToDisk()) return;
  try {
    const { writeCloudJsonFile } = await import("@/lib/backup.server");
    await writeCloudJsonFile(CLOUD_AVATARS_PATH, store, client);
    (globalThis as GlobalWithAvatars).__matchqaAvatarsCloudHydrated = true;
  } catch {
    // Keep disk persistence if Supabase storage write fails transiently.
  }
}

export function listUserAvatarsRecord(): Record<string, string> {
  const store = getStore();
  return { ...store.avatars };
}

export function saveUserAvatarRecord(userId: string, rawDataUrl: string): Record<string, string> {
  const normalizedUserId = userId.trim();
  if (!normalizedUserId) {
    throw new Error("Authenticated user ID is required.");
  }
  const safeUrl = validateAndNormalizeAvatarDataUrl(rawDataUrl);
  const store = getStore();
  store.avatars[normalizedUserId] = safeUrl;
  persistStore(store);
  return { ...store.avatars };
}

export function removeUserAvatarRecord(userId: string): Record<string, string> {
  const normalizedUserId = userId.trim();
  if (!normalizedUserId) {
    throw new Error("Authenticated user ID is required.");
  }
  const store = getStore();
  delete store.avatars[normalizedUserId];
  persistStore(store);
  return { ...store.avatars };
}

export async function listUserAvatarsPersistent(
  client?: SupabaseClient<Database>,
): Promise<Record<string, string>> {
  await hydrateAvatarsFromCloud(client);
  return listUserAvatarsRecord();
}

export async function saveUserAvatarPersistent(
  userId: string,
  rawDataUrl: string,
  client?: SupabaseClient<Database>,
): Promise<Record<string, string>> {
  await hydrateAvatarsFromCloud(client);
  const next = saveUserAvatarRecord(userId, rawDataUrl);
  await syncAvatarsToCloud({ avatars: next }, client);
  return next;
}

export async function removeUserAvatarPersistent(
  userId: string,
  client?: SupabaseClient<Database>,
): Promise<Record<string, string>> {
  await hydrateAvatarsFromCloud(client);
  const next = removeUserAvatarRecord(userId);
  await syncAvatarsToCloud({ avatars: next }, client);
  return next;
}
