import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import QueriesNotificationMonitor from "@/components/query-desk/QueriesNotificationMonitor";
import { Sidebar } from "@/components/matchqa/Sidebar";
import { ShellProvider, useShell } from "@/components/matchqa/shell-context";
import {
  buildQueryNotificationItem,
  collectNewQueryNotifications,
  countUnreadQueryMessages,
  formatQueryMessagePreview,
  isOwnQueryMessage,
} from "@/lib/query-notifications";
import type { QueryDeskMessage } from "@/lib/queryDesk";
import type { Me, Project } from "@/lib/types";

const mocks = vi.hoisted(() => ({
  messages: [] as QueryDeskMessage[],
  fetchQueryDeskMessages: vi.fn<() => Promise<QueryDeskMessage[]>>(),
  navigate: vi.fn(),
  postgresInsertCb: null as (() => void) | null,
  broadcastChangedCb: null as (() => void) | null,
  pathname: "/dashboard",
}));

vi.mock("@/lib/queryDesk", async () => {
  const actual = await vi.importActual<typeof import("@/lib/queryDesk")>("@/lib/queryDesk");
  return {
    ...actual,
    fetchQueryDeskMessages: mocks.fetchQueryDeskMessages,
  };
});

vi.mock("@/lib/matchqa-data", async () => {
  const actual = await vi.importActual<typeof import("@/lib/matchqa-data")>("@/lib/matchqa-data");
  return {
    ...actual,
    teamQuery: () => ({
      queryKey: ["team"],
      queryFn: async () => [
        { id: "user-alice", userCode: "U1", name: "Alice", username: "alice", role: "user" as const, isActive: true, projectIds: [] },
        { id: "user-bob", userCode: "U2", name: "Bob", username: "bob", role: "qc" as const, isActive: true, projectIds: [] },
      ],
    }),
  };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    channel: vi.fn(() => {
      const ch = {
        on: vi.fn((event: string, _filter: unknown, cb: () => void) => {
          if (event === "postgres_changes") mocks.postgresInsertCb = cb;
          if (event === "broadcast") mocks.broadcastChangedCb = cb;
          return ch;
        }),
        subscribe: vi.fn(() => ch),
      };
      return ch;
    }),
    removeChannel: vi.fn(async () => "ok"),
  },
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, className }: { children: React.ReactNode; to: string; className?: string }) => (
    <a href={to} className={className}>{children}</a>
  ),
  useRouterState: () => mocks.pathname,
  useNavigate: () => mocks.navigate,
}));

const ALICE: Me = {
  id: "user-alice",
  username: "alice",
  name: "Alice Member",
  role: "user",
  isActive: true,
};

const PROJECTS: Project[] = [];

function ShellHarness({ onQueries = false }: { onQueries?: boolean }) {
  const { unreadQueries, pendingFocusMessageId } = useShell();
  return (
    <div>
      <Sidebar me={ALICE} projects={PROJECTS} unreadQueries={unreadQueries} onLogout={vi.fn()} />
      <div data-testid="unread-count">{unreadQueries}</div>
      <div data-testid="pending-focus">{pendingFocusMessageId ?? ""}</div>
      <QueriesNotificationMonitor me={ALICE} onQueries={onQueries} />
    </div>
  );
}

function renderHarness(onQueries = false) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ShellProvider userId={ALICE.id}>
        <ShellHarness onQueries={onQueries} />
      </ShellProvider>
    </QueryClientProvider>,
  );
}

