import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import {
  Bot,
  CheckCircle2,
  FolderKanban,
  HelpCircle,
  History,
  Pencil,
  Plus,
  Search,
  Trash2,
  XCircle,
} from "lucide-react";
import { ConfirmDeleteModal } from "@/components/matchqa/ConfirmDeleteModal";
import { BulkMatch, RulesView, SingleMatch } from "@/components/matchqa/Matching";
import { ProjectsTable } from "@/components/matchqa/ProjectsTable";
import { useShell } from "@/components/matchqa/shell-context";
import { useProjectEditor } from "@/components/matchqa/useProjectEditor";
import {
  deleteMatchLog,
  matchLogsQuery,
  normalizeLogStatusLabel,
  type MatchLogEntry,
} from "@/lib/ai-verification";
import { ensureProjectsSharedWithAllUsers, projectsQuery, teamQuery } from "@/lib/matchqa-data";
import { identifyWebsite } from "@/lib/match/website";
import type { MatchStatusLabel, Me, Project } from "@/lib/types";

export type AiVerificationTab = "bulk" | "single" | "rules" | "projects" | "history";

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function renderUrlOrTitle(value: string | null) {
  const clean = (value ?? "").trim();
  if (!clean) return <span className="muted">—</span>;
  if (/^https?:\/\/\S+/i.test(clean)) {
    return (
      <a
        href={clean}
        target="_blank"
        rel="noopener noreferrer"
        className="bulk-url-link mono"
        title={clean}
      >
        {clean}
      </a>
    );
  }
  return <span>{clean}</span>;
}

