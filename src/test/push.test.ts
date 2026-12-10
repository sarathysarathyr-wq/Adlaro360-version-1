import { describe, expect, it } from "vitest";
import {
  base64UrlToBytes,
  buildMeetInviteNotification,
  buildQueryMessageNotification,
  bytesToBase64Url,
  detectPushSupport,
  isAllowedPushEndpoint,
  isMessageFreshForPush,
  pickRecipients,
  pushTopic,
  type PushEnvironment,
} from "@/lib/push-rules";
import { encryptPushPayload, vapidAuthorization, vapidKeysFromSeed } from "@/lib/push/web-push.server";

// RFC 8291 Appendix A / Section 5 example.
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  result:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

describe("push message encryption", () => {
  it("matches the official RFC 8291 example byte for byte", async () => {
    const pub = base64UrlToBytes(RFC.asPublic);
    const out = await encryptPushPayload(new TextEncoder().encode(RFC.plaintext), RFC.uaPublic, RFC.auth, {
      serverKeys: {
        publicKey: pub,
        privateJwk: {
          kty: "EC",
          crv: "P-256",
          d: RFC.asPrivate,
          x: bytesToBase64Url(pub.slice(1, 33)),
          y: bytesToBase64Url(pub.slice(33, 65)),
        },
      },
      salt: base64UrlToBytes(RFC.salt),
    });
    expect(bytesToBase64Url(out)).toBe(RFC.result);
  });
});

describe("VAPID keys", () => {
  it("derives the same key pair from the same seed", async () => {
    const a = await vapidKeysFromSeed("seed-one");
    const b = await vapidKeysFromSeed("seed-one");
    const c = await vapidKeysFromSeed("seed-two");
    expect(a.publicKey.length).toBe(65);
    expect(a.publicKey[0]).toBe(4);
    expect(bytesToBase64Url(a.publicKey)).toBe(bytesToBase64Url(b.publicKey));
    expect(bytesToBase64Url(a.publicKey)).not.toBe(bytesToBase64Url(c.publicKey));
  });

  it("signs a token the push service can verify with the public key", async () => {
    const keys = await vapidKeysFromSeed("seed-one");
    const header = await vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", keys, "mailto:alerts@matchqa.app", 1_000_000);
    const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
    expect(match).not.toBeNull();
    const [, h, c, sig, k] = match!;
    expect(k).toBe(bytesToBase64Url(keys.publicKey));
    const claims = JSON.parse(new TextDecoder().decode(base64UrlToBytes(c!)));
    expect(claims).toEqual({ aud: "https://fcm.googleapis.com", exp: 1_000_000 + 12 * 3600, sub: "mailto:alerts@matchqa.app" });
    const verifyKey = await crypto.subtle.importKey("raw", keys.publicKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      verifyKey,
      base64UrlToBytes(sig!),
      new TextEncoder().encode(`${h}.${c}`),
    );
    expect(ok).toBe(true);
  });
});

describe("who gets a notification", () => {
  const subs = [
    { id: "1", user_id: "author" },
    { id: "2", user_id: "teammate" },
    { id: "3", user_id: "teammate" },
    { id: "4", user_id: "removed-person" },
  ];
  it("sends to every team device except the sender's and people no longer on the team", () => {
    expect(pickRecipients(subs, ["author", "teammate"], "author").map((s) => s.id)).toEqual(["2", "3"]);
  });
});

describe("notification content", () => {
  const base = {
    id: "0b6c1f7e-1111-4222-8333-944455556666",
    author: "ayisha",
    body: "Is this the same product?",
    isReply: false,
    attachmentName: null,
    attachmentType: null,
    createdAt: "2026-11-24T06:00:00.000Z",
  };
  it("has title, message, icon, time and opens that message in Queries", () => {
    const n = buildQueryMessageNotification(base);
    expect(n.title).toBe("ayisha in Queries");
    expect(n.body).toBe("Is this the same product?");
    expect(n.icon).toBe("/notification-icon.png");
    expect(n.timestamp).toBe(Date.parse("2026-11-24T06:00:00.000Z"));
    expect(n.url).toBe(`/queries?message=${base.id}`);
    expect(n.tag).toBe(`qd-${base.id}`);
  });
  it("labels replies and screenshots", () => {
    const n = buildQueryMessageNotification({ ...base, isReply: true, body: "", attachmentName: "shot.png", attachmentType: "image/png" });
    expect(n.title).toBe("ayisha replied in Queries");
    expect(n.body).toBe("📷 Sent a screenshot");
  });
  it("hides the screenshot reference in verification replies", () => {
    const id = "0b6c1f7e-aaaa-4bbb-8ccc-dddddddddddd";
    const n = buildQueryMessageNotification({ ...base, isReply: true, body: `✅ Correct Match [screenshot:${id}]` });
    expect(n.body).not.toContain("[screenshot:");
  });
  it("shortens long messages to 180 characters", () => {
    expect(buildQueryMessageNotification({ ...base, body: "x".repeat(500) }).body.length).toBe(180);
  });
  it("uses a 32-character topic so duplicates collapse", () => {
    expect(pushTopic(base.id)).toHaveLength(32);
  });
  it("never alerts for messages older than 10 minutes", () => {
    const now = Date.parse("2026-11-24T06:10:00.000Z");
    expect(isMessageFreshForPush("2026-11-24T06:00:00.000Z", now)).toBe(true);
    expect(isMessageFreshForPush("2026-11-24T05:59:59.000Z", now)).toBe(false);
  });
  it("builds Meet Space invite OS notifications with title, body, icon, timestamp and /meet URL", () => {
    const invite = buildMeetInviteNotification({
      roomId: "meet-99aa",
      roomName: "Sprint Review",
      hostName: "Alice",
      invitedAt: "2026-11-24T07:00:00.000Z",
    });
    expect(invite.title).toBe("Alice started a meeting");
    expect(invite.body).toContain("Sprint Review");
    expect(invite.icon).toBe("/notification-icon.png");
    expect(invite.timestamp).toBe(Date.parse("2026-11-24T07:00:00.000Z"));
    expect(invite.tag).toBe("meet-invite-meet-99aa");
    expect(invite.url).toBe("/meet?room=meet-99aa");
  });
});

describe("allowed push services", () => {
  it("accepts real browser push services", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://wns2-pn1p.notify.windows.com/w/?token=abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
  });
  it("rejects anything else", () => {
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isAllowedPushEndpoint("https://evil.example.com/fcm.googleapis.com")).toBe(false);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com.evil.com/x")).toBe(false);
  });
});

describe("browser support detection", () => {
  const env: PushEnvironment = {
    hasServiceWorker: true,
    hasPushManager: true,
    hasNotification: true,
    isSecureContext: true,
    inIframe: false,
    standalone: false,
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130",
    maxTouchPoints: 0,
  };
  it("supports Windows and Android browsers with the Push API", () => {
    expect(detectPushSupport(env)).toEqual({ kind: "supported", platform: "windows" });
    expect(detectPushSupport({ ...env, userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile" })).toEqual({ kind: "supported", platform: "android" });
  });
  it("falls back when the browser has no Push API, runs embedded, or is an iPhone browser tab", () => {
    expect(detectPushSupport({ ...env, hasPushManager: false }).kind).toBe("unsupported");
    expect(detectPushSupport({ ...env, inIframe: true }).kind).toBe("iframe");
    expect(detectPushSupport({ ...env, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari" }).kind).toBe("ios-install");
  });
});
