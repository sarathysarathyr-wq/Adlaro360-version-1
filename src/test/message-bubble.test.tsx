import { render, cleanup, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import MessageBubble from "@/components/query-desk/MessageBubble";

const { mentions } = vi.hoisted(() => ({ mentions: vi.fn((_props: unknown) => null) }));
vi.mock("@/components/query-desk/ChatMentions", () => ({ default: mentions }));
vi.mock("@/lib/queryDesk", async () => {
  const actual = await vi.importActual<typeof import("@/lib/queryDesk")>("@/lib/queryDesk");
  return {
    ...actual,
    fetchQueryDeskFileUrl: vi.fn(async () => "https://example.com/screenshot.png"),
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("message team context", () => {
  it("renders a text message without crashing and passes its team to mentions", () => {
    const team = [{ id: "member-1", username: "Ayisha" }];
    expect(() =>
      render(
        <MessageBubble
          message={{
            id: "message-1",
            author: "Adlarolead",
            body: "Hi @Ayisha",
            createdAt: "2026-11-25T05:35:00Z",
            replyTo: null,
            attachment: null,
            reactions: [],
          }}
          parent={null}
          isMine={false}
          isDoubt={false}
          isReplied={false}
          currentUsername="Ayisha"
          team={team}
          isAdmin={false}
          selectMode={false}
          selected={false}
          onSelectToggle={vi.fn()}
          onReply={vi.fn()}
          onReactionsChanged={vi.fn()}
          onDeleteOne={vi.fn()}
        />,
      ),
    ).not.toThrow();
    expect(mentions.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ members: team }));
  });

  it("renders screenshot verification buttons under the image inside the image layout without fixed h-9 button sizing", async () => {
    const onVerify = vi.fn(async () => {});
    const message = {
      id: "shot-1",
      author: "Adlarolead",
      body: "",
      createdAt: "2026-11-25T05:35:00Z",
      replyTo: null,
      attachment: { name: "match.png", path: "shot-1/match.png", type: "image/png", size: 2048 },
      reactions: [],
    };
    const { container } = render(
      <MessageBubble
        message={message}
        parent={null}
        isMine={false}
        isDoubt={false}
        isReplied={false}
        currentUsername="Ayisha"
        team={[{ id: "member-1", username: "Ayisha" }]}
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
    expect(openBtn.className).not.toContain("h-9");

    const bubble = container.querySelector(".qd-bubble");
    const imageCard = container.querySelector(".qd-attachment-image");
    const verifyBar = container.querySelector(".qd-verify");
    const verifyButtons = container.querySelector(".qd-verify-buttons");

    expect(bubble).not.toBeNull();
    expect(imageCard).not.toBeNull();
    expect(verifyBar).not.toBeNull();
    expect(verifyButtons).not.toBeNull();
    expect(bubble?.contains(imageCard)).toBe(true);
    expect(imageCard?.contains(verifyBar)).toBe(true);
    expect(openBtn.contains(verifyBar)).toBe(false);

    const correctBtn = screen.getByRole("button", { name: /Correct Match/i });
    const wrongBtn = screen.getByRole("button", { name: /Wrong Match/i });
    const skipBtn = screen.getByRole("button", { name: /Skip/i });

    expect(correctBtn.className).toContain("qd-verify-btn");
    expect(wrongBtn.className).toContain("qd-verify-btn");
    expect(skipBtn.className).toContain("qd-verify-btn");

    fireEvent.click(correctBtn);
    await waitFor(() => expect(onVerify).toHaveBeenCalledWith(message, "correct"));
  });

  it("shows Pending Reply before completion, switches to Replied, and updates outline state class", async () => {
    const doubt = {
      id: "shot-2",
      author: "Bob",
      body: "",
      createdAt: "2026-11-25T05:35:00Z",
      replyTo: null,
      attachment: { name: "item.png", type: "image/png", size: 1024 },
      reactions: [],
    };
    const { container, rerender } = render(
      <MessageBubble
        message={doubt}
        parent={null}
        isMine={false}
        isDoubt
        isReplied={false}
        currentUsername="Ayisha"
        team={[{ id: "member-1", username: "Ayisha" }]}
        isAdmin={false}
        selectMode={false}
        selected={false}
        onSelectToggle={vi.fn()}
        onReply={vi.fn()}
        onReactionsChanged={vi.fn()}
        onDeleteOne={vi.fn()}
        verification={null}
      />,
    );
    await screen.findByAltText("item.png");
    expect(screen.getByText("Pending Reply")).toBeInTheDocument();
    expect(container.querySelector(".qd-bubble")).toHaveClass("qd-state-pending");

    rerender(
      <MessageBubble
        message={doubt}
        parent={null}
        isMine={false}
        isDoubt
        isReplied
        currentUsername="Ayisha"
        team={[{ id: "member-1", username: "Ayisha" }]}
        isAdmin={false}
        selectMode={false}
        selected={false}
        onSelectToggle={vi.fn()}
        onReply={vi.fn()}
        onReactionsChanged={vi.fn()}
        onDeleteOne={vi.fn()}
        verification={null}
      />,
    );
    expect(screen.getByText("Replied")).toBeInTheDocument();
    expect(container.querySelector(".qd-bubble")).toHaveClass("qd-state-replied");

    rerender(
      <MessageBubble
        message={doubt}
        parent={null}
        isMine={false}
        isDoubt
        isReplied={false}
        currentUsername="Ayisha"
        team={[{ id: "member-1", username: "Ayisha" }]}
        isAdmin={false}
        selectMode={false}
        selected={false}
        onSelectToggle={vi.fn()}
        onReply={vi.fn()}
        onReactionsChanged={vi.fn()}
        onDeleteOne={vi.fn()}
        verification={{
          choice: "correct",
          author: "Ayisha",
          createdAt: "2026-11-25T05:36:00Z",
          messageId: "evt-2",
        }}
      />,
    );
    expect(screen.getByText("Replied")).toBeInTheDocument();
    expect(screen.queryByText("Pending Reply")).toBeNull();
    expect(container.querySelector(".qd-bubble")).toHaveClass("qd-state-correct");
    expect(
      container.querySelector(".qd-attachment-image .qd-verify-result.correct"),
    ).toBeInTheDocument();

    rerender(
      <MessageBubble
        message={doubt}
        parent={null}
        isMine={false}
        isDoubt
        isReplied
        currentUsername="Ayisha"
        team={[{ id: "member-1", username: "Ayisha" }]}
        isAdmin={false}
        selectMode={false}
        selected={false}
        onSelectToggle={vi.fn()}
        onReply={vi.fn()}
        onReactionsChanged={vi.fn()}
        onDeleteOne={vi.fn()}
        verification={{
          choice: "wrong",
          author: "Ayisha",
          createdAt: "2026-11-25T05:37:00Z",
          messageId: "evt-3",
        }}
      />,
    );
    expect(container.querySelector(".qd-bubble")).toHaveClass("qd-state-wrong");

    rerender(
      <MessageBubble
        message={doubt}
        parent={null}
        isMine={false}
        isDoubt
        isReplied
        currentUsername="Ayisha"
        team={[{ id: "member-1", username: "Ayisha" }]}
        isAdmin={false}
        selectMode={false}
        selected={false}
        onSelectToggle={vi.fn()}
        onReply={vi.fn()}
        onReactionsChanged={vi.fn()}
        onDeleteOne={vi.fn()}
        verification={{
          choice: "skip",
          author: "Ayisha",
          createdAt: "2026-11-25T05:38:00Z",
          messageId: "evt-4",
        }}
      />,
    );
    expect(container.querySelector(".qd-bubble")).toHaveClass("qd-state-skip");
  });

  it("never shows Pending Reply or Replied on text, Google Sheets link, or non-image file messages", () => {
    const team = [{ id: "member-1", username: "Ayisha" }];
    const nonImages = [
      {
        id: "txt-1",
        author: "Bob",
        body: "Please check SKU 123",
        createdAt: "2026-11-25T05:35:00Z",
        replyTo: null,
        attachment: null,
        reactions: [],
      },
      {
        id: "sheet-1",
        author: "Bob",
        body: "https://docs.google.com/spreadsheets/d/abc123/edit",
        createdAt: "2026-11-25T05:36:00Z",
        replyTo: null,
        attachment: null,
        reactions: [],
      },
      {
        id: "pdf-1",
        author: "Bob",
        body: "Catalog PDF",
        createdAt: "2026-11-25T05:37:00Z",
        replyTo: null,
        attachment: { name: "catalog.pdf", type: "application/pdf", size: 4096 },
        reactions: [],
      },
    ];

    for (const msg of nonImages) {
      const { container, unmount } = render(
        <MessageBubble
          message={msg}
          parent={null}
          isMine={false}
          isDoubt
          isReplied={false}
          currentUsername="Ayisha"
          team={team}
          isAdmin={false}
          selectMode={false}
          selected={false}
          onSelectToggle={vi.fn()}
          onReply={vi.fn()}
          onReactionsChanged={vi.fn()}
          onDeleteOne={vi.fn()}
        />,
      );
      expect(screen.queryByText(/Pending Reply/i)).toBeNull();
      expect(screen.queryByText(/^Replied$/i)).toBeNull();
      expect(container.querySelector(".qd-status")).toBeNull();
      expect(container.querySelector(".qd-bubble")).not.toHaveClass("qd-state-pending");
      unmount();
    }
  });
});
