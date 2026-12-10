import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Sidebar, SidebarRail } from "@/components/matchqa/Sidebar";
import { ShellProvider } from "@/components/matchqa/shell-context";
import MonthlySummaryPage, {
  MonthlySummaryView,
} from "@/components/monthly-summary/MonthlySummaryPage";
import { buildOverallQualityChartData } from "@/components/monthly-summary/MonthlySummaryCharts";
import {
  executeMockAuth,
  executeMockQuery,
  getMockStore,
} from "@/integrations/supabase/mock-store";
import { supabase } from "@/integrations/supabase/client";
import {
  mergeParsedSheetIntoInput,
  parseSpreadsheetTextToMonthlyData,
  serializeMonthlySummaryToTsv,
} from "@/lib/google-sheet-parser";
import { fetchMonthlyGoogleSheetCsv } from "@/lib/monthly-sheet-sync.functions";
import { saveMonthlySummary } from "@/lib/monthly-summary";
import {
  computeCompletionPercentage,
  computeMinusPercentage,
  computeMonthlySummaryStats,
  computeOverallQualityMinusPercentage,
  computeQualityMetrics,
  createEmptyMonthlyInput,
  validateAndSanitizeMonthlySummaryInput,
  type MonthlySummaryRecord,
} from "@/lib/monthly-summary-rules";
import type { Me, TeamMember } from "@/lib/types";

const routeState: { pathname: string } = { pathname: "/monthly-summary" };

vi.mock("@/lib/monthly-sheet-sync.functions", () => ({
  fetchMonthlyGoogleSheetCsv: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", async () => {
  const { createMockSupabaseClient } = await import("@/integrations/supabase/mock-client");
  return { supabase: createMockSupabaseClient() };
});

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    className,
    ...rest
  }: {
    children: React.ReactNode;
    to: string;
    className?: string;
    [key: string]: unknown;
  }) => (
    <a href={to} className={className} {...rest}>
      {children}
    </a>
  ),
  useRouterState: (opts?: {
    select?: (state: {
      location: { pathname: string; search: Record<string, unknown> };
    }) => unknown;
  }) => {
    const state = { location: { pathname: routeState.pathname, search: {} } };
    return opts?.select ? opts.select(state) : routeState.pathname;
  },
  useNavigate: () => vi.fn(),
  createFileRoute: () => (options: Record<string, unknown>) => ({
    ...options,
    options,
    useRouteContext: () => ({}),
  }),
}));

function resetAndSeedStore() {
  const store = getMockStore();
  store.authUsers = [];
  store.tables.profiles = [];
  store.tables.user_roles = [];
  store.tables.projects = [];
  store.tables.project_members = [];
  store.tables.sheets = [];
  store.tables.qd_messages = [];
  store.tables.qd_verifications = [];
  store.tables.qd_screenshot_logs = [];
  store.tables.monthly_summaries = [];
  window.localStorage.clear();

  const adminId = (
    executeMockAuth({
      kind: "auth",
      action: "adminCreateUser",
      email: "admin1@matchqa.internal",
      password: "password123",
      username: "admin1",
    }).data as { user: { id: string } }
  ).user.id;

  const userId = (
    executeMockAuth({
      kind: "auth",
      action: "adminCreateUser",
      email: "member1@matchqa.internal",
      password: "password123",
      username: "member1",
    }).data as { user: { id: string } }
  ).user.id;

  const qcId = (
    executeMockAuth({
      kind: "auth",
      action: "adminCreateUser",
      email: "qc1@matchqa.internal",
      password: "password123",
      username: "qc1",
    }).data as { user: { id: string } }
  ).user.id;

  store.tables.profiles.push(
    { id: adminId, username: "admin1", full_name: "Admin Lead", is_active: true },
    { id: userId, username: "member1", full_name: "Asha Member", is_active: true },
    { id: qcId, username: "qc1", full_name: "Kiran QC", is_active: true },
  );
  store.tables.user_roles.push(
    { id: "role-admin", user_id: adminId, role: "admin" },
    { id: "role-user", user_id: userId, role: "user" },
    { id: "role-qc", user_id: qcId, role: "qc" },
  );

  // Pre-existing project and Queries Chat record to verify zero impact on existing functionality
  store.tables.projects.push({
    id: "proj-1",
    name: "Amazon Catalog",
    website: "amazon.com",
    instructions: "",
  });
  store.tables.qd_messages.push({
    id: "msg-existing-1",
    sender_id: userId,
    sender_name: "Asha Member",
    text: "Existing queries chat message",
    attachment_url: null,
    created_at: new Date().toISOString(),
  });

  const adminMe: Me = {
    id: adminId,
    username: "admin1",
    name: "Admin Lead",
    role: "admin",
    isActive: true,
  };
  const memberMe: Me = {
    id: userId,
    username: "member1",
    name: "Asha Member",
    role: "user",
    isActive: true,
  };
  const qcMe: Me = {
    id: qcId,
    username: "qc1",
    name: "Kiran QC",
    role: "qc",
    isActive: true,
  };

  const team: TeamMember[] = [
    { ...adminMe, userCode: "U001", projectIds: ["proj-1"] },
    { ...memberMe, userCode: "U002", projectIds: ["proj-1"] },
    { ...qcMe, userCode: "U003", projectIds: ["proj-1"] },
  ];

  return { store, adminId, userId, qcId, adminMe, memberMe, qcMe, team };
}

