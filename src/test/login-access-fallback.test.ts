import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabase } from "@/integrations/supabase/client";
import { meQuery, teamQuery } from "@/lib/matchqa-data";
import { isMissingColumnError } from "@/lib/profile-query";

vi.mock("@/integrations/supabase/client", async () => {
  const { createMockSupabaseClient } = await import("@/integrations/supabase/mock-client");
  return { supabase: createMockSupabaseClient() };
});

function createQueryBuilderMock(
  resolveResult: (columns: string) => { data: unknown; error: unknown },
) {
  let selectedCols = "";
  const builder = {
    select(columns: string) {
      selectedCols = columns;
      return builder;
    },
    eq() {
      return builder;
    },
    order() {
      return Promise.resolve(resolveResult(selectedCols));
    },
    maybeSingle() {
      return Promise.resolve(resolveResult(selectedCols));
    },
    then(onFulfilled: (value: { data: unknown; error: unknown }) => unknown) {
      return Promise.resolve(resolveResult(selectedCols)).then(onFulfilled);
    },
  };
  return builder;
}

describe("Login access & schema fallback regression", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("recognizes PostgREST and Postgres missing-column errors without masking other errors", () => {
    expect(
      isMissingColumnError({ code: "42703", message: "column profiles.full_name does not exist" }),
    ).toBe(true);
    expect(
      isMissingColumnError({
        code: "PGRST204",
        message: "Could not find the 'is_active' column of 'profiles' in the schema cache",
      }),
    ).toBe(true);
    expect(isMissingColumnError({ code: "42501", message: "permission denied" })).toBe(false);
    expect(isMissingColumnError({ code: "PGRST301", message: "JWT expired" })).toBe(false);
  });

  it("loads active user profile when remote profiles table omits full_name and is_active", async () => {
    vi.spyOn(supabase, "from").mockImplementation(((table: string) => {
      if (table === "profiles") {
        return createQueryBuilderMock((cols) => {
          if (cols.includes("full_name") || cols.includes("is_active")) {
            return {
              data: null,
              error: { code: "42703", message: "column profiles.full_name does not exist" },
            };
          }
          return {
            data: { id: "user-1", username: "admin", source_user_id: "ADM-001" },
            error: null,
          };
        });
      }
      if (table === "user_roles") {
        return createQueryBuilderMock(() => ({
          data: [{ role: "admin" }],
          error: null,
        }));
      }
      throw new Error(`Unexpected table: ${table}`);
    }) as unknown as typeof supabase.from);

    const qc = new QueryClient();
    const me = await qc.fetchQuery(meQuery("user-1"));
    expect(me).toEqual({
      id: "user-1",
      username: "admin",
      name: "admin",
      role: "admin",
      isActive: true,
    });
  });

  it("throws an explicit error on non-column database errors instead of returning null as No access", async () => {
    vi.spyOn(supabase, "from").mockImplementation(((table: string) => {
      if (table === "profiles") {
        return createQueryBuilderMock(() => ({
          data: null,
          error: { code: "08006", message: "connection failure" },
        }));
      }
      if (table === "user_roles") {
        return createQueryBuilderMock(() => ({
          data: [{ role: "user" }],
          error: null,
        }));
      }
      throw new Error(`Unexpected table: ${table}`);
    }) as unknown as typeof supabase.from);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await expect(qc.fetchQuery(meQuery("user-1"))).rejects.toThrow(
      /Could not load your workspace profile/i,
    );
  });

  it("returns null when a user genuinely lacks a profile or role, and respects is_active=false", async () => {
    vi.spyOn(supabase, "from").mockImplementation(((table: string) => {
      if (table === "profiles") {
        return createQueryBuilderMock(() => ({
          data: {
            id: "user-2",
            username: "inactiveuser",
            full_name: "Inactive User",
            source_user_id: "USR-2",
            is_active: false,
          },
          error: null,
        }));
      }
      if (table === "user_roles") {
        return createQueryBuilderMock(() => ({
          data: [{ role: "user" }],
          error: null,
        }));
      }
      throw new Error(`Unexpected table: ${table}`);
    }) as unknown as typeof supabase.from);

    const qc1 = new QueryClient();
    const inactiveMe = await qc1.fetchQuery(meQuery("user-2"));
    expect(inactiveMe).toMatchObject({ id: "user-2", isActive: false });

    vi.spyOn(supabase, "from").mockImplementation(((table: string) => {
      if (table === "profiles") {
        return createQueryBuilderMock(() => ({ data: null, error: null }));
      }
      if (table === "user_roles") {
        return createQueryBuilderMock(() => ({ data: [], error: null }));
      }
      throw new Error(`Unexpected table: ${table}`);
    }) as unknown as typeof supabase.from);

    const qc2 = new QueryClient();
    const missingMe = await qc2.fetchQuery(meQuery("user-missing"));
    expect(missingMe).toBeNull();
  });

  it("loads team list cleanly when remote profiles table lacks full_name and is_active", async () => {
    vi.spyOn(supabase, "from").mockImplementation(((table: string) => {
      if (table === "profiles") {
        return createQueryBuilderMock((cols) => {
          if (cols.includes("full_name") || cols.includes("is_active")) {
            return {
              data: null,
              error: { code: "42703", message: "column profiles.full_name does not exist" },
            };
          }
          return {
            data: [{ id: "user-1", username: "admin", source_user_id: "ADM-001" }],
            error: null,
          };
        });
      }
      if (table === "user_roles") {
        return createQueryBuilderMock(() => ({
          data: [{ user_id: "user-1", role: "admin" }],
          error: null,
        }));
      }
      if (table === "project_members") {
        return createQueryBuilderMock(() => ({
          data: [{ project_id: "proj-1", user_id: "user-1" }],
          error: null,
        }));
      }
      throw new Error(`Unexpected table: ${table}`);
    }) as unknown as typeof supabase.from);

    const qc = new QueryClient();
    const members = await qc.fetchQuery(teamQuery());
    expect(members).toEqual([
      {
        id: "user-1",
        userCode: "ADM-001",
        name: "admin",
        username: "admin",
        role: "admin",
        isActive: true,
        projectIds: ["proj-1"],
      },
    ]);
  });
});
