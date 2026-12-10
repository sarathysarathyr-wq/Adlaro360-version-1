import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useShell } from "@/components/matchqa/shell-context";
import QueryNotificationsToast from "@/components/query-desk/QueryNotificationsToast";
import { teamQuery } from "@/lib/matchqa-data";
import { fetchQueryDeskMessages } from "@/lib/queryDesk";
import {
  QUERIES_MAX_VISIBLE_NOTIFS,
  QUERIES_NOTIF_DISPLAY_MS,
  QUERIES_POLL_INTERVAL_MS,
  collectNewQueryNotifications,
  countUnreadQueryMessages,
  latestQueryMessageTimestamp,
  readQueriesLastReadAt,
  writeQueriesLastReadAt,
  type QueryNotificationItem,
} from "@/lib/query-notifications";
import { buildQueryMessageNotification } from "@/lib/push-rules";
import { showLocalOsNotification } from "@/lib/push";
import type { Me } from "@/lib/types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function QueriesNotificationMonitor({
  me,
  onQueries,
}: {
  me: Me;
  onQueries: boolean;
}) {
  const {
    seenQueryMessageIdsRef,
    setUnreadQueries,
    markQueriesRead,
    setPendingFocusMessageId,
  } = useShell();
  const navigate = useNavigate();
  const { data: team = [] } = useQuery({
    ...teamQuery(),
    enabled: Boolean(me.id),
  });

  const [notifs, setNotifs] = useState<QueryNotificationItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());
  const shownIdsRef = useRef<Set<string>>(new Set());
  const inFlightRef = useRef(false);
  const rerunPendingRef = useRef(false);
  const initializedRef = useRef(false);
  const latestTimestampRef = useRef<string | null>(null);
  const activeRouteRef = useRef(!onQueries);
  activeRouteRef.current = !onQueries;

  const teamRef = useRef(team);
  teamRef.current = team;
  const userRef = useRef(me);
  userRef.current = me;

  const clearTimer = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const clearAllTimers = useCallback(() => {
    for (const timer of timersRef.current.values()) {
      window.clearTimeout(timer);
    }
    timersRef.current.clear();
  }, []);

  const dismiss = useCallback(
    (id: string) => {
      clearTimer(id);
      setNotifs((prev) => prev.filter((n) => n.id !== id));
    },
    [clearTimer],
  );

  const enqueueNotifs = useCallback(
    (items: QueryNotificationItem[]) => {
      if (items.length === 0) return;
      const fresh = items.filter((item) => {
        if (shownIdsRef.current.has(item.id)) return false;
        shownIdsRef.current.add(item.id);
        return true;
      });
      if (fresh.length === 0) return;

      setNotifs((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        const nextItems = fresh.filter((item) => !existingIds.has(item.id));
        if (nextItems.length === 0) return prev;
        const combined = [...prev, ...nextItems];
        return combined.length > QUERIES_MAX_VISIBLE_NOTIFS
          ? combined.slice(-QUERIES_MAX_VISIBLE_NOTIFS)
          : combined;
      });

      for (const item of fresh) {
        clearTimer(item.id);
        const timerId = window.setTimeout(() => {
          timersRef.current.delete(item.id);
          setNotifs((prev) => prev.filter((n) => n.id !== item.id));
        }, QUERIES_NOTIF_DISPLAY_MS);
        timersRef.current.set(item.id, timerId);
      }
    },
    [clearTimer],
  );

  const checkMessages = useCallback(async () => {
    if (!activeRouteRef.current) return;
    if (inFlightRef.current) {
      rerunPendingRef.current = true;
      return;
    }
    inFlightRef.current = true;
    try {
      const fetched = await fetchQueryDeskMessages();
      if (!activeRouteRef.current) return;

      const user = userRef.current;
      const seen = seenQueryMessageIdsRef.current;
      const latestAt = latestQueryMessageTimestamp(fetched);
      if (latestAt) {
        latestTimestampRef.current = latestAt;
      }

      let lastReadAt = readQueriesLastReadAt(user.id);
      if (!lastReadAt) {
        const baseline = latestAt ?? new Date().toISOString();
        writeQueriesLastReadAt(user.id, baseline);
        lastReadAt = baseline;
      }

      if (!initializedRef.current && seen.size === 0) {
        for (const m of fetched) {
          seen.add(m.id);
        }
        initializedRef.current = true;
        setUnreadQueries(countUnreadQueryMessages(fetched, user.username, lastReadAt));
        return;
      }

      initializedRef.current = true;
      const incoming = collectNewQueryNotifications(fetched, seen, {
        currentUsername: user.username,
        currentUserId: user.id,
        team: teamRef.current,
      });

      const unread = countUnreadQueryMessages(fetched, user.username, lastReadAt);
      setUnreadQueries(unread);

      if (incoming.length > 0) {
        enqueueNotifs(incoming);
        if (typeof document !== "undefined" && document.hidden) {
          const byId = new Map(fetched.map((m) => [m.id, m]));
          for (const item of incoming) {
            const raw = byId.get(item.messageId);
            if (!raw) continue;
            const payload = buildQueryMessageNotification({
              id: raw.id,
              author: raw.author,
              body: raw.body,
              isReply: Boolean(raw.replyTo),
              attachmentName: raw.attachment?.name ?? null,
              attachmentType: raw.attachment?.type ?? null,
              createdAt: raw.createdAt,
            });
            const finalPayload = item.mentioned
              ? { ...payload, title: `${raw.author} mentioned you in Queries` }
              : payload;
            void showLocalOsNotification(finalPayload, () => {
              markQueriesRead(latestTimestampRef.current ?? item.createdAt);
              setPendingFocusMessageId(item.messageId);
              void navigate({
                to: "/queries",
                search: UUID_RE.test(item.messageId) ? { message: item.messageId } : {},
              });
            });
          }
        }
      }
    } catch {
      // Transient polling errors should not interrupt other workspace pages.
    } finally {
      inFlightRef.current = false;
      if (rerunPendingRef.current && activeRouteRef.current) {
        rerunPendingRef.current = false;
        void checkMessages();
      } else {
        rerunPendingRef.current = false;
      }
    }
  }, [
    enqueueNotifs,
    markQueriesRead,
    navigate,
    seenQueryMessageIdsRef,
    setPendingFocusMessageId,
    setUnreadQueries,
  ]);

  useEffect(() => {
    shownIdsRef.current = new Set();
    initializedRef.current = false;
    latestTimestampRef.current = null;
    clearAllTimers();
    setNotifs([]);
  }, [me.id, clearAllTimers]);

  useEffect(() => {
    if (onQueries) {
      clearAllTimers();
      setNotifs([]);
      return;
    }

    void checkMessages();
    const pollTimer = window.setInterval(() => {
      if (!document.hidden) void checkMessages();
    }, QUERIES_POLL_INTERVAL_MS);

    const onVisibilityChange = () => {
      if (!document.hidden) void checkMessages();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const channel = supabase
      .channel("qd-shell-updates")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "qd_messages" },
        () => {
          void checkMessages();
        },
      )
      .on("broadcast", { event: "changed" }, () => {
        void checkMessages();
      })
      .subscribe();

    return () => {
      window.clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      void supabase.removeChannel(channel);
    };
  }, [onQueries, checkMessages, clearAllTimers]);

  useEffect(() => clearAllTimers, [clearAllTimers]);

  const handleOpen = useCallback(
    (notif: QueryNotificationItem) => {
      dismiss(notif.id);
      markQueriesRead(latestTimestampRef.current ?? notif.createdAt);
      setPendingFocusMessageId(notif.messageId);
      void navigate({
        to: "/queries",
        search: UUID_RE.test(notif.messageId) ? { message: notif.messageId } : {},
      });
    },
    [dismiss, markQueriesRead, navigate, setPendingFocusMessageId],
  );

  if (onQueries) return null;

  return (
    <QueryNotificationsToast
      notifications={notifs}
      onOpen={handleOpen}
      onDismiss={dismiss}
      subtitle="Queries Chat"
    />
  );
}
