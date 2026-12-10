import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Check,
  ExternalLink,
  Link2,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  RotateCcw,
  Search,
  Users,
  Video,
} from "lucide-react";
import {
  endGoogleMeetCall,
  getGoogleMeetState,
  respondToGoogleMeetCall,
  saveGoogleMeetConfig,
  startGoogleMeetCall,
  updateGoogleMeetStatus,
} from "@/lib/meet.functions";
import {
  broadcastGoogleMeetChange,
  openGoogleMeetSessionTab,
  subscribeGoogleMeetChanges,
  subscribeMeetRealtimeStream,
} from "@/lib/google-meet-realtime";
import {
  GOOGLE_MEET_POLL_ACTIVE_MS,
  GOOGLE_MEET_POLL_IDLE_MS,
  googleMeetStatusLabel,
  validateGoogleMeetUrl,
  type GoogleMeetCallStatus,
  type GoogleMeetParticipantResponse,
  type GoogleMeetSessionSnapshot,
  type GoogleMeetTargetMode,
} from "@/lib/meet-rules";
import type { TeamMember } from "@/lib/types";

function googleStatusBadgeClass(status: GoogleMeetCallStatus): string {
  if (status === "live") return "meet-status-good";
  if (status === "calling") return "meet-status-warn";
  if (status === "ended") return "meet-status-bad";
  return "meet-status-neutral";
}

function recipientBadge(status: GoogleMeetParticipantResponse): { label: string; cls: string } {
  if (status === "accepted") return { label: "Accepted", cls: "meet-status-good" };
  if (status === "rejected") return { label: "Rejected", cls: "meet-status-bad" };
  return { label: "Ringing…", cls: "meet-status-warn" };
}

