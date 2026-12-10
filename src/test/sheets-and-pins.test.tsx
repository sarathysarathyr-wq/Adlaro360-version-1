import { Suspense } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Sidebar, SidebarRail } from "@/components/matchqa/Sidebar";
import { ShellProvider } from "@/components/matchqa/shell-context";
import { createMockSupabaseClient } from "@/integrations/supabase/mock-client";
import {
  executeMockAuth,
  executeMockQuery,
  getMockStore,
} from "@/integrations/supabase/mock-store";
import { sheetEmbedUrl } from "@/lib/sheets-rules";
import { supabase } from "@/integrations/supabase/client";
import type { Me, Project } from "@/lib/types";

const routeContextState: {
  me: Me;
  sheetId: string;
  pathname: string;
  outletContent: React.ReactNode;
} = {
  me: { id: "user-1", username: "member1", name: "Ravi Member", role: "user", isActive: true },
  sheetId: "sheet-1",
  pathname: "/dashboard",
  outletContent: null,
};

vi.mock("@/integrations/supabase/client", async () => {
  const { createMockSupabaseClient: createMock } =
    await import("@/integrations/supabase/mock-client");
  return { supabase: createMock() };
});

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
  Outlet: () => <>{routeContextState.outletContent}</>,
  useRouterState: (opts?: {
    select?: (state: {
      location: { pathname: string; search: Record<string, unknown> };
    }) => unknown;
  }) => {
    const state = { location: { pathname: routeContextState.pathname, search: {} } };
    return opts?.select ? opts.select(state) : routeContextState.pathname;
  },
  useNavigate: () => mockNavigate,
  createFileRoute: () => (options: Record<string, unknown>) => ({
    ...options,
    options,
    useParams: () => ({ sheetId: routeContextState.sheetId }),
    useRouteContext: () => ({ me: routeContextState.me }),
  }),
}));

vi.mock("@/lib/meet.functions", () => ({
  getIncomingMeetCalls: vi.fn().mockResolvedValue([]),
  respondToMeetInvite: vi.fn().mockResolvedValue({ ok: true }),
  getGoogleMeetState: vi.fn().mockResolvedValue(null),
  respondToGoogleMeetCall: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/lib/usePushNotifications", () => ({
  usePushNotifications: () => ({
    ready: false,
    kind: "unsupported",
    permission: "default",
    subscribed: false,
    busy: false,
    error: null,
  }),
  turnOnPushNotifications: vi.fn(),
  turnOffPushNotifications: vi.fn(),
  startPushNotifications: vi.fn(),
}));

const PROJECTS: Project[] = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Staples",
    website: "staples.com",
    instructions: "",
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Target",
    website: "target.com",
    instructions: "",
  },
];

function resetStore() {
  const store = getMockStore();
  store.authUsers = [];
  store.tables.profiles = [];
  store.tables.user_roles = [];
  store.tables.sheets = [];
  store.tables.projects = [];
  store.tables.project_members = [];
  store.tables.qd_messages = [];
  window.localStorage.clear();
  return store;
}

function seedUsersAndSheet() {
  const store = resetStore();

  const adminRes = executeMockAuth({
    kind: "auth",
    action: "adminCreateUser",
    email: "admin1@matchqa.internal",
    password: "password123",
    username: "admin1",
  });
  const adminId = (adminRes.data as { user: { id: string } }).user.id;

  const memberRes = executeMockAuth({
    kind: "auth",
    action: "adminCreateUser",
    email: "member1@matchqa.internal",
    password: "password123",
    username: "member1",
  });
  const memberId = (memberRes.data as { user: { id: string } }).user.id;

  const qcRes = executeMockAuth({
    kind: "auth",
    action: "adminCreateUser",
    email: "qc1@matchqa.internal",
    password: "password123",
    username: "qc1",
  });
  const qcId = (qcRes.data as { user: { id: string } }).user.id;

  store.tables.profiles.push(
    { id: adminId, username: "admin1", full_name: "Admin One", is_active: true },
    { id: memberId, username: "member1", full_name: "Ravi Member", is_active: true },
    { id: qcId, username: "qc1", full_name: "Priya QC", is_active: true },
  );
  store.tables.user_roles.push(
    { id: "r-admin", user_id: adminId, role: "admin" },
    { id: "r-member", user_id: memberId, role: "user" },
    { id: "r-qc", user_id: qcId, role: "qc" },
  );

  const originalUrl = "https://docs.google.com/spreadsheets/d/abc_123-XYZ/edit#gid=42";
  store.tables.sheets.push({
    id: "sheet-1",
    name: "Q4 Tracking",
    url: originalUrl,
    description: "Shared sheet",
    created_by: adminId,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });

  return { store, adminId, memberId, qcId, originalUrl };
}

