import { useEffect, useMemo } from "react";
import { createFileRoute, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { ArrowLeftRight, Bell } from "lucide-react";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Sidebar, SidebarRail } from "@/components/matchqa/Sidebar";
import { ShellProvider, useShell } from "@/components/matchqa/shell-context";
import { TopChromeTabBar } from "@/components/matchqa/TopChromeTabBar";
import MeetCallMonitor from "@/components/meet-space/MeetCallMonitor";
import QueriesNotificationMonitor from "@/components/query-desk/QueriesNotificationMonitor";
import { loadUserAvatars } from "@/lib/avatars";
import { meQuery, projectsQuery } from "@/lib/matchqa-data";
import { sheetsQuery, useLiveSheets } from "@/lib/sheets";
import { applySheetPriorityOrder } from "@/lib/sheet-order";
import type { Me } from "@/lib/types";
import { disablePushNotifications } from "@/lib/push";
import { pushFallbackMessage } from "@/lib/push-rules";
import {
  startPushNotifications,
  turnOnPushNotifications,
  usePushNotifications,
} from "@/lib/usePushNotifications";

export const Route = createFileRoute("/_authenticated/_shell")({
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery(context.user.id));
    return { me };
  },
  loader: async ({ context }) => {
    if (!context.me) return null;
    await Promise.all([
      context.queryClient.ensureQueryData(projectsQuery()),
      context.queryClient.ensureQueryData(sheetsQuery()),
    ]);
    return null;
  },
  component: ShellLayout,
});

function useSignOut() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    // Stop this device getting team alerts once nobody is signed in (comes back on next sign-in).
    await Promise.race([
      disablePushNotifications({ remember: false }).catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth
      .signOut()
      .catch(() => supabase.auth.signOut({ scope: "local" }).catch(() => undefined));
    await navigate({ to: "/auth", replace: true });
  };
}

function ShellLayout() {
  const { me } = Route.useRouteContext();
  const signOut = useSignOut();

  if (!me || !me.isActive) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <h1>{!me ? "No access" : "Account inactive"}</h1>
          <p className="sub">
            {!me
              ? "Your account isn't part of this MatchQA workspace anymore. Ask your administrator for access."
              : "Your account is currently inactive. Ask your administrator to reactivate your account."}
          </p>
          <button className="btn btn-primary btn-block" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <ShellProvider userId={me.id} hasGlobalTopBar>
      <Shell me={me} onLogout={() => void signOut()} />
    </ShellProvider>
  );
}

function TopbarPushPrompt() {
  const push = usePushNotifications();
  const { showToast } = useShell();
  if (!push.ready || push.subscribed) return null;

  if (push.kind === "supported" && push.permission !== "denied") {
    return (
      <button
        type="button"
        className="btn btn-ghost btn-sm topbar-push-btn"
        disabled={push.busy}
        onClick={() => void turnOnPushNotifications()}
        title="Enable native OS notifications for Queries & Meet Space"
      >
        <Bell size={14} aria-hidden="true" />
        <span>{push.busy ? "Enabling…" : "Enable Notifications"}</span>
      </button>
    );
  }

  const note = pushFallbackMessage(push.kind, push.permission);
  if (!note) return null;
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm topbar-push-btn is-muted"
      onClick={() => showToast(note)}
      title={note}
    >
      <Bell size={14} aria-hidden="true" />
      <span>{push.permission === "denied" ? "Notifications Blocked" : "In-App Alerts Only"}</span>
    </button>
  );
}

