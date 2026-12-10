import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import QueryDeskPage from "@/components/query-desk/QueryDeskPage";
import MessageComposer from "@/components/query-desk/MessageComposer";
import MessageBubble from "@/components/query-desk/MessageBubble";
import ChatMentions from "@/components/query-desk/ChatMentions";
import { applyTheme } from "@/lib/useTheme";
import { createMockSupabaseClient } from "@/integrations/supabase/mock-client";
import {
  executeMockAuth,
  executeMockQuery,
  executeMockRpc,
  getMockStore,
} from "@/integrations/supabase/mock-store";
import type { QueryDeskMessage } from "@/lib/queryDesk";
import { computeRepliedDoubtIds, type MentionMember } from "@/lib/query-features-rules";
import {
  addPinnedQueryNoteServer,
  listPinnedQueryItemsServer,
  pinQueryMessageServer,
  unpinQueryMessageServer,
  updatePinnedQueryHeaderServer,
} from "@/lib/query-pins.server";
import { pinnedItemSummaryText, type PinnedQueryItem } from "@/lib/query-pins-rules";

const mocks = vi.hoisted(() => ({
  fetchQueryDeskMessages: vi.fn<() => Promise<QueryDeskMessage[]>>(),
  fetchQueryDeskFileUrl: vi.fn(async (id: string) => `https://cdn.example.com/originals/${id}.png`),
  fetchQueryDeskLogo: vi.fn(async () => null),
  sendQueryDeskMessage: vi.fn<() => Promise<QueryDeskMessage>>(async () => ({
    id: "sent-msg-1",
    author: "alice",
    body: "Reply text",
    createdAt: "2026-11-25T10:00:00Z",
    replyTo: null,
    attachment: null,
    reactions: [],
  })),
  fetchQueryFeatures: vi.fn(),
  verifyScreenshot: vi.fn(),
  fetchPinnedQueryItems: vi.fn<() => Promise<PinnedQueryItem[]>>(async () => []),
  pinQueryMessage: vi.fn<(id: string, header?: string) => Promise<PinnedQueryItem[]>>(
    async () => [],
  ),
  addPinnedQueryNote: vi.fn<
    (body: string, header?: string) => Promise<{ items: PinnedQueryItem[]; messageId: string }>
  >(async () => ({ items: [], messageId: "pinned-note-1" })),
  updatePinnedQueryHeader: vi.fn<(id: string, header: string) => Promise<PinnedQueryItem[]>>(
    async () => [],
  ),
  unpinQueryMessage: vi.fn<(id: string) => Promise<PinnedQueryItem[]>>(async () => []),
  notifyScreenshotStatus: vi.fn(async () => ({ sent: 1 })),
  notifyNewQueryMessage: vi.fn(async () => ({ sent: 1 })),
  broadcastChanged: null as (() => void) | null,
}));

vi.mock("@/lib/queryDesk", async () => {
  const actual = await vi.importActual<typeof import("@/lib/queryDesk")>("@/lib/queryDesk");
  return {
    ...actual,
    fetchQueryDeskMessages: mocks.fetchQueryDeskMessages,
    fetchQueryDeskFileUrl: mocks.fetchQueryDeskFileUrl,
    fetchQueryDeskLogo: mocks.fetchQueryDeskLogo,
    sendQueryDeskMessage: mocks.sendQueryDeskMessage,
    deleteQueryDeskMessages: vi.fn(async () => {}),
    deleteQueryDeskLogo: vi.fn(async () => {}),
    uploadQueryDeskLogo: vi.fn(async () => "https://cdn.example.com/logo.png"),
    toggleQueryDeskReaction: vi.fn(async () => {}),
    removeQueryDeskReaction: vi.fn(async () => {}),
    saveQueryDeskItem: vi.fn(async () => {}),
    unsaveQueryDeskItem: vi.fn(async () => {}),
  };
});

vi.mock("@/lib/query-features", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/query-features")>("@/lib/query-features");
  return {
    ...actual,
    fetchQueryFeatures: mocks.fetchQueryFeatures,
    verifyScreenshot: mocks.verifyScreenshot,
  };
});

vi.mock("@/lib/query-pins", () => ({
  fetchPinnedQueryItems: mocks.fetchPinnedQueryItems,
  pinQueryMessage: mocks.pinQueryMessage,
  addPinnedQueryNote: mocks.addPinnedQueryNote,
  updatePinnedQueryHeader: mocks.updatePinnedQueryHeader,
  unpinQueryMessage: mocks.unpinQueryMessage,
}));

vi.mock("@/lib/push.functions", () => ({
  notifyScreenshotStatus: mocks.notifyScreenshotStatus,
  notifyNewQueryMessage: mocks.notifyNewQueryMessage,
}));

vi.mock("@/components/query-desk/PushPrompt", () => ({
  default: () => null,
}));

vi.mock("@/integrations/supabase/client", () => {
  const channelMock = {
    on: (_type: string, _filter: unknown, cb: () => void) => {
      mocks.broadcastChanged = cb;
      return channelMock;
    },
    subscribe: () => channelMock,
  };
  return {
    supabase: {
      channel: () => channelMock,
      removeChannel: vi.fn(async () => "ok"),
    },
  };
});

const TEAM: MentionMember[] = [
  { id: "user-admin", username: "admin", name: "Admin User", role: "admin" },
  { id: "user-qc", username: "alice", name: "Alice QC", role: "qc" },
  { id: "user-bob", username: "bob", name: "Bob Member", role: "user" },
];

const SCREENSHOT_MSG: QueryDeskMessage = {
  id: "shot-100",
  author: "bob",
  body: "Check this SKU photo",
  createdAt: "2026-11-25T09:00:00Z",
  replyTo: null,
  attachment: {
    name: "sneaker-match.png",
    type: "image/png",
    size: 4096,
  },
  reactions: [],
};

const SECOND_SCREENSHOT_MSG: QueryDeskMessage = {
  id: "shot-101",
  author: "bob",
  body: "Second SKU photo",
  createdAt: "2026-11-25T09:01:00Z",
  replyTo: null,
  attachment: {
    name: "jacket-match.png",
    type: "image/png",
    size: 5120,
  },
  reactions: [],
};

