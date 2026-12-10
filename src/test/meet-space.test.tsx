import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MeetCallMonitor from "@/components/meet-space/MeetCallMonitor";
import MeetSpacePage from "@/components/meet-space/MeetSpacePage";
import {
  MAX_MEET_PARTICIPANTS,
  type MeetInviteeInput,
  type MeetJoinResult,
  type MeetRoomSnapshot,
} from "@/lib/meet-rules";
import type { Me, TeamMember } from "@/lib/types";

const routerMocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  pathname: "/dashboard",
  search: {},
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => routerMocks.navigate,
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: routerMocks.pathname, search: routerMocks.search } }),
}));

const meetFnMocks = vi.hoisted(() => ({
  createMeetRoom: vi.fn(),
  inviteToMeetRoom: vi.fn(),
  getIncomingMeetCalls: vi.fn(),
  respondToMeetInvite: vi.fn(),
  joinMeetRoom: vi.fn(),
  pollMeetRoom: vi.fn(),
  syncMeetRoom: vi.fn(),
  sendMeetPeerSignal: vi.fn(),
  updateMeetHostMedia: vi.fn(),
  updateMeetMedia: vi.fn(),
  leaveMeetRoom: vi.fn(),
  endMeetRoom: vi.fn(),
  publishMeetSfuOffer: vi.fn(),
  subscribeMeetSfuOffer: vi.fn(),
  stopMeetHostPublish: vi.fn(),
  getGoogleMeetState: vi.fn(),
  saveGoogleMeetConfig: vi.fn(),
  startGoogleMeetCall: vi.fn(),
  respondToGoogleMeetCall: vi.fn(),
  updateGoogleMeetStatus: vi.fn(),
  endGoogleMeetCall: vi.fn(),
}));

vi.mock("@/lib/meet.functions", () => ({
  createMeetRoom: meetFnMocks.createMeetRoom,
  inviteToMeetRoom: meetFnMocks.inviteToMeetRoom,
  getIncomingMeetCalls: meetFnMocks.getIncomingMeetCalls,
  respondToMeetInvite: meetFnMocks.respondToMeetInvite,
  joinMeetRoom: meetFnMocks.joinMeetRoom,
  pollMeetRoom: meetFnMocks.pollMeetRoom,
  syncMeetRoom: meetFnMocks.syncMeetRoom,
  sendMeetPeerSignal: meetFnMocks.sendMeetPeerSignal,
  updateMeetHostMedia: meetFnMocks.updateMeetHostMedia,
  updateMeetMedia: meetFnMocks.updateMeetMedia,
  leaveMeetRoom: meetFnMocks.leaveMeetRoom,
  endMeetRoom: meetFnMocks.endMeetRoom,
  publishMeetSfuOffer: meetFnMocks.publishMeetSfuOffer,
  subscribeMeetSfuOffer: meetFnMocks.subscribeMeetSfuOffer,
  stopMeetHostPublish: meetFnMocks.stopMeetHostPublish,
  getGoogleMeetState: meetFnMocks.getGoogleMeetState,
  saveGoogleMeetConfig: meetFnMocks.saveGoogleMeetConfig,
  startGoogleMeetCall: meetFnMocks.startGoogleMeetCall,
  respondToGoogleMeetCall: meetFnMocks.respondToGoogleMeetCall,
  updateGoogleMeetStatus: meetFnMocks.updateGoogleMeetStatus,
  endGoogleMeetCall: meetFnMocks.endGoogleMeetCall,
}));

const sampleTeam: TeamMember[] = [
  {
    id: "host-1",
    userCode: "U001",
    name: "Alice Host",
    username: "alice",
    role: "admin",
    isActive: true,
    projectIds: [],
  },
  {
    id: "u-2",
    userCode: "U002",
    name: "Bob Reviewer",
    username: "bob",
    role: "qc",
    isActive: true,
    projectIds: [],
  },
  {
    id: "u-3",
    userCode: "U003",
    name: "Carol Analyst",
    username: "carol",
    role: "user",
    isActive: true,
    projectIds: [],
  },
];

function makeSnapshot(overrides: Partial<MeetRoomSnapshot> = {}): MeetRoomSnapshot {
  return {
    roomId: "meet-1234abcd",
    roomName: "Product Sync",
    hostUserId: "host-1",
    hostName: "Alice Host",
    status: "active",
    endedReason: null,
    createdAt: "2026-11-27T08:00:00.000Z",
    isSharing: false,
    sharingUserId: null,
    sharingUserName: null,
    micEnabled: false,
    hostConnected: true,
    participantCount: 0,
    maxParticipants: MAX_MEET_PARTICIPANTS,
    participants: [],
    invites: [],
    sfuMode: "webrtc-mesh",
    ...overrides,
  };
}

class FakeMediaStream {
  private tracks: MediaStreamTrack[];
  constructor(tracks: MediaStreamTrack[] = []) {
    this.tracks = [...tracks];
  }
  getTracks() {
    return [...this.tracks];
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === "video");
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === "audio");
  }
  addTrack(track: MediaStreamTrack) {
    this.tracks.push(track);
  }
  removeTrack(track: MediaStreamTrack) {
    this.tracks = this.tracks.filter((t) => t !== track);
  }
}

function makeFakeTrack(kind: "video" | "audio", deviceId = "mic-1"): MediaStreamTrack {
  return {
    kind,
    id: `${kind}-track-${Math.random().toString(36).slice(2, 7)}`,
    enabled: true,
    readyState: "live",
    onended: null,
    onmute: null,
    stop: vi.fn(),
    getSettings: () => ({ deviceId }),
  } as unknown as MediaStreamTrack;
}

function installBrowserWebRtcMocks() {
  class FakePeerConnection {
    iceGatheringState: RTCIceGatheringState = "complete";
    connectionState: RTCPeerConnectionState = "connected";
    signalingState: RTCSignalingState = "stable";
    localDescription: RTCSessionDescriptionInit | null = null;
    remoteDescription: RTCSessionDescriptionInit | null = null;
    ontrack: ((ev: RTCTrackEvent) => void) | null = null;
    onicecandidate: ((ev: RTCPeerConnectionIceEvent) => void) | null = null;
    onnegotiationneeded: (() => void) | null = null;
    onconnectionstatechange: (() => void) | null = null;
    private listeners = new Map<string, Set<() => void>>();

    addEventListener(type: string, cb: () => void) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)!.add(cb);
    }
    removeEventListener(type: string, cb: () => void) {
      this.listeners.get(type)?.delete(cb);
    }
    addTrack(track: MediaStreamTrack) {
      return {
        track,
        replaceTrack: vi.fn(async () => undefined),
      };
    }
    removeTrack() {
      return;
    }
    addTransceiver() {
      return {
        sender: {
          track: null,
          replaceTrack: vi.fn(async () => undefined),
        },
      };
    }
    async createOffer(): Promise<RTCSessionDescriptionInit> {
      return { type: "offer", sdp: "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n" };
    }
    async createAnswer(): Promise<RTCSessionDescriptionInit> {
      return { type: "answer", sdp: "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n" };
    }
    async setLocalDescription(desc: RTCSessionDescriptionInit) {
      this.localDescription = desc;
    }
    async setRemoteDescription(desc: RTCSessionDescriptionInit) {
      this.remoteDescription = desc;
    }
    async addIceCandidate() {
      return;
    }
    restartIce() {
      return;
    }
    close() {
      this.connectionState = "closed";
    }
  }

  Object.defineProperty(globalThis, "MediaStream", {
    configurable: true,
    value: FakeMediaStream,
  });
  Object.defineProperty(globalThis, "RTCPeerConnection", {
    configurable: true,
    value: FakePeerConnection,
  });
  Object.defineProperty(window, "isSecureContext", {
    configurable: true,
    value: true,
  });
}