beforeEach(() => {
  resetAndSeedStore();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("Monthly Summary percentage calculations & rankings", () => {
  it("computes production, overall quality, minus percentages, and highest/lowest rankings accurately", () => {
    expect(
      computeQualityMetrics({
        totalChecked: 0,
        correctMatch: 0,
        wrongMatch: 0,
        skipCount: 0,
        qcErrors: 0,
      }).overallQualityPercentage,
    ).toBeNull();

    expect(
      computeCompletionPercentage({
        totalProduction: 500,
        completedProduction: 450,
        productionTarget: 600,
      }),
    ).toBe(75);
    expect(computeMinusPercentage(75)).toBe(25);
    expect(computeMinusPercentage(105)).toBe(0);

    const record: MonthlySummaryRecord = {
      id: "ms-1",
      year: 2026,
      month: 11,
      totalProduction: 500,
      completedProduction: 450,
      productionTarget: 500,
      qcTotalChecked: 200,
      qcCorrectMatch: 190,
      qcWrongMatch: 6,
      qcSkipCount: 4,
      qcErrors: 6,
      dailyProduction: [],
      userMetrics: [
        {
          username: "member1",
          displayName: "Asha Member",
          assigned: 200,
          produced: 196,
          completed: 192,
          qcChecked: 100,
          correctMatch: 98,
          wrongMatch: 2,
          skipCount: 0,
          qcErrors: 2,
        },
        {
          username: "member2",
          displayName: "Ravi Kumar",
          assigned: 200,
          produced: 170,
          completed: 164,
          qcChecked: 100,
          correctMatch: 92,
          wrongMatch: 4,
          skipCount: 4,
          qcErrors: 4,
        },
        {
          username: "member3",
          displayName: "Meena Rao",
          assigned: 100,
          produced: 95,
          completed: 90,
          qcChecked: 50,
          correctMatch: 49,
          wrongMatch: 1,
          skipCount: 0,
          qcErrors: 1,
        },
      ],
      notes: "",
      sheetUrl: "",
      updatedBy: "admin-1",
      updatedByUsername: "admin1",
      createdAt: "2026-11-02T10:00:00.000Z",
      updatedAt: "2026-11-02T10:00:00.000Z",
    };

    const stats = computeMonthlySummaryStats(record);
    expect(stats.completionPercentage).toBe(90);
    expect(stats.overallProductionMinusPercentage).toBe(10);
    expect(stats.overallQualityPercentage).toBe(97);
    expect(stats.overallQualityMinusPercentage).toBe(3);

    const byName = new Map(stats.userBreakdown.map((u) => [u.displayName, u]));
    expect(byName.get("Asha Member")?.completionPercentage).toBe(96);
    expect(byName.get("Asha Member")?.minusPercentage).toBe(4);
    expect(byName.get("Asha Member")?.productivityStanding).toBe("highest");
    expect(byName.get("Asha Member")?.qualityPercentage).toBe(98);

    expect(byName.get("Ravi Kumar")?.completionPercentage).toBe(82);
    expect(byName.get("Ravi Kumar")?.minusPercentage).toBe(18);
    expect(byName.get("Ravi Kumar")?.productivityStanding).toBe("lowest");
    expect(byName.get("Ravi Kumar")?.qualityPercentage).toBe(96);
    expect(byName.get("Ravi Kumar")?.qualityStanding).toBe("lowest");

    // Tied 98% between Asha Member & Meena Rao are both marked highest
    expect(byName.get("Meena Rao")?.qualityStanding).toBe("highest");
  });

  it("validates and preserves explicit team and employee percentage overrides cleanly", () => {
    const sanitized = validateAndSanitizeMonthlySummaryInput({
      ...createEmptyMonthlyInput(2026, 11),
      teamPercentages: {
        overallProductionPercentage: 93.44,
        overallProductionMinusPercentage: 6.56,
        overallQualityPercentage: 98.25,
      },
      userMetrics: [
        {
          username: "asha",
          displayName: "Asha Member",
          assigned: 0,
          produced: 0,
          completed: 0,
          qcChecked: 0,
          correctMatch: 0,
          wrongMatch: 0,
          skipCount: 0,
          qcErrors: 0,
          productivityPercentage: 95.5,
          minusPercentage: 4.5,
          overallQualityPercentage: 99.12,
        },
      ],
    });

    const stats = computeMonthlySummaryStats(sanitized);
    expect(stats.completionPercentage).toBe(93.4);
    expect(stats.overallProductionMinusPercentage).toBe(6.6);
    expect(stats.overallQualityPercentage).toBe(98.25);
    expect(stats.overallQualityMinusPercentage).toBe(1.75);
    expect(stats.userBreakdown[0]?.completionPercentage).toBe(95.5);
    expect(stats.userBreakdown[0]?.minusPercentage).toBe(4.5);
    expect(stats.userBreakdown[0]?.qualityPercentage).toBe(99.12);
    expect(stats.userBreakdown[0]?.qualityMinusPercentage).toBe(0);
    // Single employee should not be marked lowest simultaneously
    expect(stats.userBreakdown[0]?.productivityStanding).toBe("highest");
  });

  it("calculates Overall Team Quality Minus using 100 - Overall Team Quality % and updates chart data and KPI cards accordingly", () => {
    expect(computeOverallQualityMinusPercentage(98.31)).toBe(1.69);
    expect(computeOverallQualityMinusPercentage(95)).toBe(5);
    expect(computeOverallQualityMinusPercentage(90)).toBe(10);
    expect(computeOverallQualityMinusPercentage(100)).toBe(0);

    const cases = [
      { qual: 98.31, expectedMinus: 1.69, cardQual: "98.31%", cardMinus: "1.69%" },
      { qual: 95, expectedMinus: 5, cardQual: "95.0%", cardMinus: "5.0%" },
      { qual: 90, expectedMinus: 10, cardQual: "90.0%", cardMinus: "10.0%" },
      { qual: 100, expectedMinus: 0, cardQual: "100.0%", cardMinus: "0.0%" },
    ] as const;

    const { adminId, adminMe, team } = resetAndSeedStore();

    for (const c of cases) {
      const input = {
        ...createEmptyMonthlyInput(2026, 11),
        teamPercentages: {
          overallProductionPercentage: 90,
          overallProductionMinusPercentage: 10,
          overallQualityPercentage: c.qual,
        },
      };
      const stats = computeMonthlySummaryStats(input);
      expect(stats.overallQualityPercentage).toBe(c.qual);
      expect(stats.overallQualityMinusPercentage).toBe(c.expectedMinus);

      const chartData = buildOverallQualityChartData(stats);
      expect(chartData).toEqual([
        { metric: "Overall Quality %", percentage: c.qual, fill: "#38C793" },
        { metric: "Quality Minus %", percentage: c.expectedMinus, fill: "#F0637A" },
      ]);

      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const view = render(
        <QueryClientProvider client={qc}>
          <ShellProvider userId={adminId}>
            <MonthlySummaryView
              me={adminMe}
              summaries={[
                {
                  ...input,
                  id: `ms-case-${c.qual}`,
                  sheetUrl: "",
                  updatedBy: adminId,
                  updatedByUsername: "Admin Lead",
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
              ]}
              team={team}
            />
          </ShellProvider>
        </QueryClientProvider>,
      );

      const teamQualSection = screen
        .getByRole("heading", { name: "Overall Team Quality" })
        .closest("section")!;
      expect(within(teamQualSection).getByText(c.cardQual)).toBeInTheDocument();
      expect(within(teamQualSection).getByText(c.cardMinus)).toBeInTheDocument();
      expect(
        within(teamQualSection).getByLabelText("Overall team quality chart"),
      ).toBeInTheDocument();
      view.unmount();
    }
  });
});

describe("Google Sheet column auto-detection (Overall Quality only)", () => {
  it("automatically detects Employee, Productivity %, Minus %, Overall Quality %, and summary totals while ignoring Internal & External Quality columns", () => {
    const csvWithMixedHeaders = [
      "Overall Team Production %,91.5%",
      "Overall Team Minus %,8.5%",
      "Overall Team Quality %,97.4%",
      "Overall Quality Minus %,2.6%",
      "Internal Quality %,89.0%",
      "External Quality %,92.0%",
      "",
      "Employee Name,Productivity %,Deficit %,Internal Quality %,External Quality %,Overall Quality %",
      "Asha Member,96.2%,-3.8%,88.0%,91.0%,98.8%",
      "Ravi Kumar,84.0%,16.0%,95.0%,97.0%,95.2%",
      "Meena Rao,92.0%,8.0%,85.0%,86.0%,97.5%",
    ].join("\n");

    const parsed = parseSpreadsheetTextToMonthlyData(csvWithMixedHeaders, 2026, 11, []);
    expect(parsed.userRowsParsed).toBe(3);
    expect(parsed.teamPercentages).toEqual({
      overallProductionPercentage: 91.5,
      overallProductionMinusPercentage: 8.5,
      overallQualityPercentage: 97.4,
      overallQualityMinusPercentage: 2.6,
    });

    const asha = parsed.userMetrics.find((u) => u.displayName === "Asha Member");
    const ravi = parsed.userMetrics.find((u) => u.displayName === "Ravi Kumar");
    expect(asha?.productivityPercentage).toBe(96.2);
    expect(asha?.minusPercentage).toBe(3.8);
    // Must read Overall Quality % (98.8), NEVER Internal (88.0) or External (91.0)
    expect(asha?.overallQualityPercentage).toBe(98.8);
    expect(ravi?.overallQualityPercentage).toBe(95.2);
  });

  it("extracts team summary percentages from a Total / Overall row at the bottom of the employee table", () => {
    const csvWithFooterTotal = [
      "Employee,Production %,Minus %,Overall Quality %",
      "Asha Member,95.0%,5.0%,98.5%",
      "Kiran QC,89.0%,11.0%,95.5%",
      "Team Total,92.0%,8.0%,97.0%",
    ].join("\n");

    const parsed = parseSpreadsheetTextToMonthlyData(csvWithFooterTotal, 2026, 11, []);
    expect(parsed.userRowsParsed).toBe(2);
    expect(parsed.teamPercentages.overallProductionPercentage).toBe(92);
    expect(parsed.teamPercentages.overallProductionMinusPercentage).toBe(8);
    expect(parsed.teamPercentages.overallQualityPercentage).toBe(97);

    const tsv = serializeMonthlySummaryToTsv({
      ...createEmptyMonthlyInput(2026, 11),
      userMetrics: parsed.userMetrics,
      teamPercentages: parsed.teamPercentages,
    });
    const roundTripped = parseSpreadsheetTextToMonthlyData(tsv, 2026, 11, []);
    expect(roundTripped.userRowsParsed).toBe(2);
  });

  it("detects 'Overall Quality (100%)' column and derives Overall Team Quality % from it when Overall Team Quality is blank in the sheet", () => {
    const csvWithBlankTeamQuality = [
      "Overall Team Production %,91.0%",
      "Overall Team Minus %,9.0%",
      "Overall Team Quality,",
      "",
      "Employee,Productivity %,Minus %,QC Checked,Internal Quality (100%),External Quality (100%),Overall Quality (100%)",
      "Asha Member,96.0%,4.0%,100,82.0%,85.0%,98.0%",
      "Ravi Kumar,86.0%,14.0%,300,90.0%,91.0%,94.0%",
    ].join("\n");

    const parsed = parseSpreadsheetTextToMonthlyData(csvWithBlankTeamQuality, 2026, 11, []);
    expect(parsed.userRowsParsed).toBe(2);
    expect(parsed.teamPercentages.overallQualityPercentage).toBeUndefined();

    const merged = mergeParsedSheetIntoInput(
      {
        ...createEmptyMonthlyInput(2026, 11),
        // Even if an earlier override existed, syncing full sheet clears stale overrides cleanly
        teamPercentages: { overallQualityPercentage: 70 },
      },
      parsed,
      { replaceFromSheet: true },
    );

    const stats = computeMonthlySummaryStats(merged);
    expect(stats.overallQualityPercentage).toBe(96);
    expect(stats.overallQualityMinusPercentage).toBe(4);
    expect(
      stats.userBreakdown.find((u) => u.displayName === "Asha Member")?.qualityPercentage,
    ).toBe(98);
    expect(stats.userBreakdown.find((u) => u.displayName === "Ravi Kumar")?.qualityPercentage).toBe(
      94,
    );
    expect(
      stats.userBreakdown.find((u) => u.displayName === "Ravi Kumar")?.qualityMinusPercentage,
    ).toBe(4);
  });

  it("parses multiline 'Analyst Name', 'Productivity (100%)\\nMin. Criteria (95%)', and 'Overall Quality (100%)\\n(Min. Criteria 98%)' headers from the live Google Sheet", () => {
    const exactSheetCsv = [
      '"Overall Performance - November 2026","","","","","","Overall Performance","Rank"',
      '"Analyst Name","Productivity (100%)\nMin. Criteria (95%)","Internal Quality (100%)","External Quality (100%)","Overall Quality (100%)\n(Min. Criteria 98%)","Attendance (100%)","",""',
      '"Ayisha N.","41.7%","100%","100.00%","100.00%","96.77%","73.44%","-"',
      '"Sarathy R.","35.2%","100%","100.00%","100.00%","96.77%","70.50%","-"',
      '"Sabiha Fathima K","84.7%","97.66%","100.00%","98.83%","96.77%","92.26%","1"',
      '"Thenmozhi S","82.4%","95.74%","100.00%","97.87%","100.00%","91.12%","3"',
      '"Rubika B","65.1%","96.59%","100.00%","98.30%","90.32%","82.56%","6"',
      '"Sandhiya Ramesh","65.0%","95.33%","100.00%","97.67%","90.32%","82.25%","7"',
      '"Afrin A","73.9%","95.25%","100.00%","97.62%","98.39%","87.02%","4"',
      '"Zuhaib Ahad H B","73.0%","93.90%","100.00%","96.95%","100.00%","86.47%","5"',
      '"Kopperumdevi B","85.5%","95.06%","100.00%","97.53%","96.77%","92.04%","2"',
    ].join("\n");

    const parsed = parseSpreadsheetTextToMonthlyData(exactSheetCsv, 2026, 11, []);
    expect(parsed.userRowsParsed).toBe(9);

    const stats = computeMonthlySummaryStats({
      ...createEmptyMonthlyInput(2026, 11),
      userMetrics: parsed.userMetrics,
    });

    // Team Quality average of all 9 analysts' Overall Quality (100%) = 98.31%, Minus vs 100% = 1.69%
    expect(stats.overallQualityPercentage).toBe(98.31);
    expect(stats.overallQualityMinusPercentage).toBe(1.69);

    // Team Production average of all 9 analysts = 67.4%, Minus = 32.6%
    expect(stats.completionPercentage).toBe(67.4);
    expect(stats.overallProductionMinusPercentage).toBe(32.6);

    const byName = new Map(stats.userBreakdown.map((u) => [u.displayName, u]));
    expect(byName.get("Kopperumdevi B")?.productivityStanding).toBe("highest");
    expect(byName.get("Sarathy R.")?.productivityStanding).toBe("lowest");
    expect(byName.get("Ayisha N.")?.qualityStanding).toBe("highest");
    expect(byName.get("Sarathy R.")?.qualityStanding).toBe("highest");
    expect(byName.get("Sabiha Fathima K")?.qualityPercentage).toBe(98.83);
    expect(byName.get("Sabiha Fathima K")?.qualityMinusPercentage).toBe(0);
    expect(byName.get("Thenmozhi S")?.qualityPercentage).toBe(97.87);
    expect(byName.get("Thenmozhi S")?.qualityMinusPercentage).toBe(0.13);
    expect(byName.get("Sandhiya Ramesh")?.qualityPercentage).toBe(97.67);
    expect(byName.get("Sandhiya Ramesh")?.qualityMinusPercentage).toBe(0.33);
    expect(byName.get("Zuhaib Ahad H B")?.qualityPercentage).toBe(96.95);
    expect(byName.get("Zuhaib Ahad H B")?.qualityMinusPercentage).toBe(1.05);
    expect(byName.get("Zuhaib Ahad H B")?.qualityStanding).toBe("lowest");
  });

  it("dynamically detects Overall Quality and Employee columns even when shifted out of Column E with extra spacing/line breaks, and renders Individual Quality table & chart", () => {
    const { adminId, adminMe, team } = resetAndSeedStore();
    const reorderedCsv = [
      '"Internal Quality (100%)","Overall  Quality  (100%)\n  (Min. Criteria 98%)","Rank","External Quality (100%)","Employee   Name","Productivity (100%)"',
      '"99.0%","100%","1","100.00%","Ayisha N.","88.0%"',
      '"97.66%","98.83%","2","100.00%","Sabiha Fathima K","84.7%"',
      '"95.74%","97.87%","3","100.00%","Thenmozhi S","82.4%"',
      '"95.33%","97.67%","4","100.00%","Sandhiya Ramesh","65.0%"',
      '"93.90%","96.95%","5","100.00%","Zuhaib Ahad H B","73.0%"',
    ].join("\n");

    const parsed = parseSpreadsheetTextToMonthlyData(reorderedCsv, 2026, 11, []);
    expect(parsed.userRowsParsed).toBe(5);

    const input = mergeParsedSheetIntoInput(createEmptyMonthlyInput(2026, 11), parsed, {
      replaceFromSheet: true,
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={adminId}>
          <MonthlySummaryView
            me={adminMe}
            summaries={[
              {
                ...input,
                id: "ms-reordered",
                sheetUrl: "",
                updatedBy: adminId,
                updatedByUsername: "Admin Lead",
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ]}
            team={team}
          />
        </ShellProvider>
      </QueryClientProvider>,
    );

    const qualSection = screen
      .getByRole("heading", { name: "Individual Quality" })
      .closest("section")!;
    expect(within(qualSection).queryByText(/No employee overall quality/i)).not.toBeInTheDocument();
    expect(within(qualSection).queryByText(/Data Not Found/i)).not.toBeInTheDocument();
    expect(within(qualSection).getByText("Minus % (98% Min)")).toBeInTheDocument();
    expect(within(qualSection).getByText("98.83%")).toBeInTheDocument();
    expect(within(qualSection).getByText("97.87%")).toBeInTheDocument();
    expect(within(qualSection).getByText("0.13%")).toBeInTheDocument();
    expect(within(qualSection).getByText("97.67%")).toBeInTheDocument();
    expect(within(qualSection).getByText("0.33%")).toBeInTheDocument();
    expect(within(qualSection).getByText("96.95%")).toBeInTheDocument();
    expect(within(qualSection).getByText("1.05%")).toBeInTheDocument();

    expect(within(qualSection).getByText("Ayisha N.").closest("tr")).toHaveClass("ms-row-highest");
    expect(within(qualSection).getByText("Zuhaib Ahad H B").closest("tr")).toHaveClass(
      "ms-row-lowest",
    );
    expect(screen.getByLabelText("Individual quality comparison chart")).toBeInTheDocument();
  });
});

describe("Monthly Summary Admin-only RLS & existing data preservation", () => {
  it("allows Admin saves & persists team percentages while blocking Normal User/QC DB writes and leaving existing tables untouched", async () => {
    const { store, adminId, userId, qcId } = resetAndSeedStore();

    await supabase.auth.signInWithPassword({
      email: "admin1@matchqa.internal",
      password: "password123",
    });

    const saved = await saveMonthlySummary(
      {
        ...createEmptyMonthlyInput(2026, 11),
        sheetUrl: "https://docs.google.com/spreadsheets/d/teamNov2026/edit#gid=0",
        teamPercentages: {
          overallProductionPercentage: 92.5,
          overallProductionMinusPercentage: 7.5,
          overallQualityPercentage: 97.8,
          overallQualityMinusPercentage: 2.2,
        },
        userMetrics: [
          {
            userId,
            username: "member1",
            displayName: "Asha Member",
            assigned: 0,
            produced: 0,
            completed: 0,
            qcChecked: 0,
            correctMatch: 0,
            wrongMatch: 0,
            skipCount: 0,
            qcErrors: 0,
            productivityPercentage: 94.0,
            minusPercentage: 6.0,
            overallQualityPercentage: 98.1,
          },
        ],
      },
      { userId: adminId, actorName: "Admin Lead" },
    );

    expect(saved.teamPercentages).toEqual({
      overallProductionPercentage: 92.5,
      overallProductionMinusPercentage: 7.5,
      overallQualityPercentage: 97.8,
      overallQualityMinusPercentage: 2.2,
    });

    await supabase.auth.signOut();
    await supabase.auth.signInWithPassword({
      email: "member1@matchqa.internal",
      password: "password123",
    });

    await expect(
      saveMonthlySummary({
        ...createEmptyMonthlyInput(2026, 12),
        totalProduction: 100,
      }),
    ).rejects.toThrow(/Only administrators/i);

    const directInsert = executeMockQuery({
      kind: "query",
      table: "monthly_summaries",
      action: "insert",
      payload: { year: 2026, month: 9 },
      filters: [],
      actorUserId: userId,
    });
    expect(directInsert.error?.code).toBe("42501");

    const directQcDelete = executeMockQuery({
      kind: "query",
      table: "monthly_summaries",
      action: "delete",
      filters: [{ type: "eq", column: "year", value: 2026 }],
      actorUserId: qcId,
    });
    expect(directQcDelete.error?.code).toBe("42501");

    expect(store.tables.profiles).toHaveLength(3);
    expect(store.tables.user_roles).toHaveLength(3);
    expect(store.tables.projects).toHaveLength(1);
    expect(store.tables.qd_messages).toHaveLength(1);
    expect(store.tables.qd_messages[0]?.["text"]).toBe("Existing queries chat message");
  });
});

describe("Monthly Summary 2×2 Dashboard, Google Sheet Auto-Refresh & Permissions", () => {
  it("renders the 4 sections in a 2×2 layout, highlights highest/lowest employees, excludes timelines & Internal/External Quality, and auto-refreshes when the Google Sheet updates", async () => {
    const { adminId, userId, adminMe, memberMe, team } = resetAndSeedStore();
    const sheetUrl = "https://docs.google.com/spreadsheets/d/liveDashboardSheet/edit#gid=0";

    const csvV1 = [
      "Overall Team Production %,91.0%",
      "Overall Team Minus %,9.0%",
      "Overall Team Quality %,96.5%",
      "Overall Quality Minus %,3.5%",
      "",
      "Employee,Productivity %,Minus %,Internal Quality %,External Quality %,Overall Quality %",
      "Asha Member,96.0%,4.0%,80.0%,82.0%,98.0%",
      "Ravi Kumar,84.0%,16.0%,99.0%,99.0%,94.0%",
      "Kiran QC,93.0%,7.0%,85.0%,88.0%,97.0%",
    ].join("\n");

    const csvV2Updated = [
      "Overall Team Production %,95.5%",
      "Overall Team Minus %,4.5%",
      "Overall Team Quality %,98.4%",
      "Overall Quality Minus %,1.6%",
      "",
      "Employee,Productivity %,Minus %,Internal Quality %,External Quality %,Overall Quality %",
      "Asha Member,91.0%,9.0%,80.0%,82.0%,96.0%",
      "Ravi Kumar,99.2%,0.8%,85.0%,85.0%,99.4%",
      "Kiran QC,95.0%,5.0%,88.0%,88.0%,98.1%",
    ].join("\n");

    const fetchMock = vi.mocked(fetchMonthlyGoogleSheetCsv);
    fetchMock.mockResolvedValue({ csvText: csvV1 });

    await supabase.auth.signInWithPassword({
      email: "admin1@matchqa.internal",
      password: "password123",
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const adminRender = render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={adminId}>
          <MonthlySummaryPage me={adminMe} />
        </ShellProvider>
      </QueryClientProvider>,
    );

    // Connect Google Sheet using Admin bar / quick connect flow
    fireEvent.change(screen.getByLabelText("Select month"), { target: { value: "11" } });
    const connectBtns = await screen.findAllByRole("button", { name: "Connect Google Sheet" });
    fireEvent.click(connectBtns[0]!);

    const urlInput = await screen.findByLabelText(/Google Sheet Link for November 2026/i);
    fireEvent.change(urlInput, { target: { value: sheetUrl } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Save & Sync Sheet/i }));
    });

    // Verify 2x2 grid and all 4 required sections exist
    const quadGrid = await screen.findByTestId("monthly-summary-quad-grid");
    expect(quadGrid).toBeInTheDocument();

    expect(screen.getByRole("heading", { name: "Overall Team Production" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Overall Team Quality" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Individual Productivity" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Individual Quality" })).toBeInTheDocument();

    // Summary boxes + 4 charts
    expect(screen.getByText("Overall Team Production Percentage")).toBeInTheDocument();
    expect(screen.getByText("Overall Team Minus / Deficit Percentage")).toBeInTheDocument();
    expect(screen.getByText("Overall Team Quality Percentage")).toBeInTheDocument();
    expect(screen.getByText("Overall Quality Minus / Deficit Percentage")).toBeInTheDocument();
    expect(screen.getByLabelText("Overall team production chart")).toBeInTheDocument();
    expect(screen.getByLabelText("Overall team quality chart")).toBeInTheDocument();
    expect(screen.getByLabelText("Individual productivity comparison chart")).toBeInTheDocument();
    expect(screen.getByLabelText("Individual quality comparison chart")).toBeInTheDocument();

    // Verify initial v1 KPI values
    expect(screen.getByText("91.0%")).toBeInTheDocument();
    expect(screen.getByText("9.0%")).toBeInTheDocument();
    expect(screen.getByText("96.5%")).toBeInTheDocument();
    expect(screen.getByText("3.5%")).toBeInTheDocument();

    // Verify Highest & Lowest employee highlights in Individual Productivity & Individual Quality tables
    const prodSection = screen
      .getByRole("heading", { name: "Individual Productivity" })
      .closest("section")!;
    const qualSection = screen
      .getByRole("heading", { name: "Individual Quality" })
      .closest("section")!;

    const ashaProdRow = within(prodSection).getByText("Asha Member").closest("tr")!;
    const raviProdRow = within(prodSection).getByText("Ravi Kumar").closest("tr")!;
    expect(ashaProdRow).toHaveClass("ms-row-highest");
    expect(raviProdRow).toHaveClass("ms-row-lowest");

    const ashaQualRow = within(qualSection).getByText("Asha Member").closest("tr")!;
    const raviQualRow = within(qualSection).getByText("Ravi Kumar").closest("tr")!;
    expect(ashaQualRow).toHaveClass("ms-row-highest");
    expect(raviQualRow).toHaveClass("ms-row-lowest");

    // Verify zero timelines and zero Internal / External Quality
    expect(screen.queryByLabelText("Daily production chart")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/comparison chart.*monthly team/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Internal Quality/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/External Quality/i)).not.toBeInTheDocument();

    // Google Sheet updates -> triggers auto-refresh on focus/poll and flips rankings + percentages
    fetchMock.mockResolvedValue({ csvText: csvV2Updated });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });

    await waitFor(() => {
      expect(screen.getByText("95.5%")).toBeInTheDocument();
      expect(screen.getByText("98.4%")).toBeInTheDocument();
    });

    // Ravi Kumar moved to Highest in both tables, Asha Member moved to Lowest
    expect(within(prodSection).getByText("Ravi Kumar").closest("tr")).toHaveClass("ms-row-highest");
    expect(within(prodSection).getByText("Asha Member").closest("tr")).toHaveClass("ms-row-lowest");
    expect(within(qualSection).getByText("Ravi Kumar").closest("tr")).toHaveClass("ms-row-highest");
    expect(within(qualSection).getByText("Asha Member").closest("tr")).toHaveClass("ms-row-lowest");

    // Normal User opens Monthly Summary -> sees read-only dashboard + auto-refreshed data + /preview sheet iframe
    adminRender.unmount();
    await supabase.auth.signOut();
    await supabase.auth.signInWithPassword({
      email: "member1@matchqa.internal",
      password: "password123",
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={userId}>
          <MonthlySummaryPage me={memberMe} />
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Read-only team view")).toBeInTheDocument();
    expect(await screen.findByText("95.5%")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Connect Google Sheet/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit Data/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Configure & Sync/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Google Sheet \(Connected\)/i }));
    const memberFrame = await screen.findByTitle("Monthly Summary Google Sheet - November 2026");
    expect(memberFrame.getAttribute("src")).toBe(
      "https://docs.google.com/spreadsheets/d/liveDashboardSheet/preview?gid=0",
    );
    expect(screen.queryByRole("button", { name: /Sync Now/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Open in Google Sheets/i })).not.toBeInTheDocument();
    expect(team).toHaveLength(3);
  });

  it("gives QC members read-only Monthly Summary access without editing controls", () => {
    const { adminId, qcMe, team } = resetAndSeedStore();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={qcMe.id}>
          <MonthlySummaryView
            me={qcMe}
            summaries={[
              {
                ...createEmptyMonthlyInput(2026, 11),
                id: "ms-qc",
                sheetUrl: "",
                teamPercentages: {
                  overallProductionPercentage: 90,
                  overallProductionMinusPercentage: 10,
                  overallQualityPercentage: 96,
                  overallQualityMinusPercentage: 4,
                },
                updatedBy: adminId,
                updatedByUsername: "Admin Lead",
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ]}
            team={team}
          />
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText("Read-only team view")).toBeInTheDocument();
    expect(screen.getByText("90.0%")).toBeInTheDocument();
    expect(screen.getByText("96.0%")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit Data/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Connect Google Sheet/i })).not.toBeInTheDocument();
  });

  it("removes the separate Monthly Summary link from Sidebar and SidebarRail now that Overview hosts it", () => {
    const { memberMe } = resetAndSeedStore();

    render(
      <ShellProvider userId={memberMe.id}>
        <Sidebar me={memberMe} projects={[]} unreadQueries={0} onLogout={vi.fn()} />
        <SidebarRail
          me={memberMe}
          projects={[]}
          unreadQueries={0}
          sidebarOpen={false}
          onToggleSidebar={vi.fn()}
        />
      </ShellProvider>,
    );

    expect(screen.queryByRole("link", { name: /Monthly Summary/i })).not.toBeInTheDocument();
    const dashboardLinks = screen.getAllByRole("link", { name: /Dashboard/i });
    expect(dashboardLinks.length).toBeGreaterThanOrEqual(2);
    for (const link of dashboardLinks) {
      expect(link).toHaveAttribute("href", "/dashboard");
    }
  });

  it("provides Admin-only separate employee visibility controls for Productivity & Quality, updates tables/rankings immediately, preserves team calculations and hidden DB data, and hides controls from non-admins", async () => {
    const { store, adminId, userId, adminMe, memberMe, team } = resetAndSeedStore();

    const csv = [
      "Employee,Productivity %,Minus %,Overall Quality %",
      "Asha Member,96.0%,4.0%,100.00%",
      "Kiran QC,90.0%,10.0%,98.50%",
      "Ravi Kumar,82.0%,18.0%,96.00%",
    ].join("\n");

    const parsed = parseSpreadsheetTextToMonthlyData(csv, 2026, 11, team);
    const seedInput = mergeParsedSheetIntoInput(createEmptyMonthlyInput(2026, 11), parsed, {
      replaceFromSheet: true,
    });

    await supabase.auth.signInWithPassword({
      email: "admin1@matchqa.internal",
      password: "password123",
    });
    await saveMonthlySummary(seedInput, { userId: adminId, actorName: "Admin Lead" });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const adminView = render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={adminId}>
          <MonthlySummaryPage me={adminMe} />
        </ShellProvider>
      </QueryClientProvider>,
    );

    const prodSection = (
      await screen.findByRole("heading", { name: "Individual Productivity" })
    ).closest("section")!;
    const qualSection = screen
      .getByRole("heading", { name: "Individual Quality" })
      .closest("section")!;
    const teamProdSection = screen
      .getByRole("heading", { name: "Overall Team Production" })
      .closest("section")!;
    const teamQualSection = screen
      .getByRole("heading", { name: "Overall Team Quality" })
      .closest("section")!;

    // Overall Team Production = avg(96, 90, 82) = 89.3%, Minus = 10.7%
    // Overall Team Quality = avg(100, 98.5, 96) = 98.17%, Minus = 1.83%
    expect(within(teamProdSection).getByText("89.3%")).toBeInTheDocument();
    expect(within(teamProdSection).getByText("10.7%")).toBeInTheDocument();
    expect(within(teamQualSection).getByText("98.17%")).toBeInTheDocument();
    expect(within(teamQualSection).getByText("1.83%")).toBeInTheDocument();

    // Open Productivity visibility panel and hide Asha Member (96% highest) ONLY from Productivity
    fireEvent.click(
      screen.getByRole("button", { name: "Filter Individual Productivity employees" }),
    );
    const prodVisPanel = screen.getByRole("region", {
      name: "Individual Productivity employee visibility",
    });
    await act(async () => {
      fireEvent.click(
        within(prodVisPanel).getByLabelText("Show Asha Member in Individual Productivity"),
      );
    });
    fireEvent.click(within(prodVisPanel).getByRole("button", { name: "Done" }));

    // Individual Productivity immediately hides Asha Member and recalculates Highest -> Kiran QC!
    expect(within(prodSection).queryByText("Asha Member")).not.toBeInTheDocument();
    expect(within(prodSection).getByText("Kiran QC").closest("tr")).toHaveClass("ms-row-highest");
    expect(within(prodSection).getByText("Ravi Kumar").closest("tr")).toHaveClass("ms-row-lowest");
    expect(within(prodSection).getByText("2 of 3 shown")).toBeInTheDocument();

    // Individual Quality is independent and still shows all 3 employees (Asha Member still highest)
    expect(within(qualSection).getByText("Asha Member").closest("tr")).toHaveClass(
      "ms-row-highest",
    );
    expect(within(qualSection).getByText("3 employees")).toBeInTheDocument();

    // Now open Quality visibility panel and hide Ravi Kumar (96% lowest) ONLY from Quality
    fireEvent.click(screen.getByRole("button", { name: "Filter Individual Quality employees" }));
    const qualVisPanel = screen.getByRole("region", {
      name: "Individual Quality employee visibility",
    });
    await act(async () => {
      fireEvent.click(within(qualVisPanel).getByLabelText("Show Ravi Kumar in Individual Quality"));
    });
    fireEvent.click(within(qualVisPanel).getByRole("button", { name: "Done" }));

    expect(within(qualSection).queryByText("Ravi Kumar")).not.toBeInTheDocument();
    expect(within(qualSection).getByText("Asha Member").closest("tr")).toHaveClass(
      "ms-row-highest",
    );
    expect(within(qualSection).getByText("Kiran QC").closest("tr")).toHaveClass("ms-row-lowest");

    // Overall Team Production & Overall Team Quality calculations MUST remain untouched
    expect(within(teamProdSection).getByText("89.3%")).toBeInTheDocument();
    expect(within(teamQualSection).getByText("98.17%")).toBeInTheDocument();

    // Underlying data for all 3 employees remains safely stored in Supabase (even hidden employees)
    const persistedMetrics = store.tables.monthly_summaries[0]?.["user_metrics"] as Array<
      Record<string, unknown>
    >;
    expect(persistedMetrics).toHaveLength(3);
    expect(
      persistedMetrics.find((m) => m["displayName"] === "Asha Member")?.["hideProductivity"],
    ).toBe(true);
    expect(persistedMetrics.find((m) => m["displayName"] === "Ravi Kumar")?.["hideQuality"]).toBe(
      true,
    );

    // Chart Comparison <-> Ranking toggles work cleanly
    const prodModeGroup = within(prodSection).getByRole("group", {
      name: "Productivity chart view",
    });
    fireEvent.click(within(prodModeGroup).getByRole("button", { name: "Ranking" }));
    expect(within(prodSection).getByText(/Employee ranking from highest/i)).toBeInTheDocument();

    const qualModeGroup = within(qualSection).getByRole("group", { name: "Quality chart view" });
    fireEvent.click(within(qualModeGroup).getByRole("button", { name: "Ranking" }));
    expect(within(qualSection).getByText(/Quality ranking from highest/i)).toBeInTheDocument();

    // Google Sheet sync preserves Admin visibility selections
    const resynced = mergeParsedSheetIntoInput(
      {
        ...seedInput,
        userMetrics: persistedMetrics as unknown as typeof seedInput.userMetrics,
      },
      parsed,
      { replaceFromSheet: true },
    );
    expect(
      resynced.userMetrics.find((u) => u.displayName === "Asha Member")?.hideProductivity,
    ).toBe(true);
    expect(resynced.userMetrics.find((u) => u.displayName === "Ravi Kumar")?.hideQuality).toBe(
      true,
    );

    // Normal user views dashboard: NO visibility filter buttons rendered, respects Admin visibility choices
    adminView.unmount();
    await supabase.auth.signOut();
    await supabase.auth.signInWithPassword({
      email: "member1@matchqa.internal",
      password: "password123",
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={userId}>
          <MonthlySummaryPage me={memberMe} />
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Read-only team view")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Filter Individual Productivity employees" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Filter Individual Quality employees" }),
    ).not.toBeInTheDocument();

    const memberProd = screen
      .getByRole("heading", { name: "Individual Productivity" })
      .closest("section")!;
    const memberQual = screen
      .getByRole("heading", { name: "Individual Quality" })
      .closest("section")!;
    expect(within(memberProd).queryByText("Asha Member")).not.toBeInTheDocument();
    expect(within(memberQual).queryByText("Ravi Kumar")).not.toBeInTheDocument();
  });

  it("renders the Adlaro 360 logo header, dynamic Hello welcome message, and Monthly Summary title", () => {
    const { adminId, adminMe, userId, memberMe, qcMe } = resetAndSeedStore();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const firstView = render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={adminId}>
          <MonthlySummaryPage me={adminMe} />
        </ShellProvider>
      </QueryClientProvider>,
    );

    const hero = screen.getByRole("region", { name: "Adlaro 360 header" });
    const logo = within(hero).getByRole("img", { name: "Adlaro 360 logo" });
    expect(logo).toHaveAttribute("src", "/assets/adlaro-365-logo.jpg");
    expect(within(hero).getByText("Adlaro 360")).toBeInTheDocument();
    expect(hero).toHaveTextContent("Hello ✨ Admin Lead!");

    const monthlySummaryHeading = screen.getByRole("heading", {
      name: "Monthly Summary",
      level: 1,
    });
    expect(
      hero.compareDocumentPosition(monthlySummaryHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    firstView.unmount();

    const memberView = render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={userId}>
          <MonthlySummaryPage me={memberMe} />
        </ShellProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByRole("region", { name: "Adlaro 360 header" })).toHaveTextContent(
      "Hello ✨ Asha Member!",
    );
    memberView.unmount();

    const qcView = render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={qcMe.id}>
          <MonthlySummaryPage me={{ ...qcMe, name: "   " }} />
        </ShellProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByRole("region", { name: "Adlaro 360 header" })).toHaveTextContent(
      `Hello ✨ ${qcMe.username}!`,
    );
    qcView.unmount();
  });
});