beforeEach(() => {
  resetStore();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Google Sheets direct edit access & saved URL protection", () => {
  it("opens shared sheet in /edit mode for team members with zero View Only / permission popup and protects saved URL", async () => {
    const { store, adminId, memberId, qcId, originalUrl } = seedUsersAndSheet();
    await supabase.auth.signInWithPassword({
      email: "member1@matchqa.internal",
      password: "password123",
    });

    const { Route: SheetDetailRoute } =
      await import("@/routes/_authenticated/_shell/sheets.$sheetId");
    const SheetViewer = (SheetDetailRoute as unknown as { component: React.ComponentType })
      .component;

    routeContextState.me = {
      id: memberId,
      username: "member1",
      name: "Ravi Member",
      role: "user",
      isActive: true,
    };
    routeContextState.sheetId = "sheet-1";

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={memberId}>
          <Suspense fallback={<div>Loading...</div>}>
            <SheetViewer />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    const frame = await screen.findByTitle("Q4 Tracking");
    expect(frame.getAttribute("src")).toBe(
      "https://docs.google.com/spreadsheets/d/abc_123-XYZ/edit#gid=42",
    );
    expect(screen.queryByRole("heading", { name: "Q4 Tracking" })).not.toBeInTheDocument();
    const sheetsNav = screen.getByRole("navigation", { name: "Sheets" });
    expect(within(sheetsNav).getByRole("link", { name: "Q4 Tracking" })).toHaveAttribute(
      "href",
      "/sheets/sheet-1",
    );
    expect(within(sheetsNav).getByRole("link", { name: "Q4 Tracking" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Open in Google Sheets" })).toHaveAttribute(
      "href",
      originalUrl,
    );
    expect(screen.queryByText(/View only/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit details" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Ask an admin to turn on Google editor/i)).not.toBeInTheDocument();

    expect(sheetEmbedUrl(originalUrl, "qc")).toBe(
      "https://docs.google.com/spreadsheets/d/abc_123-XYZ/edit#gid=42",
    );

    // Non-admin team members (user & qc) cannot modify or replace the saved Sheet URL in the database
    const memberUpdate = executeMockQuery({
      kind: "query",
      table: "sheets",
      action: "update",
      payload: { url: "https://docs.google.com/spreadsheets/d/hijacked/edit" },
      filters: [{ type: "eq", column: "id", value: "sheet-1" }],
      actorUserId: memberId,
    });
    expect(memberUpdate.error?.code).toBe("42501");

    const qcUpdate = executeMockQuery({
      kind: "query",
      table: "sheets",
      action: "update",
      payload: { url: "https://docs.google.com/spreadsheets/d/hijacked/edit" },
      filters: [{ type: "eq", column: "id", value: "sheet-1" }],
      actorUserId: qcId,
    });
    expect(qcUpdate.error?.code).toBe("42501");

    expect(store.tables.sheets[0]?.["url"]).toBe(originalUrl);

    // Admin retains permission to update the saved Sheet URL and sees admin controls without duplicate header
    cleanup();
    await supabase.auth.signInWithPassword({
      email: "admin1@matchqa.internal",
      password: "password123",
    });
    routeContextState.me = {
      id: adminId,
      username: "admin1",
      name: "Admin One",
      role: "admin",
      isActive: true,
    };
    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={adminId}>
          <Suspense fallback={<div>Loading...</div>}>
            <SheetViewer />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByTitle("Q4 Tracking")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Q4 Tracking" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open in Google Sheets" })).toHaveAttribute(
      "href",
      originalUrl,
    );
    expect(screen.getByRole("button", { name: "Edit details" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();

    const adminUpdate = executeMockQuery({
      kind: "query",
      table: "sheets",
      action: "update",
      payload: { name: "Q4 Tracking Updated" },
      filters: [{ type: "eq", column: "id", value: "sheet-1" }],
      actorUserId: adminId,
    });
    expect(adminUpdate.error).toBeNull();
    expect(store.tables.sheets[0]?.["name"]).toBe("Q4 Tracking Updated");
  });

  it("renders only sheets in the top horizontal strip and hides Add/Edit/Remove URL controls for non-admins", async () => {
    const { store, adminId, memberId } = seedUsersAndSheet();
    store.tables.sheets.push({
      id: "sheet-2",
      name: "Inventory Audit",
      url: "https://docs.google.com/spreadsheets/d/def_456-UVW/edit#gid=0",
      description: "Weekly stock check",
      created_by: adminId,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    await supabase.auth.signInWithPassword({
      email: "member1@matchqa.internal",
      password: "password123",
    });

    const { Route: SheetsIndexRoute } = await import("@/routes/_authenticated/_shell/sheets.index");
    const SheetsList = (SheetsIndexRoute as unknown as { component: React.ComponentType })
      .component;

    routeContextState.me = {
      id: memberId,
      username: "member1",
      name: "Ravi Member",
      role: "user",
      isActive: true,
    };
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={memberId}>
          <Suspense fallback={<div>Loading...</div>}>
            <SheetsList />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    const sheetsNav = await screen.findByRole("navigation", { name: "Sheets" });
    const tabLinks = within(sheetsNav).getAllByRole("link");
    expect(tabLinks).toHaveLength(2);
    expect(tabLinks[0]).toHaveTextContent("Q4 Tracking");
    expect(tabLinks[0]).toHaveAttribute("href", "/sheets/sheet-1");
    expect(tabLinks[0]).toHaveAttribute("aria-current", "page");
    expect(tabLinks[1]).toHaveTextContent("Inventory Audit");
    expect(tabLinks[1]).toHaveAttribute("href", "/sheets/sheet-2");

    expect(screen.getByRole("link", { name: "Match QA" })).toHaveAttribute("href", "/dashboard");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Sheets" })).not.toBeInTheDocument();
    expect(await screen.findByTitle("Q4 Tracking")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open in Google Sheets" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "+ Add sheet" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit details" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();

    // User can reorder sheet tabs by priority independently
    fireEvent.click(screen.getByRole("button", { name: "Order" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Inventory Audit higher priority" }));
    const reorderedLinks = within(screen.getByRole("navigation", { name: "Sheets" })).getAllByRole(
      "link",
    );
    expect(reorderedLinks.map((el) => el.textContent)).toEqual(["Inventory Audit", "Q4 Tracking"]);
  });

  it("saves each user's last active sheet, row, column, and scroll position independently without sharing across users", async () => {
    const { store, adminId, memberId, qcId } = seedUsersAndSheet();
    store.tables.sheets.push({
      id: "sheet-2",
      name: "Inventory Audit",
      url: "https://docs.google.com/spreadsheets/d/def_456-UVW/edit#gid=0",
      description: "Weekly stock check",
      created_by: adminId,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const { Route: SheetDetailRoute } =
      await import("@/routes/_authenticated/_shell/sheets.$sheetId");
    const SheetViewer = (SheetDetailRoute as unknown as { component: React.ComponentType })
      .component;
    const { Route: SheetsIndexRoute } = await import("@/routes/_authenticated/_shell/sheets.index");
    const SheetsList = (SheetsIndexRoute as unknown as { component: React.ComponentType })
      .component;

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    // User A opens sheet-2, saves Col D Row 85, and scrolls
    await supabase.auth.signInWithPassword({
      email: "member1@matchqa.internal",
      password: "password123",
    });
    routeContextState.me = {
      id: memberId,
      username: "member1",
      name: "Ravi Member",
      role: "user",
      isActive: true,
    };
    routeContextState.sheetId = "sheet-2";

    const viewA = render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={memberId}>
          <Suspense fallback={<div>Loading...</div>}>
            <SheetViewer />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    const frameA = await screen.findByTitle("Inventory Audit");
    expect(frameA.getAttribute("src")).toBe(
      "https://docs.google.com/spreadsheets/d/def_456-UVW/edit#gid=0",
    );

    fireEvent.click(screen.getByRole("button", { name: "Row and column position" }));
    fireEvent.change(screen.getByLabelText("Column"), { target: { value: "d" } });
    fireEvent.change(screen.getByLabelText("Row"), { target: { value: "85" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByTitle("Inventory Audit").getAttribute("src")).toBe(
        "https://docs.google.com/spreadsheets/d/def_456-UVW/edit#gid=0&range=D85",
      );
    });

    const bodyA = viewA.container.querySelector(".sheets-body") as HTMLDivElement;
    Object.defineProperty(bodyA, "scrollLeft", { value: 140, configurable: true });
    Object.defineProperty(bodyA, "scrollTop", { value: 520, configurable: true });
    fireEvent.scroll(bodyA);

    // User A navigates away (e.g. Queries) and returns to /sheets -> restores sheet-2, D85, and scroll (140, 520)
    viewA.unmount();

    const scrollToSpy = vi.fn();
    HTMLElement.prototype.scrollTo = scrollToSpy;
    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(0);
      return 1;
    });

    const returnA = render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={memberId}>
          <Suspense fallback={<div>Loading...</div>}>
            <SheetsList />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    const restoredFrame = await screen.findByTitle("Inventory Audit");
    expect(restoredFrame.getAttribute("src")).toBe(
      "https://docs.google.com/spreadsheets/d/def_456-UVW/edit#gid=0&range=D85",
    );
    expect(scrollToSpy).toHaveBeenCalledWith(140, 520);
    const sheetsNavA = screen.getByRole("navigation", { name: "Sheets" });
    expect(within(sheetsNavA).getByRole("link", { name: "Inventory Audit" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    // Verify User B (qc1) has completely isolated state and does not inherit User A's active sheet or position
    returnA.unmount();
    rafSpy.mockRestore();
    await supabase.auth.signOut();
    await supabase.auth.signInWithPassword({
      email: "qc1@matchqa.internal",
      password: "password123",
    });
    routeContextState.me = {
      id: qcId,
      username: "qc1",
      name: "Priya QC",
      role: "qc",
      isActive: true,
    };

    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={qcId}>
          <Suspense fallback={<div>Loading...</div>}>
            <SheetsList />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    const frameB = await screen.findByTitle("Q4 Tracking");
    expect(frameB.getAttribute("src")).toBe(
      "https://docs.google.com/spreadsheets/d/abc_123-XYZ/edit#gid=42",
    );
    expect(screen.queryByText("D85")).not.toBeInTheDocument();
  });

  it("displays all Admin-uploaded sheets globally on Queries and all other shell pages, updates live, and avoids duplicate bars on /sheets", async () => {
    const { store, adminId, memberId } = seedUsersAndSheet();
    store.tables.sheets = [1, 2, 3, 4, 5].map((num) => ({
      id: `sheet-${num}`,
      name: `Sheet ${num}`,
      url: `https://docs.google.com/spreadsheets/d/sheet_${num}_id/edit#gid=${num}`,
      description: `Description ${num}`,
      created_by: adminId,
      created_at: new Date(Date.now() - (5 - num) * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    }));

    await supabase.auth.signInWithPassword({
      email: "member1@matchqa.internal",
      password: "password123",
    });
    routeContextState.me = {
      id: memberId,
      username: "member1",
      name: "Ravi Member",
      role: "user",
      isActive: true,
    };

    const { Route: ShellRoute } = await import("@/routes/_authenticated/_shell");
    const ShellLayout = (ShellRoute as unknown as { component: React.ComponentType }).component;
    const { Route: SheetDetailRoute } =
      await import("@/routes/_authenticated/_shell/sheets.$sheetId");
    const SheetViewer = (SheetDetailRoute as unknown as { component: React.ComponentType })
      .component;
    const { saveSheet } = await import("@/lib/sheets");

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // Pre-seed required queries for Shell
    queryClient.setQueryData(["projects"], PROJECTS);

    // 1. User is on Queries (/queries): all 5 sheets must be visible at the top and link directly to /sheets/$sheetId
    routeContextState.pathname = "/queries";
    routeContextState.outletContent = <div data-testid="queries-view">Queries Page Content</div>;

    const queriesRender = render(
      <QueryClientProvider client={queryClient}>
        <Suspense fallback={<div>Loading...</div>}>
          <ShellLayout />
        </Suspense>
      </QueryClientProvider>,
    );

    const sheetsNavOnQueries = await screen.findByRole("navigation", { name: "Sheets" });
    const queryTabs = within(sheetsNavOnQueries).getAllByRole("link");
    expect(queryTabs).toHaveLength(5);
    for (let i = 1; i <= 5; i += 1) {
      const tab = queryTabs.find((el) => el.textContent === `Sheet ${i}`);
      expect(tab).toBeDefined();
      expect(tab).toHaveAttribute("href", `/sheets/sheet-${i}`);
    }
    expect(screen.getByTestId("queries-view")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Match QA" })).toHaveAttribute("aria-current", "page");

    // 2. While user stays on Queries, Admin uploads a 6th sheet -> global top bar updates automatically
    await act(async () => {
      await supabase.auth.signOut();
      await supabase.auth.signInWithPassword({
        email: "admin1@matchqa.internal",
        password: "password123",
      });
      await saveSheet(null, {
        name: "Sheet 6 Live",
        url: "https://docs.google.com/spreadsheets/d/sheet_6_id/edit#gid=6",
        description: "Live added sheet",
      });
    });

    await waitFor(() => {
      const updatedTabs = within(screen.getByRole("navigation", { name: "Sheets" })).getAllByRole(
        "link",
      );
      expect(updatedTabs.map((el) => el.textContent)).toContain("Sheet 6 Live");
    });

    // 3. Navigate to /meet -> all sheet tabs remain visible
    queriesRender.unmount();
    routeContextState.pathname = "/meet";
    routeContextState.outletContent = <div data-testid="meet-view">Meet Space Content</div>;

    const meetRender = render(
      <QueryClientProvider client={queryClient}>
        <Suspense fallback={<div>Loading...</div>}>
          <ShellLayout />
        </Suspense>
      </QueryClientProvider>,
    );
    expect(await screen.findByTestId("meet-view")).toBeInTheDocument();
    expect(
      within(screen.getByRole("navigation", { name: "Sheets" })).getAllByRole("link"),
    ).toHaveLength(6);

    // 4. Open /sheets/sheet-3 directly inside ShellLayout -> single global tab bar, Sheet 3 active, actions portaled
    meetRender.unmount();
    routeContextState.pathname = "/sheets/sheet-3";
    routeContextState.sheetId = "sheet-3";
    routeContextState.me = {
      id: memberId,
      username: "member1",
      name: "Ravi Member",
      role: "user",
      isActive: true,
    };
    routeContextState.outletContent = <SheetViewer />;

    render(
      <QueryClientProvider client={queryClient}>
        <Suspense fallback={<div>Loading...</div>}>
          <ShellLayout />
        </Suspense>
      </QueryClientProvider>,
    );

    const frame = await screen.findByTitle("Sheet 3");
    expect(frame.getAttribute("src")).toBe(
      "https://docs.google.com/spreadsheets/d/sheet_3_id/edit#gid=3",
    );
    expect(screen.getAllByRole("navigation", { name: "Sheets" })).toHaveLength(1);
    const activeTab = within(screen.getByRole("navigation", { name: "Sheets" })).getByRole("link", {
      name: "Sheet 3",
    });
    expect(activeTab).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Open in Google Sheets" })).toBeInTheDocument();
  });
});

describe("Sidebar navigation & icon rail", () => {
  it("keeps Queries, Sheets, and AI Verification unpinnable with unified primary links without separate project sections", async () => {
    const { memberId } = seedUsersAndSheet();
    const memberMe: Me = {
      id: memberId,
      username: "member1",
      name: "Ravi Member",
      role: "user",
      isActive: true,
    };

    await supabase.auth.signInWithPassword({
      email: "member1@matchqa.internal",
      password: "password123",
    });

    render(
      <ShellProvider userId={memberId}>
        <Sidebar me={memberMe} projects={PROJECTS} unreadQueries={2} onLogout={vi.fn()} />
      </ShellProvider>,
    );

    expect(
      screen.queryByRole("button", { name: /Pin Queries|Unpin Queries/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Pin Sheets|Unpin Sheets/i }),
    ).not.toBeInTheDocument();

    const nav = screen.getByRole("navigation");
    expect(within(nav).getByRole("link", { name: /Queries/ })).toHaveAttribute("href", "/queries");
    expect(within(nav).getByRole("link", { name: /Sheets/ })).toHaveAttribute("href", "/sheets");
    expect(within(nav).getByRole("link", { name: /AI Verification/ })).toHaveAttribute(
      "href",
      "/ai-verification",
    );
    expect(within(nav).getByRole("link", { name: /AI Verification/ }).textContent).toContain("🤖");

    // Separate project pages/pin lists are consolidated into AI Verification
    expect(screen.queryByText("Pinned · Matching QA")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /All projects/i })).not.toBeInTheDocument();

    expect(createMockSupabaseClient()).toBeTruthy();
  });

  it("always displays SidebarRail page icons for direct navigation and toggles details on menu icon click", () => {
    const adminMe: Me = {
      id: "admin-1",
      username: "admin1",
      name: "Admin One",
      role: "admin",
      isActive: true,
    };
    const onToggleSidebar = vi.fn();

    render(
      <ShellProvider userId={adminMe.id}>
        <SidebarRail
          me={adminMe}
          projects={PROJECTS}
          unreadQueries={3}
          sidebarOpen={false}
          onToggleSidebar={onToggleSidebar}
        />
      </ShellProvider>,
    );

    const nav = screen.getByRole("navigation", { name: "Page icons" });
    expect(within(nav).getByRole("link", { name: "Overview" })).toHaveAttribute(
      "href",
      "/dashboard",
    );
    expect(within(nav).getByRole("link", { name: "Queries" })).toHaveAttribute("href", "/queries");
    expect(within(nav).getByRole("link", { name: "Sheets" })).toHaveAttribute("href", "/sheets");
    expect(within(nav).getByRole("link", { name: "Meet Space" })).toHaveAttribute("href", "/meet");
    expect(within(nav).getByRole("link", { name: "AI Verification" })).toHaveAttribute(
      "href",
      "/ai-verification",
    );
    expect(within(nav).getByText("🤖")).toBeInTheDocument();
    expect(within(nav).getByText("3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(onToggleSidebar).toHaveBeenCalledTimes(1);
  });
});