describe("Meet Space UI, audio/screen controls, pre-meeting Add People & incoming calls", () => {
  beforeEach(() => {
    installBrowserWebRtcMocks();
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      value: vi.fn(async () => undefined),
    });
    routerMocks.navigate.mockReset();
    routerMocks.pathname = "/dashboard";
    routerMocks.search = {};

    meetFnMocks.getIncomingMeetCalls.mockResolvedValue([]);
    meetFnMocks.respondToMeetInvite.mockResolvedValue(makeSnapshot());
    meetFnMocks.pollMeetRoom.mockResolvedValue(makeSnapshot());
    meetFnMocks.syncMeetRoom.mockResolvedValue({ room: makeSnapshot(), signals: [] });
    meetFnMocks.sendMeetPeerSignal.mockResolvedValue({ ok: true });
    meetFnMocks.updateMeetMedia.mockImplementation(
      async ({ data }: { data: { isSharing?: boolean; micEnabled?: boolean } }) =>
        makeSnapshot({
          isSharing: data.isSharing ?? false,
          sharingUserId: data.isSharing ? "host-1" : null,
          sharingUserName: data.isSharing ? "Alice Host" : null,
          micEnabled: data.micEnabled ?? false,
        }),
    );
    meetFnMocks.leaveMeetRoom.mockResolvedValue({ ok: true });
    meetFnMocks.endMeetRoom.mockResolvedValue(
      makeSnapshot({ status: "ended", endedReason: "host-ended" }),
    );
    meetFnMocks.getGoogleMeetState.mockResolvedValue({
      configured: false,
      meetUrl: null,
      title: "Team Google Meet",
      status: "upcoming",
      callId: null,
      callerUserId: null,
      callerName: null,
      callerUsername: null,
      targetMode: "all",
      recipients: [],
      myCallState: null,
      isTargeted: false,
      embedSupported: false,
      updatedAt: "2026-11-29T08:00:00.000Z",
      startedAt: null,
      endedAt: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("allows host to Add People before starting, requests mic on start, switches mic device, shares screen with mic uninterrupted, and ends meeting", async () => {
    let currentSnap = makeSnapshot({ roomName: "Weekly QA Sync" });
    meetFnMocks.createMeetRoom.mockImplementation(
      async ({ data }: { data: { roomName: string; invitees?: MeetInviteeInput[] } }) => {
        currentSnap = makeSnapshot({
          roomName: data.roomName,
          invites: (data.invitees ?? []).map((inv) => ({
            ...inv,
            status: "ringing",
            invitedAt: "2026-11-27T08:00:00.000Z",
            respondedAt: null,
          })),
        });
        meetFnMocks.syncMeetRoom.mockResolvedValue({ room: currentSnap, signals: [] });
        meetFnMocks.updateMeetMedia.mockImplementation(
          async ({ data: media }: { data: { isSharing?: boolean; micEnabled?: boolean } }) => {
            currentSnap = {
              ...currentSnap,
              isSharing: media.isSharing ?? currentSnap.isSharing,
              sharingUserId:
                media.isSharing === undefined
                  ? currentSnap.sharingUserId
                  : media.isSharing
                    ? "host-1"
                    : null,
              sharingUserName:
                media.isSharing === undefined
                  ? currentSnap.sharingUserName
                  : media.isSharing
                    ? "Alice Host"
                    : null,
              micEnabled: media.micEnabled ?? currentSnap.micEnabled,
            };
            meetFnMocks.syncMeetRoom.mockResolvedValue({ room: currentSnap, signals: [] });
            return currentSnap;
          },
        );
        return {
          room: currentSnap,
          role: "host",
          sfuMode: "webrtc-mesh",
          iceServers: [],
        } satisfies MeetJoinResult;
      },
    );

    const screenTrack = makeFakeTrack("video");
    const getDisplayMedia = vi.fn(async () => new FakeMediaStream([screenTrack]));
    const micTrack1 = makeFakeTrack("audio", "mic-1");
    const micTrack2 = makeFakeTrack("audio", "mic-2");
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(new FakeMediaStream([micTrack1]))
      .mockResolvedValueOnce(new FakeMediaStream([micTrack2]));
    const enumerateDevices = vi.fn(async () => [
      { kind: "audioinput", deviceId: "mic-1", label: "Built-in Mic" },
      { kind: "audioinput", deviceId: "mic-2", label: "USB Headset Mic" },
    ]);

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia, getUserMedia, enumerateDevices },
    });

    render(<MeetSpacePage currentUserId="host-1" teamMembers={sampleTeam} />);

    // Search & select people BEFORE starting the meeting
    fireEvent.change(screen.getByLabelText("Search people to invite"), {
      target: { value: "Bob" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Bob Reviewer/i }));
    fireEvent.click(screen.getByRole("button", { name: /Carol Analyst/i }));

    // Can remove a selected person before starting
    fireEvent.click(screen.getByRole("button", { name: "Remove Carol Analyst" }));

    fireEvent.change(screen.getByLabelText("Meeting room name"), {
      target: { value: "Weekly QA Sync" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Start Meeting/i }));

    expect(await screen.findByRole("heading", { name: "Weekly QA Sync" })).toBeInTheDocument();
    expect(meetFnMocks.createMeetRoom).toHaveBeenCalledWith({
      data: {
        roomName: "Weekly QA Sync",
        invitees: [{ userId: "u-2", username: "bob", displayName: "Bob Reviewer" }],
      },
    });

    // Live invite status displayed in roster
    expect(screen.getByText("Ringing…")).toBeInTheDocument();

    // Mic was requested on start with video: false (strictly no camera)
    await waitFor(() => {
      expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ video: false }));
    });
    expect(await screen.findByRole("button", { name: /Mute Mic/i })).toBeInTheDocument();

    // Select another microphone device cleanly
    const micSelect = await screen.findByLabelText("Microphone device");
    fireEvent.change(micSelect, { target: { value: "mic-2" } });
    await waitFor(() => {
      expect(getUserMedia).toHaveBeenCalledTimes(2);
    });

    // Screen sharing permission denied & recovery
    const deniedErr = new Error("Permission denied");
    deniedErr.name = "NotAllowedError";
    getDisplayMedia.mockRejectedValueOnce(deniedErr);
    fireEvent.click(screen.getByRole("button", { name: /Start Screen Share/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /screen-sharing permission was denied/i,
    );

    getDisplayMedia.mockResolvedValueOnce(new FakeMediaStream([screenTrack]));
    fireEvent.click(screen.getByRole("button", { name: /Retry sharing/i }));
    expect(await screen.findByRole("button", { name: /Stop Screen Share/i })).toBeInTheDocument();

    // Microphone remains active/unmuted while screen sharing is running!
    expect(screen.getByRole("button", { name: /Mute Mic/i })).toBeInTheDocument();

    // Browser native "Stop sharing" action triggers clean stop
    await act(async () => {
      screenTrack.onended?.(new Event("ended"));
    });
    expect(await screen.findByRole("button", { name: /Start Screen Share/i })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/stopped from your browser/i);

    // No camera button exists
    expect(screen.queryByRole("button", { name: /camera|webcam/i })).toBeNull();

    // End meeting cleans up and returns to lobby
    fireEvent.click(screen.getByRole("button", { name: /End Meeting/i }));
    expect(await screen.findByRole("button", { name: /Start Meeting/i })).toBeInTheDocument();
    expect(meetFnMocks.endMeetRoom).toHaveBeenCalledWith({ data: { roomId: "meet-1234abcd" } });
  });

  it("requests microphone permission when participant joins, handles denial cleanly, and supports Mute/Unmute + Screen Share", async () => {
    const deniedErr = new Error("Permission denied");
    deniedErr.name = "NotAllowedError";
    const micTrack = makeFakeTrack("audio", "mic-1");
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(deniedErr)
      .mockResolvedValueOnce(new FakeMediaStream([micTrack]));
    const getDisplayMedia = vi.fn(async () => new FakeMediaStream([makeFakeTrack("video")]));

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia, getDisplayMedia },
    });

    const viewerJoin: MeetJoinResult = {
      room: makeSnapshot({
        participantCount: 2,
        participants: [
          {
            userId: "u-2",
            displayName: "Bob Reviewer",
            joinedAt: "2026-11-27T08:00:00.000Z",
            micEnabled: true,
            isSharing: false,
          },
          {
            userId: "u-3",
            displayName: "Carol Analyst",
            joinedAt: "2026-11-27T08:01:00.000Z",
            micEnabled: true,
            isSharing: false,
          },
        ],
      }),
      role: "participant",
      sfuMode: "webrtc-mesh",
      iceServers: [],
    };
    meetFnMocks.joinMeetRoom.mockResolvedValueOnce(viewerJoin);
    meetFnMocks.syncMeetRoom.mockResolvedValue({ room: viewerJoin.room, signals: [] });

    render(<MeetSpacePage currentUserId="u-2" teamMembers={sampleTeam} />);

    fireEvent.change(screen.getByLabelText(/Invitation link or room code/i), {
      target: { value: "https://matchqa.app/meet?room=meet-1234abcd" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Join Meeting/i }));

    // Still joins meeting & surfaces recoverable mic denial error
    expect(await screen.findByRole("alert")).toHaveTextContent(/microphone permission was denied/i);
    expect(screen.getByLabelText("Participant count")).toHaveTextContent("2 / 20 participants");

    // Participant retries mic & succeeds, then can mute/unmute
    fireEvent.click(screen.getByRole("button", { name: /Retry mic/i }));
    expect(await screen.findByRole("button", { name: /Mute Mic/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Mute Mic/i }));
    expect(await screen.findByRole("button", { name: /Unmute Mic/i })).toBeInTheDocument();

    // Participant can share screen and leave meeting
    expect(screen.getByRole("button", { name: /Start Screen Share/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Leave Meeting/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /End Meeting/i })).toBeNull();
  });

  it("displays Teams-style incoming meeting call notifications and handles Accept & Decline independently", async () => {
    const me: Me = {
      id: "u-2",
      username: "bob",
      name: "Bob Reviewer",
      role: "qc",
      isActive: true,
    };

    meetFnMocks.getIncomingMeetCalls.mockResolvedValue([
      {
        roomId: "meet-call-1",
        roomName: "Urgent Catalog Sync",
        hostUserId: "host-1",
        hostName: "Alice Host",
        invitedAt: "2026-11-27T08:05:00.000Z",
        status: "ringing",
      },
      {
        roomId: "meet-call-2",
        roomName: "Design Huddle",
        hostUserId: "host-1",
        hostName: "Alice Host",
        invitedAt: "2026-11-27T08:06:00.000Z",
        status: "ringing",
      },
    ]);

    render(<MeetCallMonitor me={me} />);

    expect(await screen.findByText("Urgent Catalog Sync")).toBeInTheDocument();
    expect(screen.getByText("Design Huddle")).toBeInTheDocument();

    const declineButtons = screen.getAllByRole("button", { name: /Decline/i });
    fireEvent.click(declineButtons[1]!);
    await waitFor(() => {
      expect(meetFnMocks.respondToMeetInvite).toHaveBeenCalledWith({
        data: { roomId: "meet-call-2", response: "declined" },
      });
    });
    expect(screen.queryByText("Design Huddle")).toBeNull();

    const acceptButton = screen.getByRole("button", { name: /Accept/i });
    fireEvent.click(acceptButton);
    await waitFor(() => {
      expect(meetFnMocks.respondToMeetInvite).toHaveBeenCalledWith({
        data: { roomId: "meet-call-1", response: "accepted" },
      });
      expect(routerMocks.navigate).toHaveBeenCalledWith({
        to: "/meet",
        search: { room: "meet-call-1" },
      });
    });
  });

  it("falls back cleanly on OverconstrainedError keeping video: false, opens sendrecv audio transceiver, and preserves stable remote audio streams across sync polls", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const overErr = new Error("Constraints cannot be satisfied");
    overErr.name = "OverconstrainedError";
    const micTrack = makeFakeTrack("audio", "mic-default");
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(overErr)
      .mockRejectedValueOnce(overErr)
      .mockResolvedValueOnce(new FakeMediaStream([micTrack]));

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia, getDisplayMedia: vi.fn() },
    });

    const createdPeerTransceivers: Array<{ kind: string; direction?: string }> = [];
    const createdPeerInstances: Array<{
      ontrack: ((ev: RTCTrackEvent) => void) | null;
      addTransceiver: (kind: string, init?: { direction?: string }) => unknown;
    }> = [];
    const BasePeer = globalThis.RTCPeerConnection as unknown as {
      new (cfg?: RTCConfiguration): {
        ontrack: ((ev: RTCTrackEvent) => void) | null;
        addTransceiver(
          kind: string,
          init?: { direction?: string },
        ): { sender: { track: MediaStreamTrack | null; replaceTrack: () => Promise<void> } };
      };
    };
    class SpyPeerConnection extends BasePeer {
      constructor(cfg?: RTCConfiguration) {
        super(cfg);
        createdPeerInstances.push(this);
      }
      override addTransceiver(kind: string, init?: { direction?: string }) {
        createdPeerTransceivers.push({
          kind,
          ...(init?.direction ? { direction: init.direction } : {}),
        });
        return super.addTransceiver(kind, init);
      }
    }
    Object.defineProperty(globalThis, "RTCPeerConnection", {
      configurable: true,
      value: SpyPeerConnection,
    });

    const roomSnap = makeSnapshot({
      participantCount: 1,
      participants: [
        {
          userId: "u-2",
          displayName: "Bob Reviewer",
          joinedAt: "2026-11-27T08:00:00.000Z",
          micEnabled: true,
          isSharing: false,
        },
      ],
    });
    meetFnMocks.joinMeetRoom.mockResolvedValueOnce({
      room: roomSnap,
      role: "participant",
      sfuMode: "webrtc-mesh",
      iceServers: [],
    } satisfies MeetJoinResult);
    meetFnMocks.syncMeetRoom.mockResolvedValue({ room: roomSnap, signals: [] });

    render(<MeetSpacePage currentUserId="u-2" teamMembers={sampleTeam} />);

    fireEvent.change(screen.getByLabelText(/Invitation link or room code/i), {
      target: { value: "meet-1234abcd" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Join Meeting/i }));

    expect(await screen.findByRole("button", { name: /Mute Mic/i })).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledTimes(3);
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: true, video: false });
    expect(screen.getByRole("meter", { name: "Microphone input level" })).toBeInTheDocument();

    // Audio transceiver must be sendrecv (never recvonly)
    const audioTransceiver = createdPeerTransceivers.find((t) => t.kind === "audio");
    expect(audioTransceiver).toEqual({ kind: "audio", direction: "sendrecv" });

    // Simulate incoming remote host audio track
    const playSpy = vi.fn(async () => undefined);
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      value: playSpy,
    });

    const remoteTrack = makeFakeTrack("audio", "host-mic");
    await act(async () => {
      createdPeerInstances[0]?.ontrack?.({
        track: remoteTrack,
      } as unknown as RTCTrackEvent);
    });

    await waitFor(() => {
      expect(document.querySelector('audio[data-remote-audio-user="host-1"]')).not.toBeNull();
    });
    const initialPlayCalls = playSpy.mock.calls.length;

    // Advance across multiple 1.2s sync polls -> audio stream must remain stable with zero restart churn
    await act(async () => {
      vi.advanceTimersByTime(3700);
      await Promise.resolve();
    });
    expect(playSpy.mock.calls.length).toBe(initialPlayCalls);
    vi.useRealTimers();
  });

  it("negotiates bidirectional mic audio and mutual screen sharing (start, stop, restart, handoff) between two active participants", async () => {
    vi.useFakeTimers();

    // Spec-faithful PeerConnection mock that preserves W3C transceiver mid-matching:
    // Locally pre-created transceivers (mid === null) are NOT matched by remote offers.
    interface SimMLine {
      mid: string;
      kind: "audio" | "video";
      direction: RTCRtpTransceiverDirection;
      hasTrack: boolean;
      trackId: string | null;
    }
    interface SimTransceiver {
      mid: string | null;
      kind: "audio" | "video";
      direction: RTCRtpTransceiverDirection;
      remoteDirection?: RTCRtpTransceiverDirection | undefined;
      currentDirection: RTCRtpTransceiverDirection | null;
      sender: {
        track: MediaStreamTrack | null;
        replaceTrack: (t: MediaStreamTrack | null) => Promise<void>;
      };
      receiver: {
        track: MediaStreamTrack;
      };
    }

    const peerConnections: SpecPeerConnection[] = [];
    class SpecPeerConnection {
      iceGatheringState: RTCIceGatheringState = "complete";
      connectionState: RTCPeerConnectionState = "connected";
      signalingState: RTCSignalingState = "stable";
      localDescription: RTCSessionDescriptionInit | null = null;
      remoteDescription: RTCSessionDescriptionInit | null = null;
      ontrack: ((ev: RTCTrackEvent) => void) | null = null;
      onicecandidate: ((ev: RTCPeerConnectionIceEvent) => void) | null = null;
      onnegotiationneeded: (() => void) | null = null;
      onconnectionstatechange: (() => void) | null = null;
      private transceivers: SimTransceiver[] = [];
      private nextMid = 0;

      constructor() {
        peerConnections.push(this);
      }

      getTransceivers() {
        return [...this.transceivers];
      }
      getReceivers() {
        return this.transceivers.filter((t) => t.mid !== null).map((t) => t.receiver);
      }
      addTransceiver(kind: "audio" | "video", init?: { direction?: RTCRtpTransceiverDirection }) {
        const recvTrack = makeFakeTrack(kind, `recv-${kind}`);
        const tr: SimTransceiver = {
          mid: null,
          kind,
          direction: init?.direction ?? "sendrecv",
          currentDirection: null,
          sender: {
            track: null,
            replaceTrack: async (nextTrack: MediaStreamTrack | null) => {
              tr.sender.track = nextTrack;
            },
          },
          receiver: { track: recvTrack },
        };
        this.transceivers.push(tr);
        return tr;
      }
      addTrack(track: MediaStreamTrack) {
        const tr = this.addTransceiver(track.kind as "audio" | "video", { direction: "sendrecv" });
        tr.sender.track = track;
        return tr.sender;
      }
      removeTrack(sender: { track: MediaStreamTrack | null }) {
        sender.track = null;
      }
      async createOffer(): Promise<RTCSessionDescriptionInit> {
        const lines: SimMLine[] = [];
        for (const tr of this.transceivers) {
          if (tr.mid === null) {
            tr.mid = String(this.nextMid++);
          }
          lines.push({
            mid: tr.mid,
            kind: tr.kind,
            direction: tr.direction,
            hasTrack: Boolean(tr.sender.track),
            trackId: tr.sender.track?.id ?? null,
          });
        }
        return { type: "offer", sdp: JSON.stringify({ lines }) };
      }
      async createAnswer(): Promise<RTCSessionDescriptionInit> {
        const lines: SimMLine[] = this.transceivers
          .filter((tr) => tr.mid !== null)
          .map((tr) => ({
            mid: tr.mid!,
            kind: tr.kind,
            direction: tr.direction,
            hasTrack: Boolean(tr.sender.track),
            trackId: tr.sender.track?.id ?? null,
          }));
        return { type: "answer", sdp: JSON.stringify({ lines }) };
      }
      async setLocalDescription(desc: RTCSessionDescriptionInit) {
        this.localDescription = desc;
        if (desc.type === "offer") {
          this.signalingState = "have-local-offer";
        } else {
          this.signalingState = "stable";
          for (const tr of this.transceivers) {
            if (tr.remoteDirection) {
              const remoteSends =
                tr.remoteDirection === "sendrecv" || tr.remoteDirection === "sendonly";
              const localSends = tr.direction === "sendrecv" || tr.direction === "sendonly";
              tr.currentDirection =
                remoteSends && localSends
                  ? "sendrecv"
                  : remoteSends
                    ? "recvonly"
                    : localSends
                      ? "sendonly"
                      : "inactive";
            }
          }
        }
      }
      async setRemoteDescription(desc: RTCSessionDescriptionInit) {
        this.remoteDescription = desc;
        const parsed = JSON.parse(desc.sdp ?? '{"lines":[]}') as { lines: SimMLine[] };
        const newTracksToEmit: SimTransceiver[] = [];

        for (const mline of parsed.lines) {
          // Strict W3C rule: remote m-lines only match transceivers that ALREADY have matching mid
          let matched = this.transceivers.find((t) => t.mid === mline.mid);
          if (!matched) {
            const recvTrack = makeFakeTrack(mline.kind, `remote-${mline.mid}`);
            matched = {
              mid: mline.mid,
              kind: mline.kind,
              direction: "recvonly",
              currentDirection: null,
              sender: {
                track: null,
                replaceTrack: async (nextTrack: MediaStreamTrack | null) => {
                  matched!.sender.track = nextTrack;
                },
              },
              receiver: { track: recvTrack },
            };
            this.transceivers.push(matched);
            newTracksToEmit.push(matched);
          }

          matched.remoteDirection = mline.direction;
          const remoteSends = mline.direction === "sendrecv" || mline.direction === "sendonly";
          const localSends = matched.direction === "sendrecv" || matched.direction === "sendonly";
          matched.currentDirection =
            remoteSends && localSends
              ? "sendrecv"
              : remoteSends
                ? "recvonly"
                : localSends
                  ? "sendonly"
                  : "inactive";
        }

        this.signalingState = desc.type === "offer" ? "have-remote-offer" : "stable";

        for (const tr of newTracksToEmit) {
          this.ontrack?.({ track: tr.receiver.track } as unknown as RTCTrackEvent);
        }
      }
      async addIceCandidate() {
        return;
      }
      restartIce() {
        return;
      }
      close() {
        this.connectionState = "closed";
      }
    }

    Object.defineProperty(globalThis, "RTCPeerConnection", {
      configurable: true,
      value: SpecPeerConnection,
    });

    // Shared in-memory multi-user server state + signal router
    let activeUserId = "host-1";
    let roomState: MeetRoomSnapshot = makeSnapshot({
      roomId: "meet-two-way",
      roomName: "Two-Way QA Call",
      hostUserId: "host-1",
      hostName: "Alice Host",
      micEnabled: false,
    });
    const signalQueue: Array<{
      id: string;
      fromUserId: string;
      toUserId: string;
      payload: unknown;
      createdAt: number;
    }> = [];

    meetFnMocks.createMeetRoom.mockImplementation(async () => ({
      room: { ...roomState },
      role: "host",
      sfuMode: "webrtc-mesh",
      iceServers: [],
    }));
    meetFnMocks.joinMeetRoom.mockImplementation(async () => {
      if (!roomState.participants.some((p) => p.userId === "u-2")) {
        roomState = {
          ...roomState,
          participantCount: 1,
          participants: [
            {
              userId: "u-2",
              displayName: "Bob Reviewer",
              joinedAt: "2026-11-29T08:00:00.000Z",
              micEnabled: false,
              isSharing: false,
            },
          ],
        };
      }
      return {
        room: { ...roomState, participants: [...roomState.participants] },
        role: "participant",
        sfuMode: "webrtc-mesh",
        iceServers: [],
      };
    });
    meetFnMocks.updateMeetMedia.mockImplementation(
      async ({ data }: { data: { micEnabled?: boolean; isSharing?: boolean } }) => {
        const actor = activeUserId;
        if (actor === "host-1") {
          roomState = {
            ...roomState,
            micEnabled: data.micEnabled ?? roomState.micEnabled,
            ...(data.isSharing !== undefined
              ? {
                  isSharing: data.isSharing,
                  sharingUserId: data.isSharing ? "host-1" : null,
                  sharingUserName: data.isSharing ? "Alice Host" : null,
                }
              : {}),
          };
        } else {
          roomState = {
            ...roomState,
            participants: roomState.participants.map((p) =>
              p.userId === actor
                ? {
                    ...p,
                    micEnabled: data.micEnabled ?? p.micEnabled,
                    isSharing: data.isSharing ?? p.isSharing,
                  }
                : data.isSharing
                  ? { ...p, isSharing: false }
                  : p,
            ),
            ...(data.isSharing !== undefined
              ? {
                  isSharing: data.isSharing,
                  sharingUserId: data.isSharing ? actor : null,
                  sharingUserName: data.isSharing ? "Bob Reviewer" : null,
                }
              : {}),
          };
        }
        return { ...roomState, participants: [...roomState.participants] };
      },
    );
    meetFnMocks.sendMeetPeerSignal.mockImplementation(
      async ({ data }: { data: { toUserId: string; payload: unknown; signalId?: string } }) => {
        const fromUserId = data.toUserId === "u-2" ? "host-1" : "u-2";
        signalQueue.push({
          id: data.signalId ?? `sig-${signalQueue.length + 1}`,
          fromUserId,
          toUserId: data.toUserId,
          payload: data.payload,
          createdAt: Date.now(),
        });
        return { ok: true };
      },
    );
    meetFnMocks.syncMeetRoom.mockImplementation(async () => {
      const targetUserId = activeUserId;
      const delivered = [];
      for (let i = signalQueue.length - 1; i >= 0; i -= 1) {
        if (signalQueue[i]!.toUserId === targetUserId) {
          delivered.unshift(signalQueue[i]!);
          signalQueue.splice(i, 1);
        }
      }
      return {
        room: { ...roomState, participants: [...roomState.participants] },
        signals: delivered,
      };
    });

    const hostMicTrack = makeFakeTrack("audio", "host-mic");
    const bobMicTrack = makeFakeTrack("audio", "bob-mic");
    const hostScreenTrack = makeFakeTrack("video", "host-screen");
    const bobScreenTrack = makeFakeTrack("video", "bob-screen");
    const hostSecondScreenTrack = makeFakeTrack("video", "host-screen-2");

    const getUserMedia = vi.fn(
      async () => new FakeMediaStream([activeUserId === "host-1" ? hostMicTrack : bobMicTrack]),
    );
    const getDisplayMedia = vi
      .fn()
      .mockResolvedValueOnce(new FakeMediaStream([hostScreenTrack]))
      .mockResolvedValueOnce(new FakeMediaStream([bobScreenTrack]))
      .mockResolvedValueOnce(new FakeMediaStream([hostSecondScreenTrack]));

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia, getDisplayMedia },
    });

    const flush = async (ms: number, actor: "host-1" | "u-2") => {
      activeUserId = actor;
      await act(async () => {
        if (ms > 0) vi.advanceTimersByTime(ms);
        for (let i = 0; i < 40; i += 1) {
          await Promise.resolve();
        }
      });
    };

    // 1. Host starts the meeting at t=0 -> 1200ms poll fires at 1200, 2400, 3600, ...
    activeUserId = "host-1";
    const hostRender = render(<MeetSpacePage currentUserId="host-1" teamMembers={sampleTeam} />);
    const hostView = within(hostRender.container);
    fireEvent.change(hostView.getByLabelText("Meeting room name"), {
      target: { value: "Two-Way QA Call" },
    });
    fireEvent.click(hostView.getByRole("button", { name: /Start Meeting/i }));
    await flush(0, "host-1");
    expect(hostView.getByRole("heading", { name: "Two-Way QA Call" })).toBeInTheDocument();
    expect(hostView.getByRole("button", { name: /Mute Mic/i })).toBeInTheDocument();

    // Wait 600ms -> t=600
    await flush(600, "u-2");

    // 2. Participant joins at t=600 -> 1200ms poll fires at 1800, 3000, 4200, ...
    const bobRender = render(<MeetSpacePage currentUserId="u-2" teamMembers={sampleTeam} />);
    const bobView = within(bobRender.container);
    fireEvent.change(bobView.getByLabelText(/Invitation link or room code/i), {
      target: { value: "meet-two-way" },
    });
    fireEvent.click(bobView.getByRole("button", { name: /Join Meeting/i }));
    await flush(0, "u-2");
    expect(bobView.getByRole("heading", { name: "Two-Way QA Call" })).toBeInTheDocument();
    expect(bobView.getByRole("button", { name: /Mute Mic/i })).toBeInTheDocument();

    // t=650: Bob's 40ms initial offer timer sends offer to host-1
    await flush(50, "u-2");
    // t=1250: Host's 1200ms poll receives offer & sends answer to u-2
    await flush(600, "host-1");
    // t=1850: Bob's 1800ms poll receives answer
    await flush(600, "u-2");
    // t=2450: Host's 2400ms poll confirms steady state
    await flush(600, "host-1");

    // Verify BOTH peers bound live mic tracks onto mid-matched transceivers (answerer did NOT answer recvonly!)
    expect(meetFnMocks.sendMeetPeerSignal.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(signalQueue).toEqual([]);
    expect(peerConnections.length).toBe(2);
    const bobPc = peerConnections[0]!; // u-2 ("u-2" > "host-1") created offer first
    const hostPc = peerConnections[1]!; // host-1 ("host-1" < "u-2") answered
    const bobAudioTr = bobPc.getTransceivers().find((t) => t.kind === "audio");
    const hostAudioTr = hostPc.getTransceivers().find((t) => t.kind === "audio");
    expect(hostAudioTr?.mid).toBe("0");
    expect(hostAudioTr?.direction).toBe("sendrecv");
    expect(hostAudioTr?.sender.track).toBe(hostMicTrack);
    expect(bobAudioTr?.mid).toBe("0");
    expect(bobAudioTr?.direction).toBe("sendrecv");
    expect(bobAudioTr?.sender.track).toBe(bobMicTrack);
    expect(bobAudioTr?.currentDirection).toBe("sendrecv");
    expect(hostAudioTr?.currentDirection).toBe("sendrecv");

    // Verify BOTH Host and Participant render each other's remote <audio> stream
    expect(
      hostRender.container.querySelector('audio[data-remote-audio-user="u-2"]'),
    ).not.toBeNull();
    expect(
      bobRender.container.querySelector('audio[data-remote-audio-user="host-1"]'),
    ).not.toBeNull();

    // 3. Test Microphone ON/OFF on Host (toggles track.enabled without dropping connection)
    activeUserId = "host-1";
    fireEvent.click(hostView.getByRole("button", { name: /Mute Mic/i }));
    await flush(0, "host-1");
    expect(hostView.getByRole("button", { name: /Unmute Mic/i })).toBeInTheDocument();
    expect(hostMicTrack.enabled).toBe(false);

    fireEvent.click(hostView.getByRole("button", { name: /Unmute Mic/i }));
    await flush(0, "host-1");
    expect(hostView.getByRole("button", { name: /Mute Mic/i })).toBeInTheDocument();
    expect(hostMicTrack.enabled).toBe(true);

    // 4. Host starts Screen Share -> Participant sees shared video
    activeUserId = "host-1";
    fireEvent.click(hostView.getByRole("button", { name: /Start Screen Share/i }));
    await flush(50, "host-1"); // t=2500: 40ms renegotiate offer sent
    expect(hostView.getByRole("button", { name: /Stop Screen Share/i })).toBeInTheDocument();
    await flush(550, "u-2"); // t=3050: Bob's 3000ms poll receives offer + snapshot
    await flush(600, "host-1"); // t=3650: Host's 3600ms poll receives Bob's answer

    const bobVideoAfterHostShare = bobRender.container.querySelector("video");
    expect(bobVideoAfterHostShare).toHaveClass("visible");
    expect(bobVideoAfterHostShare?.srcObject).not.toBeNull();
    expect(hostPc.getTransceivers().find((t) => t.kind === "video")?.direction).toBe("sendrecv");

    // 5. Host stops Screen Share -> Participant's screen stage clears cleanly
    activeUserId = "host-1";
    fireEvent.click(hostView.getByRole("button", { name: /Stop Screen Share/i }));
    await flush(50, "host-1"); // t=3700
    expect(hostView.getByRole("button", { name: /Start Screen Share/i })).toBeInTheDocument();
    await flush(550, "u-2"); // t=4250: Bob's 4200ms poll clears screen stage
    await flush(600, "host-1"); // t=4850: Host's 4800ms poll finishes answer

    const bobVideoAfterHostStop = bobRender.container.querySelector("video");
    expect(bobVideoAfterHostStop).toHaveClass("hidden");
    expect(bobVideoAfterHostStop?.srcObject).toBeNull();

    // 6. Participant starts Screen Share -> Host sees Participant's shared screen
    activeUserId = "u-2";
    fireEvent.click(bobView.getByRole("button", { name: /Start Screen Share/i }));
    await flush(600, "u-2"); // t=5450: 40ms offer sent & Bob's 5400ms poll
    expect(bobView.getByRole("button", { name: /Stop Screen Share/i })).toBeInTheDocument();
    await flush(600, "host-1"); // t=6050: Host's 6000ms poll receives Bob's offer + screen state
    await flush(600, "u-2"); // t=6650: Bob's 6600ms poll receives Host's answer

    const hostVideoAfterBobShare = hostRender.container.querySelector("video");
    expect(hostVideoAfterBobShare).toHaveClass("visible");
    expect(hostVideoAfterBobShare?.srcObject).not.toBeNull();

    // 7. Host takes over screen sharing -> Participant's local share cleanly stops
    activeUserId = "host-1";
    fireEvent.click(hostView.getByRole("button", { name: /Start Screen Share/i }));
    await flush(600, "host-1"); // t=7250: Host sends offer + Host's 7200ms poll
    expect(hostView.getByRole("button", { name: /Stop Screen Share/i })).toBeInTheDocument();
    await flush(600, "u-2"); // t=7850: Bob's 7800ms poll detects takeover & clears local share

    expect(bobView.getByRole("button", { name: /Start Screen Share/i })).toBeInTheDocument();
    expect(bobRender.container.querySelector("video")).toHaveClass("visible");

    // 8. Transient hostConnected: false (e.g. background-tab timer throttling during window sharing) keeps live WebRTC audio/video open
    roomState = {
      ...roomState,
      hostConnected: false,
    };
    await flush(1200, "u-2");
    expect(
      bobRender.container.querySelector('audio[data-remote-audio-user="host-1"]'),
    ).not.toBeNull();
    expect(bobRender.container.querySelector("video")).toHaveClass("visible");
    expect(bobPc.connectionState).not.toBe("closed");

    // 9. Screen-share server error rollback: if updateMeetMedia fails after capture, sharing resets cleanly without breaking mic
    const rollbackScreenTrack = makeFakeTrack("video", "bob-rollback-screen");
    getDisplayMedia.mockResolvedValueOnce(new FakeMediaStream([rollbackScreenTrack]));
    meetFnMocks.updateMeetMedia.mockRejectedValueOnce(new Error("Temporary server error"));
    activeUserId = "u-2";
    fireEvent.click(bobView.getByRole("button", { name: /Start Screen Share/i }));
    await flush(0, "u-2");
    expect(bobView.getByRole("button", { name: /Start Screen Share/i })).toBeInTheDocument();
    expect(rollbackScreenTrack.stop).toHaveBeenCalled();
    expect(bobView.getByRole("button", { name: /Mute Mic/i })).toBeInTheDocument();

    vi.useRealTimers();
  });

  it("allows Admin to save Google Meet link, start a call to selected/all users, track statuses, and hides Admin controls from non-admins", async () => {
    const savedSnap = {
      configured: true,
      meetUrl: "https://meet.google.com/abc-defg-hij",
      title: "Daily QA Sync",
      status: "upcoming" as const,
      callId: null,
      callerUserId: null,
      callerName: null,
      callerUsername: null,
      targetMode: "all" as const,
      recipients: [],
      myCallState: null,
      isTargeted: false,
      embedSupported: false as const,
      updatedAt: "2026-11-29T08:10:00.000Z",
      startedAt: null,
      endedAt: null,
    };
    const callingSnap = {
      ...savedSnap,
      status: "calling" as const,
      callId: "gm-call-1",
      callerUserId: "host-1",
      callerName: "Alice Host",
      callerUsername: "alice",
      targetMode: "selected" as const,
      recipients: [
        {
          userId: "u-2",
          username: "bob",
          displayName: "Bob Reviewer",
          status: "ringing" as const,
          notifiedAt: "2026-11-29T08:11:00.000Z",
          respondedAt: null,
        },
      ],
      updatedAt: "2026-11-29T08:11:00.000Z",
      startedAt: "2026-11-29T08:11:00.000Z",
    };
    const endedSnap = {
      ...callingSnap,
      status: "ended" as const,
      recipients: [],
      updatedAt: "2026-11-29T08:15:00.000Z",
      endedAt: "2026-11-29T08:15:00.000Z",
    };

    meetFnMocks.saveGoogleMeetConfig.mockImplementation(async () => {
      meetFnMocks.getGoogleMeetState.mockResolvedValue(savedSnap);
      return savedSnap;
    });
    meetFnMocks.startGoogleMeetCall.mockImplementation(async () => {
      meetFnMocks.getGoogleMeetState.mockResolvedValue(callingSnap);
      return callingSnap;
    });
    meetFnMocks.endGoogleMeetCall.mockImplementation(async () => {
      meetFnMocks.getGoogleMeetState.mockResolvedValue(endedSnap);
      return endedSnap;
    });

    const adminRender = render(
      <MeetSpacePage currentUserId="host-1" currentUserRole="admin" teamMembers={sampleTeam} />,
    );
    const adminView = within(adminRender.container);

    fireEvent.change(adminView.getByLabelText("Google Meet link"), {
      target: { value: "https://meet.google.com/abc-defg-hij" },
    });
    fireEvent.change(adminView.getByLabelText("Google Meet session title"), {
      target: { value: "Daily QA Sync" },
    });
    fireEvent.click(adminView.getByRole("button", { name: /Save Meet Link/i }));
    await waitFor(() => {
      expect(meetFnMocks.saveGoogleMeetConfig).toHaveBeenCalledWith({
        data: { meetUrl: "https://meet.google.com/abc-defg-hij", title: "Daily QA Sync" },
      });
    });
    expect(await adminView.findByText("Google Meet link saved.")).toBeInTheDocument();

    fireEvent.click(adminView.getByRole("button", { name: /Selected Users/i }));
    fireEvent.click(adminView.getByRole("button", { name: /Bob Reviewer/i, pressed: false }));
    fireEvent.click(adminView.getByRole("button", { name: /Start Call/i }));
    await waitFor(() => {
      expect(meetFnMocks.startGoogleMeetCall).toHaveBeenCalledWith({
        data: {
          targetMode: "selected",
          selectedUserIds: ["u-2"],
          meetUrl: "https://meet.google.com/abc-defg-hij",
          title: "Daily QA Sync",
        },
      });
    });
    expect(await adminView.findByText("Calling")).toBeInTheDocument();
    expect(adminView.getByText("Ringing…")).toBeInTheDocument();

    fireEvent.click(adminView.getByRole("button", { name: /End Call/i }));
    await waitFor(() => {
      expect(meetFnMocks.endGoogleMeetCall).toHaveBeenCalled();
    });
    expect(await adminView.findByText("Ended")).toBeInTheDocument();

    adminRender.unmount();

    // Non-admin user should not see Admin link editor or Start Call button
    const memberRender = render(
      <MeetSpacePage currentUserId="u-2" currentUserRole="qc" teamMembers={sampleTeam} />,
    );
    expect(within(memberRender.container).queryByLabelText("Google Meet link")).toBeNull();
    expect(
      within(memberRender.container).queryByRole("button", { name: /Start Call/i }),
    ).toBeNull();
  });

  it("rings users for incoming Google Meet calls, opens the shared Meet URL on Accept, handles Reject, deduplicates, and shows Ended notice", async () => {
    const me: Me = {
      id: "u-2",
      username: "bob",
      name: "Bob Reviewer",
      role: "qc",
      isActive: true,
    };

    const callingSnap = {
      configured: true,
      meetUrl: "https://meet.google.com/shared-room-1",
      title: "Morning Sync",
      status: "calling" as const,
      callId: "gm-101",
      callerUserId: "host-1",
      callerName: "Alice Host",
      callerUsername: "alice",
      targetMode: "all" as const,
      recipients: [],
      myCallState: "ringing" as const,
      isTargeted: true,
      embedSupported: false as const,
      updatedAt: "2026-11-29T08:20:00.000Z",
      startedAt: "2026-11-29T08:20:00.000Z",
      endedAt: null,
    };
    meetFnMocks.getGoogleMeetState.mockResolvedValue(callingSnap);
    meetFnMocks.respondToGoogleMeetCall.mockResolvedValue({
      ...callingSnap,
      status: "live",
      myCallState: "accepted",
    });

    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    const monitor = render(<MeetCallMonitor me={me} />);
    expect(await screen.findByText("Morning Sync")).toBeInTheDocument();
    expect(screen.getByText(/Caller: Alice Host/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Accept/i }));
    await waitFor(() => {
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(meetFnMocks.respondToGoogleMeetCall).toHaveBeenCalledWith({
        data: { callId: "gm-101", response: "accepted" },
      });
      expect(routerMocks.navigate).toHaveBeenCalledWith({ to: "/meet" });
    });

    // Even if subsequent poll briefly returns ringing for same callId, it must NOT duplicate ring!
    await act(async () => {
      window.dispatchEvent(new CustomEvent("matchqa:google-meet-updated"));
      await Promise.resolve();
    });
    expect(screen.queryByRole("alertdialog", { name: /Incoming Google Meet call/i })).toBeNull();

    // When Admin ends the call, user receives an Ended notification once
    meetFnMocks.getGoogleMeetState.mockResolvedValue({
      ...callingSnap,
      status: "ended",
      meetUrl: null,
      myCallState: "accepted",
      endedAt: "2026-11-29T08:30:00.000Z",
    });
    await act(async () => {
      window.dispatchEvent(new CustomEvent("matchqa:google-meet-updated"));
      await Promise.resolve();
    });
    expect(await screen.findByText(/Google Meet Ended/i)).toBeInTheDocument();
    expect(screen.getByText(/Alice Host ended the Google Meet session/i)).toBeInTheDocument();

    monitor.unmount();

    // Reject path on a new callId
    meetFnMocks.getGoogleMeetState.mockResolvedValue({
      ...callingSnap,
      callId: "gm-102",
      myCallState: "ringing",
    });
    meetFnMocks.respondToGoogleMeetCall.mockResolvedValue({
      ...callingSnap,
      callId: "gm-102",
      myCallState: "rejected",
    });
    render(<MeetCallMonitor me={me} />);
    expect(await screen.findByRole("button", { name: /Reject/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Reject/i }));
    await waitFor(() => {
      expect(meetFnMocks.respondToGoogleMeetCall).toHaveBeenCalledWith({
        data: { callId: "gm-102", response: "rejected" },
      });
    });
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    anchorClickSpy.mockRestore();
  });

  it("falls back to video-only getDisplayMedia when system audio capture fails, and offers Open in New Tab when display-capture is blocked by permissions policy", async () => {
    const snap = makeSnapshot({ roomId: "meet-share-fix", roomName: "Share Fix Room" });
    meetFnMocks.syncMeetRoom.mockResolvedValue({ room: snap, signals: [] });
    meetFnMocks.createMeetRoom.mockResolvedValue({
      room: snap,
      role: "host",
      sfuMode: "webrtc-mesh",
      iceServers: [],
    } satisfies MeetJoinResult);
    meetFnMocks.updateMeetMedia.mockImplementation(
      async ({ data }: { data: { isSharing?: boolean } }) => {
        const nextSnap = {
          ...snap,
          isSharing: data.isSharing ?? false,
          sharingUserId: data.isSharing ? "host-1" : null,
          sharingUserName: data.isSharing ? "Alice Host" : null,
        };
        meetFnMocks.syncMeetRoom.mockResolvedValue({ room: nextSnap, signals: [] });
        return nextSnap;
      },
    );

    const screenTrack = makeFakeTrack("video", "fallback-screen");
    const audioPolicyErr = new Error("System audio capture is not allowed");
    audioPolicyErr.name = "NotAllowedError";
    const getDisplayMedia = vi
      .fn()
      .mockRejectedValueOnce(audioPolicyErr)
      .mockResolvedValueOnce(new FakeMediaStream([screenTrack]));
    const getUserMedia = vi.fn(async () => new FakeMediaStream([makeFakeTrack("audio")]));

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia, getUserMedia },
    });

    render(<MeetSpacePage currentUserId="host-1" teamMembers={sampleTeam} />);
    fireEvent.change(screen.getByLabelText("Meeting room name"), {
      target: { value: "Share Fix Room" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Start Meeting/i }));
    expect(await screen.findByRole("heading", { name: "Share Fix Room" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Start Screen Share/i }));
    expect(await screen.findByRole("button", { name: /Stop Screen Share/i })).toBeInTheDocument();
    expect(getDisplayMedia).toHaveBeenNthCalledWith(1, {
      video: { frameRate: { ideal: 30, max: 60 } },
      audio: true,
    });
    expect(getDisplayMedia).toHaveBeenNthCalledWith(2, {
      video: true,
      audio: false,
    });

    // Now stop and simulate browser Permissions-Policy blocking display-capture in an embedded iframe
    fireEvent.click(screen.getByRole("button", { name: /Stop Screen Share/i }));
    expect(await screen.findByRole("button", { name: /Start Screen Share/i })).toBeInTheDocument();

    const policyErr = new Error(
      'Access to the feature "display-capture" is disallowed by permissions policy.',
    );
    policyErr.name = "NotAllowedError";
    getDisplayMedia.mockRejectedValueOnce(policyErr);

    fireEvent.click(screen.getByRole("button", { name: /Start Screen Share/i }));
    const openLink = await screen.findByRole("link", { name: /Open in New Tab/i });
    expect(openLink).toHaveAttribute("target", "_blank");
    expect(openLink.getAttribute("href")).toContain("/meet?room=meet-share-fix");
  });

  it("offers Open in New Tab + Retry mic when microphone is blocked by permissions policy and falls back to plain audio on NotFoundError", async () => {
    const snap = makeSnapshot({ roomId: "meet-mic-fix", roomName: "Mic Fix Room" });
    meetFnMocks.syncMeetRoom.mockResolvedValue({ room: snap, signals: [] });
    meetFnMocks.createMeetRoom.mockResolvedValue({
      room: snap,
      role: "host",
      sfuMode: "webrtc-mesh",
      iceServers: [],
    } satisfies MeetJoinResult);
    meetFnMocks.updateMeetMedia.mockImplementation(
      async ({ data }: { data: { micEnabled?: boolean } }) => {
        const nextSnap = {
          ...snap,
          micEnabled: data.micEnabled ?? false,
        };
        meetFnMocks.syncMeetRoom.mockResolvedValue({ room: nextSnap, signals: [] });
        return nextSnap;
      },
    );

    const micPolicyErr = new Error(
      'Access to the feature "microphone" is disallowed by permissions policy.',
    );
    micPolicyErr.name = "NotAllowedError";
    const notFoundErr = new Error("Requested device not found");
    notFoundErr.name = "NotFoundError";
    const micTrack = makeFakeTrack("audio", "recovered-mic");

    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(micPolicyErr)
      .mockRejectedValueOnce(notFoundErr)
      .mockRejectedValueOnce(notFoundErr)
      .mockResolvedValueOnce(new FakeMediaStream([micTrack]));

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia, getDisplayMedia: vi.fn() },
    });

    render(<MeetSpacePage currentUserId="host-1" teamMembers={sampleTeam} />);
    fireEvent.change(screen.getByLabelText("Meeting room name"), {
      target: { value: "Mic Fix Room" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Start Meeting/i }));
    expect(await screen.findByRole("heading", { name: "Mic Fix Room" })).toBeInTheDocument();

    const openLink = await screen.findByRole("link", { name: /Open in New Tab/i });
    expect(openLink).toHaveAttribute("target", "_blank");
    expect(openLink.getAttribute("href")).toContain("/meet?room=meet-mic-fix");

    fireEvent.click(screen.getByRole("button", { name: /Retry mic/i }));
    expect(await screen.findByRole("button", { name: /Mute Mic/i })).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: true, video: false });
  });
});
