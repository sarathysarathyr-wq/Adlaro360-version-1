import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  __resetGoogleMeetForTests,
  getGoogleMeetStateRecord,
  respondToGoogleMeetCallRecord,
  saveGoogleMeetConfigRecord,
} from "@/lib/google-meet.server";
import {
  __resetMeetEventsForTests,
  handleMeetEventsStreamRequest,
  publishMeetRealtimeEvent,
  subscribeUserMeetRealtimeEvents,
} from "@/lib/meet-events.server";
import {
  __resetRingtoneForTests,
  getRingtoneState,
  setRingtoneMuted,
  startTeamsRingtone,
  stopTeamsRingtone,
  syncActiveRingtoneKeys,
} from "@/lib/meet-ringtone";
import { executeMockOperation, getMockStore } from "@/integrations/supabase/mock-store";
import type { Me } from "@/lib/types";

const meetFnMocks = vi.hoisted(() => ({
  getIncomingMeetCalls: vi.fn(),
  respondToMeetInvite: vi.fn(),
  getGoogleMeetState: vi.fn(),
  respondToGoogleMeetCall: vi.fn(),
}));

const routerMocks = vi.hoisted(() => ({
  navigate: vi.fn(),
}));

vi.mock("@/lib/meet.functions", () => ({
  getIncomingMeetCalls: meetFnMocks.getIncomingMeetCalls,
  respondToMeetInvite: meetFnMocks.respondToMeetInvite,
  getGoogleMeetState: meetFnMocks.getGoogleMeetState,
  respondToGoogleMeetCall: meetFnMocks.respondToGoogleMeetCall,
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => routerMocks.navigate,
  useRouterState: ({
    select,
  }: {
    select: (s: { location: { pathname: string; search: Record<string, unknown> } }) => unknown;
  }) => select({ location: { pathname: "/queries", search: {} } }),
}));

vi.mock("@/lib/push", () => ({
  showLocalOsNotification: vi.fn(async () => false),
}));

import MeetCallMonitor from "@/components/meet-space/MeetCallMonitor";

