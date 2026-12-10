// Web Push sender (RFC 8291 payload encryption + RFC 8292 VAPID) built on Web Crypto,
// so it runs on the app's server runtime without Node-only packages.
import { p256 } from "@noble/curves/nist.js";
import { base64UrlToBytes, bytesToBase64Url } from "@/lib/push-rules";

const enc = new TextEncoder();
const RECORD_SIZE = 4096;

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(parts.reduce((n, p) => n + p.length, 0)));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function copy(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return concat(bytes);
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey("raw", copy(ikm), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: copy(salt), info: copy(info) }, key, length * 8);
  return new Uint8Array(bits);
}

export interface VapidKeys {
  publicKey: Uint8Array<ArrayBuffer>;
  privateJwk: JsonWebKey;
}

/** Derives the app's fixed VAPID key pair from a stored random seed. */
export async function vapidKeysFromSeed(seed: string): Promise<VapidKeys> {
  let material = enc.encode(`matchqa-vapid:${seed}`);
  for (let attempt = 0; attempt < 8; attempt++) {
    const d = new Uint8Array(await crypto.subtle.digest("SHA-256", copy(material)));
    try {
      const pub = copy(p256.getPublicKey(d, false));
      return {
        publicKey: pub,
        privateJwk: {
          kty: "EC",
          crv: "P-256",
          d: bytesToBase64Url(d),
          x: bytesToBase64Url(pub.slice(1, 33)),
          y: bytesToBase64Url(pub.slice(33, 65)),
          ext: true,
        },
      };
    } catch {
      material = d; // out-of-range scalar (astronomically rare): hash again
    }
  }
  throw new Error("Could not derive notification keys.");
}

export interface EncryptOptions {
  /** Test hook: fixed application-server key pair (private as JWK, public as 65-byte raw). */
  serverKeys?: { privateJwk: JsonWebKey; publicKey: Uint8Array };
  /** Test hook: fixed 16-byte salt. */
  salt?: Uint8Array;
}

/** Encrypts one push message for a browser subscription (aes128gcm content coding). */
export async function encryptPushPayload(
  plaintext: Uint8Array,
  uaPublicB64: string,
  authSecretB64: string,
  options: EncryptOptions = {},
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = base64UrlToBytes(uaPublicB64);
  const authSecret = base64UrlToBytes(authSecretB64);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error("Invalid subscription keys.");
  if (plaintext.length + 17 > RECORD_SIZE) throw new Error("Notification is too large.");

  let asPrivate: CryptoKey;
  let asPublic: Uint8Array<ArrayBuffer>;
  if (options.serverKeys) {
    asPrivate = await crypto.subtle.importKey("jwk", options.serverKeys.privateJwk, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    asPublic = copy(options.serverKeys.publicKey);
  } else {
    const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    asPrivate = pair.privateKey;
    asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  }
  const salt = options.salt ? copy(options.salt) : crypto.getRandomValues(new Uint8Array(16));

  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPrivate, 256));

  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, concat(plaintext, new Uint8Array([2]))),
  );

  const header = new Uint8Array(new ArrayBuffer(16 + 4 + 1));
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  return concat(header, asPublic, cipher);
}

/** VAPID Authorization header value for one push service. */
export async function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, nowSeconds = Math.floor(Date.now() / 1000)): Promise<string> {
  const aud = new URL(endpoint).origin;
  const head = bytesToBase64Url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToBase64Url(enc.encode(JSON.stringify({ aud, exp: nowSeconds + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey("jwk", keys.privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${head}.${claims}`)));
  return `vapid t=${head}.${claims}.${bytesToBase64Url(signature)}, k=${bytesToBase64Url(keys.publicKey)}`;
}

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface SendResult {
  status: number;
  /** The browser unsubscribed or the subscription expired: delete it. */
  gone: boolean;
}

export async function sendWebPush(
  target: PushTarget,
  payload: string,
  keys: VapidKeys,
  options: { subject: string; ttlSeconds: number; topic?: string; urgency?: "very-low" | "low" | "normal" | "high" },
): Promise<SendResult> {
  const body = await encryptPushPayload(enc.encode(payload), target.p256dh, target.auth);
  const headers: Record<string, string> = {
    Authorization: await vapidAuthorization(target.endpoint, keys, options.subject),
    "Content-Encoding": "aes128gcm",
    "Content-Type": "application/octet-stream",
    TTL: String(options.ttlSeconds),
    Urgency: options.urgency ?? "high",
  };
  if (options.topic) headers["Topic"] = options.topic;
  const res = await fetch(target.endpoint, { method: "POST", headers, body, redirect: "manual" });
  return { status: res.status, gone: res.status === 404 || res.status === 410 };
}
