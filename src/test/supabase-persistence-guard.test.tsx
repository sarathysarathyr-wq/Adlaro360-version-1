import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getMissingClientSupabaseVars,
  getMissingServerSupabaseVars,
  isClientSupabaseConfigured,
  isMockDatabaseAllowed,
  isSupabaseUnavailableError,
  SupabaseUnavailableError,
} from "@/integrations/supabase/config";
import { checkSupabaseHealthServer } from "@/integrations/supabase/health.server";
import { SupabaseUnavailableCard } from "@/components/matchqa/SupabaseUnavailableCard";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

describe("Supabase fail-closed persistence guard", () => {
  const origStrict = process.env["MATCHQA_ENFORCE_STRICT_SUPABASE"];
  const origUrl = process.env["SUPABASE_URL"];
  const origPub = process.env["SUPABASE_PUBLISHABLE_KEY"];
  const origSrv = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  const origViteUrl = process.env["VITE_SUPABASE_URL"];
  const origVitePub = process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];

  beforeEach(() => {
    delete process.env["MATCHQA_ENFORCE_STRICT_SUPABASE"];
    delete process.env["SUPABASE_URL"];
    delete process.env["SUPABASE_PUBLISHABLE_KEY"];
    delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
    delete process.env["VITE_SUPABASE_URL"];
    delete process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    if (origStrict !== undefined) process.env["MATCHQA_ENFORCE_STRICT_SUPABASE"] = origStrict;
    else delete process.env["MATCHQA_ENFORCE_STRICT_SUPABASE"];
    if (origUrl !== undefined) process.env["SUPABASE_URL"] = origUrl;
    else delete process.env["SUPABASE_URL"];
    if (origPub !== undefined) process.env["SUPABASE_PUBLISHABLE_KEY"] = origPub;
    else delete process.env["SUPABASE_PUBLISHABLE_KEY"];
    if (origSrv !== undefined) process.env["SUPABASE_SERVICE_ROLE_KEY"] = origSrv;
    else delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
    if (origViteUrl !== undefined) process.env["VITE_SUPABASE_URL"] = origViteUrl;
    else delete process.env["VITE_SUPABASE_URL"];
    if (origVitePub !== undefined) process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] = origVitePub;
    else delete process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  });

  it("disables mock database fallback and reports missing Supabase configuration in strict runtime mode", async () => {
    expect(isMockDatabaseAllowed()).toBe(true);

    process.env["MATCHQA_ENFORCE_STRICT_SUPABASE"] = "true";
    expect(isMockDatabaseAllowed()).toBe(false);
    expect(isClientSupabaseConfigured()).toBe(false);
    expect(getMissingClientSupabaseVars()).toEqual([
      "VITE_SUPABASE_URL",
      "VITE_SUPABASE_PUBLISHABLE_KEY",
    ]);
    expect(getMissingServerSupabaseVars()).toEqual([
      "SUPABASE_URL",
      "SUPABASE_PUBLISHABLE_KEY",
      "SUPABASE_SERVICE_ROLE_KEY",
    ]);

    const health = await checkSupabaseHealthServer();
    expect(health.ok).toBe(false);
    expect(health.mode).toBe("unconfigured");
    expect(health.mockFallbackActive).toBe(false);
    expect(health.configured).toBe(false);
    expect(health.dbReachable).toBe(false);
    expect(health.missingServerVars).toEqual([
      "SUPABASE_URL",
      "SUPABASE_PUBLISHABLE_KEY",
      "SUPABASE_SERVICE_ROLE_KEY",
    ]);
  });

  it("throws SupabaseUnavailableError from client and admin modules instead of returning Mock DB in strict mode", async () => {
    process.env["MATCHQA_ENFORCE_STRICT_SUPABASE"] = "true";
    vi.resetModules();

    const freshConfig = await import("@/integrations/supabase/config");
    const { supabase } = await import("@/integrations/supabase/client");
    expect(() => supabase.auth).toThrow(freshConfig.SupabaseUnavailableError);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    expect(() => supabaseAdmin.from("profiles")).toThrow(freshConfig.SupabaseUnavailableError);

    const err = new freshConfig.SupabaseUnavailableError("Persistent database unavailable");
    expect(isSupabaseUnavailableError(err)).toBe(true);
    expect(isSupabaseUnavailableError(new Error("Other error"))).toBe(false);
  });

  it("renders a clear Persistent Database Unavailable screen listing missing env vars instead of silent mock fallback", async () => {
    process.env["MATCHQA_ENFORCE_STRICT_SUPABASE"] = "true";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: false,
          mode: "unconfigured",
          configured: false,
          mockFallbackActive: false,
          dbReachable: false,
          missingServerVars: [
            "SUPABASE_URL",
            "SUPABASE_PUBLISHABLE_KEY",
            "SUPABASE_SERVICE_ROLE_KEY",
          ],
          missingClientVars: ["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"],
          message: "Persistent Supabase database is not configured.",
        }),
        { status: 503, headers: { "content-type": "application/json" } },
      ),
    );

    render(<SupabaseUnavailableCard />);

    expect(
      screen.getByRole("heading", { name: "Persistent Database Unavailable" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText("SUPABASE_URL")).toBeInTheDocument();
      expect(screen.getByText("SUPABASE_SERVICE_ROLE_KEY")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Retry Connection/i })).toBeInTheDocument();
  });

  it("renders Persistent Database Unavailable on LoginFormCard when app_has_admin fails instead of hiding DB errors", async () => {
    vi.resetModules();
    vi.doMock("@/integrations/supabase/client", async () => {
      const { createMockSupabaseClient } = await import("@/integrations/supabase/mock-client");
      const mock = createMockSupabaseClient();
      vi.spyOn(mock, "rpc").mockResolvedValue({
        data: null,
        error: { message: "Persistent database unavailable: fetch failed" },
      } as never);
      return { supabase: mock };
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: false,
          mode: "unreachable",
          configured: true,
          mockFallbackActive: false,
          dbReachable: false,
          missingServerVars: [],
          missingClientVars: [],
          message: "Failed to connect to Supabase PostgreSQL database.",
        }),
        { status: 503, headers: { "content-type": "application/json" } },
      ),
    );

    const { LoginFormCard } = await import("@/components/matchqa/LoginFormCard");
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <LoginFormCard />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByRole("heading", { name: "Persistent Database Unavailable" }),
    ).toBeInTheDocument();
    vi.doUnmock("@/integrations/supabase/client");
  });

  it("connects cleanly via user-scoped core Supabase credentials when SUPABASE_SERVICE_ROLE_KEY is absent", async () => {
    process.env["MATCHQA_ENFORCE_STRICT_SUPABASE"] = "true";
    process.env["VITE_SUPABASE_URL"] = "https://example.supabase.co";
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] = "sb_publishable_test_key";
    vi.resetModules();

    vi.doMock("@supabase/supabase-js", () => ({
      createClient: vi.fn(() => ({
        rpc: vi.fn().mockResolvedValue({ data: true, error: null }),
      })),
    }));

    const freshConfig = await import("@/integrations/supabase/config");
    expect(freshConfig.getMissingCoreServerSupabaseVars()).toEqual([]);
    expect(freshConfig.isServerSupabaseConfigured()).toBe(true);

    const { hasSupabaseAdminKey } = await import("@/integrations/supabase/client.server");
    expect(hasSupabaseAdminKey()).toBe(false);

    const { checkSupabaseHealthServer: freshHealth } =
      await import("@/integrations/supabase/health.server");
    const health = await freshHealth();
    expect(health.ok).toBe(true);
    expect(health.mode).toBe("supabase");
    expect(health.configured).toBe(true);
    expect(health.dbReachable).toBe(true);
    expect(health.missingServerVars).toEqual([]);

    vi.doUnmock("@supabase/supabase-js");
  });
});
