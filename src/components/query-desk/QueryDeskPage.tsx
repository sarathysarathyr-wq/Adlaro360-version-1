import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Maximize2,
  Minimize2,
  RefreshCw,
  Loader2,
  X,
  Trash2,
  CheckSquare,
  Image,
  Upload,
  Menu,
  Clock,
  ArrowLeft,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ConfirmDeleteModal } from "@/components/matchqa/ConfirmDeleteModal";
import { useOptionalShell } from "@/components/matchqa/shell-context";
import QueryNotificationsToast from "@/components/query-desk/QueryNotificationsToast";
import {
  deleteQueryDeskLogo,
  deleteQueryDeskMessages,
  fetchOlderQueryDeskMessages,
  fetchQueryDeskLogo,
  fetchQueryDeskMessages,
  QUERY_DESK_HISTORY_LIMIT,
  uploadQueryDeskLogo,
  type QueryDeskMessage,
  type QueryDeskReactionGroup,
} from "@/lib/queryDesk";
import MessageBubble from "@/components/query-desk/MessageBubble";
import {
  computeRepliedDoubtIds,
  isPendingScreenshotMessage,
  type MentionMember,
} from "@/lib/query-features-rules";
import { fetchQueryFeatures, verifyScreenshot } from "@/lib/query-features";
import { notifyScreenshotStatus } from "@/lib/push.functions";
import {
  addPinnedQueryNote,
  fetchPinnedQueryItems,
  pinQueryMessage,
  unpinQueryMessage,
  updatePinnedQueryHeader,
} from "@/lib/query-pins";
import {
  canUserUnpinItem,
  MAX_PINNED_MESSAGES,
  type PinnedQueryItem,
} from "@/lib/query-pins-rules";
import PinnedMessagesBar from "@/components/query-desk/PinnedMessagesBar";
import MessageComposer from "@/components/query-desk/MessageComposer";
import PushPrompt from "@/components/query-desk/PushPrompt";
import {
  QUERIES_MAX_VISIBLE_NOTIFS,
  QUERIES_NOTIF_DISPLAY_MS,
  QUERIES_POLL_INTERVAL_MS,
  buildQueryNotificationItem,
  isOwnQueryMessage,
  latestQueryMessageTimestamp,
  writeQueriesLastReadAt,
  type QueryNotificationItem,
} from "@/lib/query-notifications";
import type { Role } from "@/lib/types";
import {
  isScreenshot,
  latestVerifications,
  optionFor,
  parseVerification,
  type VerificationChoice,
  type VerificationResult,
} from "@/lib/verification";
import {
  MessageSearchBar,
  MessageSearchResults,
  useMessageSearch,
} from "@/components/query-desk/MessageSearch";

const PIN_THRESHOLD_PX = 80;

function dayKey(iso: string): string {
  return new Date(iso).toDateString();
}

