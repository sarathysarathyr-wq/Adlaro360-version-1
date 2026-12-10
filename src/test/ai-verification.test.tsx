import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AiVerificationPage } from "@/components/ai-verification/AiVerificationPage";
import { Sidebar } from "@/components/matchqa/Sidebar";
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
  useRouterState: ({
    select,
  }: {
    select: (state: { location: { pathname: string } }) => unknown;
  }) => select({ location: { pathname: "/ai-verification" } }),
}));

const mockedRunProductMatch = vi.mocked(runProductMatch);

function seedWorkspace(role: "admin" | "qc" = "admin") {
  const store = getMockStore();
  store.authUsers = [];
  store.tables.profiles = [];
  store.tables.user_roles = [];
  store.tables.projects = [];
  store.tables.project_members = [];
  store.tables.match_logs = [];
  window.localStorage.clear();

  const authRes = executeMockAuth({
    kind: "auth",
    action: "adminCreateUser",
    email: `${role}@matchqa.internal`,
    password: "password123",
    username: role,
  });
  const userId = (authRes.data as { user: { id: string } }).user.id;
  store.tables.profiles.push({
    id: userId,
    username: role,
    full_name: role === "admin" ? "Workspace Admin" : "QC Reviewer",
    is_active: true,
  });
  store.tables.user_roles.push({ id: `role-${role}`, user_id: userId, role });

  store.tables.projects.push({
    id: "proj-verif",
    name: "AI Verification Amazon",
    website: "https://www.amazon.com/",
    instructions: "Brand and Model must match.",
    created_at: new Date().toISOString(),
  });
  store.tables.project_members.push({ project_id: "proj-verif", user_id: userId });

  store.tables.match_logs.push(
    {
      id: "log-1",
      project_id: "proj-verif",
      project_name: "AI Verification Amazon",
      user_id: userId,
      url1: "https://www.amazon.com/dp/B09XS7JWHH",
      url2: "https://www.bestbuy.com/site/6505727.p",
      verdict: "Correct",
      reason: "Brand and model matched cleanly.",
      attributes: null,
      created_at: new Date().toISOString(),
    },
    {
      id: "log-2",
      project_id: "proj-verif",
      project_name: "AI Verification Amazon",
      user_id: userId,
      url1: "https://www.amazon.com/dp/B001",
      url2: "https://www.target.com/p/A-99",
      verdict: "Wrong",
      reason: "Model differs across listings.",
      attributes: null,
      created_at: new Date(Date.now() - 60000).toISOString(),
    },
  );

  return {
    me: {
      id: userId,
      username: role,
      name: role === "admin" ? "Workspace Admin" : "QC Reviewer",
      role,
      isActive: true,
    } satisfies Me,
  };
}

