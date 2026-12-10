import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import {
  getMissingClientSupabaseVars,
  getMissingCoreServerSupabaseVars,
  getMissingServerSupabaseVars,
  isMockDatabaseAllowed,
} from "./config";

export interface SupabaseHealthStatus {
  ok: boolean;
  mode: "supabase" | "unconfigured" | "unreachable" | "test-mock";
  configured: boolean;
  mockFallbackActive: boolean;
  dbReachable: boolean;
  storageReady: boolean;
  projectId: string | null;
  missingServerVars: string[];
  missingClientVars: string[];
  message: string;
}

function readConfiguredProjectId(): string | null {
  if (typeof process === "undefined") return null;
  const direct =
    process.env["SUPABASE_PROJECT_ID"]?.trim() || process.env["VITE_SUPABASE_PROJECT_ID"]?.trim();
  if (direct) return direct;
  const rawUrl = process.env["SUPABASE_URL"]?.trim() || process.env["VITE_SUPABASE_URL"]?.trim();
  if (!rawUrl) return null;
  try {
    const host = new URL(rawUrl).hostname;
    const sub = host.split(".")[0];
    return sub || null;
  } catch {
    return null;
  }
}

export async function checkSupabaseHealthServer(): Promise<SupabaseHealthStatus> {
  const missingCoreVars = getMissingCoreServerSupabaseVars();
  const missingServerVars = getMissingServerSupabaseVars();
  const missingClientVars = getMissingClientSupabaseVars();
  const projectId = readConfiguredProjectId();

  if (isMockDatabaseAllowed() && missingServerVars.length > 0) {
    return {
      ok: true,
      mode: "test-mock",
      configured: false,
      mockFallbackActive: true,
      dbReachable: true,
      storageReady: true,
      projectId,
      missingServerVars,
      missingClientVars,
      message: "Running in Vitest mock mode.",
    };
  }

  if (missingCoreVars.length > 0) {
    return {
      ok: false,
      mode: "unconfigured",
      configured: false,
      mockFallbackActive: false,
      dbReachable: false,
      storageReady: false,
      projectId,
      missingServerVars,
      missingClientVars,
      message: `Persistent Supabase database is not configured. Missing server environment variables: ${missingServerVars.join(", ")}.`,
    };
  }

  const { hasSupabaseAdminKey } = await import("./client.server");
  if (!hasSupabaseAdminKey()) {
    try {
      const url =
        process.env["SUPABASE_URL"]?.trim() || process.env["VITE_SUPABASE_URL"]?.trim() || "";
      const pubKey =
        process.env["SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
        process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
        "";
      const anonClient = createClient<Database>(url, pubKey, {
        auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
      });
      const { error } = await anonClient.rpc("app_has_admin");
      if (error) {
        return {
          ok: false,
          mode: "unreachable",
          configured: true,
          mockFallbackActive: false,
          dbReachable: false,
          storageReady: false,
          projectId,
          missingServerVars: [],
          missingClientVars,
          message:
            "Supabase environment variables are set, but the database could not be reached or the schema is not ready.",
        };
      }
      return {
        ok: true,
        mode: "supabase",
        configured: true,
        mockFallbackActive: false,
        dbReachable: true,
        storageReady: true,
        projectId,
        missingServerVars: [],
        missingClientVars,
        message: "Connected to persistent Supabase PostgreSQL database.",
      };
    } catch {
      return {
        ok: false,
        mode: "unreachable",
        configured: true,
        mockFallbackActive: false,
        dbReachable: false,
        storageReady: false,
        projectId,
        missingServerVars: [],
        missingClientVars,
        message: "Failed to connect to Supabase PostgreSQL database.",
      };
    }
  }

  try {
    const { supabaseAdmin } = await import("./client.server");
    const [{ error: profileError }, { data: buckets, error: bucketError }] = await Promise.all([
      supabaseAdmin.from("profiles").select("id", { head: true, count: "exact" }),
      supabaseAdmin.storage.listBuckets(),
    ]);

    if (profileError) {
      return {
        ok: false,
        mode: "unreachable",
        configured: true,
        mockFallbackActive: false,
        dbReachable: false,
        storageReady: false,
        projectId,
        missingServerVars: [],
        missingClientVars,
        message:
          "Supabase environment variables are set, but the database could not be reached or the schema is not ready.",
      };
    }

    const hasBucket = Array.isArray(buckets)
      ? buckets.some((b) => b.name === "query-desk-files")
      : false;

    return {
      ok: true,
      mode: "supabase",
      configured: true,
      mockFallbackActive: false,
      dbReachable: true,
      storageReady: !bucketError && hasBucket,
      projectId,
      missingServerVars: [],
      missingClientVars,
      message:
        hasBucket || bucketError
          ? "Connected to persistent Supabase PostgreSQL database."
          : "Connected to Supabase PostgreSQL database (storage bucket 'query-desk-files' was not found).",
    };
  } catch {
    return {
      ok: false,
      mode: "unreachable",
      configured: true,
      mockFallbackActive: false,
      dbReachable: false,
      storageReady: false,
      projectId,
      missingServerVars: [],
      missingClientVars,
      message: "Failed to connect to Supabase PostgreSQL database.",
    };
  }
}