beforeEach(() => {
  localStorage.clear();
  mocks.broadcastChanged = null;
  mocks.fetchQueryDeskMessages.mockResolvedValue([SCREENSHOT_MSG]);
  mocks.fetchQueryFeatures.mockResolvedValue({
    statuses: new Map(),
    events: [],
  });
  mocks.fetchPinnedQueryItems.mockResolvedValue([]);
  mocks.pinQueryMessage.mockResolvedValue([]);
  mocks.addPinnedQueryNote.mockResolvedValue({ items: [], messageId: "pinned-note-1" });
  mocks.updatePinnedQueryHeader.mockResolvedValue([]);
  mocks.unpinQueryMessage.mockResolvedValue([]);
  mocks.verifyScreenshot.mockResolvedValue({
    changed: true,
    eventId: "evt-1",
    status: {
      choice: "correct",
      author: "Alice QC",
      createdAt: "2026-11-25T09:05:00Z",
      messageId: "evt-1",
    },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Queries page enhancements", () => {
  it("Requirement 1: updates QC feedback status immediately without sending chat message and deduplicates notifications & clicks", async () => {
    let resolveVerify!: (val: {
      changed: boolean;
      eventId: string;
      status: { choice: "correct"; author: string; createdAt: string; messageId: string };
    }) => void;
    mocks.verifyScreenshot.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveVerify = resolve;
        }),
    );

    render(
      <QueryDeskPage
        currentUserId="user-qc"
        currentUsername="alice"
        currentDisplayName="Alice QC"
        currentRole="qc"
        teamSize={3}
        team={TEAM}
        isAdmin={false}
        onUnreadChange={vi.fn()}
      />,
    );

    const correctBtn = await screen.findByRole("button", { name: /Correct Match/i });
    fireEvent.click(correctBtn);
    fireEvent.click(correctBtn);

    expect(mocks.verifyScreenshot).toHaveBeenCalledTimes(1);
    expect(mocks.sendQueryDeskMessage).not.toHaveBeenCalled();

    await act(async () => {
      resolveVerify({
        changed: true,
        eventId: "evt-1",
        status: {
          choice: "correct",
          author: "Alice QC",
          createdAt: "2026-11-25T09:05:00Z",
          messageId: "evt-1",
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText(/- by Alice QC/i)).toBeInTheDocument();
      expect(screen.getByText("Replied")).toBeInTheDocument();
    });
    expect(screen.queryByText("Pending Reply")).toBeNull();
    expect(correctBtn).toHaveClass("active");
    expect(mocks.notifyScreenshotStatus).toHaveBeenCalledTimes(1);
    expect(mocks.notifyScreenshotStatus).toHaveBeenCalledWith({ data: { eventId: "evt-1" } });
    expect(mocks.sendQueryDeskMessage).not.toHaveBeenCalled();

    // Poll returns an incoming teammate status event twice -> toast appears once with username, action, screenshot ref.
    mocks.fetchQueryFeatures.mockResolvedValue({
      statuses: new Map([
        [
          "shot-100",
          {
            choice: "wrong",
            author: "bob",
            createdAt: "2026-11-25T09:06:00Z",
            messageId: "evt-2",
          },
        ],
      ]),
      events: [
        {
          id: "evt-2",
          screenshotId: "shot-100",
          choice: "wrong",
          author: "bob",
          screenshotName: "sneaker-match.png",
          createdAt: "2026-11-25T09:06:00Z",
        },
      ],
    });

    fireEvent.click(screen.getByRole("button", { name: "Refresh messages" }));
    await waitFor(() => {
      expect(screen.getByText(/Wrong Match · sneaker-match\.png/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Refresh messages" }));
    await waitFor(() => {
      expect(screen.getAllByText(/Wrong Match · sneaker-match\.png/)).toHaveLength(1);
    });
  });

  it("Requirement 2: single-click opens full-screen viewer with click-to-zoom, auto-pan, drag-to-pan, wheel zoom, Reset 100%, ESC, and never triggers verify", async () => {
    const onVerify = vi.fn(async () => {});
    const { container } = render(
      <MessageBubble
        message={SCREENSHOT_MSG}
        parent={null}
        isMine={false}
        isDoubt
        isReplied={false}
        currentUsername="alice"
        team={TEAM}
        isAdmin={false}
        selectMode={false}
        selected={false}
        onSelectToggle={vi.fn()}
        onReply={vi.fn()}
        onReactionsChanged={vi.fn()}
        onDeleteOne={vi.fn()}
        onVerify={onVerify}
      />,
    );

    const openBtn = await waitFor(() => {
      const btn = container.querySelector("button.qd-image-open");
      expect(btn).not.toBeNull();
      return btn as HTMLButtonElement;
    });

    // 1. Single-click opens full-screen viewer immediately, anchored at (0,0) with no half-screen translate offset
    fireEvent.click(openBtn);
    expect(await screen.findByRole("button", { name: "Close preview" })).toBeInTheDocument();
    const previewDialog = document.body.querySelector(".qd-preview-dialog.qd-preview-full");
    expect(previewDialog).not.toBeNull();
    expect(previewDialog).toHaveClass("left-0", "top-0", "translate-x-0", "translate-y-0");
    expect(onVerify).not.toHaveBeenCalled();

    const stage = document.body.querySelector(".qd-preview-stage") as HTMLDivElement;
    const canvas = document.body.querySelector(".qd-preview-canvas") as HTMLDivElement;
    const previewImg = canvas.querySelector("img") as HTMLImageElement;
    expect(previewImg).not.toBeNull();
    expect(previewImg.src).toBe("https://cdn.example.com/originals/shot-100.png");

    // Mock stage geometry so cursor offset math is deterministic
    stage.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 1000,
        height: 800,
        right: 1000,
        bottom: 800,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    // Trigger natural dimensions load
    Object.defineProperty(previewImg, "naturalWidth", { configurable: true, value: 1600 });
    Object.defineProperty(previewImg, "naturalHeight", { configurable: true, value: 1200 });
    fireEvent.load(previewImg);

    // 2. Click-to-zoom at top-left vs bottom-right produces distinct pan anchored to click coordinates
    fireEvent.click(previewImg, { clientX: 250, clientY: 200 });
    expect(screen.getByRole("button", { name: /click to reset/i })).toHaveTextContent(
      "Reset (200%)",
    );
    const topLeftTransform = canvas.style.transform;
    expect(topLeftTransform).toContain("scale(2)");
    expect(topLeftTransform).not.toContain("translate3d(0px, 0px, 0)");

    // Reset to 100%
    fireEvent.click(screen.getByRole("button", { name: /click to reset/i }));
    expect(screen.getByRole("button", { name: /click to reset/i })).toHaveTextContent(
      "Reset (100%)",
    );
    expect(canvas.style.transform).toContain("translate3d(0px, 0px, 0) scale(1)");

    // Click bottom-right -> zooms into bottom-right point (negative pan offsets)
    fireEvent.click(previewImg, { clientX: 750, clientY: 600 });
    const bottomRightTransform = canvas.style.transform;
    expect(bottomRightTransform).toContain("scale(2)");
    expect(bottomRightTransform).not.toBe(topLeftTransform);

    // 3. Auto-pan moves image in same direction as mouse movement when zoomed in
    fireEvent.mouseMove(stage, { clientX: 790, clientY: 630 });
    const afterAutoPanTransform = canvas.style.transform;
    expect(afterAutoPanTransform).not.toBe(bottomRightTransform);

    // 4. Drag-to-pan moves smoothly and suppresses click-to-zoom on release
    const zoomBeforeDrag = screen.getByRole("button", { name: /click to reset/i }).textContent;
    fireEvent.mouseDown(stage, { button: 0, clientX: 400, clientY: 400 });
    fireEvent.mouseMove(stage, { clientX: 460, clientY: 430 });
    fireEvent.mouseUp(stage, { clientX: 460, clientY: 430 });
    const afterDragTransform = canvas.style.transform;
    expect(afterDragTransform).not.toBe(afterAutoPanTransform);
    fireEvent.click(previewImg, { clientX: 460, clientY: 430 });
    expect(screen.getByRole("button", { name: /click to reset/i }).textContent).toBe(
      zoomBeforeDrag,
    );

    // 5. Mouse wheel zoom & toolbar Zoom In / Zoom Out / Reset (100%) / Fullscreen
    fireEvent.wheel(stage, { deltaY: -100, clientX: 500, clientY: 400 });
    expect(screen.getByRole("button", { name: /click to reset/i })).toHaveTextContent(
      "Reset (225%)",
    );

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByRole("button", { name: /click to reset/i })).toHaveTextContent(
      "Reset (250%)",
    );

    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByRole("button", { name: /click to reset/i })).toHaveTextContent(
      "Reset (225%)",
    );

    fireEvent.click(screen.getByRole("button", { name: /click to reset/i }));
    expect(screen.getByRole("button", { name: /click to reset/i })).toHaveTextContent(
      "Reset (100%)",
    );

    const fullBtn = screen.getByRole("button", { name: "Image full screen" });
    fireEvent.click(fullBtn);
    await waitFor(() => {
      expect(
        document.body.querySelector(".qd-preview-dialog.qd-preview-native-full"),
      ).not.toBeNull();
    });
    fireEvent.click(screen.getByRole("button", { name: "Exit image full screen" }));
    await waitFor(() => {
      expect(document.body.querySelector(".qd-preview-dialog.qd-preview-native-full")).toBeNull();
    });

    // 6. ESC key closes viewer cleanly without calling verify
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Close preview" })).toBeNull();
    });

    // Reopen via single-click and verify Close button works
    fireEvent.click(openBtn);
    fireEvent.click(await screen.findByRole("button", { name: "Close preview" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Close preview" })).toBeNull();
    });
    expect(onVerify).not.toHaveBeenCalled();
  });

  it("Requirement 3: shows QC controls ONLY for QC role, hides buttons/popups for Admin & Team Member, and enforces backend RBAC", async () => {
    // 1. Team Member cannot see QC buttons or popups
    render(
      <QueryDeskPage
        currentUserId="user-bob"
        currentUsername="bob"
        currentDisplayName="Bob Member"
        currentRole="user"
        teamSize={3}
        team={TEAM}
        isAdmin={false}
        onUnreadChange={vi.fn()}
      />,
    );

    await screen.findByText("Check this SKU photo");
    expect(screen.queryByRole("button", { name: /Correct Match/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Wrong Match/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Skip/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Matching permissions/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Reply" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Type a doubt/i)).toBeInTheDocument();
    cleanup();

    // 2. Admin also cannot see QC buttons or QC permission popups
    render(
      <QueryDeskPage
        currentUserId="user-admin"
        currentUsername="admin"
        currentDisplayName="Admin User"
        currentRole="admin"
        teamSize={3}
        team={TEAM}
        isAdmin
        onUnreadChange={vi.fn()}
      />,
    );

    await screen.findByText("Check this SKU photo");
    expect(screen.queryByRole("button", { name: /Correct Match/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Wrong Match/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Skip/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Matching permissions/i })).toBeNull();
    cleanup();

    // 3. QC user sees independent buttons below EACH screenshot and can change selection
    mocks.fetchQueryDeskMessages.mockResolvedValue([SCREENSHOT_MSG, SECOND_SCREENSHOT_MSG]);
    mocks.verifyScreenshot.mockImplementation(async (screenshotId, choice) => ({
      changed: true,
      eventId: `evt-${screenshotId}-${choice}`,
      status: {
        choice,
        author: "Alice QC",
        createdAt: "2026-11-25T09:05:00Z",
        messageId: `evt-${screenshotId}-${choice}`,
      },
    }));

    render(
      <QueryDeskPage
        currentUserId="user-qc"
        currentUsername="alice"
        currentDisplayName="Alice QC"
        currentRole="qc"
        teamSize={3}
        team={TEAM}
        isAdmin={false}
        onUnreadChange={vi.fn()}
      />,
    );

    await screen.findByText("Check this SKU photo");
    await screen.findByText("Second SKU photo");
    const correctBtns = screen.getAllByRole("button", { name: /Correct Match/i });
    const skipBtns = screen.getAllByRole("button", { name: /Skip/i });
    expect(correctBtns).toHaveLength(2);

    fireEvent.click(correctBtns[0]!);
    await waitFor(() => {
      expect(screen.getByText(/✓ Correct Match/)).toBeInTheDocument();
    });
    expect(mocks.verifyScreenshot).toHaveBeenCalledWith("shot-100", "correct", expect.any(String));

    // Change selection on first screenshot without affecting second screenshot
    const wrongBtns = screen.getAllByRole("button", { name: /Wrong Match/i });
    fireEvent.click(wrongBtns[0]!);
    await waitFor(() => {
      expect(screen.getByText(/✗ Wrong Match/)).toBeInTheDocument();
    });

    fireEvent.click(skipBtns[1]!);
    await waitFor(() => {
      expect(screen.getByText(/⏭ Skip/)).toBeInTheDocument();
    });
    expect(mocks.verifyScreenshot).toHaveBeenLastCalledWith("shot-101", "skip", expect.any(String));

    // 4. Backend mock-store enforcement parity with SQL 0006 migration
    const store = getMockStore();
    store.tables.profiles.push(
      { id: "rbac-admin", username: "admin", full_name: "Admin", is_active: true },
      { id: "rbac-user", username: "member1", full_name: "Member One", is_active: true },
      { id: "rbac-qc", username: "qc1", full_name: "QC Reviewer", is_active: true },
      { id: "rbac-qc-inactive", username: "qc_off", full_name: "Inactive QC", is_active: false },
    );
    store.tables.user_roles.push(
      { id: "r-1", user_id: "rbac-admin", role: "admin" },
      { id: "r-2", user_id: "rbac-user", role: "user" },
      { id: "r-3", user_id: "rbac-qc", role: "qc" },
      { id: "r-4", user_id: "rbac-qc-inactive", role: "qc" },
    );
    store.tables.qd_messages.push({
      id: "shot-backend-1",
      author_id: "rbac-admin",
      author_username: "admin",
      body: "",
      attachment_name: "sku.png",
      attachment_path: "shot-backend-1/sku.png",
      attachment_type: "image/png",
      attachment_size: 1024,
    });

    const nonAdminRoleEdit = executeMockQuery({
      kind: "query",
      table: "user_roles",
      action: "update",
      payload: { role: "qc" },
      filters: [{ type: "eq", column: "user_id", value: "rbac-user" }],
      actorUserId: "rbac-user",
    });
    expect(nonAdminRoleEdit.error?.code).toBe("42501");

    const userVerify = executeMockRpc({
      kind: "rpc",
      fn: "qd_verify_screenshot",
      args: { p_screenshot_id: "shot-backend-1", p_choice: "correct", p_request_id: "req-user" },
      actorUserId: "rbac-user",
    });
    expect(userVerify.error?.code).toBe("42501");

    const adminVerify = executeMockRpc({
      kind: "rpc",
      fn: "qd_verify_screenshot",
      args: { p_screenshot_id: "shot-backend-1", p_choice: "correct", p_request_id: "req-admin" },
      actorUserId: "rbac-admin",
    });
    expect(adminVerify.error?.code).toBe("42501");

    const inactiveQcVerify = executeMockRpc({
      kind: "rpc",
      fn: "qd_verify_screenshot",
      args: {
        p_screenshot_id: "shot-backend-1",
        p_choice: "correct",
        p_request_id: "req-inactive",
      },
      actorUserId: "rbac-qc-inactive",
    });
    expect(inactiveQcVerify.error?.code).toBe("42501");

    const qcVerify = executeMockRpc({
      kind: "rpc",
      fn: "qd_verify_screenshot",
      args: { p_screenshot_id: "shot-backend-1", p_choice: "correct", p_request_id: "req-ok-1" },
      actorUserId: "rbac-qc",
    });
    expect(qcVerify.error).toBeNull();
    expect((qcVerify.data as Array<{ changed: boolean; actor_username: string }>)[0]?.changed).toBe(
      true,
    );
    expect((qcVerify.data as Array<{ actor_username: string }>)[0]?.actor_username).toBe(
      "QC Reviewer",
    );

    const inactiveLogin = executeMockAuth({
      kind: "auth",
      action: "signInWithPassword",
      email: "qc_off@matchqa.internal",
      password: "secret",
    });
    expect(inactiveLogin.error).not.toBeNull();
  });

  it("Requirement 4: replying to an image shows the actual image preview without filename text in both composer and sent quote, and clicking opens viewer", async () => {
    const IMAGE_ONLY_MSG: QueryDeskMessage = {
      ...SCREENSHOT_MSG,
      id: "shot-image-only",
      body: "",
    };
    const REPLY_TO_IMAGE_MSG: QueryDeskMessage = {
      id: "reply-100",
      author: "alice",
      body: "Confirmed item color",
      createdAt: "2026-11-25T09:05:00Z",
      replyTo: IMAGE_ONLY_MSG.id,
      attachment: null,
      reactions: [],
    };
    mocks.fetchQueryDeskMessages.mockResolvedValue([IMAGE_ONLY_MSG, REPLY_TO_IMAGE_MSG]);

    render(
      <QueryDeskPage
        currentUserId="user-bob"
        currentUsername="bob"
        currentRole="user"
        teamSize={3}
        team={TEAM}
        isAdmin={false}
        onUnreadChange={vi.fn()}
      />,
    );

    const quoteImg = await waitFor(() => {
      const img = document.querySelector(
        ".qd-quote .qd-reply-image img",
      ) as HTMLImageElement | null;
      expect(img).not.toBeNull();
      return img as HTMLImageElement;
    });
    expect(quoteImg.src).toBe("https://cdn.example.com/originals/shot-image-only.png");
    expect(document.querySelector(".qd-quote")?.textContent).not.toContain("sneaker-match.png");

    // Clicking the reply quote image opens the full-screen viewer
    fireEvent.click(quoteImg.closest("button")!);
    expect(await screen.findByRole("button", { name: "Close preview" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));

    // Clicking Reply on the screenshot displays the actual image preview in the composer banner (no filename fallback)
    const replyBtns = await screen.findAllByRole("button", { name: "Reply" });
    fireEvent.click(replyBtns[0]!);

    const bannerImg = await waitFor(() => {
      const img = document.querySelector(
        ".qd-banner .qd-reply-image img",
      ) as HTMLImageElement | null;
      expect(img).not.toBeNull();
      return img as HTMLImageElement;
    });

    expect(bannerImg.src).toBe("https://cdn.example.com/originals/shot-image-only.png");
    expect(bannerImg.alt).toBe("Original screenshot: sneaker-match.png");
    expect(screen.getByText(/Replying to/)).toBeInTheDocument();
    expect(document.querySelector(".qd-banner")?.textContent).not.toContain("sneaker-match.png");

    // Clicking the composer preview thumbnail also opens the viewer
    fireEvent.click(bannerImg.closest("button")!);
    expect(await screen.findByRole("button", { name: "Close preview" })).toBeInTheDocument();
  });

  it("Requirement 5: @mention autocomplete selects multiple users, clicking mention identifies member, and incoming mention toast replies cleanly", async () => {
    const onSent = vi.fn();
    render(<MessageComposer replyTo={null} team={TEAM} onCancelReply={vi.fn()} onSent={onSent} />);

    const textarea = screen.getByPlaceholderText(/Type a doubt/i) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Please check @", selectionStart: 14 } });

    const menu = await waitFor(() => {
      const el = document.querySelector(".qd-mention-menu");
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });

    fireEvent.mouseDown(screen.getByRole("option", { name: /@ alice/i }));
    expect(textarea.value).toBe("Please check @alice ");

    fireEvent.change(textarea, { target: { value: "Please check @alice @b", selectionStart: 22 } });
    fireEvent.mouseDown(screen.getByRole("option", { name: /@ bob/i }));
    expect(textarea.value).toBe("Please check @alice @bob ");
    expect(menu).toBeInTheDocument();

    // Clicking a rendered mention identifies the user
    cleanup();
    render(<ChatMentions text="Hello @admin and @alice" members={TEAM} />);
    fireEvent.click(screen.getByRole("button", { name: "@admin" }));
    expect(await screen.findByText("MatchQA Administrator")).toBeInTheDocument();
    cleanup();

    // Incoming mention triggers single highlighted toast with Reply action
    render(
      <QueryDeskPage
        currentUserId="user-qc"
        currentUsername="alice"
        currentDisplayName="Alice QC"
        currentRole="qc"
        teamSize={3}
        team={TEAM}
        isAdmin={false}
        onUnreadChange={vi.fn()}
      />,
    );
    await screen.findByText("Check this SKU photo");

    const mentionMessage: QueryDeskMessage = {
      id: "msg-mention-1",
      author: "bob",
      body: "Hey @alice please review",
      createdAt: "2026-11-25T09:10:00Z",
      replyTo: null,
      attachment: null,
      reactions: [],
    };
    mocks.fetchQueryDeskMessages.mockResolvedValue([SCREENSHOT_MSG, mentionMessage]);

    fireEvent.click(screen.getByRole("button", { name: "Refresh messages" }));
    await waitFor(() => {
      expect(screen.getByText("bob mentioned you")).toBeInTheDocument();
    });

    // Polling again must not create a duplicate notification
    fireEvent.click(screen.getByRole("button", { name: "Refresh messages" }));
    await waitFor(() => {
      expect(screen.getAllByText("bob mentioned you")).toHaveLength(1);
    });

    const toastReplyBtn = document.querySelector(".qd-notif-reply-btn") as HTMLButtonElement;
    expect(toastReplyBtn).not.toBeNull();
    fireEvent.click(toastReplyBtn);
    expect(screen.getByText(/Replying to/)).toBeInTheDocument();
  });

  it("Requirement 6: shows single Query Chat header, removes background customization while keeping screenshot upload and Light/Dark theme switching", async () => {
    applyTheme("dark");
    expect(document.documentElement.classList.contains("light")).toBe(false);
    applyTheme("light");
    expect(document.documentElement.classList.contains("light")).toBe(true);

    const { container } = render(
      <QueryDeskPage
        currentUserId="user-qc"
        currentUsername="alice"
        currentDisplayName="Alice QC"
        currentRole="qc"
        teamSize={3}
        team={TEAM}
        isAdmin={false}
        onUnreadChange={vi.fn()}
      />,
    );
    await screen.findByText("Check this SKU photo");

    // Only one main heading: "Query Chat" (no MatchQA, Match Queue, Query Desk Team, or Queries Chat headings)
    const headings = screen.getAllByRole("heading");
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent("Query Chat");
    expect(screen.queryByText("MatchQA")).toBeNull();
    expect(screen.queryByText("Match Queue")).toBeNull();
    expect(screen.queryByText("Query Desk Team")).toBeNull();
    expect(screen.queryByText("Queries Chat")).toBeNull();

    // Background customization controls are completely removed
    expect(screen.queryByRole("button", { name: /Chat background/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Select Image/i })).toBeNull();
    expect(screen.queryByLabelText(/Upload chat background/i)).toBeNull();
    const messagesEl = container.querySelector(".qd-messages") as HTMLElement;
    expect(messagesEl.classList.contains("has-custom-bg")).toBe(false);

    // Screenshot / file upload inside chat messages remains available
    expect(container.querySelector('.qd-composer input[type="file"]')).not.toBeNull();
    expect(screen.getByLabelText("Attach file")).toBeInTheDocument();
  });

  it("double-clicking a screenshot opens original-quality viewer with zoom, fullscreen, close, and never triggers QC buttons", async () => {
    const onVerify = vi.fn(async () => {});
    const { container } = render(
      <MessageBubble
        message={SCREENSHOT_MSG}
        parent={null}
        isMine={false}
        isDoubt
        isReplied={false}
        currentUsername="alice"
        team={TEAM}
        isAdmin={false}
        selectMode={false}
        selected={false}
        onSelectToggle={vi.fn()}
        onReply={vi.fn()}
        onReactionsChanged={vi.fn()}
        onDeleteOne={vi.fn()}
        onVerify={onVerify}
      />,
    );

    const openBtn = await waitFor(() => {
      const btn = container.querySelector("button.qd-image-open");
      expect(btn).not.toBeNull();
      return btn as HTMLButtonElement;
    });

    fireEvent.dblClick(openBtn);
    expect(await screen.findByRole("button", { name: "Close preview" })).toBeInTheDocument();
    const img = document.body.querySelector(".qd-preview-canvas img") as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.src).toBe("https://cdn.example.com/originals/shot-100.png");

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByRole("button", { name: /click to reset/i })).toHaveTextContent(
      "Reset (125%)",
    );
    // Double-clicking while zoomed in resets/zooms back out to 100%
    fireEvent.dblClick(img);
    expect(screen.getByRole("button", { name: /click to reset/i })).toHaveTextContent(
      "Reset (100%)",
    );

    // Simulated browser double-click sequence (detail 1 -> detail 2 -> dblClick) while already at 200% zooms back out to 100%
    fireEvent.click(img, { detail: 1, clientX: 250, clientY: 200 });
    expect(screen.getByRole("button", { name: /click to reset/i })).toHaveTextContent(
      "Reset (200%)",
    );
    fireEvent.click(img, { detail: 1, clientX: 250, clientY: 200 });
    fireEvent.click(img, { detail: 2, clientX: 250, clientY: 200 });
    fireEvent.dblClick(img, { clientX: 250, clientY: 200 });
    expect(screen.getByRole("button", { name: /click to reset/i })).toHaveTextContent(
      "Reset (100%)",
    );

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByRole("button", { name: /click to reset/i })).toHaveTextContent(
      "Reset (125%)",
    );
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByRole("button", { name: /click to reset/i })).toHaveTextContent(
      "Reset (100%)",
    );
    fireEvent.click(screen.getByRole("button", { name: "Image full screen" }));
    expect(screen.getByRole("button", { name: "Exit image full screen" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Close preview" })).toBeNull();
    });
    expect(onVerify).not.toHaveBeenCalled();
  });

  it("closes zoom view immediately when clicking or tapping outside the image without triggering QC buttons", async () => {
    const onVerify = vi.fn(async () => {});
    const { container } = render(
      <MessageBubble
        message={SCREENSHOT_MSG}
        parent={null}
        isMine={false}
        isDoubt
        isReplied={false}
        currentUsername="alice"
        team={TEAM}
        isAdmin={false}
        selectMode={false}
        selected={false}
        onSelectToggle={vi.fn()}
        onReply={vi.fn()}
        onReactionsChanged={vi.fn()}
        onDeleteOne={vi.fn()}
        onVerify={onVerify}
      />,
    );

    const openBtn = await waitFor(() => {
      const btn = container.querySelector("button.qd-image-open");
      expect(btn).not.toBeNull();
      return btn as HTMLButtonElement;
    });

    // Open zoom view and zoom in by clicking the image itself (must stay open)
    fireEvent.click(openBtn);
    expect(await screen.findByRole("button", { name: "Close preview" })).toBeInTheDocument();
    const stage = document.body.querySelector(".qd-preview-stage") as HTMLDivElement;
    const canvas = document.body.querySelector(".qd-preview-canvas") as HTMLDivElement;
    const previewImg = canvas.querySelector("img") as HTMLImageElement;

    fireEvent.click(previewImg, { clientX: 250, clientY: 200 });
    expect(screen.getByRole("button", { name: /click to reset/i })).toHaveTextContent(
      "Reset (200%)",
    );
    expect(screen.getByRole("button", { name: "Close preview" })).toBeInTheDocument();

    // Drag-to-pan on stage must NOT close on release/click
    fireEvent.mouseDown(stage, { button: 0, clientX: 300, clientY: 300 });
    fireEvent.mouseMove(stage, { clientX: 360, clientY: 340 });
    fireEvent.mouseUp(stage, { clientX: 360, clientY: 340 });
    fireEvent.click(stage, { clientX: 360, clientY: 340 });
    expect(screen.getByRole("button", { name: "Close preview" })).toBeInTheDocument();

    // Clicking empty stage area outside the zoomed image closes immediately
    fireEvent.mouseDown(stage, { button: 0, clientX: 40, clientY: 720 });
    fireEvent.mouseUp(stage, { clientX: 40, clientY: 720 });
    fireEvent.click(stage, { clientX: 40, clientY: 720 });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Close preview" })).toBeNull();
    });
    expect(onVerify).not.toHaveBeenCalled();

    // Reopen and verify clicking .qd-preview-canvas outside <img> (and mobile tap without drag) also closes
    fireEvent.click(openBtn);
    expect(await screen.findByRole("button", { name: "Close preview" })).toBeInTheDocument();
    const reopenedCanvas = document.body.querySelector(".qd-preview-canvas") as HTMLDivElement;
    const reopenedStage = document.body.querySelector(".qd-preview-stage") as HTMLDivElement;

    // Touch pan >= 5px must stay open
    fireEvent.touchStart(reopenedStage, {
      touches: [{ clientX: 200, clientY: 200 }] as unknown as Touch[],
    });
    fireEvent.touchMove(reopenedStage, {
      touches: [{ clientX: 240, clientY: 200 }] as unknown as Touch[],
    });
    fireEvent.touchEnd(reopenedStage);
    fireEvent.click(reopenedStage);
    expect(screen.getByRole("button", { name: "Close preview" })).toBeInTheDocument();

    // Clean click on canvas background outside image closes immediately
    fireEvent.click(reopenedCanvas);
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Close preview" })).toBeNull();
    });
    expect(onVerify).not.toHaveBeenCalled();
  });

  it("changes Pending Reply to Replied only on screenshot messages when a teammate replies or QC verifies", async () => {
    const SHOT_DOUBT: QueryDeskMessage = {
      id: "doubt-200",
      author: "bob",
      body: "Is this the right product pack?",
      createdAt: "2026-11-25T09:00:00Z",
      replyTo: null,
      attachment: {
        name: "pack.png",
        type: "image/png",
        size: 1024,
      },
      reactions: [],
    };
    const TEXT_DOUBT: QueryDeskMessage = {
      id: "text-200",
      author: "bob",
      body: "Plain text question",
      createdAt: "2026-11-25T09:00:30Z",
      replyTo: null,
      attachment: null,
      reactions: [],
    };
    const SHEET_LINK_MSG: QueryDeskMessage = {
      id: "sheet-200",
      author: "bob",
      body: "https://docs.google.com/spreadsheets/d/xyz/edit",
      createdAt: "2026-11-25T09:00:45Z",
      replyTo: null,
      attachment: null,
      reactions: [],
    };
    mocks.fetchQueryDeskMessages.mockResolvedValue([SHOT_DOUBT, TEXT_DOUBT, SHEET_LINK_MSG]);
    mocks.sendQueryDeskMessage.mockResolvedValue({
      id: "reply-201",
      author: "alice",
      body: "Yes, confirmed.",
      createdAt: "2026-11-25T09:02:00Z",
      replyTo: SHOT_DOUBT.id,
      attachment: null,
      reactions: [],
    });

    render(
      <QueryDeskPage
        currentUserId="user-qc"
        currentUsername="alice"
        currentDisplayName="Alice QC"
        currentRole="qc"
        teamSize={3}
        team={TEAM}
        isAdmin={false}
        onUnreadChange={vi.fn()}
      />,
    );

    await screen.findByText("Is this the right product pack?");
    // Only the screenshot gets Pending Reply; text & Google Sheets link do not
    expect(screen.getAllByText("Pending Reply")).toHaveLength(1);
    expect(screen.queryByText("Replied")).toBeNull();

    // Replying as a teammate transitions the screenshot status from Pending Reply to Replied immediately
    const replyBtns = screen.getAllByRole("button", { name: "Reply" });
    fireEvent.click(replyBtns[0]!);
    const textarea = screen.getByPlaceholderText(/Type a doubt/i);
    fireEvent.change(textarea, { target: { value: "Yes, confirmed.", selectionStart: 15 } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    await waitFor(() => {
      expect(screen.getByText("Yes, confirmed.")).toBeInTheDocument();
      expect(screen.getByText("Replied")).toBeInTheDocument();
    });
    expect(screen.queryByText("Pending Reply")).toBeNull();

    // Unit checks for computeRepliedDoubtIds (self-reply stays pending; teammate reply, nested reply, and verification mark Replied)
    const ids = computeRepliedDoubtIds(
      [
        { id: "d1", author: "Bob", replyTo: null },
        { id: "r1", author: "bob", replyTo: "d1" },
        { id: "d2", author: "Bob", replyTo: null },
        { id: "r2", author: "Alice", replyTo: "d2" },
        { id: "d3", author: "Bob", replyTo: null },
      ],
      new Map([["d3", { choice: "skip" }]]),
    );
    expect(ids.has("d1")).toBe(false);
    expect(ids.has("d2")).toBe(true);
    expect(ids.has("d3")).toBe(true);
  });

  it("shows Pending filter icon with live badge count for QC users, filters unanswered images, and updates on reply or upload", async () => {
    const TEXT_MSG: QueryDeskMessage = {
      id: "msg-txt",
      author: "bob",
      body: "Checking today sheet",
      createdAt: "2026-11-25T08:50:00Z",
      replyTo: null,
      attachment: null,
      reactions: [],
    };
    const SHEET_MSG: QueryDeskMessage = {
      id: "msg-sheet",
      author: "bob",
      body: "https://docs.google.com/spreadsheets/d/123/edit",
      createdAt: "2026-11-25T08:51:00Z",
      replyTo: null,
      attachment: null,
      reactions: [],
    };
    const PDF_MSG: QueryDeskMessage = {
      id: "msg-pdf",
      author: "bob",
      body: "Spec sheet PDF",
      createdAt: "2026-11-25T08:52:00Z",
      replyTo: null,
      attachment: { name: "spec.pdf", type: "application/pdf", size: 2048 },
      reactions: [],
    };
    const REPLIED_SHOT: QueryDeskMessage = {
      id: "shot-replied",
      author: "bob",
      body: "Already answered photo",
      createdAt: "2026-11-25T08:53:00Z",
      replyTo: null,
      attachment: { name: "done.png", type: "image/png", size: 2048 },
      reactions: [],
    };
    const REPLY_TO_SHOT: QueryDeskMessage = {
      id: "reply-done",
      author: "alice",
      body: "Looks good",
      createdAt: "2026-11-25T08:54:00Z",
      replyTo: "shot-replied",
      attachment: null,
      reactions: [],
    };

    mocks.fetchQueryDeskMessages.mockResolvedValue([
      TEXT_MSG,
      SHEET_MSG,
      PDF_MSG,
      REPLIED_SHOT,
      REPLY_TO_SHOT,
      SCREENSHOT_MSG,
      SECOND_SCREENSHOT_MSG,
    ]);

    // 1. Non-QC Team Member does not see the Pending filter icon
    render(
      <QueryDeskPage
        currentUserId="user-bob"
        currentUsername="bob"
        currentDisplayName="Bob Member"
        currentRole="user"
        teamSize={3}
        team={TEAM}
        isAdmin={false}
        onUnreadChange={vi.fn()}
      />,
    );
    await screen.findByText("Checking today sheet");
    expect(screen.queryByTestId("pending-count-badge")).toBeNull();
    cleanup();

    // 2. QC user sees Pending filter icon with accurate count = 2 (ignores text, sheet link, pdf, and replied shot)
    render(
      <QueryDeskPage
        currentUserId="user-qc"
        currentUsername="alice"
        currentDisplayName="Alice QC"
        currentRole="qc"
        teamSize={3}
        team={TEAM}
        isAdmin={false}
        onUnreadChange={vi.fn()}
      />,
    );

    await screen.findByText("Check this SKU photo");
    expect(screen.getByTestId("pending-count-badge")).toHaveTextContent("2");

    // Click Pending icon -> hides text, link, PDF, and replied screenshot; shows only the 2 unanswered screenshots
    const pendingBtn = screen.getByRole("button", { name: /Pending screenshots \(2\)/i });
    fireEvent.click(pendingBtn);

    expect(screen.getByText("Pending screenshots (2)")).toBeInTheDocument();
    expect(screen.getByText("Check this SKU photo")).toBeInTheDocument();
    expect(screen.getByText("Second SKU photo")).toBeInTheDocument();
    expect(screen.queryByText("Checking today sheet")).toBeNull();
    expect(screen.queryByText(/docs\.google\.com\/spreadsheets/i)).toBeNull();
    expect(screen.queryByText("Spec sheet PDF")).toBeNull();
    expect(screen.queryByText("Already answered photo")).toBeNull();

    // Replying to the first pending screenshot removes it from Pending list & decrements badge count to 1
    mocks.sendQueryDeskMessage.mockResolvedValueOnce({
      id: "reply-shot-100",
      author: "alice",
      body: "Matched SKU confirmed",
      createdAt: "2026-11-25T09:05:00Z",
      replyTo: SCREENSHOT_MSG.id,
      attachment: null,
      reactions: [],
    });

    const replyBtns = screen.getAllByRole("button", { name: "Reply" });
    fireEvent.click(replyBtns[0]!);
    const textarea = screen.getByPlaceholderText(/Type a doubt/i);
    fireEvent.change(textarea, { target: { value: "Matched SKU confirmed", selectionStart: 21 } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    await waitFor(() => {
      expect(screen.getByTestId("pending-count-badge")).toHaveTextContent("1");
      expect(screen.queryByText("Check this SKU photo")).toBeNull();
    });
    expect(screen.getByText("Second SKU photo")).toBeInTheDocument();

    // New screenshot arrives via poll/realtime -> badge count increments to 2 and appears in Pending view
    const THIRD_SHOT: QueryDeskMessage = {
      id: "shot-102",
      author: "bob",
      body: "Third SKU photo",
      createdAt: "2026-11-25T09:06:00Z",
      replyTo: null,
      attachment: { name: "cap.png", type: "image/png", size: 3000 },
      reactions: [],
    };
    mocks.fetchQueryDeskMessages.mockResolvedValue([
      TEXT_MSG,
      SHEET_MSG,
      PDF_MSG,
      REPLIED_SHOT,
      REPLY_TO_SHOT,
      SCREENSHOT_MSG,
      {
        id: "reply-shot-100",
        author: "alice",
        body: "Matched SKU confirmed",
        createdAt: "2026-11-25T09:05:00Z",
        replyTo: SCREENSHOT_MSG.id,
        attachment: null,
        reactions: [],
      },
      SECOND_SCREENSHOT_MSG,
      THIRD_SHOT,
    ]);
    await act(async () => {
      mocks.broadcastChanged?.();
    });

    await waitFor(() => {
      expect(screen.getByTestId("pending-count-badge")).toHaveTextContent("2");
      const msgNode = document.querySelector('[data-message-id="shot-102"]');
      expect(msgNode).not.toBeNull();
      expect(msgNode?.textContent).toContain("Third SKU photo");
    });

    // Verifying a screenshot with Correct Match removes it from Pending list & updates count
    mocks.verifyScreenshot.mockResolvedValueOnce({
      changed: true,
      eventId: "evt-verify-101",
      status: {
        choice: "correct",
        author: "Alice QC",
        createdAt: "2026-11-25T09:07:00Z",
        messageId: "evt-verify-101",
      },
    });
    const correctButtons = screen.getAllByRole("button", { name: /Correct Match/i });
    fireEvent.click(correctButtons[0]!);

    await waitFor(() => {
      expect(screen.getByTestId("pending-count-badge")).toHaveTextContent("1");
      expect(screen.queryByText("Second SKU photo")).toBeNull();
    });

    // Clicking "Back to chat" returns to the normal Query Chat view
    fireEvent.click(screen.getByRole("button", { name: /Back to chat/i }));
    expect(screen.getByText("Checking today sheet")).toBeInTheDocument();
    expect(document.querySelector('[data-message-id="shot-replied"]')?.textContent).toContain(
      "Already answered photo",
    );
    expect(screen.getByText("Matched SKU confirmed")).toBeInTheDocument();
  });

  it("pins up to 4 messages or notes, preserves exact note content on click, opens in chat, unpins cleanly, and enforces DB persistence + permissions", async () => {
    const msgs: QueryDeskMessage[] = [
      {
        id: "msg-pin-1",
        author: "bob",
        body: "Rule 1: Always double-check SKU barcode.",
        createdAt: "2026-11-25T09:00:00Z",
        replyTo: null,
        attachment: null,
        reactions: [],
      },
      {
        id: "msg-pin-2",
        author: "bob",
        body: "Rule 2: Escalate bundled packs.",
        createdAt: "2026-11-25T09:01:00Z",
        replyTo: null,
        attachment: null,
        reactions: [],
      },
      {
        id: "msg-pin-3",
        author: "bob",
        body: "Rule 3: Verify size variants.",
        createdAt: "2026-11-25T09:02:00Z",
        replyTo: null,
        attachment: null,
        reactions: [],
      },
      {
        id: "msg-pin-4",
        author: "bob",
        body: "Rule 4: Check brand watermark.",
        createdAt: "2026-11-25T09:03:00Z",
        replyTo: null,
        attachment: null,
        reactions: [],
      },
      {
        id: "msg-pin-5",
        author: "bob",
        body: "Rule 5: Extra message exceeding limit.",
        createdAt: "2026-11-25T09:04:00Z",
        replyTo: null,
        attachment: null,
        reactions: [],
      },
    ];

    let serverPins: PinnedQueryItem[] = [];
    mocks.fetchQueryDeskMessages.mockImplementation(async () => [...msgs]);
    mocks.fetchPinnedQueryItems.mockImplementation(async () => [...serverPins]);
    mocks.pinQueryMessage.mockImplementation(async (messageId, header = "") => {
      const target = msgs.find((m) => m.id === messageId)!;
      serverPins = [
        ...serverPins,
        {
          id: `pin-row-${messageId}`,
          messageId,
          header,
          author: target.author,
          body: target.body,
          attachment: target.attachment,
          messageCreatedAt: target.createdAt,
          pinnedBy: "Alice QC",
          pinnedById: "user-qc",
          pinnedAt: "2026-11-25T09:10:00Z",
          kind: "message",
        },
      ];
      return [...serverPins];
    });
    mocks.addPinnedQueryNote.mockImplementation(async (body, header = "") => {
      const noteMsg: QueryDeskMessage = {
        id: "msg-note-10",
        author: "alice",
        body,
        createdAt: "2026-11-25T09:12:00Z",
        replyTo: null,
        attachment: null,
        reactions: [],
      };
      msgs.push(noteMsg);
      serverPins = [
        ...serverPins,
        {
          id: "pin-row-note-10",
          messageId: noteMsg.id,
          header,
          author: "alice",
          body,
          attachment: null,
          messageCreatedAt: noteMsg.createdAt,
          pinnedBy: "Alice QC",
          pinnedById: "user-qc",
          pinnedAt: "2026-11-25T09:12:00Z",
          kind: "note",
        },
      ];
      return { items: [...serverPins], messageId: noteMsg.id };
    });
    mocks.updatePinnedQueryHeader.mockImplementation(async (messageId, header) => {
      serverPins = serverPins.map((p) => (p.messageId === messageId ? { ...p, header } : p));
      return [...serverPins];
    });
    mocks.unpinQueryMessage.mockImplementation(async (messageId) => {
      serverPins = serverPins.filter((p) => p.messageId !== messageId);
      return [...serverPins];
    });

    render(
      <QueryDeskPage
        currentUserId="user-qc"
        currentUsername="alice"
        currentDisplayName="Alice QC"
        currentRole="qc"
        teamSize={3}
        team={TEAM}
        isAdmin={false}
        onUnreadChange={vi.fn()}
      />,
    );

    await screen.findByText("Rule 1: Always double-check SKU barcode.");
    expect(screen.getByText("Pinned Messages")).toBeInTheDocument();
    expect(screen.getByTestId("pinned-count")).toHaveTextContent("0/4");

    // 1. Add a custom note with a header and exact multi-line text
    const exactNote = "Line A: Check UPC exact match\nLine B:   Keep spacing & notes verbatim.";
    fireEvent.click(screen.getByRole("button", { name: "Pin note" }));
    const noteHeaderInput = await screen.findByLabelText("Pinned note header");
    fireEvent.change(noteHeaderInput, { target: { value: "Daily UPC Rule" } });
    const noteInput = screen.getByLabelText("Pinned note text");
    fireEvent.change(noteInput, { target: { value: exactNote } });
    const modalBtns = screen.getAllByRole("button", { name: "Pin note" });
    fireEvent.click(modalBtns[modalBtns.length - 1]!);

    await waitFor(() => {
      expect(screen.getByTestId("pinned-count")).toHaveTextContent("1/4");
      expect(screen.getByText("Daily UPC Rule")).toBeInTheDocument();
    });

    // Click the pinned note card to open full content dialog, verify exact text, edit header, and jump to chat
    fireEvent.click(
      screen.getByRole("button", { name: /Open pinned note #1 Daily UPC Rule from alice/i }),
    );
    const detailBody = await screen.findByTestId("pinned-detail-body");
    expect(detailBody.textContent).toBe(exactNote);
    expect(pinnedItemSummaryText(serverPins[0]!)).toBe(exactNote);

    fireEvent.click(screen.getByRole("button", { name: "Edit header" }));
    const editHeaderInput = await screen.findByLabelText("Edit pinned message header");
    fireEvent.change(editHeaderInput, { target: { value: "Updated UPC Rule" } });
    fireEvent.click(screen.getByRole("button", { name: /Save header/i }));
    await waitFor(() => {
      expect(screen.getAllByText("Updated UPC Rule").length).toBeGreaterThanOrEqual(1);
    });

    // Clicking "Open in chat" closes the modal cleanly
    const jumpBtn = await screen.findByRole("button", { name: /Open in chat/i });
    fireEvent.click(jumpBtn);
    await waitFor(() => {
      expect(screen.queryByTestId("pinned-detail-body")).toBeNull();
    });

    // 2. Pin 3 more messages from chat bubbles with headers to reach limit 4/4
    for (const [idx, hdr] of ["Barcode Rule", "Bundled Packs", "Variant Check"].entries()) {
      const pinBtns = screen.getAllByRole("button", { name: "Pin message" });
      fireEvent.click(pinBtns[0]!);
      const pinMsgHeaderInput = await screen.findByLabelText("Pinned message header");
      fireEvent.change(pinMsgHeaderInput, { target: { value: hdr } });
      fireEvent.click(screen.getByRole("button", { name: /Confirm pin/i }));
      await waitFor(() => {
        expect(screen.getByTestId("pinned-count")).toHaveTextContent(`${idx + 2}/4`);
        expect(screen.getByText(hdr)).toBeInTheDocument();
      });
    }
    expect(screen.getByText("Max 4 pinned")).toBeInTheDocument();

    // Trying to pin a 5th message displays clear max-4 limit message
    const remainingPinBtns = screen.getAllByRole("button", { name: "Pin message" });
    fireEvent.click(remainingPinBtns[0]!);
    expect(await screen.findByText(/You can pin up to 4 messages or notes/i)).toBeInTheDocument();

    // 3. Unpinning a card frees a slot (3/4)
    fireEvent.click(screen.getByRole("button", { name: /Unpin Updated UPC Rule from alice/i }));
    await waitFor(() => {
      expect(screen.getByTestId("pinned-count")).toHaveTextContent("3/4");
    });

    // 4. Server-side DB persistence & permissions test against mock-store (SQL parity)
    const store = getMockStore();
    store.tables.profiles.push(
      { id: "pin-admin", username: "pinadmin", full_name: "Pin Admin", is_active: true },
      { id: "pin-alice", username: "pinalice", full_name: "Pin Alice", is_active: true },
      { id: "pin-bob", username: "pinbob", full_name: "Pin Bob", is_active: true },
      { id: "pin-off", username: "pinoff", full_name: "Inactive User", is_active: false },
    );
    store.tables.user_roles.push(
      { id: "pr-1", user_id: "pin-admin", role: "admin" },
      { id: "pr-2", user_id: "pin-alice", role: "user" },
      { id: "pr-3", user_id: "pin-bob", role: "user" },
      { id: "pr-4", user_id: "pin-off", role: "user" },
    );
    store.tables.qd_messages.push(
      { id: "db-msg-1", author_id: "pin-bob", author_username: "pinbob", body: "Msg One" },
      { id: "db-msg-2", author_id: "pin-bob", author_username: "pinbob", body: "Msg Two" },
      { id: "db-msg-3", author_id: "pin-bob", author_username: "pinbob", body: "Msg Three" },
      { id: "db-msg-4", author_id: "pin-bob", author_username: "pinbob", body: "Msg Four" },
    );

    const adminDb = createMockSupabaseClient({ isAdmin: true });

    // Inactive user denied
    await expect(listPinnedQueryItemsServer(adminDb, "pin-off")).rejects.toThrow(
      /Only active team members/i,
    );

    // Active member Alice adds a pinned note with header while preserving exact body formatting
    const multilineExact = "  Note Title\n- Point 1\n- Point 2  ";
    const createdNote = await addPinnedQueryNoteServer(
      adminDb,
      "pin-alice",
      multilineExact,
      "Shift Handover",
    );
    expect(createdNote.items).toHaveLength(1);
    expect(createdNote.items[0]?.header).toBe("Shift Handover");
    expect(createdNote.items[0]?.body).toBe(multilineExact);
    expect(createdNote.items[0]?.kind).toBe("note");

    // Different user Bob reads back persisted pinned note + header (simulating refresh/relogin)
    const bobList = await listPinnedQueryItemsServer(adminDb, "pin-bob");
    expect(bobList).toHaveLength(1);
    expect(bobList[0]?.header).toBe("Shift Handover");
    expect(bobList[0]?.body).toBe(multilineExact);

    // Bob cannot edit Alice's header, while Alice or Admin can
    await expect(
      updatePinnedQueryHeaderServer(adminDb, "pin-bob", createdNote.messageId, "Hijack"),
    ).rejects.toThrow(/only edit headers for messages you pinned/i);
    const updatedHdr = await updatePinnedQueryHeaderServer(
      adminDb,
      "pin-alice",
      createdNote.messageId,
      "Updated Shift Rule",
    );
    expect(updatedHdr[0]?.header).toBe("Updated Shift Rule");

    // Bob can pin 3 more messages (total 4) with headers, but 5th is rejected server-side
    await pinQueryMessageServer(adminDb, "pin-bob", "db-msg-1", "Header 1");
    await pinQueryMessageServer(adminDb, "pin-bob", "db-msg-2", "Header 2");
    await pinQueryMessageServer(adminDb, "pin-bob", "db-msg-3", "Header 3");
    await expect(pinQueryMessageServer(adminDb, "pin-bob", "db-msg-4", "Header 4")).rejects.toThrow(
      /up to 4 messages or notes/i,
    );

    // Bob cannot unpin Alice's pinned note, while Alice (owner) or Admin can
    await expect(
      unpinQueryMessageServer(adminDb, "pin-bob", createdNote.messageId),
    ).rejects.toThrow(/only unpin messages you pinned/i);

    const afterAdminUnpin = await unpinQueryMessageServer(adminDb, "pin-admin", "db-msg-1");
    expect(afterAdminUnpin).toHaveLength(3);

    // Deleting an underlying message cascades removal of its pin
    executeMockQuery({
      kind: "query",
      table: "qd_messages",
      action: "delete",
      filters: [{ type: "eq", column: "id", value: "db-msg-2" }],
      actorUserId: "pin-admin",
      isAdmin: true,
    });
    const afterCascade = await listPinnedQueryItemsServer(adminDb, "pin-alice");
    expect(afterCascade.some((p) => p.messageId === "db-msg-2")).toBe(false);
    expect(afterCascade).toHaveLength(2);
  });
});