describe("AI Verification page and navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("includes AI Verification link with robot icon in Sidebar and omits separate project pages", () => {
    const { me } = seedWorkspace("admin");
    render(
      <ShellProvider userId={me.id}>
        <Sidebar me={me} projects={[]} unreadQueries={0} onLogout={vi.fn()} />
      </ShellProvider>,
    );

    const navLink = screen.getByRole("link", { name: /AI Verification/i });
    expect(navLink).toHaveAttribute("href", "/ai-verification");
    expect(navLink).toHaveClass("active");
    expect(navLink.textContent).toContain("🤖");
    expect(screen.queryByRole("link", { name: /All projects/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Pinned · Matching QA")).not.toBeInTheDocument();
  });

  it("lets Admin create, open, and run projects directly inside AI Verification without leaving the page", async () => {
    const { me } = seedWorkspace("admin");
    await supabase.auth.signInWithPassword({
      email: "admin@matchqa.internal",
      password: "password123",
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={me.id}>
          <Suspense fallback={<div>Loading...</div>}>
            <AiVerificationPage me={me} />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("heading", { name: /AI Verification/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Projects \(1\)/i })).toBeInTheDocument();

    // Admin creates a new project right inside AI Verification
    fireEvent.click(screen.getByRole("button", { name: /New project/i }));
    const nameInput = await screen.findByPlaceholderText(/Staples Similarity/i);
    const websiteInput = screen.getByPlaceholderText(
      /https:\/\/www\.amazon\.com\/ or Staples\.com/i,
    );
    fireEvent.change(nameInput, { target: { value: "Best Buy QA" } });
    fireEvent.change(websiteInput, { target: { value: "https://www.bestbuy.com/" } });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /Projects \(2\)/i })).toBeInTheDocument();
    });

    // Newly created project opens immediately in AI Verification without navigating away
    expect(screen.getByLabelText("Project Rules")).toHaveValue(
      (screen.getByRole("option", { name: "Best Buy QA" }) as HTMLOptionElement).value,
    );

    // Switching to Projects tab and clicking Open on the original project opens it right here
    fireEvent.click(screen.getByRole("tab", { name: /Projects \(2\)/i }));
    const openButtons = screen.getAllByRole("button", { name: /^Open$/i });
    expect(openButtons.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(openButtons[0]!);

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /Excel \/ CSV Bulk Verification/i })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });
  });

  it("supports Bulk Verification, Single Verification, Rules, and Admin Verification History with confirmed deletion", async () => {
    const { me } = seedWorkspace("admin");
    await supabase.auth.signInWithPassword({
      email: "admin@matchqa.internal",
      password: "password123",
    });

    mockedRunProductMatch.mockResolvedValueOnce({
      verdict: "Correct",
      statusLabel: "CORRECT MATCH",
      comparisonMethod: "URL",
      reason: "Confirmed matching brand and model.",
      feedback: "Verified CORRECT MATCH via URL inspection.",
      attributes: null,
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={me.id}>
          <Suspense fallback={<div>Loading...</div>}>
            <AiVerificationPage me={me} />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("heading", { name: /AI Verification/i })).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: /Excel \/ CSV Bulk Verification/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Single Verification/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Verification Rules/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Verification History/i })).toBeInTheDocument();

    // Switch to Single Verification & run comparison
    fireEvent.click(screen.getByRole("tab", { name: /Single Verification/i }));
    fireEvent.change(screen.getByPlaceholderText("Optional product title for Product 1"), {
      target: { value: "Sony WH-1000XM5" },
    });
    fireEvent.change(screen.getByPlaceholderText("Optional product title for Product 2"), {
      target: { value: "Sony WH-1000XM5 Headphones" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));

    await waitFor(() => {
      expect(screen.getAllByText(/CORRECT MATCH/).length).toBeGreaterThanOrEqual(1);
    });

    // Switch to Verification Rules
    fireEvent.click(screen.getByRole("tab", { name: /Verification Rules/i }));
    expect(screen.getByText("Brand and Model must match.")).toBeInTheDocument();

    // Switch to Admin Verification History
    fireEvent.click(screen.getByRole("tab", { name: /Verification History/i }));
    await waitFor(() => {
      expect(screen.getByText("Brand and model matched cleanly.")).toBeInTheDocument();
      expect(screen.getByText("Model differs across listings.")).toBeInTheDocument();
    });

    // Filter by WRONG MATCH
    fireEvent.change(screen.getByLabelText("Filter by verification status"), {
      target: { value: "WRONG MATCH" },
    });
    expect(screen.queryByText("Brand and model matched cleanly.")).not.toBeInTheDocument();
    expect(screen.getByText("Model differs across listings.")).toBeInTheDocument();

    // Admin delete uses confirmation modal
    fireEvent.click(screen.getByRole("button", { name: "Delete verification record log-2" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Delete verification record?")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(screen.queryByText("Model differs across listings.")).not.toBeInTheDocument();
    });
  });

  it("shares all projects with non-admin users without hiding them and hides Verification History and New project", async () => {
    const { me } = seedWorkspace("qc");
    // Remove explicit project_members entry to prove projects are shared for all users even without manual assignment
    getMockStore().tables.project_members = [];
    await supabase.auth.signInWithPassword({
      email: "qc@matchqa.internal",
      password: "password123",
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={me.id}>
          <Suspense fallback={<div>Loading...</div>}>
            <AiVerificationPage me={me} />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("heading", { name: /AI Verification/i })).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: /Excel \/ CSV Bulk Verification/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Projects \(1\)/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "AI Verification Amazon" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Verification History/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /New project/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Projects \(1\)/i }));
    expect(screen.getByText("All users")).toBeInTheDocument();
  });

  it("automatically adds all team members to project_members when admin opens AI Verification or creates a project", async () => {
    const { me } = seedWorkspace("admin");
    const store = getMockStore();
    store.tables.project_members = [];
    store.tables.profiles.push({
      id: "member-shared-1",
      username: "sarathy",
      full_name: "Sarathy",
      is_active: true,
    });
    store.tables.user_roles.push({
      id: "role-member-shared-1",
      user_id: "member-shared-1",
      role: "user",
    });

    await supabase.auth.signInWithPassword({
      email: "admin@matchqa.internal",
      password: "password123",
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={me.id}>
          <Suspense fallback={<div>Loading...</div>}>
            <AiVerificationPage me={me} />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("heading", { name: /AI Verification/i })).toBeInTheDocument();

    await waitFor(() => {
      expect(
        store.tables.project_members.some(
          (m) => m["project_id"] === "proj-verif" && m["user_id"] === "member-shared-1",
        ),
      ).toBe(true);
    });
  });
});
