import { useEffect, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { Bell, BellOff, Camera, Menu, Moon, Sun } from "lucide-react";
import type { Me, Project } from "@/lib/types";
import { useTheme } from "@/lib/useTheme";
import { AvatarBadge } from "@/components/matchqa/AvatarBadge";
import { ChangePasswordModal } from "@/components/matchqa/Modals";
import { ProfileAvatarModal } from "@/components/matchqa/ProfileAvatarModal";
import { supabase } from "@/integrations/supabase/client";
import { roleLabel, validatePassword } from "@/lib/team-rules";
import { useShell } from "@/components/matchqa/shell-context";
import { pushFallbackMessage } from "@/lib/push-rules";
import {
  turnOffPushNotifications,
  turnOnPushNotifications,
  usePushNotifications,
} from "@/lib/usePushNotifications";

/** Enable / turn off system notifications for this device, with a plain fallback note. */
function NotificationsButton() {
  const push = usePushNotifications();
  const { showToast } = useShell();

  useEffect(() => {
    if (push.error) showToast(push.error);
  }, [push.error, showToast]);

  if (!push.ready) return null;
  const note = pushFallbackMessage(push.kind, push.permission);
  const iconStyle = { marginRight: 6, verticalAlign: "-2px" } as const;

  if (push.kind === "supported" && push.subscribed) {
    return (
      <button
        className="btn btn-ghost btn-block btn-sm"
        disabled={push.busy}
        onClick={() => void turnOffPushNotifications()}
        title="Notifications are on for this device. Click to turn them off."
      >
        <BellOff size={14} style={iconStyle} />
        Turn off notifications
      </button>
    );
  }
  if (push.kind === "supported" && push.permission !== "denied") {
    return (
      <button
        className="btn btn-ghost btn-block btn-sm"
        disabled={push.busy}
        onClick={() => void turnOnPushNotifications()}
        title="Show new Queries messages as system notifications on this device"
      >
        <Bell size={14} style={iconStyle} />
        {push.busy ? "Turning on…" : "Enable notifications"}
      </button>
    );
  }
  return (
    <div className="push-control-wrap">
      <button
        className="btn btn-ghost btn-block btn-sm"
        onClick={() => showToast(note)}
        title={note}
      >
        <Bell size={14} style={iconStyle} />
        {push.permission === "denied" ? "Notifications blocked" : "Enable notifications"}
      </button>
      {note && <div className="push-fallback-note">{note}</div>}
    </div>
  );
}

async function changeOwnPassword(newPassword: string) {
  const invalid = validatePassword(newPassword);
  if (invalid) throw new Error(invalid);
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) {
    if (/pwned|leaked|weak|known to be/i.test(error.message)) {
      throw new Error("That password has appeared in a data breach. Choose a different one.");
    }
    if (/same|different from the old/i.test(error.message))
      throw new Error("Choose a password different from your current one.");
    throw new Error("Could not change your password. Please try again.");
  }
}

type NavLinkItem = {
  kind: "link";
  to: string;
  icon: string;
  label: string;
  section?: "primary" | "pinned" | "unpinned" | "manage";
  projectId?: string;
  queries?: boolean;
  pinnableProjectId?: string;
  pinned?: boolean;
};

type NavItem = { kind: "label"; label: string } | { kind: "empty"; label: string } | NavLinkItem;

