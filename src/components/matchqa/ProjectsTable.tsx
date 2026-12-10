import { Link } from "@tanstack/react-router";
import type { Project, TeamMember } from "@/lib/types";

export function ProjectsTable({
  projects,
  team,
  activeProjectId,
  onOpen,
  onEdit,
  onDelete,
}: {
  projects: Project[];
  team: TeamMember[];
  activeProjectId?: string | undefined;
  onOpen?: ((p: Project) => void) | undefined;
  onEdit?: ((p: Project) => void) | undefined;
  onDelete?: ((p: Project) => void) | undefined;
}) {
  if (projects.length === 0) {
    return (
      <div className="empty-state">
        <div className="big">No projects yet</div>Create one to define matching instructions shared
        with your team.
      </div>
    );
  }
  return (
    <table>
      <thead>
        <tr>
          <th>Project</th>
          <th>Website / account</th>
          <th>Shared with</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        {projects.map((p) => {
          const isCurrent = activeProjectId === p.id;
          return (
            <tr key={p.id}>
              <td>
                <strong>{p.name}</strong>
              </td>
              <td className="mono muted">{p.website || "—"}</td>
              <td>All users</td>
              <td>
                <div className="row-actions">
                  {onOpen ? (
                    <button
                      type="button"
                      className={`icon-btn ${isCurrent ? "is-active" : ""}`}
                      onClick={() => onOpen(p)}
                    >
                      {isCurrent ? "Open & Run" : "Open"}
                    </button>
                  ) : (
                    <Link
                      className="icon-btn"
                      to="/ai-verification"
                      search={{ projectId: p.id, tab: "bulk" }}
                    >
                      Open
                    </Link>
                  )}
                  {onEdit && (
                    <button type="button" className="icon-btn" onClick={() => onEdit(p)}>
                      Edit
                    </button>
                  )}
                  {onDelete && (
                    <button type="button" className="icon-btn" onClick={() => onDelete(p)}>
                      Delete
                    </button>
                  )}
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