describe("query-notifications unit helpers", () => {
  it("detects own messages safely and ignores case/whitespace differences", () => {
    expect(isOwnQueryMessage("alice", "alice")).toBe(true);
    expect(isOwnQueryMessage(" Alice ", "alice")).toBe(true);
    expect(isOwnQueryMessage("bob", "alice")).toBe(false);
  });

  it("formats short previews for text, verification tags, screenshots, and files", () => {
    expect(
      formatQueryMessagePreview({
        body: "  First line\nsecond line   for SKU 9001  ",
        attachment: null,
      }),
    ).toBe("First line second line for SKU 9001");

    expect(
      formatQueryMessagePreview({
        body: "✅ Correct Match\n[screenshot:11111111-1111-4111-8111-111111111111]",
        attachment: null,
      }),
    ).toBe("✅ Correct Match");

    const longText = "a".repeat(120);
    const short = formatQueryMessagePreview({ body: longText, attachment: null }, 40);
    expect(short.length).toBeLessThanOrEqual(40);
    expect(short.endsWith("…")).toBe(true);

    expect(
      formatQueryMessagePreview({
        body: "",
        attachment: { name: "sku-photo.png", type: "image/png", size: 2048 },
      }),
    ).toBe("Sent a screenshot (sku-photo.png)");

    expect(
      formatQueryMessagePreview({
        body: "",
        attachment: { name: "catalog.csv", type: "text/csv", size: 512 },
      }),
    ).toBe("Attachment: catalog.csv");
  });

  it("collects new teammate notifications, deduplicates seen IDs, and suppresses own messages", () => {
    const seen = new Set<string>(["msg-old"]);
    const messages: QueryDeskMessage[] = [
      {
        id: "msg-old",
        author: "bob",
        body: "Old message",
        replyTo: null,
        attachment: null,
        createdAt: "2026-11-26T10:00:00Z",
        reactions: [],
      },
      {
        id: "msg-own",
        author: "alice",
        body: "My own reply",
        replyTo: null,
        attachment: null,
        createdAt: "2026-11-26T10:01:00Z",
        reactions: [],
      },
      {
        id: "msg-bob",
        author: "bob",
        body: "Hey @alice please inspect SKU 12",
        replyTo: null,
        attachment: null,
        createdAt: "2026-11-26T10:02:00Z",
        reactions: [],
      },
    ];

    const firstPass = collectNewQueryNotifications(messages, seen, {
      currentUsername: "alice",
      currentUserId: "user-alice",
    });
    expect(firstPass).toHaveLength(1);
    expect(firstPass[0]).toMatchObject({
      id: "msg-bob",
      messageId: "msg-bob",
      author: "bob",
      senderName: "bob mentioned you",
      preview: "Hey @alice please inspect SKU 12",
      mentioned: true,
    });

    const secondPass = collectNewQueryNotifications(messages, seen, {
      currentUsername: "alice",
      currentUserId: "user-alice",
    });
    expect(secondPass).toHaveLength(0);
  });

  it("counts only unread teammate messages after lastReadAt", () => {
    const messages: QueryDeskMessage[] = [
      { id: "1", author: "bob", body: "Earlier", replyTo: null, attachment: null, createdAt: "2026-11-26T10:00:00Z", reactions: [] },
      { id: "2", author: "alice", body: "Self", replyTo: null, attachment: null, createdAt: "2026-11-26T10:05:00Z", reactions: [] },
      { id: "3", author: "bob", body: "New 1", replyTo: null, attachment: null, createdAt: "2026-11-26T10:06:00Z", reactions: [] },
      { id: "4", author: "carol", body: "New 2", replyTo: null, attachment: null, createdAt: "2026-11-26T10:07:00Z", reactions: [] },
    ];
    expect(countUnreadQueryMessages(messages, "alice", null)).toBe(0);
    expect(countUnreadQueryMessages(messages, "alice", "2026-11-26T10:00:00Z")).toBe(2);
    expect(
      buildQueryNotificationItem(messages[2]!, { currentUsername: "alice" }).preview,
    ).toBe("New 1");
  });
});

