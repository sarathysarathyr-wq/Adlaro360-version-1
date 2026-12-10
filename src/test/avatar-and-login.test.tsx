import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar, SidebarRail } from "@/components/matchqa/Sidebar";
import { ShellProvider } from "@/components/matchqa/shell-context";
import {
  MAX_AVATAR_BYTES,
  detectSafeImageMime,
  validateAndNormalizeAvatarDataUrl,
} from "@/lib/avatar-rules";
import {
  __resetAvatarsForTests,
  listUserAvatarsRecord,
  removeUserAvatarRecord,
  saveUserAvatarRecord,
} from "@/lib/avatar.server";
import { __resetClientAvatarsForTests } from "@/lib/avatars";
import { executeMockAuth, getMockStore } from "@/integrations/supabase/mock-store";
import { supabase } from "@/integrations/supabase/client";
import { usernameToLoginEmail } from "@/lib/username";
import type { Me, Project } from "@/lib/types";

const mockNavigate = vi.fn();

vi.mock("@/integrations/supabase/client", async () => {
  const { createMockSupabaseClient: createMock } =
    await import("@/integrations/supabase/mock-client");
  return { supabase: createMock() };
});

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    className,
  }: {
    children: React.ReactNode;
    to: string;
    className?: string;
  }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
  redirect: () => new Error("redirect"),
  useRouterState: () => "/dashboard",
  useNavigate: () => mockNavigate,
  createFileRoute: () => (options: Record<string, unknown>) => ({
    ...options,
    options,
    useSearch: () => ({}),
  }),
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
}));

vi.mock("@/lib/team.functions", () => ({
  createFirstAdmin: vi.fn().mockResolvedValue({ ok: true }),
}));

vi.mock("@/lib/avatar.functions", async () => {
  const server = await import("@/lib/avatar.server");
  return {
    getUserAvatars: vi.fn(async () => server.listUserAvatarsRecord()),
    uploadMyAvatar: vi.fn(async ({ data }: { data: { dataUrl: string } }) => {
      const { data: sessionData } = await supabase.auth.getSession();
      const uid = sessionData.session?.user?.id;
      if (!uid) throw new Error("Sign in first.");
      return server.saveUserAvatarRecord(uid, data.dataUrl);
    }),
    removeMyAvatar: vi.fn(async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const uid = sessionData.session?.user?.id;
      if (!uid) throw new Error("Sign in first.");
      return server.removeUserAvatarRecord(uid);
    }),
  };
});

// Minimal valid 1x1 PNG bytes
const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);
const VALID_PNG_DATA_URL = `data:image/png;base64,${Buffer.from(VALID_PNG_BYTES).toString("base64")}`;

const PROJECTS: Project[] = [
  { id: "p1", name: "Staples", website: "staples.com", instructions: "Match SKU" },
];