function buildNavItems(
  me: Me,
  _projects: Project[],
  _isProjectPinned: (projectId: string) => boolean,
): NavItem[] {
  const items: NavItem[] = [];
  if (me.role === "admin") {
    items.push({
      kind: "link",
      to: "/dashboard",
      icon: "\u{1F4CA}",
      label: "Overview",
      section: "primary",
    });
  } else {
    items.push({
      kind: "link",
      to: "/dashboard",
      icon: "\u{1F4CA}",
      label: "Dashboard",
      section: "primary",
    });
  }
  items.push({
    kind: "link",
    to: "/queries",
    icon: "\u{1F4AC}",
    label: "Queries",
    queries: true,
    section: "primary",
  });
  items.push({
    kind: "link",
    to: "/sheets",
    icon: "\u{1F4D7}",
    label: "Sheets",
    section: "primary",
  });
  items.push({
    kind: "link",
    to: "/meet",
    icon: "\u{1F4FA}",
    label: "Meet Space",
    section: "primary",
  });
  items.push({
    kind: "link",
    to: "/training",
    icon: "\u{1F393}",
    label: "Training",
    section: "primary",
  });
  items.push({
    kind: "link",
    to: "/ai-verification",
    icon: "\u{1F916}",
    label: "AI Verification",
    section: "primary",
  });

  if (me.role === "admin") {
    items.push({ kind: "label", label: "Manage" });
    items.push({
      kind: "link",
      to: "/users",
      icon: "\u{1F465}",
      label: "Users",
      section: "manage",
    });
    items.push({
      kind: "link",
      to: "/chat-activity",
      icon: "\u{1F4F8}",
      label: "Chat activity",
      section: "manage",
    });
    items.push({
      kind: "link",
      to: "/settings",
      icon: "\u2699\uFE0F",
      label: "Settings",
      section: "manage",
    });
  }

  return items;
}

function isNavItemActive(item: NavLinkItem, pathname: string): boolean {
  const href = item.projectId ? `/projects/${item.projectId}` : item.to;
  return pathname === href || (item.to === "/sheets" && pathname.startsWith("/sheets/"));
}

