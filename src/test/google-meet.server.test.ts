import { beforeEach, describe, expect, it } from "vitest";
import {
  __resetGoogleMeetForTests,
  getGoogleMeetStateRecord,
  respondToGoogleMeetCallRecord,
  saveGoogleMeetConfigRecord,
  startGoogleMeetCallRecord,
  updateGoogleMeetStatusRecord,
} from "@/lib/google-meet.server";
import { shouldShowGoogleMeetIncomingCall, validateGoogleMeetUrl } from "@/lib/meet-rules";

describe("Google Meet rules & server store", () => {
  beforeEach(() => {
    __resetGoogleMeetForTests();
  });

  it("validates official Google Meet URLs and blocks unsafe or random-room links", () => {
    expect(validateGoogleMeetUrl("https://meet.google.com/abc-defg-hij")).toEqual({
      ok: true,
      url: "https://meet.google.com/abc-defg-hij",
    });
    expect(validateGoogleMeetUrl("ABC-DEFG-HIJ")).toEqual({
      ok: true,
      url: "https://meet.google.com/abc-defg-hij",
    });
    expect(validateGoogleMeetUrl("http://meet.google.com/abc-defg-hij").ok).toBe(false);
    expect(validateGoogleMeetUrl("javascript:alert(1)").ok).toBe(false);
    expect(validateGoogleMeetUrl("https://evil.example/abc-defg-hij").ok).toBe(false);
    expect(validateGoogleMeetUrl("https://meet.google.com/new").ok).toBe(false);
  });

  it("enforces admin-only RBAC for saving links, starting calls, and changing status", () => {
    expect(() =>
      saveGoogleMeetConfigRecord({
        meetUrl: "https://meet.google.com/abc-defg-hij",
        actorUserId: "u-2",
        actorName: "Bob",
        actorUsername: "bob",
        isAdmin: false,
      }),
    ).toThrow(/administrators/i);

    expect(() =>
      startGoogleMeetCallRecord({
        callerUserId: "u-2",
        callerName: "Bob",
        callerUsername: "bob",
        isAdmin: false,
        targetMode: "all",
        recipients: [{ userId: "u-3", username: "carol", displayName: "Carol" }],
        meetUrl: "https://meet.google.com/abc-defg-hij",
      }),
    ).toThrow(/administrators/i);

    expect(() =>
      updateGoogleMeetStatusRecord({
        status: "ended",
        actorUserId: "u-2",
        isAdmin: false,
      }),
    ).toThrow(/administrators/i);
  });

  it("runs full Upcoming -> Calling -> Live -> Ended lifecycle, redacts uninvited URLs, and deduplicates responses", () => {
    const saved = saveGoogleMeetConfigRecord({
      meetUrl: "https://meet.google.com/xyz-uvwx-rst",
      title: "Catalog QA Standup",
      actorUserId: "host-1",
      actorName: "Alice Admin",
      actorUsername: "alice",
      isAdmin: true,
    });
    expect(saved.status).toBe("upcoming");
    expect(saved.meetUrl).toBe("https://meet.google.com/xyz-uvwx-rst");

    // Non-admin does NOT receive URL while status is merely upcoming
    const bobUpcoming = getGoogleMeetStateRecord({ userId: "u-2", isAdmin: false });
    expect(bobUpcoming.status).toBe("upcoming");
    expect(bobUpcoming.meetUrl).toBeNull();

    // Admin initiates call to selected user Bob (not Carol)
    const calling = startGoogleMeetCallRecord({
      callerUserId: "host-1",
      callerName: "Alice Admin",
      callerUsername: "alice",
      isAdmin: true,
      targetMode: "selected",
      recipients: [{ userId: "u-2", username: "bob", displayName: "Bob Reviewer" }],
    });
    expect(calling.status).toBe("calling");
    expect(calling.callId).toBeTruthy();

    const bobRinging = getGoogleMeetStateRecord({ userId: "u-2", isAdmin: false });
    expect(bobRinging.isTargeted).toBe(true);
    expect(bobRinging.myCallState).toBe("ringing");
    expect(bobRinging.meetUrl).toBe("https://meet.google.com/xyz-uvwx-rst");
    expect(shouldShowGoogleMeetIncomingCall(bobRinging, new Set())).toBe(true);
    expect(shouldShowGoogleMeetIncomingCall(bobRinging, new Set([bobRinging.callId!]))).toBe(false);

    // Carol was not selected -> does not see URL or incoming call
    const carolSnap = getGoogleMeetStateRecord({ userId: "u-3", isAdmin: false });
    expect(carolSnap.isTargeted).toBe(false);
    expect(carolSnap.meetUrl).toBeNull();
    expect(shouldShowGoogleMeetIncomingCall(carolSnap, new Set())).toBe(false);

    // Bob accepts -> transitions status from calling to live
    const accepted = respondToGoogleMeetCallRecord({
      callId: calling.callId!,
      userId: "u-2",
      isAdmin: false,
      response: "accepted",
    });
    expect(accepted.status).toBe("live");
    expect(accepted.myCallState).toBe("accepted");
    expect(accepted.meetUrl).toBe("https://meet.google.com/xyz-uvwx-rst");
    expect(shouldShowGoogleMeetIncomingCall(accepted, new Set())).toBe(false);

    // Admin ends meeting -> status becomes ended and URL is hidden for members
    const ended = updateGoogleMeetStatusRecord({
      status: "ended",
      actorUserId: "host-1",
      isAdmin: true,
    });
    expect(ended.status).toBe("ended");
    expect(ended.endedAt).toBeTruthy();

    const bobEnded = getGoogleMeetStateRecord({ userId: "u-2", isAdmin: false });
    expect(bobEnded.status).toBe("ended");
    expect(bobEnded.meetUrl).toBeNull();
  });
});