describe("Avatar validation & server isolation", () => {
  beforeEach(() => {
    __resetAvatarsForTests();
    __resetClientAvatarsForTests();
  });

  it("validates raster magic bytes and rejects spoofed or SVG payloads", () => {
    expect(detectSafeImageMime(VALID_PNG_BYTES)).toBe("image/png");
    expect(validateAndNormalizeAvatarDataUrl(VALID_PNG_DATA_URL)).toBe(VALID_PNG_DATA_URL);

    const svgBytes = Buffer.from(
      "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>",
    );
    const spoofedPng = `data:image/png;base64,${svgBytes.toString("base64")}`;
    expect(() => validateAndNormalizeAvatarDataUrl(spoofedPng)).toThrow(/Invalid image file/);

    expect(() => validateAndNormalizeAvatarDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toThrow(
      /PNG, JPG, WebP, or GIF/,
    );

    const huge = new Uint8Array(MAX_AVATAR_BYTES + 20);
    huge.set(VALID_PNG_BYTES.slice(0, 12), 0);
    expect(() =>
      validateAndNormalizeAvatarDataUrl(
        `data:image/png;base64,${Buffer.from(huge).toString("base64")}`,
      ),
    ).toThrow(/1 MB or smaller/);
  });

  it("stores and removes avatars per userId without touching existing user IDs or chat history", () => {
    const store = getMockStore();
    store.tables.profiles = [
      {
        id: "uid-a",
        username: "alice",
        full_name: "Alice",
        source_user_id: "USR-1",
        is_active: true,
        created_at: "2026-01-01T00:00:00Z",
      },
      {
        id: "uid-b",
        username: "bob",
        full_name: "Bob",
        source_user_id: "USR-2",
        is_active: true,
        created_at: "2026-01-01T00:00:00Z",
      },
    ];
    store.tables.qd_messages = [
      {
        id: "m1",
        author_id: "uid-a",
        author_username: "alice",
        body: "Need QC check",
        created_at: "2026-01-02T00:00:00Z",
      },
    ];

    saveUserAvatarRecord("uid-a", VALID_PNG_DATA_URL);
    expect(listUserAvatarsRecord()).toEqual({ "uid-a": VALID_PNG_DATA_URL });

    // Updating or removing uid-b never touches uid-a, profiles, or qd_messages
    removeUserAvatarRecord("uid-b");
    expect(listUserAvatarsRecord()).toEqual({ "uid-a": VALID_PNG_DATA_URL });
    expect(store.tables.profiles).toHaveLength(2);
    expect(store.tables.profiles[0]!["id"]).toBe("uid-a");
    expect(store.tables.qd_messages).toHaveLength(1);
    expect(store.tables.qd_messages[0]!["body"]).toBe("Need QC check");
  });
});

describe("Login form mockup & Sidebar profile picture flow", () => {
  beforeEach(async () => {
    window.localStorage.clear();
    mockNavigate.mockReset();
    __resetAvatarsForTests();
    __resetClientAvatarsForTests();
    const store = getMockStore();
    store.authUsers = [];
    store.tables.profiles = [];
    store.tables.user_roles = [];
    store.tables.qd_messages = [];
    await supabase.auth.signOut();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders mockup login form, remembers username safely, handles Forgot Password, and signs in", async () => {
    const store = getMockStore();
    const created = executeMockAuth({
      kind: "auth",
      action: "adminCreateUser",
      email: usernameToLoginEmail("alice"),
      password: "secret123",
      username: "alice",
    }) as { data: { user: { id: string } } };
    const uid = created.data.user.id;
    store.tables.profiles.push({
      id: uid,
      username: "alice",
      full_name: "Alice Member",
      source_user_id: "USR-1",
      is_active: true,
      created_at: "2026-01-01T00:00:00Z",
    });
    store.tables.user_roles.push({ id: "r-alice", user_id: uid, role: "user" });

    // Seed app_has_admin RPC check
    const origRpc = supabase.rpc.bind(supabase);
    vi.spyOn(supabase, "rpc").mockImplementation(((fn: string, args?: Record<string, unknown>) => {
      if (fn === "app_has_admin") return Promise.resolve({ data: true, error: null });
      return origRpc(fn as never, args as never);
    }) as unknown as typeof supabase.rpc);

    const { LoginFormCard } = await import("@/components/matchqa/LoginFormCard");
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <LoginFormCard />
      </QueryClientProvider>,
    );

    const userInput = screen.getByLabelText("Username");
    const passInput = screen.getByLabelText("Password");
    const loginBtn = screen.getByRole("button", { name: "LOGIN" });
    expect(userInput).toBeInTheDocument();
    expect(passInput).toBeInTheDocument();
    expect(loginBtn).toBeInTheDocument();
    expect(screen.getByText("Remember me")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Forgot Password?" }));
    expect(screen.getByText(/Ask your administrator to reset your password/i)).toBeInTheDocument();

    await waitFor(() => expect(loginBtn).toBeEnabled());

    // Whitespace-only username triggers clear validation error without navigating
    fireEvent.change(userInput, { target: { value: "   " } });
    fireEvent.change(passInput, { target: { value: "secret123" } });
    fireEvent.submit(loginBtn.closest("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Username is required.");
    expect(mockNavigate).not.toHaveBeenCalled();

    // Missing password triggers clear validation error
    fireEvent.change(userInput, { target: { value: "alice" } });
    fireEvent.change(passInput, { target: { value: "" } });
    fireEvent.submit(loginBtn.closest("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Password is required.");

    // Wrong password returns clear auth error
    fireEvent.change(passInput, { target: { value: "wrongpass" } });
    await act(async () => {
      fireEvent.submit(loginBtn.closest("form")!);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect username or password.");
    expect(mockNavigate).not.toHaveBeenCalled();

    // Valid credentials sign in via existing Supabase auth and remember username
    fireEvent.change(passInput, { target: { value: "secret123" } });
    await act(async () => {
      fireEvent.submit(loginBtn.closest("form")!);
    });

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({ to: "/dashboard", replace: true });
    });
    expect(window.localStorage.getItem("matchqa:remembered-username")).toBe("alice");
  });

  it("lets a signed-in user upload and remove their profile picture without modifying user IDs or chat history", async () => {
    const store = getMockStore();
    const created = executeMockAuth({
      kind: "auth",
      action: "adminCreateUser",
      email: "member1@matchqa.internal",
      password: "password123",
      username: "member1",
    }) as { data: { user: { id: string } } };
    const memberId = created.data.user.id;
    store.tables.profiles.push({
      id: memberId,
      username: "member1",
      full_name: "Ravi Member",
      source_user_id: "USR-10",
      is_active: true,
      created_at: "2026-01-01T00:00:00Z",
    });
    store.tables.user_roles.push({ id: "r-member1", user_id: memberId, role: "user" });
    store.tables.qd_messages.push({
      id: "msg-keep-1",
      author_id: memberId,
      author_username: "member1",
      body: "Original chat message",
      created_at: "2026-01-02T00:00:00Z",
    });

    await supabase.auth.signInWithPassword({
      email: "member1@matchqa.internal",
      password: "password123",
    });

    const me: Me = {
      id: memberId,
      username: "member1",
      name: "Ravi Member",
      role: "user",
      isActive: true,
    };
    render(
      <ShellProvider userId={memberId}>
        <SidebarRail
          me={me}
          projects={PROJECTS}
          unreadQueries={0}
          sidebarOpen={true}
          onToggleSidebar={vi.fn()}
        />
        <Sidebar me={me} projects={PROJECTS} unreadQueries={0} onLogout={vi.fn()} />
      </ShellProvider>,
    );

    // Open profile picture modal from sidebar
    fireEvent.click(screen.getByText("Change profile picture"));
    expect(screen.getByRole("dialog", { name: "Profile picture" })).toBeInTheDocument();

    const fileInput = document.getElementById("profile-avatar-file") as HTMLInputElement;
    const pngFile = new File([VALID_PNG_BYTES], "avatar.png", { type: "image/png" });
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [pngFile] } });
    });

    const saveBtn = screen.getByRole("button", { name: "Save picture" });
    await waitFor(() => expect(saveBtn).toBeEnabled());

    await act(async () => {
      fireEvent.click(saveBtn);
    });

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Profile picture" })).not.toBeInTheDocument();
    });

    // Avatar photo now renders in both SidebarRail and Sidebar
    const imgs = document.querySelectorAll("img.avatar-badge-img");
    expect(imgs.length).toBeGreaterThanOrEqual(2);
    expect((imgs[0] as HTMLImageElement).src).toContain("data:image/png;base64,");

    // Reopen and remove picture -> reverts to initial fallback
    fireEvent.click(screen.getByText("Change profile picture"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Remove picture/i }));
    });
    await waitFor(() => {
      expect(document.querySelectorAll("img.avatar-badge-img")).toHaveLength(0);
    });

    // User ID and chat history stayed completely untouched
    expect(store.tables.profiles[0]!["id"]).toBe(memberId);
    expect(store.tables.qd_messages).toHaveLength(1);
    expect(store.tables.qd_messages[0]!["id"]).toBe("msg-keep-1");
    expect(store.tables.qd_messages[0]!["body"]).toBe("Original chat message");
  });
});