/** Always-visible compact icon rail: click any icon to open that page, or click the menu icon to view full details. */
export function SidebarRail({
  me,
  projects,
  unreadQueries,
  sidebarOpen,
  onToggleSidebar,
}: {
  me: Me;
  projects: Project[];
  unreadQueries: number;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
}) {
  const { theme, toggleTheme } = useTheme();
  const { isProjectPinned } = useShell();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const onQueries = pathname === "/queries";

  const links = buildNavItems(me, projects, isProjectPinned).filter(
    (item): item is NavLinkItem => item.kind === "link" && item.section !== "unpinned",
  );
  const primaryLinks = links.filter((i) => i.section === "primary");
  const pinnedLinks = links.filter((i) => i.section === "pinned");
  const manageLinks = links.filter((i) => i.section === "manage");

  const renderRailLink = (item: NavLinkItem) => {
    const active = isNavItemActive(item, pathname);
    return (
      <Link
        key={item.projectId ?? item.to}
        to={item.to}
        params={item.projectId ? { projectId: item.projectId } : {}}
        className={`rail-link ${active ? "active" : ""}`}
        aria-label={item.label}
        title={item.label}
      >
        <span className="rail-ic" aria-hidden="true">
          {item.icon}
        </span>
        {item.queries && unreadQueries > 0 && !onQueries && (
          <span className="rail-badge">{unreadQueries > 99 ? "99+" : unreadQueries}</span>
        )}
      </Link>
    );
  };

  return (
    <aside className="sidebar-rail" aria-label="Quick navigation">
      <button
        type="button"
        className={`rail-btn rail-menu-btn ${sidebarOpen ? "active" : ""}`}
        onClick={onToggleSidebar}
        aria-label={sidebarOpen ? "Close menu" : "Open menu"}
        aria-expanded={sidebarOpen}
        title={sidebarOpen ? "Hide menu details" : "Show menu details"}
      >
        <Menu size={20} />
      </button>

      <nav className="rail-nav" aria-label="Page icons">
        {primaryLinks.map(renderRailLink)}
        {pinnedLinks.length > 0 && (
          <>
            <div className="rail-divider" aria-hidden="true" />
            {pinnedLinks.map(renderRailLink)}
          </>
        )}
        {manageLinks.length > 0 && (
          <>
            <div className="rail-divider" aria-hidden="true" />
            {manageLinks.map(renderRailLink)}
          </>
        )}
      </nav>

      <div className="rail-foot">
        <button
          type="button"
          className="rail-btn"
          onClick={toggleTheme}
          aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          title={theme === "dark" ? "Light mode" : "Dark mode"}
        >
          {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
        </button>
        <button
          type="button"
          className="rail-avatar-btn"
          onClick={onToggleSidebar}
          aria-label={`${me.name || me.username} — Open menu details`}
          title={`${me.name || me.username} — Show details`}
        >
          <AvatarBadge userId={me.id} name={me.name || me.username} />
        </button>
      </div>
    </aside>
  );
}

export function Sidebar({
  me,
  projects,
  unreadQueries,
  onLogout,
  onCollapse,
}: {
  me: Me;
  projects: Project[];
  unreadQueries: number;
  onLogout: () => void;
  onCollapse?: () => void;
}) {
  const { theme, toggleTheme } = useTheme();
  const { isProjectPinned, showToast } = useShell();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [changingPassword, setChangingPassword] = useState(false);
  const [editingAvatar, setEditingAvatar] = useState(false);

  const items = buildNavItems(me, projects, isProjectPinned);
  const onQueries = pathname === "/queries";

  return (
    <div className="sidebar">
      <div className="brand">
        <span className="dot"></span>
        <span>MatchQA</span>
        {onCollapse && (
          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={onCollapse}
            aria-label="Hide menu details"
            title="Hide menu details"
          >
            <Menu size={18} />
          </button>
        )}
      </div>
      <nav>
        {items.map((item, i) => {
          if (item.kind === "label")
            return (
              <div key={i} className="nav-section-label">
                {item.label}
              </div>
            );
          if (item.kind === "empty") {
            return (
              <div
                key={i}
                style={{ padding: "8px 10px", fontSize: "12.5px", color: "var(--text-faint)" }}
              >
                {item.label}
              </div>
            );
          }
          const active = isNavItemActive(item, pathname);
          const link = (
            <Link
              to={item.to}
              params={item.projectId ? { projectId: item.projectId } : {}}
              className={`nav-item ${active ? "active" : ""}`}
            >
              <span className="ic">{item.icon}</span>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {item.label}
              </span>
              {item.queries && unreadQueries > 0 && !onQueries && (
                <span className="qd-unread-badge">
                  {unreadQueries > 99 ? "99+" : unreadQueries}
                </span>
              )}
            </Link>
          );
          return <div key={i}>{link}</div>;
        })}
      </nav>
      <div className="sidebar-foot">
        <div className="who">
          <button
            type="button"
            className="avatar avatar-trigger"
            onClick={() => setEditingAvatar(true)}
            aria-label="Change profile picture"
            title="Change profile picture"
          >
            <AvatarBadge userId={me.id} name={me.name || me.username} />
            <span className="avatar-trigger-badge" aria-hidden="true">
              <Camera size={10} />
            </span>
          </button>
          <div className="who-meta">
            <div className="name">{me.name || me.username}</div>
            <div className="role">{me.role === "admin" ? "Administrator" : roleLabel(me.role)}</div>
          </div>
          <button
            className="theme-toggle"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            title={theme === "dark" ? "Light mode" : "Dark mode"}
          >
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>
        <NotificationsButton />
        <button className="btn btn-ghost btn-block btn-sm" onClick={() => setEditingAvatar(true)}>
          Change profile picture
        </button>
        <button
          className="btn btn-ghost btn-block btn-sm"
          onClick={() => setChangingPassword(true)}
        >
          Change password
        </button>
        <button className="btn btn-ghost btn-block btn-sm" onClick={onLogout}>
          Sign out
        </button>
      </div>
      {editingAvatar && (
        <ProfileAvatarModal
          me={me}
          onClose={() => setEditingAvatar(false)}
          onSaved={(msg) => showToast(msg)}
        />
      )}
      {changingPassword && (
        <ChangePasswordModal
          onSave={(next) => changeOwnPassword(next)}
          onCancel={() => setChangingPassword(false)}
        />
      )}
    </div>
  );
}
