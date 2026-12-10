import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShellProvider } from "@/components/matchqa/shell-context";
import type { Me } from "@/lib/types";

let mockRouteMe: Me | null = {
  id: "u1",
  username: "admin",
  name: "Sarathy",
  role: "admin",
  isActive: true,
};

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    ...options,
    options,
    useRouteContext: () => ({ me: mockRouteMe }),
  }),
  redirect: (opts: Record<string, unknown>) =>
    Object.assign(new Error("REDIRECT"), { redirect: opts }),
  useRouterState: () => "/dashboard",
}));

vi.mock("@/lib/matchqa-data", () => ({
  projectsQuery: () => ({
    queryKey: ["projects"],
    queryFn: async () => [],
  }),
  teamQuery: () => ({
    queryKey: ["team"],
    queryFn: async () => [],
  }),
}));

vi.mock("@/lib/monthly-summary", () => ({
  monthlySummariesQuery: () => ({
    queryKey: ["monthly-summaries"],
    queryFn: async () => [],
  }),
  saveMonthlySummary: vi.fn(),
  useLiveMonthlySummaries: vi.fn(),
}));

import { Route as DashboardRoute } from "@/routes/_authenticated/_shell/dashboard";

describe("Overview (/dashboard) with Monthly Summary content", () => {
  beforeEach(() => {
    mockRouteMe = {
      id: "u1",
      username: "admin",
      name: "Sarathy",
      role: "admin",
      isActive: true,
    };
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders the full Monthly Summary page content inside Overview (/dashboard)", async () => {
    const DashboardComponent = DashboardRoute.options.component as React.ComponentType;
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={mockRouteMe!.id}>
          <DashboardComponent />
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByRole("region", { name: "Adlaro 360 header" })).toHaveTextContent(
      "Hello ✨ Sarathy!",
    );
    expect(screen.getByRole("heading", { level: 1, name: "Monthly Summary" })).toBeInTheDocument();
  });

  it("uses username fallback on Overview (/dashboard)", () => {
    mockRouteMe = {
      id: "u2",
      username: "member1",
      name: "",
      role: "user",
      isActive: true,
    };
    const DashboardComponent = DashboardRoute.options.component as React.ComponentType;
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ShellProvider userId={mockRouteMe.id}>
          <DashboardComponent />
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByRole("region", { name: "Adlaro 360 header" })).toHaveTextContent(
      "Hello ✨ member1!",
    );
    expect(screen.getByRole("heading", { level: 1, name: "Monthly Summary" })).toBeInTheDocument();
  });
});