describe("Microsoft Teams–style incoming calls, ringtone, multi-device SSE & deduplication", () => {
  beforeEach(() => {
    __resetGoogleMeetForTests();
    __resetMeetEventsForTests();
    __resetRingtoneForTests();
    vi.clearAllMocks();
    meetFnMocks.getIncomingMeetCalls.mockResolvedValue([]);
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
      updatedAt: "2026-11-30T08:00:00.000Z",
      startedAt: null,
      endedAt: null,
    });
  });

  afterEach(() => {
    cleanup();
    __resetRingtoneForTests();
    vi.useRealTimers();
  });

  it("synthesizes Teams-style ringtone on incoming call, supports mute toggle, and stops cleanly on end", () => {
    vi.useFakeTimers();
    const oscStarts = vi.fn();
    class FakeAudioContext {
      state = "running";
      currentTime = 0;
      destination = {};
      resume = vi.fn(async () => undefined);
      close = vi.fn(async () => undefined);
      createOscillator() {
        return {
          type: "sine" as OscillatorType,
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: oscStarts,
          stop: vi.fn(),
          disconnect: vi.fn(),
        };
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
      }
    }

    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: FakeAudioContext,
    });

    startTeamsRingtone("gm:call-1");
    expect(getRingtoneState()).toEqual({
      playing: true,
      muted: false,
      activeKeys: ["gm:call-1"],
    });
    expect(oscStarts).toHaveBeenCalled();
    const firstBurstCount = oscStarts.mock.calls.length;

    // Duplicate call key does not start overlapping timers
    startTeamsRingtone("gm:call-1");
    expect(oscStarts.mock.calls.length).toBe(firstBurstCount);

    // Loops on 3s cadence
    vi.advanceTimersByTime(3100);
    expect(oscStarts.mock.calls.length).toBeGreaterThan(firstBurstCount);

    // Muting stops playback cleanly while keeping key tracked until unmuted
    setRingtoneMuted(true);
    expect(getRingtoneState().playing).toBe(false);
    expect(getRingtoneState().muted).toBe(true);
    const countWhenMuted = oscStarts.mock.calls.length;
    vi.advanceTimersByTime(6000);
    expect(oscStarts.mock.calls.length).toBe(countWhenMuted);

    // Unmuting resumes ringtone while call is still active
    setRingtoneMuted(false);
    expect(getRingtoneState().playing).toBe(true);
    expect(oscStarts.mock.calls.length).toBeGreaterThan(countWhenMuted);

    // Ending call stops ringtone completely
    stopTeamsRingtone("gm:call-1");
    expect(getRingtoneState()).toEqual({
      playing: false,
      muted: false,
      activeKeys: [],
    });
  });

  it("delivers authenticated SSE events to all invited user devices without touching Supabase user/chat data", async () => {
    const storeBefore = getMockStore();
    if (storeBefore.authUsers.length === 0) {
      executeMockOperation({
        kind: "auth",
        action: "adminCreateUser",
        email: "bob@matchqa.local",
        password: "Password123!",
        username: "bob",
        data: { full_name: "Bob Reviewer" },
      });
      const createdId = storeBefore.authUsers[0]!.id;
      storeBefore.tables.profiles.push({
        id: createdId,
        username: "bob",
        full_name: "Bob Reviewer",
        is_active: true,
        avatar_url: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    }

    const profileSnapshot = storeBefore.tables.profiles.map((p) => ({ ...p }));
    const messagesCountBefore = storeBefore.tables.qd_messages.length;

    // Reject unauthenticated SSE requests
    const unauthRes = await handleMeetEventsStreamRequest(
      new Request("http://localhost/api/meet-events", { method: "GET" }),
    );
    expect(unauthRes.status).toBe(401);

    // Sign in two separate devices for a team member without altering profile/chat records
    const targetAuth = storeBefore.authUsers[storeBefore.authUsers.length - 1]!;
    const signedIn = executeMockOperation({
      kind: "auth",
      action: "signInWithPassword",
      email: targetAuth.email,
      password: targetAuth.password,
    }) as { data: { session: { access_token: string } | null } };
    expect(signedIn.data.session?.access_token).toBeTruthy();
    const token = signedIn.data.session!.access_token;

    const ac1 = new AbortController();
    const ac2 = new AbortController();
    const laptopRes = await handleMeetEventsStreamRequest(
      new Request("http://localhost/api/meet-events", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        signal: ac1.signal,
      }),
    );
    const desktopRes = await handleMeetEventsStreamRequest(
      new Request("http://localhost/api/meet-events", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        signal: ac2.signal,
      }),
    );
    expect(laptopRes.status).toBe(200);
    expect(desktopRes.status).toBe(200);

    const laptopReader = laptopRes.body!.getReader();
    const desktopReader = desktopRes.body!.getReader();
    const decoder = new TextDecoder();

    // Read initial ready frames
    const laptopReady = decoder.decode((await laptopReader.read()).value);
    const desktopReady = decoder.decode((await desktopReader.read()).value);
    expect(laptopReady).toContain("event: ready");
    expect(desktopReady).toContain("event: ready");

    // Verify uninvited users stay isolated on pub/sub
    const carolEvents: unknown[] = [];
    const unsubCarol = subscribeUserMeetRealtimeEvents("uninvited-user-xyz", (ev) => {
      carolEvents.push(ev);
    });

    // Host broadcasts incoming Google Meet call to target user
    publishMeetRealtimeEvent({
      kind: "google-meet-calling",
      targetUserIds: [targetAuth.id],
      actorUserId: "host-1",
      callId: "gm-multi-device-1",
    });

    const laptopEvent = decoder.decode((await laptopReader.read()).value);
    const desktopEvent = decoder.decode((await desktopReader.read()).value);
    expect(laptopEvent).toContain("event: meet");
    expect(laptopEvent).toContain("gm-multi-device-1");
    expect(desktopEvent).toContain("event: meet");
    expect(desktopEvent).toContain("gm-multi-device-1");
    expect(carolEvents).toHaveLength(0);

    ac1.abort();
    ac2.abort();
    unsubCarol();

    // Assert zero modification to existing users or chat history
    expect(getMockStore().tables.profiles).toEqual(profileSnapshot);
    expect(getMockStore().tables.qd_messages.length).toBe(messagesCountBefore);
  });

  it("rings all invited users immediately when a Google Meet link is updated and lets one user reject without affecting others", () => {
    const initial = saveGoogleMeetConfigRecord({
      meetUrl: "https://meet.google.com/aaa-bbbb-ccc",
      title: "Team Huddle",
      actorUserId: "host-1",
      actorName: "Alice Admin",
      actorUsername: "alice",
      isAdmin: true,
      targetMode: "all",
      recipients: [
        { userId: "u-2", username: "bob", displayName: "Bob Reviewer" },
        { userId: "u-3", username: "carol", displayName: "Carol Analyst" },
      ],
      triggerIncomingCall: true,
    });
    expect(initial.status).toBe("calling");
    expect(initial.callId).toBeTruthy();

    const bobBeforeReject = getGoogleMeetStateRecord({ userId: "u-2", isAdmin: false });
    const carolBeforeReject = getGoogleMeetStateRecord({ userId: "u-3", isAdmin: false });
    expect(bobBeforeReject.myCallState).toBe("ringing");
    expect(carolBeforeReject.myCallState).toBe("ringing");

    // Bob rejects independently -> Carol keeps ringing unaffected!
    const bobAfterReject = respondToGoogleMeetCallRecord({
      callId: initial.callId!,
      userId: "u-2",
      isAdmin: false,
      response: "rejected",
    });
    expect(bobAfterReject.myCallState).toBe("rejected");
    expect(bobAfterReject.meetUrl).toBeNull();

    const carolAfterBobReject = getGoogleMeetStateRecord({ userId: "u-3", isAdmin: false });
    expect(carolAfterBobReject.myCallState).toBe("ringing");
    expect(carolAfterBobReject.meetUrl).toBe("https://meet.google.com/aaa-bbbb-ccc");

    // Admin updates the Google Meet link mid-call -> all invited users get fresh callId & updated URL
    const updated = saveGoogleMeetConfigRecord({
      meetUrl: "https://meet.google.com/ddd-eeee-fff",
      title: "Team Huddle (Updated Room)",
      actorUserId: "host-1",
      actorName: "Alice Admin",
      actorUsername: "alice",
      isAdmin: true,
    });
    expect(updated.status).toBe("calling");
    expect(updated.callId).not.toBe(initial.callId);
    expect(getGoogleMeetStateRecord({ userId: "u-2", isAdmin: false }).meetUrl).toBe(
      "https://meet.google.com/ddd-eeee-fff",
    );
    expect(getGoogleMeetStateRecord({ userId: "u-3", isAdmin: false }).myCallState).toBe("ringing");
  });

  it("deduplicates duplicate incoming calls for the same user, plays ringtone with Mute toggle, and syncs Accept/Reject across tabs", async () => {
    const me: Me = {
      id: "u-2",
      username: "bob",
      name: "Bob Reviewer",
      role: "qc",
      isActive: true,
    };

    // Simulate duplicate room entry returned transiently
    meetFnMocks.getIncomingMeetCalls.mockResolvedValue([
      {
        roomId: "meet-dup-1",
        roomName: "Catalog QA Standup",
        hostUserId: "host-1",
        hostName: "Alice Host",
        invitedAt: "2026-11-30T08:05:00.000Z",
        status: "ringing",
      },
      {
        roomId: "meet-dup-1",
        roomName: "Catalog QA Standup",
        hostUserId: "host-1",
        hostName: "Alice Host",
        invitedAt: "2026-11-30T08:05:00.000Z",
        status: "ringing",
      },
    ]);

    render(<MeetCallMonitor me={me} />);

    // Only one notification card rendered despite duplicate payload
    const dialogs = await screen.findAllByRole("alertdialog");
    expect(dialogs).toHaveLength(1);
    expect(screen.getByText("Catalog QA Standup")).toBeInTheDocument();
    expect(getRingtoneState().playing).toBe(true);

    // Mute ringtone toggle works directly from incoming call card
    fireEvent.click(screen.getByRole("button", { name: /Mute ringtone/i }));
    expect(getRingtoneState().muted).toBe(true);
    expect(getRingtoneState().playing).toBe(false);
    expect(screen.getByRole("button", { name: /Unmute ringtone/i })).toBeInTheDocument();

    // Unmute then simulate another device/tab dismissing the call
    fireEvent.click(screen.getByRole("button", { name: /Unmute ringtone/i }));
    expect(getRingtoneState().playing).toBe(true);

    meetFnMocks.getIncomingMeetCalls.mockResolvedValue([]);
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("matchqa:meet-space-updated", {
          detail: {
            kind: "meet-space",
            roomId: "meet-dup-1",
            dismissKey: "meet:meet-dup-1:2026-11-30T08:05:00.000Z",
            userId: "u-2",
          },
        }),
      );
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(getRingtoneState().playing).toBe(false);
    });
    syncActiveRingtoneKeys([]);
  });
});
