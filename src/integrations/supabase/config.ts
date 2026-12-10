export interface PublicSupabaseConfig {
  url: string | null;
  publishableKey: string | null;
}

export class SupabaseUnavailableError extends Error {
  readonly code: "SUPABASE_NOT_CONFIGURED" | "SUPABASE_UNREACHABLE";
  readonly missingVars: string[];

  constructor(
    message: string,
    options?: {
      code?: "SUPABASE_NOT_CONFIGURED" | "SUPABASE_UNREACHABLE";
      missingVars?: string[];
    },
  ) {
    super(message);
    this.name = "SupabaseUnavailableError";
    this.code = options?.code ?? "SUPABASE_NOT_CONFIGURED";
    this.missingVars = options?.missingVars ?? [];
  }
}

export function isMockDatabaseAllowed(): boolean {
  if (typeof process !== "undefined" && process.env["MATCHQA_ENFORCE_STRICT_SUPABASE"] === "true") {
    return false;
  }
  const metaEnv = import.meta.env as Record<string, unknown> | undefined;
  if (metaEnv?.["MODE"] === "test" || Boolean(metaEnv?.["VITEST"])) {
    return true;
  }
  if (
    typeof process !== "undefined" &&
    (process.env["VITEST"] === "true" || process.env["NODE_ENV"] === "test")
  ) {
    return true;
  }
  return false;
}

function normalizeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

function normalizeKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readMetaContent(name: string): string | null {
  if (typeof document === "undefined") return null;
  const el = document.querySelector(`meta[name="${name}"]`);
  const content = el?.getAttribute("content");
  return content && content.trim() ? content.trim() : null;
}

export function readPublicSupabaseConfig(): PublicSupabaseConfig {
  const metaEnv = import.meta.env as Record<string, unknown> | undefined;

  const envUrl =
    normalizeHttpUrl(metaEnv?.["VITE_SUPABASE_URL"]) ??
    (typeof window === "undefined" && typeof process !== "undefined"
      ? (normalizeHttpUrl(process.env["VITE_SUPABASE_URL"]) ??
        normalizeHttpUrl(process.env["SUPABASE_URL"]))
      : normalizeHttpUrl(readMetaContent("x-supabase-url")));

  const envKey =
    normalizeKey(metaEnv?.["VITE_SUPABASE_PUBLISHABLE_KEY"]) ??
    (typeof window === "undefined" && typeof process !== "undefined"
      ? (normalizeKey(process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]) ??
        normalizeKey(process.env["SUPABASE_PUBLISHABLE_KEY"]))
      : normalizeKey(readMetaContent("x-supabase-key")));

  return {
    url: envUrl,
    publishableKey: envKey,
  };
}

export function getMissingClientSupabaseVars(): string[] {
  const cfg = readPublicSupabaseConfig();
  const missing: string[] = [];
  if (!cfg.url) missing.push("VITE_SUPABASE_URL");
  if (!cfg.publishableKey) missing.push("VITE_SUPABASE_PUBLISHABLE_KEY");
  return missing;
}

export function getMissingCoreServerSupabaseVars(): string[] {
  if (typeof process === "undefined") {
    return ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"];
  }
  const missing: string[] = [];
  const url =
    normalizeHttpUrl(process.env["SUPABASE_URL"]) ??
    normalizeHttpUrl(process.env["VITE_SUPABASE_URL"]);
  const pub =
    normalizeKey(process.env["SUPABASE_PUBLISHABLE_KEY"]) ??
    normalizeKey(process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]);
  if (!url) missing.push("SUPABASE_URL");
  if (!pub) missing.push("SUPABASE_PUBLISHABLE_KEY");
  return missing;
}

export function getMissingServerSupabaseVars(): string[] {
  if (typeof process === "undefined") {
    return ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SERVICE_ROLE_KEY"];
  }
  const missing: string[] = [];
  if (!normalizeHttpUrl(process.env["SUPABASE_URL"])) missing.push("SUPABASE_URL");
  if (!normalizeKey(process.env["SUPABASE_PUBLISHABLE_KEY"])) {
    missing.push("SUPABASE_PUBLISHABLE_KEY");
  }
  if (!normalizeKey(process.env["SUPABASE_SERVICE_ROLE_KEY"])) {
    missing.push("SUPABASE_SERVICE_ROLE_KEY");
  }
  return missing;
}

export function isClientSupabaseConfigured(): boolean {
  if (isMockDatabaseAllowed()) return true;
  const cfg = readPublicSupabaseConfig();
  return Boolean(cfg.url && cfg.publishableKey);
}

export function isServerSupabaseConfigured(): boolean {
  if (isMockDatabaseAllowed()) return true;
  return getMissingCoreServerSupabaseVars().length === 0;
}

export function isSupabaseUnavailableError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof SupabaseUnavailableError) return true;
  if (typeof err === "object") {
    const obj = err as { name?: unknown; code?: unknown; message?: unknown };
    if (obj.name === "SupabaseUnavailableError") return true;
    if (obj.code === "SUPABASE_NOT_CONFIGURED" || obj.code === "SUPABASE_UNREACHABLE") {
      return true;
    }
    if (typeof obj.message === "string" && isSupabaseUnavailableMessage(obj.message)) {
      return true;
    }
  }
  if (typeof err === "string") {
    return isSupabaseUnavailableMessage(err);
  }
  return false;
}

function isSupabaseUnavailableMessage(message: string): boolean {
  return /Persistent database unavailable|Supabase (is not configured|environment variables are not configured|unavailable|admin env vars are not configured)/i.test(
    message,
  );
}
