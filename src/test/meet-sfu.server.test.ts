// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildMeetInviteUrl,
  deduplicateInvitees,
  extractMeetRoomId,
  MAX_MEET_PARTICIPANTS,
  validateMeetRoomName,
} from "@/lib/meet-rules";
import {
  __resetMeetRoomsForTests,
  createMeetRoomRecord,
  drainMeetPeerSignalsRecord,
  endMeetRoomRecord,
  getIncomingMeetCallsForUser,
  inviteMeetUsersRecord,
  joinMeetRoomRecord,
  leaveMeetRoomRecord,
  pollMeetRoomRecord,
  publishMeetSfuOfferRecord,
  respondToMeetInviteRecord,
  sendMeetPeerSignalRecord,
  stopMeetHostPublishRecord,
  subscribeMeetSfuOfferRecord,
  updateMeetHostMediaRecord,
  updateMeetParticipantMediaRecord,
} from "@/lib/meet-sfu.server";

describe("Meet Space domain rules, invitations, signaling & server enforcement", () => {
  beforeEach(() => {
    __resetMeetRoomsForTests();
    delete process.env["LIVEKIT_URL"];
    delete process.env["LIVEKIT_API_KEY"];
    delete process.env["LIVEKIT_API_SECRET"];
    process.env["MEET_ICE_SERVERS_JSON"] = "[]";
  });

  afterEach(() => {
    __resetMeetRoomsForTests();
    delete process.env["LIVEKIT_URL"];
    delete process.env["LIVEKIT_API_KEY"];
    delete process.env["LIVEKIT_API_SECRET"];
    delete process.env["MEET_ICE_SERVERS_JSON"];
  });

  it("validates room names, extracts room IDs from invite links, deduplicates invitees, and builds invite URLs", () => {
    expect(validateMeetRoomName("A")).toMatch(/at least 2/i);
    expect(validateMeetRoomName("QA Daily")).toBeNull();
    expect(extractMeetRoomId("https://matchqa.app/meet?room=meet-99aa11bb")).toBe("meet-99aa11bb");
    expect(extractMeetRoomId("meet-99aa11bb")).toBe("meet-99aa11bb");
    expect(extractMeetRoomId("")).toBeNull();
    expect(buildMeetInviteUrl("https://matchqa.app/", "meet-99aa11bb")).toBe(
      "https://matchqa.app/meet?room=meet-99aa11bb",
    );

    const deduped = deduplicateInvitees(
      [
        { userId: "host-1", username: "alice", displayName: "Alice" },
        { userId: "u-2", username: "bob", displayName: "Bob" },
        { userId: "u-2", username: "bob", displayName: "Bob" },
        { userId: "u-3", username: "carol", displayName: "Carol" },
      ],
      "host-1",
    );
    expect(deduped).toHaveLength(2);
    expect(deduped.map((d) => d.userId)).toEqual(["u-2", "u-3"]);
  });

  it("supports simultaneous invitations, independent Accept/Decline, late acceptance, and duplicate invite prevention", async () => {
    const created = await createMeetRoomRecord({
      hostUserId: "host-1",
      hostName: "Alice",
      roomName: "Team Sync",
      invitees: [
        { userId: "u-2", username: "bob", displayName: "Bob" },
        { userId: "u-3", username: "carol", displayName: "Carol" },
        { userId: "u-2", username: "bob", displayName: "Bob" },
      ],
    });

    expect(created.sfuMode).toBe("webrtc-mesh");
    expect(created.room.invites).toHaveLength(2);
    expect(created.room.invites.map((i) => i.status)).toEqual(["ringing", "ringing"]);

    expect(getIncomingMeetCallsForUser("u-2")).toHaveLength(1);
    expect(getIncomingMeetCallsForUser("u-3")).toHaveLength(1);
    expect(getIncomingMeetCallsForUser("host-1")).toHaveLength(0);

    // Re-inviting already-ringing users does not create duplicates
    const reinvited = inviteMeetUsersRecord({
      roomId: created.room.roomId,
      hostUserId: "host-1",
      invitees: [
        { userId: "u-2", username: "bob", displayName: "Bob" },
        { userId: "u-4", username: "dave", displayName: "Dave" },
      ],
    });
    expect(reinvited.newlyInvitedUserIds).toEqual(["u-4"]);
    expect(reinvited.room.invites).toHaveLength(3);

    // Bob accepts, Carol declines
    respondToMeetInviteRecord({
      roomId: created.room.roomId,
      userId: "u-2",
      username: "bob",
      displayName: "Bob",
      response: "accepted",
    });
    respondToMeetInviteRecord({
      roomId: created.room.roomId,
      userId: "u-3",
      username: "carol",
      displayName: "Carol",
      response: "declined",
    });

    expect(getIncomingMeetCallsForUser("u-2")).toHaveLength(0);
    expect(getIncomingMeetCallsForUser("u-3")).toHaveLength(0);
    expect(getIncomingMeetCallsForUser("u-4")).toHaveLength(1);

    // Bob joins; Dave accepts late while meeting is active
    await joinMeetRoomRecord({
      roomId: created.room.roomId,
      userId: "u-2",
      displayName: "Bob",
    });
    const lateJoin = await joinMeetRoomRecord({
      roomId: created.room.roomId,
      userId: "u-4",
      displayName: "Dave",
    });

    const inviteMap = new Map(lateJoin.room.invites.map((i) => [i.userId, i.status]));
    expect(inviteMap.get("u-2")).toBe("accepted");
    expect(inviteMap.get("u-3")).toBe("declined");
    expect(inviteMap.get("u-4")).toBe("accepted");

    endMeetRoomRecord({ roomId: created.room.roomId, userId: "host-1" });
    expect(getIncomingMeetCallsForUser("u-4")).toHaveLength(0);
  });

  it("supports multi-participant audio & screen sharing state plus WebRTC peer signaling relay", async () => {
    const created = await createMeetRoomRecord({
      hostUserId: "host-1",
      hostName: "Alice",
      roomName: "Mesh Room",
    });

    await joinMeetRoomRecord({
      roomId: created.room.roomId,
      userId: "u-2",
      displayName: "Bob",
    });
    await joinMeetRoomRecord({
      roomId: created.room.roomId,
      userId: "u-3",
      displayName: "Carol",
    });

    // Two or more participants + host have simultaneous micEnabled states
    updateMeetParticipantMediaRecord({
      roomId: created.room.roomId,
      userId: "host-1",
      displayName: "Alice",
      micEnabled: true,
    });
    updateMeetParticipantMediaRecord({
      roomId: created.room.roomId,
      userId: "u-2",
      displayName: "Bob",
      micEnabled: true,
      isSharing: true,
    });
    const multiMicSnap = updateMeetParticipantMediaRecord({
      roomId: created.room.roomId,
      userId: "u-3",
      displayName: "Carol",
      micEnabled: true,
    });

    expect(multiMicSnap.micEnabled).toBe(true);
    expect(multiMicSnap.participants.filter((p) => p.micEnabled)).toHaveLength(2);
    expect(multiMicSnap.isSharing).toBe(true);
    expect(multiMicSnap.sharingUserId).toBe("u-2");
    expect(multiMicSnap.sharingUserName).toBe("Bob");

    // WebRTC peer signaling offer/answer relay
    sendMeetPeerSignalRecord({
      roomId: created.room.roomId,
      fromUserId: "u-2",
      toUserId: "u-3",
      payload: { kind: "offer", sdp: "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n" },
    });
    const drained = drainMeetPeerSignalsRecord({
      roomId: created.room.roomId,
      userId: "u-3",
      displayName: "Carol",
    });
    expect(drained.signals).toHaveLength(1);
    expect(drained.signals[0]?.fromUserId).toBe("u-2");
    expect(drained.signals[0]?.payload.kind).toBe("offer");

    const secondDrain = drainMeetPeerSignalsRecord({
      roomId: created.room.roomId,
      userId: "u-3",
      displayName: "Carol",
    });
    expect(secondDrain.signals).toHaveLength(0);

    // Leaving presenter clears screen share state cleanly
    leaveMeetRoomRecord({ roomId: created.room.roomId, userId: "u-2" });
    const afterLeave = pollMeetRoomRecord({
      roomId: created.room.roomId,
      userId: "u-3",
      displayName: "Carol",
    });
    expect(afterLeave.isSharing).toBe(false);
    expect(afterLeave.sharingUserId).toBeNull();
  });

  it("enforces participant limit of 20, host-only end, and room-not-found errors", async () => {
    await expect(
      joinMeetRoomRecord({ roomId: "meet-missing", userId: "u-1", displayName: "Viewer 1" }),
    ).rejects.toThrow(/not found/i);

    const created = await createMeetRoomRecord({
      hostUserId: "host-1",
      hostName: "Alice",
      roomName: "Catalog Review",
    });
    expect(created.role).toBe("host");
    expect(created.room.participantCount).toBe(0);
    expect(created.room.maxParticipants).toBe(20);

    for (let i = 1; i <= MAX_MEET_PARTICIPANTS; i += 1) {
      const joined = await joinMeetRoomRecord({
        roomId: created.room.roomId,
        userId: `viewer-${i}`,
        displayName: `Viewer ${i}`,
      });
      expect(joined.role).toBe("participant");
      expect(joined.room.participantCount).toBe(i);
    }

    const rejoined = await joinMeetRoomRecord({
      roomId: created.room.roomId,
      userId: "viewer-1",
      displayName: "Viewer 1",
    });
    expect(rejoined.room.participantCount).toBe(20);

    await expect(
      joinMeetRoomRecord({
        roomId: created.room.roomId,
        userId: "viewer-21",
        displayName: "Viewer 21",
      }),
    ).rejects.toThrow(/maximum 20 participants/i);

    expect(() =>
      updateMeetHostMediaRecord({
        roomId: created.room.roomId,
        userId: "viewer-1",
        isSharing: true,
      }),
    ).toThrow(/only the meeting host/i);

    await expect(
      publishMeetSfuOfferRecord({
        roomId: created.room.roomId,
        userId: "viewer-1",
        sdpOffer: "v=0",
      }),
    ).rejects.toThrow(/participants cannot share/i);

    expect(() =>
      stopMeetHostPublishRecord({ roomId: created.room.roomId, userId: "viewer-1" }),
    ).toThrow(/only the meeting host/i);

    expect(() =>
      endMeetRoomRecord({ roomId: created.room.roomId, userId: "viewer-1" }),
    ).toThrow(/only the meeting host/i);

    leaveMeetRoomRecord({ roomId: created.room.roomId, userId: "viewer-20" });
    const afterLeave = pollMeetRoomRecord({
      roomId: created.room.roomId,
      userId: "host-1",
      displayName: "Alice",
    });
    expect(afterLeave.participantCount).toBe(19);

    const ended = endMeetRoomRecord({ roomId: created.room.roomId, userId: "host-1" });
    expect(ended.status).toBe("ended");
    expect(ended.endedReason).toBe("host-ended");

    await expect(
      joinMeetRoomRecord({
        roomId: created.room.roomId,
        userId: "viewer-21",
        displayName: "Viewer 21",
      }),
    ).rejects.toThrow(/already ended/i);
  });

  it("negotiates real werift SFU host publish and subscribe-only participant SDP handshakes", async () => {
    const { RTCPeerConnection, MediaStreamTrack } = await import("werift");
    const created = await createMeetRoomRecord({
      hostUserId: "host-1",
      hostName: "Alice",
      roomName: "SFU Test",
    });

    const browserHostPc = new RTCPeerConnection({
      iceServers: [],
      iceUseDefaultStunServer: false,
    });
    browserHostPc.addTrack(new MediaStreamTrack({ kind: "video" }));
    browserHostPc.addTrack(new MediaStreamTrack({ kind: "audio" }));
    const hostOffer = await browserHostPc.createOffer();
    await browserHostPc.setLocalDescription(hostOffer);

    const hostAnswer = await publishMeetSfuOfferRecord({
      roomId: created.room.roomId,
      userId: "host-1",
      sdpOffer: hostOffer.sdp,
    });
    expect(hostAnswer.sdpAnswer).toContain("v=0");
    await browserHostPc.setRemoteDescription({ type: "answer", sdp: hostAnswer.sdpAnswer });

    const browserViewerPc = new RTCPeerConnection({
      iceServers: [],
      iceUseDefaultStunServer: false,
    });
    browserViewerPc.addTransceiver("video", { direction: "recvonly" });
    browserViewerPc.addTransceiver("audio", { direction: "recvonly" });
    const viewerOffer = await browserViewerPc.createOffer();
    await browserViewerPc.setLocalDescription(viewerOffer);

    const viewerAnswer = await subscribeMeetSfuOfferRecord({
      roomId: created.room.roomId,
      userId: "viewer-1",
      displayName: "Bob",
      sdpOffer: viewerOffer.sdp,
    });
    expect(viewerAnswer.sdpAnswer).toContain("v=0");
    await browserViewerPc.setRemoteDescription({ type: "answer", sdp: viewerAnswer.sdpAnswer });

    await browserHostPc.close();
    await browserViewerPc.close();
  }, 15_000);

  it("mints LiveKit audio+screen-only tokens (never camera) for host and accepted participants when configured", async () => {
    process.env["LIVEKIT_URL"] = "wss://livekit.example.com";
    process.env["LIVEKIT_API_KEY"] = "devkey";
    process.env["LIVEKIT_API_SECRET"] = "secretkey-for-unit-test-only-123456";

    const created = await createMeetRoomRecord({
      hostUserId: "host-1",
      hostName: "Alice",
      roomName: "LiveKit Room",
    });
    expect(created.sfuMode).toBe("livekit");
    expect(created.livekit?.url).toBe("wss://livekit.example.com");

    const hostPayload = JSON.parse(
      Buffer.from(created.livekit!.token.split(".")[1]!, "base64url").toString("utf8"),
    ) as { video?: { canPublish?: boolean; canPublishSources?: string[]; canSubscribe?: boolean } };
    expect(hostPayload.video?.canPublish).toBe(true);
    expect(hostPayload.video?.canSubscribe).toBe(true);
    expect(hostPayload.video?.canPublishSources).toContain("microphone");
    expect(hostPayload.video?.canPublishSources).toContain("screen_share");
    expect(hostPayload.video?.canPublishSources).not.toContain("camera");

    const joined = await joinMeetRoomRecord({
      roomId: created.room.roomId,
      userId: "viewer-1",
      displayName: "Bob",
    });
    const viewerPayload = JSON.parse(
      Buffer.from(joined.livekit!.token.split(".")[1]!, "base64url").toString("utf8"),
    ) as { video?: { canPublish?: boolean; canPublishSources?: string[]; canSubscribe?: boolean } };
    expect(viewerPayload.video?.canPublish).toBe(true);
    expect(viewerPayload.video?.canSubscribe).toBe(true);
    expect(viewerPayload.video?.canPublishSources).toContain("microphone");
    expect(viewerPayload.video?.canPublishSources).not.toContain("camera");
  });
});