function Shell({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const { data: projects } = useSuspenseQuery(projectsQuery());
  const { data: sheets } = useSuspenseQuery(sheetsQuery());
  useLiveSheets();
  const {
    unreadQueries,
    sidebarOpen,
    setSidebarOpen,
    sheetOrder,
    moveSheetPriority,
    reorderSheetPriority,
    sheetViewState,
    setTopBarActionsEl,
    globalReorderMode,
    setGlobalReorderMode,
  } = useShell();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const onQueries = pathname === "/queries";
  const onSheets = pathname === "/sheets" || pathname.startsWith("/sheets/");
  const navigate = useNavigate();

  const orderedSheets = useMemo(
    () => applySheetPriorityOrder(sheets, sheetOrder),
    [sheets, sheetOrder],
  );

  const routeSheetId = pathname.startsWith("/sheets/")
    ? pathname.slice("/sheets/".length).split("/")[0] || null
    : null;

  const effectiveActiveSheetId = useMemo(() => {
    if (!onSheets) return sheetViewState.activeSheetId;
    if (routeSheetId) return routeSheetId;
    if (
      sheetViewState.activeSheetId &&
      orderedSheets.some((s) => s.id === sheetViewState.activeSheetId)
    ) {
      return sheetViewState.activeSheetId;
    }
    return orderedSheets[0]?.id ?? null;
  }, [onSheets, routeSheetId, sheetViewState.activeSheetId, orderedSheets]);

  useEffect(() => {
    void loadUserAvatars();
  }, [me.id]);

  // System notifications: keep this device's subscription current, and open the
  // right message when a notification is clicked while MatchQA is already open.
  useEffect(() => {
    void startPushNotifications();
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string; url?: string } | null;
      if (msg?.type === "matchqa:resubscribe") void startPushNotifications();
      if (msg?.type === "matchqa:open" && typeof msg.url === "string") {
        const url = new URL(msg.url, window.location.origin);
        if (url.origin !== window.location.origin) return;
        const message = url.searchParams.get("message");
        const roomParam = url.searchParams.get("room");
        if (url.pathname === "/queries")
          void navigate({ to: "/queries", search: message ? { message } : {} });
        else if (url.pathname === "/meet")
          void navigate({ to: "/meet", search: roomParam ? { room: roomParam } : {} });
        else window.location.assign(url.pathname + url.search);
      }
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [navigate]);

  // Hide the sidebar whenever the page changes (e.g. after picking Queries).
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname, setSidebarOpen]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSidebarOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sidebarOpen, setSidebarOpen]);

  return (
    <div className="app-shell show">
      <div className="shell">
        <SidebarRail
          me={me}
          projects={projects}
          unreadQueries={unreadQueries}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
        />
        <div
          className={`sidebar-backdrop ${sidebarOpen ? "open" : ""}`}
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
        <div
          className={`sidebar-drawer ${sidebarOpen ? "open" : ""}`}
          aria-hidden={!sidebarOpen}
          inert={!sidebarOpen}
        >
          <Sidebar
            me={me}
            projects={projects}
            unreadQueries={unreadQueries}
            onLogout={onLogout}
            onCollapse={() => setSidebarOpen(false)}
          />
        </div>
        <div className="main-wrap">
          <TopChromeTabBar
            sheets={orderedSheets}
            activeSheetId={effectiveActiveSheetId}
            isSheetsRoute={onSheets}
            reorderMode={globalReorderMode}
            onMoveSheet={(id, delta) => moveSheetPriority(orderedSheets, id, delta)}
            onReorderSheet={(srcId, dstId) => reorderSheetPriority(orderedSheets, srcId, dstId)}
            actionsRef={setTopBarActionsEl}
            actions={
              onSheets ? undefined : (
                <>
                  {orderedSheets.length > 1 && (
                    <button
                      type="button"
                      className={`chrome-action-btn ${globalReorderMode ? "is-active" : ""}`}
                      onClick={() => setGlobalReorderMode((v) => !v)}
                      aria-pressed={globalReorderMode}
                      title="Change sheet tab priority order"
                    >
                      <ArrowLeftRight size={13} aria-hidden="true" />
                      <span>{globalReorderMode ? "Done" : "Order"}</span>
                    </button>
                  )}
                  <TopbarPushPrompt />
                </>
              )
            }
          />
          <div className="main">
            <Outlet />
          </div>
        </div>
      </div>
      <QueriesNotificationMonitor me={me} onQueries={onQueries} />
      <MeetCallMonitor me={me} />
    </div>
  );
}
