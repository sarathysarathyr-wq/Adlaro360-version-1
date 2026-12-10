import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SheetsHorizontalView } from "@/components/matchqa/SheetsHorizontalView";
import { ShellProvider } from "@/components/matchqa/shell-context";
import { executeMockAuth, getMockStore } from "@/integrations/supabase/mock-store";
import { supabase } from "@/integrations/supabase/client";
import { runProductMatch } from "@/lib/match.functions";
import type { Me } from "@/lib/types";

vi.mock("@/integrations/supabase/client", async () => {
  const { createMockSupabaseClient: createMock } =
    await import("@/integrations/supabase/mock-client");
  return { supabase: createMock() };
});

vi.mock("@/lib/match.functions", () => ({
  runProductMatch: vi.fn(),
  checkMatchEngine: vi.fn(),
}));

const mockNavigate = vi.fn();

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
    className,
    ...rest
  }: {
    children: React.ReactNode;
    to: string;
    params?: Record<string, string>;
    className?: string;
    [key: string]: unknown;
  }) => {
    let href = to;
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        href = href.replace(`$${k}`, v);
      }
    }
    return (
      <a href={href} className={className} {...rest}>
        {children}
      </a>
    );
  },
  useNavigate: () => mockNavigate,
}));

const mockedRunProductMatch = vi.mocked(runProductMatch);

function seedAiQcWorkspace() {
  const store = getMockStore();
  store.authUsers = [];
  store.tables.profiles = [];
  store.tables.user_roles = [];
  store.tables.sheets = [];
  store.tables.projects = [];
  store.tables.project_members = [];
  window.localStorage.clear();

  const memberRes = executeMockAuth({
    kind: "auth",
    action: "adminCreateUser",
    email: "qc_tester@matchqa.internal",
    password: "password123",
    username: "qc_tester",
  });
  const userId = (memberRes.data as { user: { id: string } }).user.id;
  store.tables.profiles.push({
    id: userId,
    username: "qc_tester",
    full_name: "QC Tester",
    is_active: true,
  });
  store.tables.user_roles.push({ id: "role-1", user_id: userId, role: "qc" });

  store.tables.projects.push({
    id: "proj-ai-qc",
    name: "AI QC Amazon Rules",
    website: "https://www.amazon.com/",
    instructions: "Brand and Model must match.",
    created_at: new Date().toISOString(),
  });
  store.tables.project_members.push({ project_id: "proj-ai-qc", user_id: userId });

  store.tables.sheets.push(
    {
      id: "sheet-ai-qc",
      name: "AI QC SHEET",
      url: "https://docs.google.com/spreadsheets/d/ai_qc_sheet_id/edit#gid=0",
      description: "QC matching sheet",
      created_by: userId,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    {
      id: "sheet-normal",
      name: "Daily Production",
      url: "https://docs.google.com/spreadsheets/d/daily_prod_id/edit#gid=0",
      description: "Standard production sheet",
      created_by: userId,
      created_at: new Date(Date.now() - 1000).toISOString(),
      updated_at: new Date(Date.now() - 1000).toISOString(),
    },
  );

  return {
    me: {
      id: userId,
      username: "qc_tester",
      name: "QC Tester",
      role: "qc",
      isActive: true,
    } satisfies Me,
  };
}

describe("AI QC SHEET integrated Matching Tool", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("integrates existing Matching Tool inside AI QC SHEET and renders 3 colored same-row status columns", async () => {
    const { me } = seedAiQcWorkspace();
    await supabase.auth.signInWithPassword({
      email: "qc_tester@matchqa.internal",
      password: "password123",
    });

    mockedRunProductMatch
      .mockResolvedValueOnce({
        verdict: "Correct",
        statusLabel: "CORRECT MATCH",
        comparisonMethod: "URL",
        reason: "Matched via URL attribute comparison",
        feedback: "Confirmed CORRECT MATCH",
        attributes: null,
      })
      .mockResolvedValueOnce({
        verdict: "Wrong",
        statusLabel: "WRONG MATCH",
        comparisonMethod: "Title",
        reason: "Brand differs",
        feedback: "Marked WRONG MATCH",
        attributes: null,
      });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={me.id}>
          <Suspense fallback={<div>Loading...</div>}>
            <SheetsHorizontalView me={me} activeSheetId="sheet-ai-qc" />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("tab", { name: /Matching Tool/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Google Sheet/i })).toBeInTheDocument();
    expect(await screen.findByLabelText("Project Rules")).toHaveValue("proj-ai-qc");

    // Upload QC CSV file directly inside AI QC SHEET
    const csvContent = [
      "Account ID,Website,Product Title,Product URL",
      "QC-1,Amazon,Sony WH-1000XM5,https://www.amazon.com/dp/B09XS7JWHH",
      "QC-1,Walmart,Sony WH-1000XM5,https://www.walmart.com/ip/1001",
      "QC-2,Amazon,Apple Watch,https://www.amazon.com/dp/B001",
      "QC-2,Target,Samsung Watch,https://www.target.com/p/A-2",
    ].join("\n");

    const file = new File([csvContent], "ai-qc-batch.csv", { type: "text/csv" });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText(/2 comparison pairs detected/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Start matching" }));

    await waitFor(() => {
      expect(screen.getByText("Done")).toBeInTheDocument();
    });

    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);

    const row1Cells = within(rows[0]!).getAllByRole("cell");
    expect(row1Cells[7]).toHaveClass("bulk-status-cell-correct");
    expect(row1Cells[7]!.textContent).toBe("CORRECT MATCH");

    const row2Cells = within(rows[1]!).getAllByRole("cell");
    expect(row2Cells[8]).toHaveClass("bulk-status-cell-wrong");
    expect(row2Cells[8]!.textContent).toBe("WRONG MATCH");
    expect(row2Cells[11]!.textContent).toBe("Brand differs");

    // User can toggle seamlessly to the embedded Google Sheet inside AI QC SHEET
    fireEvent.click(screen.getByRole("tab", { name: /Google Sheet/i }));
    expect(await screen.findByTitle("AI QC SHEET")).toBeInTheDocument();
  });

  it("leaves non-QC Google Sheets completely unchanged", async () => {
    const { me } = seedAiQcWorkspace();
    await supabase.auth.signInWithPassword({
      email: "qc_tester@matchqa.internal",
      password: "password123",
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={me.id}>
          <Suspense fallback={<div>Loading...</div>}>
            <SheetsHorizontalView me={me} activeSheetId="sheet-normal" />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByTitle("Daily Production")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Matching Tool/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Project Rules")).not.toBeInTheDocument();
  });
});
