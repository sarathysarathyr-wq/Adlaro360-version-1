import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Database, RefreshCw } from "lucide-react";
import {
  getMissingClientSupabaseVars,
  isSupabaseUnavailableError,
  SupabaseUnavailableError,
} from "@/integrations/supabase/config";

interface HealthPayload {
  ok?: boolean;
  mode?: string;
  configured?: boolean;
  dbReachable?: boolean;
  storageReady?: boolean;
  projectId?: string | null;
  missingServerVars?: string[];
  missingClientVars?: string[];
  message?: string;
}

export function SupabaseUnavailableCard({
  error,
  onRetry,
}: {
  error?: unknown;
  onRetry?: (() => void) | undefined;
}) {
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [checking, setChecking] = useState(false);

  const fetchHealth = useCallback(async () => {
    if (typeof window === "undefined" || typeof fetch !== "function") return;
    setChecking(true);
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      const json = (await res.json()) as HealthPayload;
      setHealth(json);
    } catch {
      // Ignore network errors while inspecting health endpoint; fallback error details stay shown.
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void fetchHealth();
  }, [fetchHealth]);

  const missingVars = Array.from(
    new Set([
      ...(health?.missingServerVars ?? []),
      ...(health?.missingClientVars ?? []),
      ...(error instanceof SupabaseUnavailableError ? error.missingVars : []),
      ...getMissingClientSupabaseVars(),
    ]),
  );

  const detailMessage =
    health?.message ||
    (isSupabaseUnavailableError(error) && error instanceof Error
      ? error.message
      : error instanceof Error
        ? error.message
        : "Could not verify a connection to the persistent Supabase PostgreSQL database.");

  const handleRetry = () => {
    void fetchHealth();
    if (onRetry) {
      onRetry();
    } else if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  return (
    <main className="login-screen">
      <section
        className="login-card"
        style={{ maxWidth: "34rem" }}
        role="alert"
        aria-labelledby="supabase-unavailable-title"
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.75rem",
            marginBottom: "0.75rem",
          }}
        >
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: "2.5rem",
              height: "2.5rem",
              borderRadius: "0.75rem",
              background: "rgba(239, 68, 68, 0.14)",
              color: "#f87171",
              flexShrink: 0,
            }}
            aria-hidden="true"
          >
            <Database size={20} />
          </span>
          <div>
            <h1 id="supabase-unavailable-title" style={{ margin: 0, fontSize: "1.25rem" }}>
              Persistent Database Unavailable
            </h1>
            <p className="sub" style={{ margin: "0.15rem 0 0" }}>
              ADLARO 365 requires an active Supabase database connection.
            </p>
          </div>
        </div>

        <div className="error-box" style={{ marginBottom: "1rem", textAlign: "left" }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: "0.5rem" }}>
            <AlertTriangle
              size={16}
              style={{ marginTop: "0.15rem", flexShrink: 0 }}
              aria-hidden="true"
            />
            <span>{detailMessage}</span>
          </div>
        </div>

        <p className="sub" style={{ textAlign: "left", marginBottom: "0.85rem" }}>
          Temporary in-memory or local Mock Database storage is disabled so your accounts, Query
          Desk messages, screenshots, sheets, projects, and QC records are never saved to volatile
          storage.
        </p>

        {missingVars.length > 0 && (
          <div
            style={{
              textAlign: "left",
              padding: "0.75rem 0.9rem",
              borderRadius: "0.65rem",
              border: "1px solid rgba(148, 163, 184, 0.25)",
              background: "rgba(15, 23, 42, 0.35)",
              marginBottom: "1rem",
              fontSize: "0.85rem",
            }}
          >
            <div style={{ fontWeight: 600, marginBottom: "0.35rem" }}>
              Missing environment variables:
            </div>
            <ul style={{ margin: 0, paddingLeft: "1.15rem", lineHeight: 1.6 }}>
              {missingVars.map((name) => (
                <li key={name}>
                  <code>{name}</code>
                </li>
              ))}
            </ul>
          </div>
        )}

        <button
          type="button"
          className="btn btn-primary btn-block"
          onClick={handleRetry}
          disabled={checking}
        >
          <RefreshCw size={15} className={checking ? "spin" : undefined} aria-hidden="true" />
          <span>{checking ? "Checking connection…" : "Retry Connection"}</span>
        </button>
      </section>
    </main>
  );
}
