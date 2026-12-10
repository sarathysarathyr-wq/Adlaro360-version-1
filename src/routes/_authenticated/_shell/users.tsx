import { useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { ConfirmDeleteModal } from "@/components/matchqa/ConfirmDeleteModal";
import { UserModal, type UserModalValues } from "@/components/matchqa/Modals";
import { useShell } from "@/components/matchqa/shell-context";
import { entityTypeLabel } from "@/lib/backup-rules";
import {
  createWorkspaceBackup,
  downloadWorkspaceBackup,
  getDataProtectionOverview,
  restoreArchivedItem,
  restoreWorkspaceBackup,
} from "@/lib/backup.functions";
import { ensureProjectsSharedWithAllUsers, projectsQuery, teamQuery } from "@/lib/matchqa-data";
import { appHead, requireAdminRoute } from "@/lib/route-guards";
import { createTeamMember, removeTeamMember, updateTeamMember } from "@/lib/team.functions";
import { canAddTeamMember, MAX_TEAM_MEMBERS, roleLabel } from "@/lib/team-rules";
import type { TeamMember } from "@/lib/types";

export const Route = createFileRoute("/_authenticated/_shell/users")({
  beforeLoad: requireAdminRoute,
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(projectsQuery()),
      context.queryClient.ensureQueryData(teamQuery()),
    ]),
  head: () => appHead("Users", "Manage MatchQA team members, roles and project access."),
  component: UsersAdmin,
});

function formatTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString([], {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function UsersAdmin() {
  const { me } = Route.useRouteContext();
  const { data: team } = useSuspenseQuery(teamQuery());
  const { data: projects } = useSuspenseQuery(projectsQuery());
  const { showToast } = useShell();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<{ user: TeamMember | null } | null>(null);
  const [deletingUser, setDeletingUser] = useState<TeamMember | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const nonAdmins = team.filter((u) => u.role !== "admin");

  const {
    data: protection,
    isLoading: loadingProtection,
    refetch: refetchProtection,
  } = useQuery({
    queryKey: ["data-protection"],
    queryFn: () => getDataProtectionOverview(),
    staleTime: 60_000,
  });

  const syncedShareKeyRef = useRef<string>("");

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["team"] });

  useEffect(() => {
    if (projects.length === 0 || team.length === 0) return;
    const hasMissing = team.some((u) => u.projectIds.length < projects.length);
    if (!hasMissing) return;
    const key = `${projects.map((p) => p.id).join(",")}|${team.map((u) => u.id).join(",")}`;
    if (syncedShareKeyRef.current === key) return;
    syncedShareKeyRef.current = key;
    void ensureProjectsSharedWithAllUsers(projects).then((changed) => {
      if (changed) void queryClient.invalidateQueries({ queryKey: ["team"] });
    });
  }, [projects, team, queryClient]);

  const handleSave = async (values: UserModalValues) => {
    try {
      if (editing?.user) {
        await updateTeamMember({
          data: {
            userId: editing.user.id,
            name: values.name || editing.user.username,
            sourceUserId: values.sourceUserId || editing.user.userCode,
            password: values.password,
            role: values.role,
            isActive: values.isActive,
            projectIds: values.projectIds,
          },
        });
      } else {
        if (!values.username) {
          showToast("Username is required.");
          return;
        }
        if (!values.password) {
          showToast("Password is required.");
          return;
        }
        if (values.role !== "admin" && !canAddTeamMember(nonAdmins.length)) {
          showToast(`You already have ${MAX_TEAM_MEMBERS} users.`);
          return;
        }
        await createTeamMember({
          data: {
            username: values.username,
            name: values.name || values.username,
            sourceUserId: values.sourceUserId,
            password: values.password,
            role: values.role,
            isActive: values.isActive,
            projectIds: values.projectIds,
          },
        });
      }
      await refresh();
      setEditing(null);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not save this user.");
    }
  };

  const handleToggleActive = async (user: TeamMember) => {
    try {
      await updateTeamMember({
        data: {
          userId: user.id,
          isActive: !user.isActive,
          projectIds: user.projectIds,
        },
      });
      await refresh();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not update account status.");
    }
  };

  const handleConfirmRemove = async () => {
    if (!deletingUser || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await removeTeamMember({ data: { userId: deletingUser.id } });
      await Promise.all([refresh(), refetchProtection()]);
      showToast(`Removed @${deletingUser.username}. A recovery snapshot was saved.`);
      setDeletingUser(null);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not remove this user.");
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleCreateBackup = async () => {
    if (backupBusy) return;
    setBackupBusy(true);
    try {
      const res = await createWorkspaceBackup();
      await refetchProtection();
      showToast(`Backup saved (${res.created.totalRecords} records preserved).`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not create backup.");
    } finally {
      setBackupBusy(false);
    }
  };

  const handleDownloadBackup = async (backupId: string) => {
    try {
      const { filename, jsonText } = await downloadWorkspaceBackup({ data: { backupId } });
      const blob = new Blob([jsonText], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast("Backup file downloaded.");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not download backup.");
    }
  };

  const handleRestoreArchived = async (archiveId: string) => {
    if (restoringId) return;
    setRestoringId(archiveId);
    try {
      const res = await restoreArchivedItem({ data: { archiveId } });
      await Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
        queryClient.invalidateQueries({ queryKey: ["sheets"] }),
        queryClient.invalidateQueries({ queryKey: ["training-materials"] }),
        refetchProtection(),
      ]);
      showToast(res.message);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not restore archived item.");
    } finally {
      setRestoringId(null);
    }
  };

  const handleRestoreSnapshot = async (backupId: string) => {
    if (restoringId) return;
    setRestoringId(backupId);
    try {
      const res = await restoreWorkspaceBackup({ data: { backupId } });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
        queryClient.invalidateQueries({ queryKey: ["sheets"] }),
        queryClient.invalidateQueries({ queryKey: ["training-materials"] }),
        refetchProtection(),
      ]);
      showToast(
        `Recovered ${res.restoredRecords} records without overwriting any existing live data.`,
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not restore backup.");
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Users</h1>
          <p>
            Create team members, assign Admin / QC / Team Member roles, and activate or deactivate
            accounts.
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing({ user: null })}>
          + Add user
        </button>
      </div>
      <div className="card">
        {team.length === 0 ? (
          <div className="empty-state">
            <div className="big">No users yet</div>Add a user and assign their role and projects.
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>User ID</th>
                <th>Name</th>
                <th>Role</th>
                <th>Status</th>
                <th>Shared projects</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {team.map((u) => {
                const isSelf = u.id === me?.id;
                const rolePillClass =
                  u.role === "admin" ? "pill-admin" : u.role === "qc" ? "pill-qc" : "pill-user";
                return (
                  <tr key={u.id}>
                    <td className="mono">{u.userCode}</td>
                    <td>
                      <strong>{u.name}</strong>
                      <div className="muted" style={{ fontSize: "12px" }}>
                        @{u.username}
                      </div>
                    </td>
                    <td>
                      <span className={`pill ${rolePillClass}`}>{roleLabel(u.role)}</span>
                    </td>
                    <td>
                      <span className={`pill ${u.isActive ? "pill-active" : "pill-inactive"}`}>
                        {u.isActive ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td>
                      {projects.length === 0 ? (
                        <span className="muted">No projects yet</span>
                      ) : (
                        <span className="muted">All projects (Shared)</span>
                      )}
                    </td>
                    <td>
                      <div className="row-actions">
                        <button className="icon-btn" onClick={() => setEditing({ user: u })}>
                          Edit
                        </button>
                        {!isSelf && (
                          <button className="icon-btn" onClick={() => void handleToggleActive(u)}>
                            {u.isActive ? "Deactivate" : "Activate"}
                          </button>
                        )}
                        {u.role !== "admin" && !isSelf && (
                          <button className="icon-btn" onClick={() => setDeletingUser(u)}>
                            Remove
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <div style={{ marginTop: "14px", fontSize: "11.5px", color: "var(--text-faint)" }}>
        {nonAdmins.length} / {MAX_TEAM_MEMBERS} non-admin users used.
      </div>

      <div className="card" style={{ marginTop: "24px" }}>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "12px",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "12px",
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: "16px" }}>Data Protection &amp; Backups</h2>
            <p className="muted" style={{ margin: "4px 0 0", fontSize: "12.5px" }}>
              Automatic cleanup is disabled. All records stay saved permanently until an Admin
              confirms deletion.
              {protection?.lastBackupAt
                ? ` Last backup: ${formatTimestamp(protection.lastBackupAt)}.`
                : ""}
            </p>
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void handleDownloadBackup("live")}
            >
              Export JSON Backup
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={backupBusy}
              onClick={() => void handleCreateBackup()}
            >
              {backupBusy ? "Creating backup…" : "Create Backup Now"}
            </button>
          </div>
        </div>

        {loadingProtection ? (
          <div className="muted" style={{ fontSize: "13px" }}>
            Loading backups and recovery history…
          </div>
        ) : (
          <div style={{ display: "grid", gap: "18px" }}>
            <div>
              <h3 style={{ fontSize: "13px", margin: "0 0 8px" }}>Recovery Archive</h3>
              {!protection?.archivedItems.length ? (
                <div className="muted" style={{ fontSize: "12.5px" }}>
                  No deleted items in archive. Deleted users, projects, sheets, messages, and
                  training records are saved here automatically for Admin recovery.
                </div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Type</th>
                      <th>Deleted</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {protection.archivedItems.slice(0, 15).map((item) => (
                      <tr key={item.id}>
                        <td>{item.label}</td>
                        <td>{entityTypeLabel(item.entityType)}</td>
                        <td className="muted" style={{ fontSize: "12px" }}>
                          {formatTimestamp(item.deletedAt)}
                          {item.deletedByName ? ` by ${item.deletedByName}` : ""}
                        </td>
                        <td>
                          <div className="row-actions">
                            {item.restoredAt ? (
                              <span className="pill pill-active">Recovered</span>
                            ) : (
                              <button
                                type="button"
                                className="icon-btn"
                                disabled={restoringId === item.id}
                                onClick={() => void handleRestoreArchived(item.id)}
                              >
                                {restoringId === item.id ? "Restoring…" : "Recover"}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {protection && protection.backups.length > 0 && (
              <div>
                <h3 style={{ fontSize: "13px", margin: "0 0 8px" }}>Saved Snapshots</h3>
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Type</th>
                      <th>Records</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {protection.backups.slice(0, 8).map((b) => (
                      <tr key={b.id}>
                        <td>{formatTimestamp(b.createdAt)}</td>
                        <td>{b.kind === "auto" ? "Automatic" : "Manual"}</td>
                        <td className="mono">{b.totalRecords}</td>
                        <td>
                          <div className="row-actions">
                            <button
                              type="button"
                              className="icon-btn"
                              onClick={() => void handleDownloadBackup(b.id)}
                            >
                              Download
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              disabled={restoringId === b.id}
                              onClick={() => void handleRestoreSnapshot(b.id)}
                            >
                              {restoringId === b.id ? "Restoring…" : "Restore missing"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {editing && (
        <UserModal
          key={editing.user?.id ?? "new"}
          user={editing.user}
          projects={projects}
          isSelf={!!editing.user && editing.user.id === me?.id}
          onSave={handleSave}
          onCancel={() => setEditing(null)}
        />
      )}

      <ConfirmDeleteModal
        open={Boolean(deletingUser)}
        title="Remove user account?"
        description="Only an Administrator can remove user accounts. A recovery snapshot will be saved automatically before removal."
        detail={
          deletingUser
            ? `${deletingUser.name} (@${deletingUser.username}, User ID ${deletingUser.userCode})`
            : undefined
        }
        confirmLabel="Remove user"
        busy={deleteBusy}
        onCancel={() => {
          if (!deleteBusy) setDeletingUser(null);
        }}
        onConfirm={handleConfirmRemove}
      />
    </>
  );
}
