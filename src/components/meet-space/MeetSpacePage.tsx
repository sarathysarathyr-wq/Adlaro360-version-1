import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Link2,
  LogOut,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  PhoneOff,
  RefreshCw,
  Search,
  UserPlus,
  Users,
  Volume2,
  X,
} from "lucide-react";
import {
  buildMeetInviteUrl,
  extractMeetRoomId,
  MAX_MEET_PARTICIPANTS,
  type MeetConnectionState,
  type MeetInviteeInput,
  type MeetInviteStatus,
} from "@/lib/meet-rules";
import { teamQuery } from "@/lib/matchqa-data";
import type { Role, TeamMember } from "@/lib/types";
import GoogleMeetPanel from "@/components/meet-space/GoogleMeetPanel";
import { useMeetClient, type MeetRemoteAudioStream } from "@/components/meet-space/useMeetClient";

function connectionBadge(
  state: MeetConnectionState,
  hostConnected: boolean,
  ended: boolean,
  role: "host" | "participant",
) {
  if (ended) return { label: "Meeting ended", cls: "meet-status-bad" };
  if (role === "participant" && !hostConnected) {
    return { label: "Host disconnected", cls: "meet-status-warn" };
  }
  if (state === "connected") return { label: "Connected", cls: "meet-status-good" };
  if (state === "connecting") return { label: "Connecting…", cls: "meet-status-warn" };
  if (state === "reconnecting") return { label: "Reconnecting…", cls: "meet-status-warn" };
  if (state === "disconnected") return { label: "Disconnected", cls: "meet-status-bad" };
  if (state === "failed") return { label: "Connection failed", cls: "meet-status-bad" };
  return { label: "Ready", cls: "meet-status-neutral" };
}

function inviteStatusBadge(status: MeetInviteStatus): { label: string; cls: string } {
  if (status === "accepted") return { label: "Accepted", cls: "meet-status-good" };
  if (status === "declined") return { label: "Declined", cls: "meet-status-bad" };
  return { label: "Ringing…", cls: "meet-status-warn" };
}

function RemoteAudioPlayer({
  speaker,
  onAutoplayBlocked,
  onPlaybackActive,
}: {
  speaker: MeetRemoteAudioStream;
  onAutoplayBlocked: () => void;
  onPlaybackActive: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const blockedCbRef = useRef(onAutoplayBlocked);
  const activeCbRef = useRef(onPlaybackActive);
  blockedCbRef.current = onAutoplayBlocked;
  activeCbRef.current = onPlaybackActive;

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.muted = false;
    el.volume = 1;
    if (el.srcObject !== speaker.stream) {
      el.srcObject = speaker.stream;
    }
    const tryPlay = () => {
      void el
        .play()
        .then(() => activeCbRef.current())
        .catch((err: unknown) => {
          const name = (err as { name?: string } | null)?.name;
          if (name !== "AbortError") {
            blockedCbRef.current();
          }
        });
    };
    tryPlay();

    const stream = speaker.stream as MediaStream & {
      addEventListener?: (type: string, listener: () => void) => void;
      removeEventListener?: (type: string, listener: () => void) => void;
    };
    const onAddTrack = () => {
      if (el.paused) {
        tryPlay();
      }
    };
    stream.addEventListener?.("addtrack", onAddTrack);
    return () => {
      stream.removeEventListener?.("addtrack", onAddTrack);
      el.srcObject = null;
    };
  }, [speaker.stream]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !speaker.trackKey) return;
    if (el.paused) {
      void el
        .play()
        .then(() => activeCbRef.current())
        .catch(() => undefined);
    }
    const tracks = speaker.stream.getAudioTracks?.() ?? [];
    const onUnmute = () => {
      if (el.paused) {
        void el
          .play()
          .then(() => activeCbRef.current())
          .catch(() => undefined);
      }
    };
    for (const track of tracks) {
      track.addEventListener?.("unmute", onUnmute);
    }
    return () => {
      for (const track of tracks) {
        track.removeEventListener?.("unmute", onUnmute);
      }
    };
  }, [speaker.stream, speaker.trackKey]);

  return (
    <audio
      ref={audioRef}
      autoPlay
      playsInline
      data-remote-audio-user={speaker.userId}
      className="sr-only"
    />
  );
}