describe("QueriesNotificationMonitor across workspace pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mocks.pathname = "/dashboard";
    mocks.postgresInsertCb = null;
    mocks.broadcastChangedCb = null;
    mocks.messages = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        author: "bob",
        body: "Initial existing thread",
        replyTo: null,
        attachment: null,
        createdAt: "2026-11-26T09:00:00Z",
        reactions: [],
      },
    ];
    mocks.fetchQueryDeskMessages.mockImplementation(async () => [...mocks.messages]);
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it("shows popup with sender + preview on teammate messages, updates unread count, deduplicates, ignores own messages, and opens Queries on click", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderHarness(false);

    await waitFor(() => {
      expect(mocks.fetchQueryDeskMessages).toHaveBeenCalledTimes(1);
    });
    expect(document.querySelectorAll(".qd-notif")).toHaveLength(0);
    expect(screen.getByTestId("unread-count")).toHaveTextContent("0");

    // 1. User's own new message arrives -> ignored completely
    const aliceMsgId = "22222222-2222-4222-8222-222222222222";
    mocks.messages = [
      ...mocks.messages,
      {
        id: aliceMsgId,
        author: "alice",
        body: "I uploaded the updated sheet",
        replyTo: null,
        attachment: null,
        createdAt: "2026-11-26T09:01:00Z",
        reactions: [],
      },
    ];
    await act(async () => {
      vi.advanceTimersByTime(3100);
    });
    await waitFor(() => {
      expect(mocks.fetchQueryDeskMessages).toHaveBeenCalledTimes(2);
    });
    expect(document.querySelectorAll(".qd-notif")).toHaveLength(0);
    expect(screen.getByTestId("unread-count")).toHaveTextContent("0");

    // 2. Teammate sends a new message -> realtime trigger fires notification popup & increments unread badge
    const bobMsgId = "33333333-3333-4333-8333-333333333333";
    mocks.messages = [
      ...mocks.messages,
      {
        id: bobMsgId,
        author: "bob",
        body: "Please double-check the brand match on row 18",
        replyTo: null,
        attachment: null,
        createdAt: "2026-11-26T09:02:00Z",
        reactions: [],
      },
    ];

    await act(async () => {
      mocks.postgresInsertCb?.();
    });

    await waitFor(() => {
      expect(screen.getByText("bob")).toBeInTheDocument();
      expect(screen.getByText("Please double-check the brand match on row 18")).toBeInTheDocument();
    });
    expect(screen.getByTestId("unread-count")).toHaveTextContent("1");
    expect(document.querySelector(".qd-unread-badge")).toHaveTextContent("1");

    // 3. Duplicate broadcast / next poll cycle must NOT create a duplicate popup or increment unread count
    await act(async () => {
      mocks.broadcastChangedCb?.();
      vi.advanceTimersByTime(3100);
    });
    await waitFor(() => {
      expect(document.querySelectorAll(".qd-notif")).toHaveLength(1);
    });
    expect(screen.getByTestId("unread-count")).toHaveTextContent("1");

    // 4. Clicking the popup opens the relevant Queries Chat and clears unread count
    const popup = document.querySelector(".qd-notif") as HTMLElement;
    fireEvent.click(popup);

    expect(mocks.navigate).toHaveBeenCalledWith({
      to: "/queries",
      search: { message: bobMsgId },
    });
    expect(screen.getByTestId("unread-count")).toHaveTextContent("0");
    expect(screen.getByTestId("pending-focus")).toHaveTextContent(bobMsgId);
    expect(document.querySelectorAll(".qd-notif")).toHaveLength(0);
  });

  it("allows dismissing a notification without navigating and keeps monitor paused while already on /queries", async () => {
    renderHarness(false);
    await waitFor(() => {
      expect(mocks.fetchQueryDeskMessages).toHaveBeenCalledTimes(1);
    });

    const carolMsgId = "44444444-4444-4444-8444-444444444444";
    mocks.messages = [
      ...mocks.messages,
      {
        id: carolMsgId,
        author: "carol",
        body: "",
        replyTo: null,
        attachment: { name: "mismatch.png", type: "image/png", size: 1024 },
        createdAt: "2026-11-26T09:05:00Z",
        reactions: [],
      },
    ];

    await act(async () => {
      mocks.broadcastChangedCb?.();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByText("carol")).toBeInTheDocument();
      expect(screen.getByText("Sent a screenshot (mismatch.png)")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(document.querySelectorAll(".qd-notif")).toHaveLength(0);
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(screen.getByTestId("unread-count")).toHaveTextContent("1");

    cleanup();
    mocks.fetchQueryDeskMessages.mockClear();
    mocks.pathname = "/queries";
    renderHarness(true);
    await waitFor(() => {
      expect(mocks.fetchQueryDeskMessages).not.toHaveBeenCalled();
    });
  });
});
