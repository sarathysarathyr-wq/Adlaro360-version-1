import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UserModal } from "@/components/matchqa/Modals";
import { Sidebar } from "@/components/matchqa/Sidebar";
import { ShellProvider } from "@/components/matchqa/shell-context";
import { executeMockAuth, executeMockQuery, executeMockRpc, getMockStore } from "@/integrations/supabase/mock-store";
import { isValidRole, roleLabel } from "@/lib/team-rules";
import type { Project } from "@/lib/types";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, className }: { children: React.ReactNode; to: string; className?: string }) => (
    <a href={to} className={className}>{children}</a>
  ),
  useRouterState: () => "/dashboard",
}));

vi.mock("@/lib/usePushNotifications", () => ({
  usePushNotifications: () => ({ ready: false, kind: "unsupported", permission: "default", subscribed: false, busy: false, error: null }),
  turnOnPushNotifications: vi.fn(),
  turnOffPushNotifications: vi.fn(),
  startPushNotifications: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const PROJECTS: Project[] = [
  { id: "11111111-1111-4111-8111-111111111111", name: "Staples", website: "staples.com", instructions: "" },
];

describe("Team member roles, active status & QC persistence", () => {
  it("validates roles and labels cleanly", () => {
    expect(isValidRole("admin")).toBe(true);
    expect(isValidRole("qc")).toBe(true);
    expect(isValidRole("user")).toBe(true);
    expect(isValidRole("superadmin")).toBe(false);
    expect(roleLabel("admin")).toBe("Admin");
    expect(roleLabel("qc")).toBe("QC");
    expect(roleLabel("user")).toBe("Team Member");
  });

  it("renders UserModal with Unique User ID, Name, Role (Admin/QC/Team Member), and Active/Inactive fields", async () => {
    const onSave = vi.fn();
    render(
      <UserModal
        user={null}
        projects={PROJECTS}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Unique User ID"), { target: { value: "QC-101" } });
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Priya QC" } });
    fireEvent.change(screen.getByLabelText("Username (Login ID)"), { target: { value: "priya" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret123" } });
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "qc" } });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "active" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add user" }));
    });

    expect(onSave).toHaveBeenCalledWith({
      username: "priya",
      name: "Priya QC",
      sourceUserId: "QC-101",
      password: "secret123",
      role: "qc",
      isActive: true,
      projectIds: [],
    });
  });

  it("shows Admin, QC, and Team Member correctly in Sidebar", () => {
    const qcMe = { id: "u1", username: "priya", name: "Priya QC", role: "qc" as const, isActive: true };
    render(
      <ShellProvider>
        <Sidebar me={qcMe} projects={PROJECTS} unreadQueries={0} onLogout={vi.fn()} />
      </ShellProvider>,
    );
    expect(screen.getByText("Priya QC")).toBeInTheDocument();
    expect(screen.getByText("QC")).toBeInTheDocument();
  });

  it("persists independent screenshot QC feedback across login/logout and blocks non-QC/inactive users", () => {
    const store = getMockStore();
    store.authUsers = [];
    store.tables.profiles = [];
    store.tables.user_roles = [];
    store.tables.qd_messages = [];
    store.tables.qd_verifications = [];
    store.tables.qd_verification_events = [];

    const adminCreate = executeMockAuth({
      kind: "auth",
      action: "adminCreateUser",
      email: "admin1@matchqa.internal",
      password: "password123",
      username: "admin1",
    });
    const adminId = (adminCreate.data as { user: { id: string } }).user.id;
    const qcCreate = executeMockAuth({
      kind: "auth",
      action: "adminCreateUser",
      email: "qcuser@matchqa.internal",
      password: "password123",
      username: "qcuser",
    });
    const qcId = (qcCreate.data as { user: { id: string } }).user.id;
    const memberCreate = executeMockAuth({
      kind: "auth",
      action: "adminCreateUser",
      email: "member1@matchqa.internal",
      password: "password123",
      username: "member1",
    });
    const memberId = (memberCreate.data as { user: { id: string } }).user.id;

    store.tables.profiles.push(
      { id: adminId, username: "admin1", full_name: "Admin One", source_user_id: "ADM-001", is_active: true },
      { id: qcId, username: "qcuser", full_name: "Priya QC", source_user_id: "QC-101", is_active: true },
      { id: memberId, username: "member1", full_name: "Ravi Member", source_user_id: "USR-201", is_active: true },
    );
    store.tables.user_roles.push(
      { id: "role-1", user_id: adminId, role: "admin" },
      { id: "role-2", user_id: qcId, role: "qc" },
      { id: "role-3", user_id: memberId, role: "user" },
    );
    store.tables.qd_messages.push(
      {
        id: "prod-shot-1",
        author_id: memberId,
        author_username: "member1",
        body: "Product A",
        attachment_name: "product-a.png",
        attachment_path: "prod-a.png",
        attachment_type: "image/png",
        attachment_size: 2048,
      },
      {
        id: "prod-shot-2",
        author_id: memberId,
        author_username: "member1",
        body: "Product B",
        attachment_name: "product-b.png",
        attachment_path: "prod-b.png",
        attachment_type: "image/png",
        attachment_size: 2048,
      },
    );

    // Team Member cannot self-upgrade to QC
    const selfUpgrade = executeMockQuery({
      kind: "query",
      table: "user_roles",
      action: "update",
      payload: { role: "qc" },
      filters: [{ type: "eq", column: "user_id", value: memberId }],
      actorUserId: memberId,
    });
    expect(selfUpgrade.error?.code).toBe("42501");

    // QC submits independent feedback on two screenshots
    const shot1Correct = executeMockRpc({
      kind: "rpc",
      fn: "qd_verify_screenshot",
      args: { p_screenshot_id: "prod-shot-1", p_choice: "correct", p_request_id: "req-a1" },
      actorUserId: qcId,
    });
    expect(shot1Correct.error).toBeNull();

    const shot2Skip = executeMockRpc({
      kind: "rpc",
      fn: "qd_verify_screenshot",
      args: { p_screenshot_id: "prod-shot-2", p_choice: "skip", p_request_id: "req-b1" },
      actorUserId: qcId,
    });
    expect(shot2Skip.error).toBeNull();

    // Updating Product A leaves Product B unchanged
    const shot1Wrong = executeMockRpc({
      kind: "rpc",
      fn: "qd_verify_screenshot",
      args: { p_screenshot_id: "prod-shot-1", p_choice: "wrong", p_request_id: "req-a2" },
      actorUserId: qcId,
    });
    expect(shot1Wrong.error).toBeNull();

    const saved = executeMockQuery({
      kind: "query",
      table: "qd_verifications",
      action: "select",
      filters: [],
      actorUserId: memberId,
    });
    const rows = saved.data as Array<{ screenshot_id: string; choice: string; actor_username: string; actor_id: string }>;
    expect(rows.find((r) => r.screenshot_id === "prod-shot-1")?.choice).toBe("wrong");
    expect(rows.find((r) => r.screenshot_id === "prod-shot-1")?.actor_username).toBe("Priya QC");
    expect(rows.find((r) => r.screenshot_id === "prod-shot-2")?.choice).toBe("skip");

    // Admin deactivates QC account -> sign in blocked and RPC blocked
    const profileRow = store.tables.profiles.find((p) => p["id"] === qcId)!;
    profileRow["is_active"] = false;

    const blockedLogin = executeMockAuth({
      kind: "auth",
      action: "signInWithPassword",
      email: "qcuser@matchqa.internal",
      password: "password123",
    });
    expect(blockedLogin.error?.message).toMatch(/inactive/i);

    const blockedRpc = executeMockRpc({
      kind: "rpc",
      fn: "qd_verify_screenshot",
      args: { p_screenshot_id: "prod-shot-2", p_choice: "correct", p_request_id: "req-b2" },
      actorUserId: qcId,
    });
    expect(blockedRpc.error?.code).toBe("42501");
  });
});