export default function MeetSpacePage({
  initialRoomId = "",
  onRoomChange,
  currentUserId,
  currentUserRole,
  currentUserName: _currentUserName,
  teamMembers,
}: {
  initialRoomId?: string;
  onRoomChange?: (roomId: string | undefined) => void;
  currentUserId?: string | undefined;
  currentUserRole?: Role | undefined;
  currentUserName?: string | undefined;
  teamMembers?: TeamMember[] | undefined;
}) {
  const {
    room,
    role,
    connectionState,
    busy,
    micBusy,
    shareBusy,
    screenSharePolicyBlocked,
    micPolicyBlocked,
    notice,
    setNotice,
    screenStream,
    remoteAudioStreams,
    micEnabled,
    micPermission,
    micLevel,
    audioDevices,
    selectedMicDeviceId,
    isSharing,
    createMeeting,
    joinMeeting,
    inviteMorePeople,
    startSharing,
    stopSharing,
    toggleMicrophone,
    selectMicDevice,
    unlockRemoteAudio,
    reconnect,
    leaveMeeting,
    endMeeting,
  } = useMeetClient({ currentUserId });

  const [newRoomName, setNewRoomName] = useState("");
  const [joinInput, setJoinInput] = useState(initialRoomId);
  const [copied, setCopied] = useState(false);
  const [stageFullscreen, setStageFullscreen] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [loadedTeam, setLoadedTeam] = useState<TeamMember[]>(teamMembers ?? []);
  const [peopleSearch, setPeopleSearch] = useState("");
  const [selectedInvitees, setSelectedInvitees] = useState<MeetInviteeInput[]>([]);
  const [showInCallInvitePicker, setShowInCallInvitePicker] = useState(false);
  const [inCallSearch, setInCallSearch] = useState("");

  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const autoJoinedRef = useRef<string | null>(null);

  useEffect(() => {
    if (teamMembers) {
      setLoadedTeam(teamMembers);
      return;
    }
    let cancelled = false;
    const fn = teamQuery().queryFn;
    if (!fn) return;
    void Promise.resolve(fn({} as never))
      .then((list) => {
        if (!cancelled && Array.isArray(list)) {
          setLoadedTeam(list);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [teamMembers]);

  useEffect(() => {
    if (initialRoomId) {
      setJoinInput(initialRoomId);
    }
  }, [initialRoomId]);

  useEffect(() => {
    const cleanId = extractMeetRoomId(initialRoomId);
    if (!cleanId || room || autoJoinedRef.current === cleanId) return;
    autoJoinedRef.current = cleanId;
    void joinMeeting(cleanId).catch(() => undefined);
  }, [initialRoomId, joinMeeting, room]);

  const showVideoStage = Boolean(screenStream) && (isSharing || Boolean(room?.isSharing));

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (!screenStream) {
      videoEl.srcObject = null;
      return;
    }
    videoEl.muted = true;
    videoEl.playsInline = true;
    if (videoEl.srcObject !== screenStream) {
      videoEl.srcObject = screenStream;
    }
    const tryPlayVideo = () => {
      void videoEl.play().catch(() => undefined);
    };
    tryPlayVideo();

    videoEl.addEventListener?.("loadedmetadata", tryPlayVideo);
    videoEl.addEventListener?.("loadeddata", tryPlayVideo);
    videoEl.addEventListener?.("canplay", tryPlayVideo);
    const videoTracks = screenStream.getVideoTracks?.() ?? [];
    for (const vt of videoTracks) {
      vt.addEventListener?.("unmute", tryPlayVideo);
    }
    return () => {
      videoEl.removeEventListener?.("loadedmetadata", tryPlayVideo);
      videoEl.removeEventListener?.("loadeddata", tryPlayVideo);
      videoEl.removeEventListener?.("canplay", tryPlayVideo);
      for (const vt of videoTracks) {
        vt.removeEventListener?.("unmute", tryPlayVideo);
      }
    };
  }, [screenStream, showVideoStage]);

  useEffect(() => {
    if (remoteAudioStreams.length === 0) {
      setAudioBlocked(false);
    }
  }, [remoteAudioStreams.length]);

  useEffect(() => {
    const onFsChange = () => setStageFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const selectableTeamMembers = useMemo(
    () =>
      loadedTeam.filter(
        (member) => member.isActive && (!currentUserId || member.id !== currentUserId),
      ),
    [currentUserId, loadedTeam],
  );

  const isAdmin = useMemo(() => {
    if (currentUserRole === "admin") return true;
    if (!currentUserId) return false;
    return loadedTeam.find((m) => m.id === currentUserId)?.role === "admin";
  }, [currentUserId, currentUserRole, loadedTeam]);

  const filteredLobbyMembers = useMemo(() => {
    const q = peopleSearch.trim().toLowerCase();
    const selectedIds = new Set(selectedInvitees.map((s) => s.userId));
    return selectableTeamMembers.filter((m) => {
      if (selectedIds.has(m.id)) return false;
      if (!q) return true;
      return m.name.toLowerCase().includes(q) || m.username.toLowerCase().includes(q);
    });
  }, [peopleSearch, selectableTeamMembers, selectedInvitees]);

  const filteredInCallMembers = useMemo(() => {
    const q = inCallSearch.trim().toLowerCase();
    const alreadyInvited = new Set((room?.invites ?? []).map((i) => i.userId));
    const alreadyJoined = new Set((room?.participants ?? []).map((p) => p.userId));
    return selectableTeamMembers.filter((m) => {
      if (alreadyJoined.has(m.id)) return false;
      const existingInvite = room?.invites.find((i) => i.userId === m.id);
      if (alreadyInvited.has(m.id) && existingInvite?.status !== "declined") return false;
      if (!q) return true;
      return m.name.toLowerCase().includes(q) || m.username.toLowerCase().includes(q);
    });
  }, [inCallSearch, room?.invites, room?.participants, selectableTeamMembers]);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const inviteUrl = room ? buildMeetInviteUrl(origin, room.roomId) : "";
  const standaloneRoomUrl =
    inviteUrl || (typeof window !== "undefined" ? window.location.href : "/meet");

  const handleAddLobbyPerson = (member: TeamMember) => {
    setSelectedInvitees((prev) => {
      if (prev.some((p) => p.userId === member.id)) return prev;
      return [
        ...prev,
        {
          userId: member.id,
          username: member.username,
          displayName: member.name || member.username,
        },
      ];
    });
    setPeopleSearch("");
  };

  const handleRemoveLobbyPerson = (userId: string) => {
    setSelectedInvitees((prev) => prev.filter((p) => p.userId !== userId));
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const created = await createMeeting(newRoomName, selectedInvitees);
      setNewRoomName("");
      setSelectedInvitees([]);
      setPeopleSearch("");
      onRoomChange?.(created.roomId);
    } catch {
      // error already shown in notice
    }
  };

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const joined = await joinMeeting(joinInput);
      onRoomChange?.(joined.roomId);
    } catch {
      // error already shown in notice
    }
  };

  const handleCopyInvite = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice({
        tone: "info",
        message: `Copy this invitation link: ${inviteUrl}`,
      });
    }
  };

  const handleToggleFullscreen = async () => {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else {
        setStageFullscreen((prev) => !prev);
      }
    } catch {
      setStageFullscreen((prev) => !prev);
    }
  };

  const handleEnableAudio = async () => {
    try {
      await unlockRemoteAudio();
      setAudioBlocked(false);
    } catch {
      setNotice({
        tone: "warn",
        message:
          "Browser blocked audio playback. Click anywhere on the page or check site sound permissions.",
      });
    }
  };

  const handleLeave = async () => {
    await leaveMeeting();
    onRoomChange?.(undefined);
  };

  const handleEnd = async () => {
    await endMeeting();
    onRoomChange?.(undefined);
  };

  if (!room || !role) {
    return (
      <div className="meet-page">
        <div className="page-head">
          <div>
            <h1>Meet Space</h1>
            <p>
              Real-time voice and screen-sharing rooms for up to {MAX_MEET_PARTICIPANTS}{" "}
              participants. Invite teammates before starting or share an invitation link.
            </p>
          </div>
        </div>

        {notice && (
          <div
            role="alert"
            className={`meet-banner ${notice.tone === "error" ? "is-error" : notice.tone === "warn" ? "is-warn" : "is-info"}`}
          >
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{notice.message}</span>
          </div>
        )}

        <div className="grid-2 meet-lobby-grid">
          <form className="card meet-card" onSubmit={handleCreateSubmit}>
            <div className="meet-card-top">
              <div className="meet-card-head">
                <div className="meet-card-icon">
                  <Monitor size={18} />
                </div>
                <div>
                  <h2>Host a meeting</h2>
                  <p>Add team members, start the meeting, talk over mic, and share your screen.</p>
                </div>
              </div>

              <div className="field">
                <label htmlFor="meet-room-name">Meeting room name</label>
                <input
                  id="meet-room-name"
                  type="text"
                  placeholder="e.g. Daily Product QA Review"
                  value={newRoomName}
                  onChange={(e) => setNewRoomName(e.target.value)}
                  maxLength={80}
                  required
                />
              </div>

              <div className="meet-add-people">
                <div className="meet-add-people-head">
                  <label htmlFor="meet-people-search">
                    <UserPlus size={14} aria-hidden="true" />
                    <span>Add People</span>
                  </label>
                  <div className="meet-add-people-actions">
                    {selectableTeamMembers.length > 0 &&
                      selectedInvitees.length < selectableTeamMembers.length && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() =>
                            setSelectedInvitees(
                              selectableTeamMembers.map((m) => ({
                                userId: m.id,
                                username: m.username,
                                displayName: m.name || m.username,
                              })),
                            )
                          }
                        >
                          Invite All ({selectableTeamMembers.length})
                        </button>
                      )}
                    {selectedInvitees.length > 0 && (
                      <span className="meet-selected-count">
                        {selectedInvitees.length} selected
                      </span>
                    )}
                  </div>
                </div>

                {selectedInvitees.length > 0 && (
                  <div className="meet-selected-chips" aria-label="Selected participants">
                    {selectedInvitees.map((person) => (
                      <span key={person.userId} className="meet-person-chip">
                        <span>{person.displayName}</span>
                        <button
                          type="button"
                          className="meet-chip-remove"
                          aria-label={`Remove ${person.displayName}`}
                          onClick={() => handleRemoveLobbyPerson(person.userId)}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="meet-search-input-wrap">
                  <Search size={14} aria-hidden="true" className="meet-search-icon" />
                  <input
                    id="meet-people-search"
                    type="text"
                    placeholder="Search team members by name or username…"
                    aria-label="Search people to invite"
                    value={peopleSearch}
                    onChange={(e) => setPeopleSearch(e.target.value)}
                  />
                </div>

                {selectableTeamMembers.length > 0 && (
                  <div
                    className="meet-people-list"
                    role="listbox"
                    aria-label="Available team members"
                  >
                    {filteredLobbyMembers.length === 0 ? (
                      <div className="meet-people-empty">
                        {peopleSearch.trim()
                          ? "No matching team members found."
                          : "All available team members are selected."}
                      </div>
                    ) : (
                      filteredLobbyMembers.map((member) => (
                        <button
                          key={member.id}
                          type="button"
                          className="meet-people-option"
                          onClick={() => handleAddLobbyPerson(member)}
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
                          <span className="meet-people-add">Add</span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || newRoomName.trim().length < 2}
            >
              <Monitor size={16} />
              <span>{busy ? "Starting…" : "Start Meeting"}</span>
            </button>
          </form>

          <form className="card meet-card" onSubmit={handleJoinSubmit}>
            <div className="meet-card-top">
              <div className="meet-card-head">
                <div className="meet-card-icon">
                  <Link2 size={18} />
                </div>
                <div>
                  <h2>Join a meeting</h2>
                  <p>
                    Enter an invitation link or meeting code to join with audio and screen viewing.
                  </p>
                </div>
              </div>
              <div className="field">
                <label htmlFor="meet-join-input">Invitation link or room code</label>
                <input
                  id="meet-join-input"
                  type="text"
                  placeholder="Paste invitation link or room code (e.g. meet-a1b2c3d4)"
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value)}
                  required
                />
              </div>
            </div>
            <button type="submit" className="btn btn-ghost" disabled={busy || !joinInput.trim()}>
              <Users size={16} />
              <span>{busy ? "Joining…" : "Join Meeting"}</span>
            </button>
          </form>
        </div>

        <GoogleMeetPanel
          isAdmin={isAdmin}
          currentUserId={currentUserId}
          selectableTeamMembers={selectableTeamMembers}
        />
      </div>
    );
  }

  const ended = room.status === "ended";
  const statusInfo = connectionBadge(connectionState, room.hostConnected, ended, role);
  const activePresenterName = room.sharingUserName || (isSharing ? "You" : room.hostName);
  const anyoneSharing = isSharing || room.isSharing || Boolean(screenStream);

  const micLabel = micEnabled
    ? "Microphone On"
    : micPermission === "denied"
      ? "Microphone Blocked"
      : "Microphone Muted";

  return (
    <div className="meet-page meet-active-page">
      <div className="meet-topbar card">
        <div className="meet-room-meta">
          <div className="meet-title-row">
            <h1>{room.roomName}</h1>
            <span className={`meet-status-badge ${statusInfo.cls}`}>
              <span className="meet-status-dot" aria-hidden="true" />
              <span>{statusInfo.label}</span>
            </span>
          </div>
          <div className="meet-submeta">
            <span>Host: {room.hostName}</span>
            <span aria-hidden="true">·</span>
            <span>{role === "host" ? "You are the host" : "Participant"}</span>
            <span aria-hidden="true">·</span>
            <span className="meet-count" aria-label="Participant count">
              <Users size={13} aria-hidden="true" />
              <span>
                {room.participantCount} / {room.maxParticipants} participants
              </span>
            </span>
            <span aria-hidden="true">·</span>
            <span className="meet-mic-pill" aria-label="Your microphone status">
              {micEnabled ? (
                <Mic size={13} aria-hidden="true" />
              ) : (
                <MicOff size={13} aria-hidden="true" />
              )}
              <span>{micLabel}</span>
            </span>
          </div>
        </div>

        <div className="meet-invite-box">
          <label htmlFor="meet-invite-url" className="sr-only">
            Meeting invitation link
          </label>
          <input
            id="meet-invite-url"
            type="text"
            readOnly
            value={inviteUrl}
            aria-label="Meeting invitation link"
            onClick={(e) => e.currentTarget.select()}
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void handleCopyInvite()}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            <span>{copied ? "Copied" : "Copy link"}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          role="alert"
          className={`meet-banner ${notice.tone === "error" ? "is-error" : notice.tone === "warn" ? "is-warn" : "is-info"}`}
        >
          <AlertTriangle size={16} aria-hidden="true" />
          <span className="meet-banner-text">{notice.message}</span>
          {notice.recoverableAction === "open-new-tab" && !ended && (
            <>
              <a
                href={standaloneRoomUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary btn-sm"
              >
                <ExternalLink size={13} aria-hidden="true" />
                <span>Open in New Tab</span>
              </a>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void startSharing()}
              >
                Retry sharing
              </button>
            </>
          )}
          {notice.recoverableAction === "retry-share" && !ended && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void startSharing()}
            >
              Retry sharing
            </button>
          )}
          {notice.recoverableAction === "open-new-tab-mic" && !ended && (
            <>
              <a
                href={standaloneRoomUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary btn-sm"
              >
                <ExternalLink size={13} aria-hidden="true" />
                <span>Open in New Tab</span>
              </a>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void toggleMicrophone()}
              >
                Retry mic
              </button>
            </>
          )}
          {notice.recoverableAction === "retry-mic" && !ended && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void toggleMicrophone()}
            >
              Retry mic
            </button>
          )}
          {notice.recoverableAction === "reconnect" && !ended && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void reconnect()}>
              <RefreshCw size={13} />
              <span>Reconnect</span>
            </button>
          )}
          {ended && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void handleLeave()}
            >
              Back to Meet Space
            </button>
          )}
        </div>
      )}

      {(screenSharePolicyBlocked || micPolicyBlocked) &&
        !ended &&
        notice?.recoverableAction !== "open-new-tab" &&
        notice?.recoverableAction !== "open-new-tab-mic" && (
          <div className="meet-banner is-warn" role="status">
            <AlertTriangle size={16} aria-hidden="true" />
            <span className="meet-banner-text">
              {micPolicyBlocked && screenSharePolicyBlocked
                ? "Microphone and screen sharing are blocked inside this embedded preview window. Open this meeting in a standalone tab to use your mic and share your screen."
                : micPolicyBlocked
                  ? "Microphone access is blocked inside this embedded preview window. Open this meeting in a standalone tab to use your microphone."
                  : "Screen sharing is blocked inside this embedded preview window. Open this meeting in a standalone tab to share your screen."}
            </span>
            <a
              href={standaloneRoomUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-primary btn-sm"
            >
              <ExternalLink size={13} aria-hidden="true" />
              <span>Open in New Tab</span>
            </a>
          </div>
        )}

      {audioBlocked && remoteAudioStreams.length > 0 && !ended && (
        <div className="meet-banner is-warn" role="status">
          <Volume2 size={16} aria-hidden="true" />
          <span className="meet-banner-text">
            Meeting audio is active. Click Enable Audio if your browser paused sound autoplay.
          </span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void handleEnableAudio()}
          >
            Enable Audio
          </button>
        </div>
      )}

      <div className="meet-workspace-grid">
        <div ref={stageRef} className={`meet-stage ${stageFullscreen ? "is-fullscreen" : ""}`}>
          <div className="meet-stage-head">
            <span className="meet-stage-label">
              {anyoneSharing
                ? `${activePresenterName} is sharing screen`
                : "Shared Screen Viewport"}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void handleToggleFullscreen()}
              aria-label={stageFullscreen ? "Exit fullscreen" : "Fullscreen screen view"}
            >
              {stageFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              <span>{stageFullscreen ? "Exit Fullscreen" : "Fullscreen"}</span>
            </button>
          </div>

          <div className="meet-video-frame">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`meet-video ${showVideoStage ? "visible" : "hidden"}`}
            />
            {!showVideoStage && (
              <div className="meet-stage-placeholder">
                <MonitorOff size={36} aria-hidden="true" />
                {ended ? (
                  <>
                    <strong>This meeting has ended</strong>
                    <span>Return to the Meet Space lobby to start or join another meeting.</span>
                  </>
                ) : !room.hostConnected && role === "participant" ? (
                  <>
                    <strong>Host disconnected</strong>
                    <span>Waiting for {room.hostName} to reconnect…</span>
                  </>
                ) : (
                  <>
                    <strong>No screen is being shared yet</strong>
                    <span>
                      Click Start Screen Share below to share your screen, window, or tab.
                    </span>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        <aside className="card meet-roster-panel" aria-label="Participants and invitations">
          <div className="meet-roster-head">
            <h2>People</h2>
            {role === "host" && !ended && selectableTeamMembers.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowInCallInvitePicker((prev) => !prev)}
              >
                <UserPlus size={14} />
                <span>Add People</span>
              </button>
            )}
          </div>

          {showInCallInvitePicker && role === "host" && !ended && (
            <div className="meet-incall-invite">
              <div className="meet-search-input-wrap">
                <Search size={14} aria-hidden="true" className="meet-search-icon" />
                <input
                  type="text"
                  placeholder="Invite teammate…"
                  aria-label="Search teammate to add to meeting"
                  value={inCallSearch}
                  onChange={(e) => setInCallSearch(e.target.value)}
                />
              </div>
              <div className="meet-people-list">
                {filteredInCallMembers.length === 0 ? (
                  <div className="meet-people-empty">No other teammates available to invite.</div>
                ) : (
                  filteredInCallMembers.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className="meet-people-option"
                      onClick={() => {
                        void inviteMorePeople([
                          { userId: m.id, username: m.username, displayName: m.name || m.username },
                        ]);
                        setInCallSearch("");
                      }}
                    >
                      <span className="meet-people-avatar">
                        {(m.name || m.username).slice(0, 1).toUpperCase()}
                      </span>
                      <span className="meet-people-meta">
                        <span className="meet-people-name">{m.name || m.username}</span>
                        <span className="meet-people-handle">@{m.username}</span>
                      </span>
                      <span className="meet-people-add">Invite</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          <div className="meet-roster-section">
            <div className="meet-roster-label">In Meeting ({room.participantCount + 1})</div>
            <ul className="meet-roster-list">
              <li className="meet-roster-item">
                <div className="meet-roster-person">
                  <span className="meet-roster-name">{room.hostName}</span>
                  <span className="meet-roster-tag">Host</span>
                </div>
                <span className="meet-roster-mic" title={room.micEnabled ? "Mic on" : "Mic muted"}>
                  {room.micEnabled ? <Mic size={13} /> : <MicOff size={13} />}
                </span>
              </li>
              {room.participants.map((p) => (
                <li key={p.userId} className="meet-roster-item">
                  <div className="meet-roster-person">
                    <span className="meet-roster-name">{p.displayName}</span>
                    {p.isSharing && <span className="meet-roster-tag">Sharing</span>}
                  </div>
                  <span className="meet-roster-mic" title={p.micEnabled ? "Mic on" : "Mic muted"}>
                    {p.micEnabled ? <Mic size={13} /> : <MicOff size={13} />}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {room.invites.length > 0 && (
            <div className="meet-roster-section">
              <div className="meet-roster-label">Invitations ({room.invites.length})</div>
              <ul className="meet-roster-list">
                {room.invites.map((inv) => {
                  const badge = inviteStatusBadge(inv.status);
                  return (
                    <li key={inv.userId} className="meet-roster-item">
                      <span className="meet-roster-name">{inv.displayName}</span>
                      <span className={`meet-status-badge ${badge.cls}`}>{badge.label}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </aside>
      </div>

      {/* Render dedicated audio stream per remote speaker so 2+ participants can speak simultaneously */}
      {remoteAudioStreams.map((speaker) => (
        <RemoteAudioPlayer
          key={speaker.userId}
          speaker={speaker}
          onAutoplayBlocked={() => setAudioBlocked(true)}
          onPlaybackActive={() => setAudioBlocked(false)}
        />
      ))}

      <div className="meet-controls card">
        <div className="meet-controls-group">
          {!isSharing ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={shareBusy || ended}
              onClick={() => void startSharing()}
            >
              <Monitor size={16} />
              <span>Start Screen Share</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={shareBusy || ended}
              onClick={() => void stopSharing()}
            >
              <MonitorOff size={16} />
              <span>Stop Screen Share</span>
            </button>
          )}

          <button
            type="button"
            className={`btn ${micEnabled ? "btn-primary" : "btn-ghost"}`}
            disabled={micBusy || ended}
            aria-pressed={micEnabled}
            onClick={() => void toggleMicrophone()}
          >
            {micEnabled ? <Mic size={16} /> : <MicOff size={16} />}
            <span>{micEnabled ? "Mute Mic" : "Unmute Mic"}</span>
          </button>

          {micEnabled && !ended && (
            <div
              className="meet-mic-meter"
              role="meter"
              aria-label="Microphone input level"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={micLevel}
              title={`Microphone active (${micLevel}% input)`}
            >
              <span
                className="meet-mic-meter-fill"
                style={{ width: `${Math.max(8, micLevel)}%` }}
              />
            </div>
          )}

          {audioDevices.length > 0 && (
            <label className="meet-mic-select-wrap">
              <span className="sr-only">Microphone device</span>
              <select
                aria-label="Microphone device"
                className="meet-mic-select"
                value={selectedMicDeviceId}
                disabled={micBusy || ended}
                onChange={(e) => void selectMicDevice(e.target.value)}
              >
                {audioDevices.map((dev) => (
                  <option key={dev.deviceId} value={dev.deviceId}>
                    {dev.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          {(connectionState === "disconnected" || connectionState === "failed") && !ended && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => void reconnect()}
            >
              <RefreshCw size={16} />
              <span>Reconnect</span>
            </button>
          )}
        </div>

        <div className="meet-controls-group">
          {role === "host" ? (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() => void handleEnd()}
            >
              <PhoneOff size={16} />
              <span>End Meeting</span>
            </button>
          ) : (
            <button type="button" className="btn btn-danger" onClick={() => void handleLeave()}>
              <LogOut size={16} />
              <span>Leave Meeting</span>
            </button>
          )}
        </div>
      </div>

      <GoogleMeetPanel
        isAdmin={isAdmin}
        currentUserId={currentUserId}
        selectableTeamMembers={selectableTeamMembers}
        compact
      />
    </div>
  );
}