export function AiVerificationPage({
  me,
  initialProjectId,
  initialTab,
}: {
  me: Me;
  initialProjectId?: string | undefined;
  initialTab?: AiVerificationTab | undefined;
}) {
  const isAdmin = me.role === "admin";
  const queryClient = useQueryClient();
  const { showToast } = useShell();
  const { data: projects } = useSuspenseQuery(projectsQuery());
  const { data: team = [] } = useQuery({
    ...teamQuery(),
    enabled: isAdmin,
  });

  const [tab, setTab] = useState<AiVerificationTab>(() => {
    if (initialTab && (initialTab !== "history" || isAdmin)) return initialTab;
    return "bulk";
  });
  const [selectedProjectId, setSelectedProjectId] = useState(initialProjectId ?? "");
  const [historySearch, setHistorySearch] = useState("");
  const [verdictFilter, setVerdictFilter] = useState<"all" | MatchStatusLabel>("all");
  const [projectFilter, setProjectFilter] = useState("all");
  const [deleteTarget, setDeleteTarget] = useState<MatchLogEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const syncedProjectsKeyRef = useRef<string>("");

  useEffect(() => {
    if (initialProjectId) setSelectedProjectId(initialProjectId);
  }, [initialProjectId]);

  useEffect(() => {
    if (initialTab && (initialTab !== "history" || isAdmin)) {
      setTab(initialTab);
    }
  }, [initialTab, isAdmin]);

  useEffect(() => {
    if (!isAdmin || projects.length === 0) return;
    const key = projects.map((p) => p.id).join(",");
    if (syncedProjectsKeyRef.current === key) return;
    syncedProjectsKeyRef.current = key;
    void ensureProjectsSharedWithAllUsers(projects).then((changed) => {
      if (changed) {
        void queryClient.invalidateQueries({ queryKey: ["team"] });
      }
    });
  }, [isAdmin, projects, queryClient]);

  const {
    openEditor,
    handleDelete: handleDeleteProject,
    modal: projectModal,
  } = useProjectEditor({
    onSaved: (saved, isNew) => {
      if (saved?.id) {
        setSelectedProjectId(saved.id);
      }
      if (isNew && (tab === "projects" || tab === "history")) {
        setTab("bulk");
      }
    },
  });

  const selectedProject = useMemo(() => {
    if (projects.length === 0) return null;
    if (selectedProjectId) {
      const match = projects.find((p) => p.id === selectedProjectId);
      if (match) return match;
    }
    return projects.find((p) => /\b(?:ai[\s_-]*qc|qc|verif)/i.test(p.name)) ?? projects[0]!;
  }, [projects, selectedProjectId]);

  const handleOpenAndRunProject = (project: Project, targetTab: "bulk" | "single" = "bulk") => {
    setSelectedProjectId(project.id);
    setTab(targetTab);
  };

  const {
    data: matchLogs = [],
    isLoading: logsLoading,
    isError: logsError,
    refetch: refetchLogs,
  } = useQuery(matchLogsQuery(isAdmin && tab === "history"));

  const historySummary = useMemo(() => {
    let correct = 0;
    let wrong = 0;
    let unable = 0;
    for (const log of matchLogs) {
      const label = normalizeLogStatusLabel(log.verdict);
      if (label === "CORRECT MATCH") correct++;
      else if (label === "WRONG MATCH") wrong++;
      else unable++;
    }
    const total = matchLogs.length;
    const accuracy = total > 0 ? Math.round((correct / total) * 1000) / 10 : 0;
    return { total, correct, wrong, unable, accuracy };
  }, [matchLogs]);

  const filteredLogs = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return matchLogs.filter((entry) => {
      const label = normalizeLogStatusLabel(entry.verdict);
      if (verdictFilter !== "all" && label !== verdictFilter) return false;
      if (projectFilter !== "all" && (entry.project_name || "") !== projectFilter) return false;
      if (!q) return true;
      return (
        (entry.url1 ?? "").toLowerCase().includes(q) ||
        (entry.url2 ?? "").toLowerCase().includes(q) ||
        (entry.reason ?? "").toLowerCase().includes(q) ||
        (entry.project_name ?? "").toLowerCase().includes(q)
      );
    });
  }, [matchLogs, historySearch, verdictFilter, projectFilter]);

  const historyProjectNames = useMemo(() => {
    const names = new Set<string>();
    for (const log of matchLogs) {
      if (log.project_name?.trim()) names.add(log.project_name.trim());
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [matchLogs]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteMatchLog(deleteTarget.id);
      await queryClient.invalidateQueries({ queryKey: ["match_logs"] });
      showToast("Verification record removed.");
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete verification record.");
    } finally {
      setDeleting(false);
    }
  };

  const selectedSite = selectedProject ? identifyWebsite(selectedProject.website) : null;

  return (
    <div className="ai-verification-page">
      <div className="page-head">
        <div>
          <h1>
            <Bot
              size={22}
              style={{ verticalAlign: "-4px", marginRight: 8, color: "var(--accent)" }}
              aria-hidden="true"
            />
            AI Verification
          </h1>
          <p>
            Create, open, and run product verification projects all in one workspace — supporting
            dynamic Seed-to-Cluster Excel/CSV matching, single verification, rules, and logs.
          </p>
        </div>

        <div className="ai-verif-controls">
          {projects.length > 0 && selectedProject && (
            <>
              <label className="ai-qc-project-picker">
                <span>Project:</span>
                <select
                  aria-label="Project Rules"
                  value={selectedProject.id}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              {selectedSite?.displayName && (
                <span className="match-method-tag">Seed: {selectedSite.displayName}</span>
              )}
              {isAdmin && (
                <>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => openEditor(selectedProject)}
                    title="Edit selected project"
                  >
                    <Pencil size={13} style={{ marginRight: 4 }} aria-hidden="true" />
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => handleDeleteProject(selectedProject)}
                    title="Delete selected project"
                  >
                    <Trash2 size={13} style={{ marginRight: 4 }} aria-hidden="true" />
                    Delete
                  </button>
                </>
              )}
            </>
          )}
          {isAdmin && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => openEditor(null)}
            >
              <Plus size={14} style={{ marginRight: 4 }} aria-hidden="true" />
              New project
            </button>
          )}
        </div>
      </div>

      {projects.length > 0 && selectedProject && (
        <div className="ai-verif-projects-strip" role="region" aria-label="Projects switcher">
          {projects.map((p) => {
            const isActive = p.id === selectedProject.id;
            const site = identifyWebsite(p.website);
            return (
              <button
                key={p.id}
                type="button"
                className={`ai-verif-project-chip ${isActive ? "is-active" : ""}`}
                onClick={() => handleOpenAndRunProject(p, tab === "single" ? "single" : "bulk")}
              >
                <span className="ai-verif-project-name">{p.name}</span>
                {site.displayName && (
                  <span className="ai-verif-project-site">{site.displayName}</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div className="tabs" role="tablist" aria-label="AI Verification tools">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "bulk"}
          className={`tab ${tab === "bulk" ? "active" : ""}`}
          onClick={() => setTab("bulk")}
        >
          Excel / CSV Bulk Verification
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "single"}
          className={`tab ${tab === "single" ? "active" : ""}`}
          onClick={() => setTab("single")}
        >
          Single Verification
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "rules"}
          className={`tab ${tab === "rules" ? "active" : ""}`}
          onClick={() => setTab("rules")}
        >
          Verification Rules
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "projects"}
          className={`tab ${tab === "projects" ? "active" : ""}`}
          onClick={() => setTab("projects")}
        >
          <FolderKanban
            size={14}
            style={{ verticalAlign: "-2px", marginRight: 6 }}
            aria-hidden="true"
          />
          Projects ({projects.length})
        </button>
        {isAdmin && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "history"}
            className={`tab ${tab === "history" ? "active" : ""}`}
            onClick={() => setTab("history")}
          >
            <History
              size={14}
              style={{ verticalAlign: "-2px", marginRight: 6 }}
              aria-hidden="true"
            />
            Verification History
          </button>
        )}
      </div>

      {tab !== "history" && tab !== "projects" && !selectedProject && (
        <div className="card empty-state">
          <div className="big">No verification project rules configured yet</div>
          <p className="muted" style={{ marginBottom: isAdmin ? 14 : 0 }}>
            {isAdmin
              ? "Create your first project right here to configure its Seed website, matching rules, and run verification immediately."
              : "No projects have been created yet. Ask your administrator to create a project before running AI Verification."}
          </p>
          {isAdmin && (
            <button type="button" className="btn btn-primary" onClick={() => openEditor(null)}>
              + New project
            </button>
          )}
        </div>
      )}

      {tab === "bulk" && selectedProject && (
        <BulkMatch key={selectedProject.id} project={selectedProject} />
      )}

      {tab === "single" && selectedProject && (
        <SingleMatch key={selectedProject.id} project={selectedProject} showToast={showToast} />
      )}

      {tab === "rules" && selectedProject && (
        <RulesView
          project={selectedProject}
          onEdit={isAdmin ? () => openEditor(selectedProject) : null}
        />
      )}

      {tab === "projects" && (
        <div className="card">
          <div className="ai-verif-projects-head">
            <div>
              <h2 style={{ fontSize: "15.5px", margin: "0 0 4px" }}>Verification Projects</h2>
              <p className="muted" style={{ margin: 0, fontSize: "13px" }}>
                Open any project to run Single or Bulk Verification directly on this page.
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => openEditor(null)}
              >
                + New project
              </button>
            )}
          </div>
          <ProjectsTable
            projects={projects}
            team={team}
            activeProjectId={selectedProject?.id}
            onOpen={(p) => handleOpenAndRunProject(p, "bulk")}
            onEdit={isAdmin ? (p) => openEditor(p) : undefined}
            onDelete={isAdmin ? (p) => handleDeleteProject(p) : undefined}
          />
        </div>
      )}

      {isAdmin && tab === "history" && (
        <div className="card">
          <div className="bulk-summary-dashboard" style={{ marginTop: 0, marginBottom: 18 }}>
            <div className="bulk-kpi-card">
              <div className="num">{historySummary.total}</div>
              <div className="lbl">Logged Verifications</div>
            </div>
            <div className="bulk-kpi-card kpi-good">
              <div className="num">{historySummary.correct}</div>
              <div className="lbl">Correct Match</div>
            </div>
            <div className="bulk-kpi-card kpi-bad">
              <div className="num">{historySummary.wrong}</div>
              <div className="lbl">Wrong Match</div>
            </div>
            <div className="bulk-kpi-card kpi-warn">
              <div className="num">{historySummary.unable}</div>
              <div className="lbl">Unable to Verify</div>
            </div>
            <div className="bulk-kpi-card kpi-accent">
              <div className="num">{historySummary.accuracy}%</div>
              <div className="lbl">Matching Accuracy Percentage</div>
            </div>
          </div>

          <div className="ai-verif-filter-bar">
            <div className="ai-verif-search-wrap">
              <Search size={14} className="ai-verif-search-ic" aria-hidden="true" />
              <input
                type="search"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search by product URL, title, reason, or project…"
                aria-label="Search verification history"
              />
            </div>

            <select
              aria-label="Filter by verification status"
              value={verdictFilter}
              onChange={(e) => setVerdictFilter(e.target.value as "all" | MatchStatusLabel)}
            >
              <option value="all">All Statuses</option>
              <option value="CORRECT MATCH">CORRECT MATCH</option>
              <option value="WRONG MATCH">WRONG MATCH</option>
              <option value="UNABLE TO VERIFY">UNABLE TO VERIFY</option>
            </select>

            <select
              aria-label="Filter by project"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
            >
              <option value="all">All Projects</option>
              {historyProjectNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void refetchLogs()}
            >
              Refresh
            </button>
          </div>

          {logsLoading ? (
            <div className="empty-state">Loading verification history…</div>
          ) : logsError ? (
            <div className="empty-state">
              <div className="big">Could not load verification history</div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void refetchLogs()}
              >
                Try again
              </button>
            </div>
          ) : filteredLogs.length === 0 ? (
            <div className="empty-state">
              <div className="big">No verification records match your filters</div>
              Run a Single or Bulk verification to save results here permanently.
            </div>
          ) : (
            <div className="bulk-results-table-wrap">
              <table className="bulk-results-table">
                <thead>
                  <tr>
                    <th>Verified At</th>
                    <th>Project</th>
                    <th>Product 1</th>
                    <th>Product 2</th>
                    <th className="bulk-status-col-head is-correct">CORRECT MATCH</th>
                    <th className="bulk-status-col-head is-wrong">WRONG MATCH</th>
                    <th className="bulk-status-col-head is-unable">UNABLE TO VERIFY</th>
                    <th>Reason</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLogs.map((entry) => {
                    const label = normalizeLogStatusLabel(entry.verdict);
                    const isCorrect = label === "CORRECT MATCH";
                    const isWrong = label === "WRONG MATCH";
                    const isUnable = label === "UNABLE TO VERIFY";
                    return (
                      <tr key={entry.id}>
                        <td className="mono" style={{ whiteSpace: "nowrap" }}>
                          {formatTimestamp(entry.created_at)}
                        </td>
                        <td>{entry.project_name || <span className="muted">—</span>}</td>
                        <td>{renderUrlOrTitle(entry.url1)}</td>
                        <td>{renderUrlOrTitle(entry.url2)}</td>
                        <td
                          className={`bulk-status-col ${isCorrect ? "bulk-status-cell-correct" : ""}`}
                        >
                          {isCorrect && (
                            <span className="match-status-badge correct">
                              <CheckCircle2
                                size={12}
                                style={{ marginRight: 4 }}
                                aria-hidden="true"
                              />
                              CORRECT MATCH
                            </span>
                          )}
                        </td>
                        <td
                          className={`bulk-status-col ${isWrong ? "bulk-status-cell-wrong" : ""}`}
                        >
                          {isWrong && (
                            <span className="match-status-badge wrong">
                              <XCircle size={12} style={{ marginRight: 4 }} aria-hidden="true" />
                              WRONG MATCH
                            </span>
                          )}
                        </td>
                        <td
                          className={`bulk-status-col ${isUnable ? "bulk-status-cell-unable" : ""}`}
                        >
                          {isUnable && (
                            <span className="match-status-badge notverified">
                              <HelpCircle size={12} style={{ marginRight: 4 }} aria-hidden="true" />
                              UNABLE TO VERIFY
                            </span>
                          )}
                        </td>
                        <td className="bulk-reason-cell">
                          {entry.reason || <span className="muted">—</span>}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={`Delete verification record ${entry.id}`}
                            title="Delete verification record"
                            onClick={() => {
                              setDeleteError(null);
                              setDeleteTarget(entry);
                            }}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {projectModal}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete verification record?"
        description="This permanently removes this verification log entry from history."
        detail={
          deleteTarget
            ? `${deleteTarget.project_name || "Project"} — ${normalizeLogStatusLabel(deleteTarget.verdict)}`
            : undefined
        }
        busy={deleting}
        error={deleteError}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