export default function GoogleMeetPanel({
  isAdmin,
  currentUserId,
  selectableTeamMembers,
  compact = false,
}: {
  isAdmin: boolean;
  currentUserId?: string | undefined;
  selectableTeamMembers: TeamMember[];
  compact?: boolean;
}) {
  const [session, setSession] = useState<GoogleMeetSessionSnapshot | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [titleInput, setTitleInput] = useState("Team Google Meet");
  const [targetMode, setTargetMode] = useState<GoogleMeetTargetMode>("all");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [memberSearch, setMemberSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "error" | "info"; message: string } | null>(
    null,
  );

  const dirtyConfigRef = useRef(false);
  const inFlightRef = useRef(false);
  const stateVersionRef = useRef(0);

  const refreshState = useCallback(async () => {
    if (!currentUserId || inFlightRef.current) return;
    inFlightRef.current = true;
    const reqVersion = stateVersionRef.current;
    try {
      const next = await getGoogleMeetState();
      if (!next || stateVersionRef.current !== reqVersion) return;
      setSession(next);
      if (!dirtyConfigRef.current && next.configured) {
        if (next.meetUrl) setUrlInput(next.meetUrl);
        if (next.title) setTitleInput(next.title);
      }
    } catch {
      // Transient fetch failure should not block Meet Space controls.
    } finally {
      inFlightRef.current = false;
    }
  }, [currentUserId]);

  useEffect(() => {
    void refreshState();
    const unsub = currentUserId
      ? subscribeMeetRealtimeStream(currentUserId, () => {
          void refreshState();
        })
      : subscribeGoogleMeetChanges(() => {
          void refreshState();
        });
    const onVisibility = () => {
      if (!document.hidden) void refreshState();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      unsub();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [currentUserId, refreshState]);

  const pollIntervalMs =
    session?.status === "calling" || session?.status === "live"
      ? GOOGLE_MEET_POLL_ACTIVE_MS
      : GOOGLE_MEET_POLL_IDLE_MS;

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshState();
    }, pollIntervalMs);
    return () => window.clearInterval(timer);
  }, [pollIntervalMs, refreshState]);

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return selectableTeamMembers;
    return selectableTeamMembers.filter(
      (m) => m.name.toLowerCase().includes(q) || m.username.toLowerCase().includes(q),
    );
  }, [memberSearch, selectableTeamMembers]);

  const toggleUserSelection = (userId: string) => {
    setSelectedIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  };

  const handleSaveConfig = async (e: FormEvent) => {
    e.preventDefault();
    const checked = validateGoogleMeetUrl(urlInput);
    if (!checked.ok) {
      setFeedback({ tone: "error", message: checked.error });
      return;
    }
    stateVersionRef.current += 1;
    setBusy(true);
    setFeedback(null);
    try {
      const next = await saveGoogleMeetConfig({
        data:
          targetMode === "selected" && selectedIds.length > 0
            ? {
                meetUrl: checked.url,
                title: titleInput,
                targetMode: "selected",
                selectedUserIds: selectedIds,
              }
            : {
                meetUrl: checked.url,
                title: titleInput,
              },
      });
      stateVersionRef.current += 1;
      dirtyConfigRef.current = false;
      setSession(next);
      if (next.meetUrl) setUrlInput(next.meetUrl);
      setTitleInput(next.title);
      setFeedback({
        tone: "info",
        message:
          next.status === "calling" && next.recipients.length > 0
            ? `Google Meet link updated & ringing ${next.recipients.length} invited ${next.recipients.length === 1 ? "person" : "people"}…`
            : "Google Meet link saved.",
      });
      broadcastGoogleMeetChange(next.callId ? { callId: next.callId } : undefined);
    } catch (err) {
      setFeedback({
        tone: "error",
        message: err instanceof Error ? err.message : "Could not save Google Meet link.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleStartCall = async () => {
    const rawUrl = urlInput.trim() || session?.meetUrl || "";
    const checked = validateGoogleMeetUrl(rawUrl);
    if (!checked.ok) {
      setFeedback({ tone: "error", message: checked.error });
      return;
    }
    if (targetMode === "selected" && selectedIds.length === 0) {
      setFeedback({ tone: "error", message: "Select at least one team member to call." });
      return;
    }

    stateVersionRef.current += 1;
    setBusy(true);
    setFeedback(null);
    try {
      const next = await startGoogleMeetCall({
        data: {
          targetMode,
          selectedUserIds: targetMode === "selected" ? selectedIds : [],
          meetUrl: checked.url,
          title: titleInput,
        },
      });
      stateVersionRef.current += 1;
      dirtyConfigRef.current = false;
      setSession(next);
      if (next.meetUrl) setUrlInput(next.meetUrl);
      setTitleInput(next.title);
      setFeedback({
        tone: "info",
        message: `Calling ${next.recipients.length} ${next.recipients.length === 1 ? "person" : "people"}…`,
      });
      broadcastGoogleMeetChange();
    } catch (err) {
      setFeedback({
        tone: "error",
        message: err instanceof Error ? err.message : "Could not start Google Meet call.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleMarkStatus = async (status: "upcoming" | "live" | "ended") => {
    stateVersionRef.current += 1;
    setBusy(true);
    setFeedback(null);
    try {
      const next =
        status === "ended"
          ? await endGoogleMeetCall()
          : await updateGoogleMeetStatus({ data: { status } });
      stateVersionRef.current += 1;
      setSession(next);
      setFeedback({
        tone: "info",
        message:
          status === "ended"
            ? "Google Meet session ended and participants were notified."
            : status === "live"
              ? "Session status updated to Live."
              : "Session reset to Upcoming.",
      });
      broadcastGoogleMeetChange();
    } catch (err) {
      setFeedback({
        tone: "error",
        message: err instanceof Error ? err.message : "Could not update Google Meet status.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleMemberRespond = async (response: "accepted" | "rejected") => {
    if (!session?.callId) return;
    stateVersionRef.current += 1;
    setBusy(true);
    setFeedback(null);
    if (response === "accepted") {
      openGoogleMeetSessionTab(session.meetUrl);
    }
    try {
      const next = await respondToGoogleMeetCall({
        data: { callId: session.callId, response },
      });
      stateVersionRef.current += 1;
      setSession(next);
      broadcastGoogleMeetChange();
    } catch (err) {
      setFeedback({
        tone: "error",
        message: err instanceof Error ? err.message : "Could not update call response.",
      });
    } finally {
      setBusy(false);
    }
  };

  const status: GoogleMeetCallStatus = session?.status ?? "upcoming";
  const statusLabel = googleMeetStatusLabel(status);
  const canOpenSharedMeet = Boolean(
    session?.meetUrl &&
    (isAdmin ||
      ((status === "calling" || status === "live") &&
        session.isTargeted &&
        session.myCallState !== "rejected")),
  );

  return (
    <section
      className={`card meet-card meet-google-panel ${compact ? "is-compact" : ""}`}
      aria-label="Google Meet integration"
    >
      <div className="meet-google-head">
        <div className="meet-card-head">
          <div className="meet-card-icon">
            <Video size={18} />
          </div>
          <div>
            <div className="meet-google-title-row">
              <h2>{session?.title || "Google Meet Session"}</h2>
              <span
                className={`meet-status-badge ${googleStatusBadgeClass(status)}`}
                aria-label={`Google Meet status: ${statusLabel}`}
              >
                <span className="meet-status-dot" aria-hidden="true" />
                <span>{statusLabel}</span>
              </span>
            </div>
            <p>
              {isAdmin
                ? "Configure the shared Google Meet link, ring all or selected teammates, and track live call status inside MatchQA."
                : "Receive instant call alerts and join the team's shared Google Meet session."}
            </p>
          </div>
        </div>

        {canOpenSharedMeet && session?.meetUrl && (
          <a
            href={session.meetUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary btn-sm meet-google-launch"
          >
            <ExternalLink size={14} />
            <span>Open Google Meet</span>
          </a>
        )}
      </div>

      {feedback && (
        <div
          role={feedback.tone === "error" ? "alert" : "status"}
          className={`meet-banner ${feedback.tone === "error" ? "is-error" : "is-info"}`}
        >
          {feedback.tone === "error" ? (
            <AlertTriangle size={15} aria-hidden="true" />
          ) : (
            <Check size={15} aria-hidden="true" />
          )}
          <span className="meet-banner-text">{feedback.message}</span>
        </div>
      )}

      {isAdmin ? (
        <div className="meet-google-admin">
          <form className="meet-google-config-form" onSubmit={handleSaveConfig}>
            <div className="meet-google-fields">
              <div className="field">
                <label htmlFor="gm-meet-url">Google Meet link</label>
                <div className="meet-google-url-row">
                  <div className="meet-search-input-wrap" style={{ flex: 1 }}>
                    <Link2 size={14} aria-hidden="true" className="meet-search-icon" />
                    <input
                      id="gm-meet-url"
                      type="text"
                      placeholder="https://meet.google.com/abc-defg-hij"
                      value={urlInput}
                      onChange={(e) => {
                        dirtyConfigRef.current = true;
                        setUrlInput(e.target.value);
                      }}
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn btn-ghost btn-sm"
                    disabled={busy || !urlInput.trim()}
                  >
                    <Check size={14} />
                    <span>Save Meet Link</span>
                  </button>
                </div>
              </div>

              {!compact && (
                <div className="field">
                  <label htmlFor="gm-session-title">Google Meet session title</label>
                  <input
                    id="gm-session-title"
                    type="text"
                    placeholder="e.g. Daily QA Standup"
                    value={titleInput}
                    maxLength={80}
                    onChange={(e) => {
                      dirtyConfigRef.current = true;
                      setTitleInput(e.target.value);
                    }}
                  />
                </div>
              )}
            </div>
          </form>

          {!compact && (
            <div className="meet-google-audience">
              <div className="meet-add-people-head">
                <span className="meet-google-label">
                  <Users size={14} aria-hidden="true" />
                  <span>Call Recipients</span>
                </span>
                <div
                  className="meet-google-mode-switch"
                  role="group"
                  aria-label="Call target audience"
                >
                  <button
                    type="button"
                    className={`btn btn-sm ${targetMode === "all" ? "btn-primary" : "btn-ghost"}`}
                    onClick={() => setTargetMode("all")}
                  >
                    All Users ({selectableTeamMembers.length})
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${targetMode === "selected" ? "btn-primary" : "btn-ghost"}`}
                    onClick={() => setTargetMode("selected")}
                  >
                    Selected Users ({selectedIds.length})
                  </button>
                </div>
              </div>

              {targetMode === "selected" && (
                <div className="meet-add-people">
                  <div className="meet-search-input-wrap">
                    <Search size={14} aria-hidden="true" className="meet-search-icon" />
                    <input
                      type="text"
                      placeholder="Filter team members for Google Meet…"
                      aria-label="Search users for Google Meet"
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                    />
                  </div>
                  <div className="meet-people-list" role="group" aria-label="Select users to call">
                    {filteredMembers.length === 0 ? (
                      <div className="meet-people-empty">
                        No matching active team members found.
                      </div>
                    ) : (
                      filteredMembers.map((member) => {
                        const checked = selectedIds.includes(member.id);
                        return (
                          <button
                            key={member.id}
                            type="button"
                            className={`meet-people-option ${checked ? "is-selected" : ""}`}
                            aria-pressed={checked}
                            onClick={() => toggleUserSelection(member.id)}
                          >
                            <span className="meet-people-avatar">
                              {(member.name || member.username).slice(0, 1).toUpperCase()}
                            </span>
                            <span className="meet-people-meta">
                              <span className="meet-people-name">
                                {member.name || member.username}
                              </span>
                              <span className="meet-people-handle">@{member.username}</span>
                            </span>
                            <span className="meet-people-add">
                              {checked ? "Selected" : "Select"}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="meet-google-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || (!urlInput.trim() && !session?.meetUrl)}
              onClick={() => void handleStartCall()}
            >
              <PhoneCall size={15} />
              <span>{busy ? "Updating…" : "Start Call"}</span>
            </button>

            {status === "calling" && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => void handleMarkStatus("live")}
              >
                <Video size={15} />
                <span>Mark Live</span>
              </button>
            )}

            {(status === "calling" || status === "live") && (
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy}
                onClick={() => void handleMarkStatus("ended")}
              >
                <PhoneOff size={15} />
                <span>End Call</span>
              </button>
            )}

            {status === "ended" && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => void handleMarkStatus("upcoming")}
              >
                <RotateCcw size={15} />
                <span>Reset to Upcoming</span>
              </button>
            )}
          </div>

          {session && session.recipients.length > 0 && (
            <div className="meet-google-roster">
              <div className="meet-roster-label">
                Call Status ({session.recipients.length}{" "}
                {session.recipients.length === 1 ? "user" : "users"})
              </div>
              <ul className="meet-google-recipient-grid">
                {session.recipients.map((rec) => {
                  const badge = recipientBadge(rec.status);
                  return (
                    <li key={rec.userId} className="meet-roster-item">
                      <span className="meet-roster-name">{rec.displayName}</span>
                      <span className={`meet-status-badge ${badge.cls}`}>{badge.label}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="meet-google-member">
          {status === "ended" ? (
            <div className="meet-viewer-note">
              <strong>{session?.callerName ?? "Admin"}</strong> ended the{" "}
              <strong>{session?.title ?? "Google Meet"}</strong> session.
            </div>
          ) : (status === "calling" || status === "live") && session?.isTargeted ? (
            <div className="meet-google-member-active">
              <div className="meet-viewer-note">
                Caller: <strong>{session.callerName ?? "Admin"}</strong> · Status:{" "}
                <strong>{statusLabel}</strong>
                {session.myCallState === "rejected" ? " · You declined this call." : ""}
              </div>
              {session.myCallState === "ringing" && (
                <div className="meet-google-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={() => void handleMemberRespond("accepted")}
                  >
                    <PhoneIncoming size={14} />
                    <span>Accept &amp; Join Google Meet</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={busy}
                    onClick={() => void handleMemberRespond("rejected")}
                  >
                    <PhoneOff size={14} />
                    <span>Reject</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="meet-viewer-note">
              {status === "live"
                ? `A Google Meet session (${session?.title ?? "Team Google Meet"}) is live for invited team members.`
                : "No active Google Meet call right now. When an administrator starts a call, an incoming call alert will ring here."}
            </div>
          )}
        </div>
      )}

      <p className="meet-google-embed-note">
        Google Meet restricts third-party iframe embedding, so accepted participants open the shared
        Google Meet link in a new browser tab while notifications and controls remain in Meet Space.
      </p>
    </section>
  );
}
