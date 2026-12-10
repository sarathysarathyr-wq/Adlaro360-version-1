import { useState } from "react";
import type { Project, TeamMember } from "@/lib/types";
import { PasswordInput } from "@/components/matchqa/PasswordInput";

export function ProjectModal({
  project,
  onSave,
  onCancel,
}: {
  project: Project | null;
  onSave: (name: string, website: string, instructions: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(project?.name ?? "");
  const [website, setWebsite] = useState(project?.website ?? "");
  const [instructions, setInstructions] = useState(project?.instructions ?? "");
  const [busy, setBusy] = useState(false);

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="modal">
        <h2>{project ? "Edit project" : "New project"}</h2>
        <div className="field">
          <label>Project name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Staples Similarity"
            autoFocus
          />
        </div>
        <div className="field">
          <label>E-commerce website / account</label>
          <input
            type="text"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            placeholder="e.g. https://www.amazon.com/ or Staples.com"
          />
          <div className="field-hint">
            Used as the Seed website/retailer when matching uploaded competitor sheets (not a single
            product URL).
          </div>
        </div>
        <div className="field">
          <label>Matching instructions</label>
          <textarea
            rows={6}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Describe exactly how products should be compared for this project — attributes to match, attributes to ignore, tolerances, etc."
          />
          <div className="field-hint">
            These instructions drive both single and bulk matching for this project.
          </div>
        </div>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onSave(name.trim(), website.trim(), instructions.trim());
              } finally {
                setBusy(false);
              }
            }}
          >
            {project ? "Save changes" : "Create project"}
          </button>
        </div>
      </div>
    </div>
  );
}

export interface UserModalValues {
  username: string;
  name: string;
  sourceUserId: string;
  password: string;
  role: TeamMember["role"];
  isActive: boolean;
  projectIds: string[];
}

export function UserModal({
  user,
  projects,
  isSelf = false,
  onSave,
  onCancel,
}: {
  user: TeamMember | null;
  projects: Project[];
  isSelf?: boolean;
  onSave: (values: UserModalValues) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [sourceUserId, setSourceUserId] = useState(user?.userCode ?? "");
  const [name, setName] = useState(user?.name ?? "");
  const [username, setUsername] = useState(user?.username ?? "");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<TeamMember["role"]>(user?.role ?? "user");
  const [isActive, setIsActive] = useState(user ? user.isActive : true);
  const [projectIds, setProjectIds] = useState<string[]>(user?.projectIds ?? []);
  const [busy, setBusy] = useState(false);

  const toggleProject = (pid: string) => {
    setProjectIds((prev) =>
      prev.includes(pid) ? prev.filter((id) => id !== pid) : [...prev, pid],
    );
  };

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="modal">
        <h2>{user ? "Edit user" : "Add user"}</h2>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="user-code">Unique User ID</label>
            <input
              id="user-code"
              type="text"
              value={sourceUserId}
              onChange={(e) => setSourceUserId(e.target.value)}
              placeholder="Auto if blank (e.g. QC-101)"
            />
          </div>
          <div className="field">
            <label htmlFor="user-name">Full name</label>
            <input
              id="user-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Priya Sharma"
            />
          </div>
        </div>
        <div className="field">
          <label htmlFor="user-username">Username (Login ID)</label>
          <input
            id="user-username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            disabled={!!user}
            placeholder="e.g. priya"
          />
        </div>
        <div className="field">
          <label htmlFor="user-password">
            {user ? "New password (leave blank to keep current)" : "Password"}
          </label>
          <input
            id="user-password"
            type="text"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={user ? "••••••••" : "Set a password"}
            autoComplete="new-password"
          />
        </div>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="user-role">Role</label>
            <select
              id="user-role"
              value={role}
              disabled={isSelf}
              onChange={(e) => setRole(e.target.value as TeamMember["role"])}
            >
              <option value="user">Team Member</option>
              <option value="qc">QC</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="user-status">Status</label>
            <select
              id="user-status"
              value={isActive ? "active" : "inactive"}
              disabled={isSelf}
              onChange={(e) => setIsActive(e.target.value === "active")}
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>
        <div className="field">
          <label>Shared projects</label>
          <div className="field-hint" style={{ marginBottom: "6px" }}>
            All workspace projects are automatically shared with every user.
          </div>
          <div className="checklist">
            {projects.length === 0 ? (
              <div className="muted" style={{ fontSize: "12.5px" }}>
                No projects created yet.
              </div>
            ) : (
              projects.map((p) => (
                <label key={p.id}>
                  <input
                    type="checkbox"
                    checked={projectIds.includes(p.id)}
                    onChange={() => toggleProject(p.id)}
                  />{" "}
                  {p.name}
                </label>
              ))
            )}
          </div>
        </div>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onSave({
                  username: username.trim(),
                  name: name.trim(),
                  sourceUserId: sourceUserId.trim(),
                  password,
                  role,
                  isActive,
                  projectIds,
                });
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? (
              <>
                <span className="spin"></span> Saving…
              </>
            ) : user ? (
              "Save changes"
            ) : (
              "Add user"
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ChangePasswordModal({
  onSave,
  onCancel,
}: {
  onSave: (newPassword: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [next, setNext] = useState("");
  const [confirmNext, setConfirmNext] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    if (next !== confirmNext) return setError("The new passwords don't match.");
    setBusy(true);
    try {
      await onSave(next);
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not change your password.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="modal">
        <h2>Change password</h2>
        {done ? (
          <>
            <p>Your password has been changed. Use the new one next time you sign in.</p>
            <div className="modal-actions">
              <button className="btn btn-primary" onClick={onCancel}>
                Done
              </button>
            </div>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="field">
              <label>New password</label>
              <PasswordInput
                value={next}
                onChange={(e) => setNext(e.target.value)}
                autoComplete="new-password"
                autoFocus
              />
            </div>
            <div className="field">
              <label>Confirm new password</label>
              <PasswordInput
                value={confirmNext}
                onChange={(e) => setConfirmNext(e.target.value)}
                autoComplete="new-password"
              />
            </div>
            {error && (
              <div className="field-hint" style={{ color: "var(--bad, #e5484d)" }} role="alert">
                {error}
              </div>
            )}
            <div className="modal-actions">
              <button type="button" className="btn btn-ghost" onClick={onCancel}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? (
                  <>
                    <span className="spin"></span> Saving…
                  </>
                ) : (
                  "Change password"
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