function dayLabel(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString([], {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function ChatLogoAvatar({
  isAdmin,
  onError,
}: {
  isAdmin: boolean;
  onError: (msg: string) => void;
}) {
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadLogo = useCallback(async () => {
    try {
      const url = await fetchQueryDeskLogo();
      setLogoUrl(url);
    } catch {
      setLogoUrl(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogo();
  }, [loadLogo]);

  const handleUpload = async (file: File | undefined) => {
    if (!file || uploading) return;
    setUploading(true);
    onError("");
    try {
      const url = await uploadQueryDeskLogo(file);
      setLogoUrl(url);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Logo upload failed.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleConfirmDelete = async () => {
    if (uploading) return;
    setUploading(true);
    onError("");
    try {
      await deleteQueryDeskLogo();
      setLogoUrl(null);
      setConfirmDeleteOpen(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Logo deletion failed.");
      setConfirmDeleteOpen(false);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="qd-logo-wrap">
      {logoUrl ? (
        <img className="qd-logo-img" src={logoUrl} alt="Query Chat logo" />
      ) : (
        <div className="qd-logo-placeholder">
          {loading ? <Loader2 size={18} className="qd-spin" /> : <Image size={18} />}
        </div>
      )}
      {isAdmin && (
        <div className="qd-logo-actions">
          <label className="qd-logo-action-btn" title="Upload logo">
            {uploading ? <Loader2 size={11} className="qd-spin" /> : <Upload size={11} />}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="qd-hidden-input"
              onChange={(e) => void handleUpload(e.target.files?.[0])}
            />
          </label>
          {logoUrl && (
            <button
              type="button"
              className="qd-logo-action-btn danger"
              onClick={() => setConfirmDeleteOpen(true)}
              title="Delete logo"
            >
              <X size={11} />
            </button>
          )}
        </div>
      )}
      <ConfirmDeleteModal
        open={confirmDeleteOpen}
        title="Delete Query Chat logo?"
        description="Only an Administrator can delete the workspace Query Chat logo."
        confirmLabel="Delete logo"
        busy={uploading}
        onCancel={() => {
          if (!uploading) setConfirmDeleteOpen(false);
        }}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}

export default function QueryDeskPage({
  currentUserId,
  currentUsername,
  currentDisplayName,
  currentRole = "user",
  teamSize,
  team,
  isAdmin,
  onUnreadChange,
  onMenuClick,
  focusMessageId,
  onFocusHandled,
}: {
  currentUserId?: string;
  currentUsername: string;
  currentDisplayName?: string;
  currentRole?: Role;
  teamSize: number;
  team: MentionMember[];
  isAdmin: boolean;
  onUnreadChange: (count: number) => void;
  onMenuClick?: () => void;
  /** Message to jump to (opened from a system notification). */
  focusMessageId?: string | undefined;
  onFocusHandled?: () => void;
}) {
  const [messages, setMessages] = useState<QueryDeskMessage[]>([]);
  const [dbStatuses, setDbStatuses] = useState<Map<string, VerificationResult>>(() => new Map());
  const [pinnedItems, setPinnedItems] = useState<PinnedQueryItem[]>([]);
  const [pendingPinMessage, setPendingPinMessage] = useState<QueryDeskMessage | null>(null);
  const [pinBusyIds, setPinBusyIds] = useState<Set<string>>(() => new Set());
  const [pinError, setPinError] = useState("");
  const [logoError, setLogoError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [replyTo, setReplyTo] = useState<QueryDeskMessage | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [notifs, setNotifs] = useState<QueryNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [pendingDeletePrompt, setPendingDeletePrompt] = useState<
    { mode: "single"; id: string } | { mode: "bulk"; ids: string[] } | null
  >(null);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pendingOnly, setPendingOnly] = useState(false);

  const shell = useOptionalShell();
  const listRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const prevMessageIdsRef = useRef<Set<string>>(new Set());
  const prevEventIdsRef = useRef<Set<string>>(new Set());
  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const notifTimersRef = useRef<Map<string, number>>(new Map());
  const firstLoadRef = useRef(true);
  const verifyingIdsRef = useRef<Set<string>>(new Set());
  const messagesRef = useRef<QueryDeskMessage[]>([]);
  const channelRef = useRef<{ send?: (payload: unknown) => Promise<unknown> } | null>(null);
  const search = useMessageSearch(searchQuery);
  const searchActive = searchQuery.trim().length > 0;

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    const timers = notifTimersRef.current;
    return () => {
      for (const t of timers.values()) {
        window.clearTimeout(t);
      }
      timers.clear();
    };
  }, []);

  const resolvedUserId = useMemo(
    () => currentUserId ?? team.find((m) => m.username === currentUsername)?.id,
    [currentUserId, team, currentUsername],
  );

  const markReadNow = useCallback(
    (isoTimestamp?: string) => {
      if (!resolvedUserId) return;
      const latest =
        isoTimestamp ??
        latestQueryMessageTimestamp(messagesRef.current) ??
        new Date().toISOString();
      writeQueriesLastReadAt(resolvedUserId, latest);
    },
    [resolvedUserId],
  );

  const pushNotifs = useCallback(
    (items: QueryNotificationItem[]) => {
      const unique = items.filter((item) => {
        if (seenNotifIdsRef.current.has(item.id)) return false;
        seenNotifIdsRef.current.add(item.id);
        return true;
      });
      if (unique.length === 0) return;
      const visibleBatch =
        unique.length > QUERIES_MAX_VISIBLE_NOTIFS
          ? unique.slice(-QUERIES_MAX_VISIBLE_NOTIFS)
          : unique;

      setNotifs((prev) => {
        const existing = new Set(prev.map((p) => p.id));
        const fresh = visibleBatch.filter((item) => !existing.has(item.id));
        if (fresh.length === 0) return prev;
        const combined = [...prev, ...fresh];
        return combined.length > QUERIES_MAX_VISIBLE_NOTIFS
          ? combined.slice(-QUERIES_MAX_VISIBLE_NOTIFS)
          : combined;
      });

      if (!pinnedRef.current || document.hidden) {
        setUnreadCount((c) => c + unique.length);
      } else {
        markReadNow();
      }

      for (const item of visibleBatch) {
        const prevTimer = notifTimersRef.current.get(item.id);
        if (prevTimer !== undefined) window.clearTimeout(prevTimer);
        const timerId = window.setTimeout(() => {
          notifTimersRef.current.delete(item.id);
          setNotifs((prev) => prev.filter((n) => n.id !== item.id));
        }, QUERIES_NOTIF_DISPLAY_MS);
        notifTimersRef.current.set(item.id, timerId);
      }
    },
    [markReadNow],
  );

  const isQc = currentRole === "qc";

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const fetched = await fetchQueryDeskMessages();
      const screenshotIds = fetched.filter(isScreenshot).map((m) => m.id);
      const [features, pins] = await Promise.all([
        fetchQueryFeatures(screenshotIds).catch(() => null),
        fetchPinnedQueryItems().catch(() => null),
      ]);

      if (firstLoadRef.current) {
        prevMessageIdsRef.current = new Set(fetched.map((m) => m.id));
        if (shell) {
          for (const m of fetched) shell.seenQueryMessageIdsRef.current.add(m.id);
        }
        if (features) {
          prevEventIdsRef.current = new Set(features.events.map((e) => e.id));
        }
        firstLoadRef.current = false;
        if (pinnedRef.current && !document.hidden) {
          markReadNow(latestQueryMessageTimestamp(fetched) ?? new Date().toISOString());
        }
      } else {
        const incomingNotifs: QueryNotificationItem[] = [];
        const prevIds = prevMessageIdsRef.current;
        const newMessages = fetched.filter((m) => !prevIds.has(m.id));
        for (const m of newMessages) {
          prevIds.add(m.id);
          shell?.seenQueryMessageIdsRef.current.add(m.id);
          if (isOwnQueryMessage(m.author, currentUsername)) continue;
          incomingNotifs.push(
            buildQueryNotificationItem(m, {
              currentUsername,
              currentUserId: resolvedUserId,
              team,
            }),
          );
        }

        if (features) {
          const prevEventIds = prevEventIdsRef.current;
          const selfName = currentDisplayName?.trim() || currentUsername;
          const newEvents = features.events.filter(
            (e) =>
              !prevEventIds.has(e.id) &&
              !isOwnQueryMessage(e.author, currentUsername) &&
              !isOwnQueryMessage(e.author, selfName),
          );
          for (const e of newEvents) {
            prevEventIds.add(e.id);
            const option = optionFor(e.choice);
            incomingNotifs.push({
              id: `status-${e.id}`,
              messageId: e.screenshotId,
              author: e.author,
              senderName: e.author,
              preview: `${option.emoji} ${option.label} · ${e.screenshotName}`,
              createdAt: e.createdAt,
              mentioned: false,
            });
          }
          for (const e of features.events) prevEventIds.add(e.id);
        }

        if (pinnedRef.current && !document.hidden) {
          markReadNow(latestQueryMessageTimestamp(fetched) ?? new Date().toISOString());
        }
        pushNotifs(incomingNotifs);
      }

      setMessages((prev) => {
        if (prev.length <= fetched.length) return fetched;
        const fetchedIds = new Set(fetched.map((m) => m.id));
        const oldestFetchedAt = fetched[0]?.createdAt;
        const olderKept = oldestFetchedAt
          ? prev.filter((m) => !fetchedIds.has(m.id) && m.createdAt < oldestFetchedAt)
          : [];
        return [...olderKept, ...fetched];
      });
      if (firstLoadRef.current || messagesRef.current.length <= QUERY_DESK_HISTORY_LIMIT) {
        setHasOlderMessages(fetched.length >= QUERY_DESK_HISTORY_LIMIT);
      }
      if (features) {
        setDbStatuses(features.statuses);
      }
      if (pins) {
        setPinnedItems(pins);
      }
      setLoadError("");
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Messages could not be loaded.");
    } finally {
      setLoaded(true);
      setRefreshing(false);
    }
  }, [currentDisplayName, currentUsername, markReadNow, pushNotifs, resolvedUserId, shell, team]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, QUERIES_POLL_INTERVAL_MS);
    const channel = supabase
      .channel("qd-updates")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "qd_messages" }, () => {
        if (!document.hidden) void refresh();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "qd_verifications" }, () => {
        if (!document.hidden) void refresh();
      })
      .on("broadcast", { event: "changed" }, () => {
        if (!document.hidden) void refresh();
      })
      .subscribe();
    channelRef.current = channel as unknown as { send?: (payload: unknown) => Promise<unknown> };
    return () => {
      channelRef.current = null;
      window.clearInterval(timer);
      void supabase.removeChannel(channel);
    };
  }, [refresh]);

  useEffect(() => {
    onUnreadChange(unreadCount);
  }, [unreadCount, onUnreadChange]);

  useEffect(() => {
    const handler = () => {
      if (!document.hidden) {
        if (pinnedRef.current) {
          setUnreadCount(0);
          markReadNow();
        }
        void refresh();
      }
    };
    document.addEventListener("visibilitychange", handler);
    return () => document.removeEventListener("visibilitychange", handler);
  }, [markReadNow, refresh]);

  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);

  const verifications = useMemo(() => {
    const merged = new Map(latestVerifications(messages));
    for (const [screenshotId, result] of dbStatuses) {
      merged.set(screenshotId, result);
    }
    return merged;
  }, [messages, dbStatuses]);

  const repliedIds = useMemo(
    () => computeRepliedDoubtIds(messages, verifications),
    [messages, verifications],
  );

  const pendingScreenshots = useMemo(
    () => messages.filter((m) => isPendingScreenshotMessage(m, repliedIds, verifications)),
    [messages, repliedIds, verifications],
  );
  const pendingCount = pendingScreenshots.length;
  const visibleMessages = pendingOnly ? pendingScreenshots : messages;

  useEffect(() => {
    const el = listRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (!highlightId || searchActive) return;
    const target = listRef.current?.querySelector<HTMLElement>(
      `[data-message-id="${highlightId}"]`,
    );
    target?.scrollIntoView({ block: "center", behavior: "smooth" });
    const timer = window.setTimeout(() => setHighlightId(null), 2400);
    return () => window.clearTimeout(timer);
  }, [highlightId, searchActive]);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < PIN_THRESHOLD_PX;
    pinnedRef.current = atBottom;
    if (atBottom) {
      setUnreadCount(0);
      markReadNow();
    }
  };

  const handleReactionsChanged = useCallback(
    (messageId: string, reactions: QueryDeskReactionGroup[]) => {
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, reactions } : m)));
    },
    [],
  );

  const handleShowInChat = (id: string) => {
    pinnedRef.current = false;
    setPendingOnly(false);
    setSearchQuery("");
    setHighlightId(id);
  };

  // Opened from a system notification: jump to that message once it has loaded.
  useEffect(() => {
    if (!focusMessageId || !loaded) return;
    if (byId.has(focusMessageId)) {
      handleShowInChat(focusMessageId);
      setUnreadCount(0);
      markReadNow();
    }
    onFocusHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusMessageId, loaded]);

  const handleSent = (message: QueryDeskMessage) => {
    pinnedRef.current = true;
    prevMessageIdsRef.current.add(message.id);
    shell?.seenQueryMessageIdsRef.current.add(message.id);
    markReadNow(message.createdAt);
    setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
  };

  const handleVerify = useCallback(
    async (screenshot: QueryDeskMessage, choice: VerificationChoice) => {
      if (!isQc || !isScreenshot(screenshot)) {
        throw new Error("Only QC users can submit or update QC feedback.");
      }
      if (verifyingIdsRef.current.has(screenshot.id)) return;
      if (verifications.get(screenshot.id)?.choice === choice) return;

      verifyingIdsRef.current.add(screenshot.id);
      try {
        const requestId = crypto.randomUUID();
        const res = await verifyScreenshot(screenshot.id, choice, requestId);
        setDbStatuses((prev) => {
          const next = new Map(prev);
          next.set(
            screenshot.id,
            resolvedUserId ? { ...res.status, userId: resolvedUserId } : res.status,
          );
          return next;
        });
        if (res.changed) {
          prevEventIdsRef.current.add(res.eventId);
          void notifyScreenshotStatus({ data: { eventId: res.eventId } }).catch((err) => {
            console.warn("[push] could not send status notification", err);
          });
        }
      } finally {
        verifyingIdsRef.current.delete(screenshot.id);
      }
    },
    [isQc, resolvedUserId, verifications],
  );

  const handleNotifClick = (notif: QueryNotificationItem, startReply = false) => {
    const timer = notifTimersRef.current.get(notif.id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      notifTimersRef.current.delete(notif.id);
    }
    setNotifs((prev) => prev.filter((n) => n.id !== notif.id));
    setUnreadCount(0);
    markReadNow();
    handleShowInChat(notif.messageId);
    if (startReply) {
      const target = byId.get(notif.messageId);
      if (target) setReplyTo(target);
    }
  };

  const handleNotifClose = (id: string) => {
    const timer = notifTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      notifTimersRef.current.delete(id);
    }
    setNotifs((prev) => prev.filter((n) => n.id !== id));
  };

  const activeCount = useMemo(() => new Set(messages.map((m) => m.author)).size, [messages]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    setSelectedIds(new Set(messages.map((m) => m.id)));
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
  };

  const enterSelectMode = () => {
    setSelectMode(true);
    setSelectedIds(new Set());
    setDeleteError("");
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
    setDeleteError("");
  };

  const broadcastChange = useCallback(() => {
    try {
      if (typeof channelRef.current?.send === "function") {
        void channelRef.current
          .send({ type: "broadcast", event: "changed", payload: {} })
          .catch(() => undefined);
      }
    } catch {
      // ignore broadcast errors
    }
  }, []);

  const pinnedByMessageId = useMemo(
    () => new Map(pinnedItems.map((item) => [item.messageId, item])),
    [pinnedItems],
  );

  const handleUnpin = useCallback(
    async (messageId: string) => {
      if (pinBusyIds.has(messageId)) return;
      setPinError("");
      setPinBusyIds((prev) => new Set(prev).add(messageId));
      try {
        const next = await unpinQueryMessage(messageId);
        setPinnedItems(next);
        broadcastChange();
      } catch (err) {
        setPinError(err instanceof Error ? err.message : "Could not unpin message.");
      } finally {
        setPinBusyIds((prev) => {
          const next = new Set(prev);
          next.delete(messageId);
          return next;
        });
      }
    },
    [broadcastChange, pinBusyIds],
  );

  const handleConfirmPinMessage = useCallback(
    async (messageId: string, header: string) => {
      if (pinBusyIds.has(messageId)) return;
      setPinError("");
      setPinBusyIds((prev) => new Set(prev).add(messageId));
      try {
        const next = await pinQueryMessage(messageId, header);
        setPinnedItems(next);
        setPendingPinMessage(null);
        broadcastChange();
      } finally {
        setPinBusyIds((prev) => {
          const next = new Set(prev);
          next.delete(messageId);
          return next;
        });
      }
    },
    [broadcastChange, pinBusyIds],
  );

  const handleTogglePin = useCallback(
    async (message: QueryDeskMessage) => {
      if (pinBusyIds.has(message.id)) return;
      if (pinnedByMessageId.has(message.id)) {
        await handleUnpin(message.id);
        return;
      }
      if (pinnedItems.length >= MAX_PINNED_MESSAGES) {
        setPinError(
          `You can pin up to ${MAX_PINNED_MESSAGES} messages or notes. Unpin one to add another.`,
        );
        return;
      }
      setPinError("");
      setPendingPinMessage(message);
    },
    [handleUnpin, pinBusyIds, pinnedByMessageId, pinnedItems.length],
  );

  const handleAddPinnedNote = useCallback(
    async (body: string, header: string) => {
      setPinError("");
      const res = await addPinnedQueryNote(body, header);
      setPinnedItems(res.items);
      broadcastChange();
      await refresh();
    },
    [broadcastChange, refresh],
  );

  const handleUpdatePinnedHeader = useCallback(
    async (messageId: string, header: string) => {
      setPinError("");
      const next = await updatePinnedQueryHeader(messageId, header);
      setPinnedItems(next);
      broadcastChange();
    },
    [broadcastChange],
  );

  const loadOlderMessages = async () => {
    if (loadingOlder || messages.length === 0) return;
    const oldest = messages[0];
    if (!oldest) return;
    setLoadingOlder(true);
    try {
      const older = await fetchOlderQueryDeskMessages(oldest.createdAt);
      for (const m of older) {
        prevMessageIdsRef.current.add(m.id);
        shell?.seenQueryMessageIdsRef.current.add(m.id);
      }
      pinnedRef.current = false;
      setMessages((prev) => {
        const existing = new Set(prev.map((m) => m.id));
        const uniqueOlder = older.filter((m) => !existing.has(m.id));
        return [...uniqueOlder, ...prev];
      });
      setHasOlderMessages(older.length >= QUERY_DESK_HISTORY_LIMIT);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not load older messages.");
    } finally {
      setLoadingOlder(false);
    }
  };

  const requestDeleteOne = (id: string) => {
    if (!isAdmin || deleting) return;
    setDeleteError("");
    setPendingDeletePrompt({ mode: "single", id });
  };

  const requestDeleteSelected = () => {
    if (!isAdmin || deleting || selectedIds.size === 0) return;
    setDeleteError("");
    setPendingDeletePrompt({ mode: "bulk", ids: [...selectedIds] });
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeletePrompt || deleting) return;
    const ids =
      pendingDeletePrompt.mode === "single" ? [pendingDeletePrompt.id] : pendingDeletePrompt.ids;
    const deletedSet = new Set(ids);
    setDeleting(true);
    setDeleteError("");
    try {
      await deleteQueryDeskMessages(ids);
      setMessages((prev) => prev.filter((m) => !deletedSet.has(m.id)));
      setPinnedItems((prev) => prev.filter((p) => !deletedSet.has(p.messageId)));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      setPendingDeletePrompt(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete message.");
      setPendingDeletePrompt(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className={`qd-page ${fullScreen ? "qd-fullscreen-mode" : ""}`}>
      <div className="qd-chat">
        <div className="qd-chat-head">
          <div className="qd-group">
            {onMenuClick && (
              <button
                type="button"
                className="menu-toggle"
                onClick={onMenuClick}
                aria-label="Open menu"
                title="Menu"
              >
                <Menu size={20} />
              </button>
            )}
            <ChatLogoAvatar isAdmin={isAdmin} onError={setLogoError} />
            <div className="qd-group-meta">
              <h1 className="qd-chat-title">Query Chat</h1>
              <span className="qd-chat-sub">
                {teamSize} {teamSize === 1 ? "member" : "members"} · {activeCount} active in recent
                messages
              </span>
            </div>
            {logoError && (
              <div className="qd-inline-error" role="alert">
                {logoError}
              </div>
            )}
          </div>
          {isAdmin && !selectMode && !searchActive && (
            <button
              type="button"
              className="qd-select-all-btn"
              onClick={enterSelectMode}
              title="Select messages to delete"
              style={{ marginLeft: "auto" }}
            >
              <CheckSquare size={14} /> Select
            </button>
          )}
          {isQc && (
            <button
              type="button"
              className={`qd-head-btn qd-pending-filter-btn ${pendingOnly ? "active" : ""} ${pendingCount === 0 ? "is-zero" : ""}`}
              onClick={() => {
                setPendingOnly((prev) => {
                  const next = !prev;
                  if (next) setSearchQuery("");
                  return next;
                });
              }}
              aria-pressed={pendingOnly}
              aria-label={
                pendingOnly
                  ? `Showing pending screenshots (${pendingCount}). Click to return to all messages`
                  : `Pending screenshots (${pendingCount})`
              }
              title={pendingOnly ? "Back to Query Chat" : "Show pending screenshots"}
              style={{ marginLeft: isAdmin && !selectMode && !searchActive ? 0 : "auto" }}
            >
              <Clock size={18} aria-hidden="true" />
              <span className="qd-pending-badge" data-testid="pending-count-badge">
                {pendingCount}
              </span>
            </button>
          )}
          <button
            type="button"
            className="qd-head-btn"
            onClick={() => void refresh()}
            disabled={refreshing}
            aria-label="Refresh messages"
            title="Refresh messages"
            style={{ marginLeft: (isAdmin && !selectMode && !searchActive) || isQc ? 0 : "auto" }}
          >
            {refreshing ? <Loader2 size={18} className="qd-spin" /> : <RefreshCw size={18} />}
          </button>
          <button
            type="button"
            className="qd-head-btn"
            onClick={() => setFullScreen((fs) => !fs)}
            aria-label={fullScreen ? "Exit full screen" : "Full screen"}
            title={fullScreen ? "Exit full screen" : "Full screen"}
          >
            {fullScreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>
          {!selectMode && <MessageSearchBar value={searchQuery} onChange={setSearchQuery} />}
        </div>

        <PinnedMessagesBar
          items={pinnedItems}
          currentUserId={resolvedUserId}
          isAdmin={isAdmin}
          team={team}
          busyIds={pinBusyIds}
          pendingPinMessage={pendingPinMessage}
          onCancelPendingPin={() => setPendingPinMessage(null)}
          onConfirmPinMessage={handleConfirmPinMessage}
          canJumpToMessage={(messageId) => byId.has(messageId)}
          onJumpToMessage={handleShowInChat}
          onUnpin={handleUnpin}
          onAddNote={handleAddPinnedNote}
          onUpdateHeader={handleUpdatePinnedHeader}
        />

        {pendingOnly && !selectMode && !searchActive && (
          <div className="qd-pending-bar" role="status" aria-live="polite">
            <span className="qd-pending-bar-info">
              <Clock size={15} aria-hidden="true" />
              <span>Pending screenshots ({pendingCount})</span>
            </span>
            <button
              type="button"
              className="qd-pending-back-btn"
              onClick={() => setPendingOnly(false)}
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span>Back to chat</span>
            </button>
          </div>
        )}

        {selectMode && (
          <div className="qd-admin-bar">
            <button type="button" className="qd-exit-select-btn" onClick={exitSelectMode}>
              <X size={14} /> Cancel
            </button>
            <span className="qd-admin-bar-info">
              <strong>{selectedIds.size}</strong> selected
            </span>
            <button
              type="button"
              className="qd-select-all-btn"
              onClick={selectAll}
              disabled={messages.length === 0}
            >
              Select all
            </button>
            {selectedIds.size > 0 && (
              <button type="button" className="qd-select-all-btn" onClick={clearSelection}>
                Clear
              </button>
            )}
            <button
              type="button"
              className="qd-delete-btn"
              onClick={requestDeleteSelected}
              disabled={selectedIds.size === 0 || deleting}
            >
              {deleting ? <Loader2 size={13} className="qd-spin" /> : <Trash2 size={13} />}
              Delete {selectedIds.size > 0 ? `(${selectedIds.size})` : ""}
            </button>
          </div>
        )}

        {fullScreen && (
          <div style={{ padding: "0 20px", borderBottom: "1px solid var(--border)" }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setFullScreen(false)}
              style={{ margin: "6px 0" }}
            >
              <Minimize2 size={14} /> Exit Full Screen
            </button>
          </div>
        )}

        <PushPrompt />

        {pinError && (
          <div className="qd-inline-error qd-banner-error qd-pin-error-banner" role="alert">
            <span>{pinError}</span>
            <button
              type="button"
              className="qd-icon-btn small"
              onClick={() => setPinError("")}
              aria-label="Dismiss pin error"
            >
              <X size={13} />
            </button>
          </div>
        )}
        {loadError && (
          <div className="qd-inline-error qd-banner-error" role="alert">
            {loadError}
          </div>
        )}
        {deleteError && (
          <div className="qd-inline-error qd-banner-error" role="alert">
            {deleteError}
          </div>
        )}

        {searchActive && !selectMode ? (
          <MessageSearchResults
            query={searchQuery}
            results={search.results}
            searching={search.searching}
            error={search.error}
            loadedMessages={byId}
            onShowInChat={handleShowInChat}
          />
        ) : (
          <div className="qd-messages" ref={listRef} onScroll={handleScroll}>
            {!loaded && <div className="qd-empty">Loading messages…</div>}
            {loaded && !pendingOnly && messages.length === 0 && (
              <div className="qd-empty">
                No messages yet. Post the first doubt to get the team started.
              </div>
            )}
            {loaded && pendingOnly && visibleMessages.length === 0 && (
              <div className="qd-empty">
                <div>No pending screenshots. All uploaded images have been replied to.</div>
                <button
                  type="button"
                  className="qd-pending-back-btn qd-pending-empty-back"
                  onClick={() => setPendingOnly(false)}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  <span>Back to chat</span>
                </button>
              </div>
            )}
            {loaded && !pendingOnly && hasOlderMessages && (
              <div style={{ display: "flex", justifyContent: "center", padding: "8px 0 12px" }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={loadingOlder}
                  onClick={() => void loadOlderMessages()}
                >
                  {loadingOlder ? "Loading older messages…" : "Load older messages"}
                </button>
              </div>
            )}
            {visibleMessages.map((m, i) => {
              const verifiedTarget = parseVerification(m.body)?.screenshotId;
              const parent =
                (verifiedTarget ? byId.get(verifiedTarget) : undefined) ??
                (m.replyTo ? (byId.get(m.replyTo) ?? null) : null);
              const newDay =
                i === 0 || dayKey(visibleMessages[i - 1]!.createdAt) !== dayKey(m.createdAt);
              const pinnedEntry = pinnedByMessageId.get(m.id);
              const isPinnedMsg = !!pinnedEntry;
              const canUnpinMsg = pinnedEntry
                ? canUserUnpinItem(pinnedEntry, resolvedUserId, isAdmin)
                : false;
              return (
                <Fragment key={m.id}>
                  {newDay && (
                    <div className="qd-date-divider">
                      <span>{dayLabel(m.createdAt)}</span>
                    </div>
                  )}
                  <div
                    data-message-id={m.id}
                    className={highlightId === m.id ? "qd-jump-highlight" : undefined}
                  >
                    <MessageBubble
                      message={m}
                      parent={parent}
                      isMine={m.author === currentUsername}
                      isDoubt={!m.replyTo}
                      isReplied={repliedIds.has(m.id)}
                      currentUsername={currentUsername}
                      team={team}
                      isAdmin={isAdmin}
                      selectMode={selectMode}
                      selected={selectedIds.has(m.id)}
                      onSelectToggle={toggleSelect}
                      onReply={(target) => setReplyTo(target)}
                      onReactionsChanged={handleReactionsChanged}
                      onDeleteOne={requestDeleteOne}
                      verification={verifications.get(m.id) ?? null}
                      onVerify={isQc && isScreenshot(m) ? handleVerify : undefined}
                      isPinned={isPinnedMsg}
                      canUnpin={canUnpinMsg}
                      pinBusy={pinBusyIds.has(m.id)}
                      onTogglePin={(target) => void handleTogglePin(target)}
                    />
                  </div>
                </Fragment>
              );
            })}
          </div>
        )}

        {!selectMode && (
          <MessageComposer
            replyTo={replyTo}
            team={team}
            onCancelReply={() => setReplyTo(null)}
            onSent={handleSent}
          />
        )}
      </div>

      <QueryNotificationsToast
        notifications={notifs}
        onOpen={(notif) => handleNotifClick(notif)}
        onDismiss={handleNotifClose}
        onQuickReply={(notif) => handleNotifClick(notif, true)}
        canQuickReply={(notif) => byId.has(notif.messageId)}
      />

      <ConfirmDeleteModal
        open={Boolean(pendingDeletePrompt)}
        title={
          pendingDeletePrompt?.mode === "bulk"
            ? `Delete ${pendingDeletePrompt.ids.length} selected ${pendingDeletePrompt.ids.length === 1 ? "message" : "messages"}?`
            : "Delete message?"
        }
        description="Only an Administrator can delete chat messages and attached files. Screenshot tracking counts remain preserved, and a recovery snapshot will be saved."
        confirmLabel={pendingDeletePrompt?.mode === "bulk" ? "Delete selected" : "Delete message"}
        busy={deleting}
        onCancel={() => {
          if (!deleting) setPendingDeletePrompt(null);
        }}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
