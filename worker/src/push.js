// Web Push zonder library: VAPID (RFC 8292) en versleuteling aes128gcm (RFC 8291), alles via WebCrypto.
// VAPID_JWK is een geheim (wrangler secret put). Nooit vernieuwen: dan werkt geen enkel bestaand abonnement meer.
import { b64url, fromB64url } from "./crypto.js";
import { HttpError } from "./http.js";

const enc = new TextEncoder();
const TTL_SECONDS = 12 * 3600; // een prijs van gisteren hoeft niet meer bezorgd te worden

// Het endpoint is een url die de gebruiker aanlevert en waar de Worker naartoe post: alleen bekende pushdiensten.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];

export function validSubscription(sub) {
  const p256dh = sub?.keys?.p256dh;
  const auth = sub?.keys?.auth;
  let url;
  try {
    url = new URL(sub?.endpoint);
    if (fromB64url(p256dh).length !== 65 || fromB64url(auth).length !== 16) return null;
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port || url.href.length > 1000 || !PUSH_HOSTS.some((re) => re.test(url.hostname))) return null;
  return { endpoint: url.href, p256dh, auth };
}

function vapidJwk(env) {
  if (!env.VAPID_JWK) throw new HttpError(503, "Meldingen staan nog niet aan op de server.");
  return JSON.parse(env.VAPID_JWK);
}

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

// De publieke sleutel zoals de browser hem wil: 0x04 || x || y.
export function publicKey(env) {
  const { x, y } = vapidJwk(env);
  return b64url(concat(new Uint8Array([4]), fromB64url(x), fromB64url(y)));
}

async function vapidHeader(env, endpoint, nowMs) {
  const { kty, crv, x, y, d } = vapidJwk(env);
  const key = await crypto.subtle.importKey("jwk", { kty, crv, x, y, d }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const part = (o) => b64url(enc.encode(JSON.stringify(o)));
  const body = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: env.ORIGIN })}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(body)));
  return `vapid t=${body}.${b64url(sig)}, k=${publicKey(env)}`;
}

async function hkdf(secret, salt, info, bytes) {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

// keys en salt zijn alleen van buiten mee te geven voor de testvector uit de RFC.
export async function encrypt(text, sub, { keys, salt = crypto.getRandomValues(new Uint8Array(16)) } = {}) {
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const local = keys ?? (await crypto.subtle.generateKey(curve, true, ["deriveBits"]));
  const localPub = new Uint8Array(await crypto.subtle.exportKey("raw", local.publicKey));
  const remotePub = fromB64url(sub.p256dh);
  const remote = await crypto.subtle.importKey("raw", remotePub, curve, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: remote }, local.privateKey, 256));

  const ikm = await hkdf(shared, fromB64url(sub.auth), concat(enc.encode("WebPush: info\0"), remotePub, localPub), 32);
  const cek = await hkdf(ikm, salt, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(ikm, salt, enc.encode("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, concat(enc.encode(text), new Uint8Array([2]))));
  return concat(salt, new Uint8Array([0, 0, 16, 0, localPub.length]), localPub, cipher);
}

// Geeft "ok", "weg" (abonnement bestaat niet meer) of "mislukt".
export async function sendPush(env, sub, message, { fetchImpl = fetch, nowMs = Date.now() } = {}) {
  try {
    const res = await fetchImpl(sub.endpoint, {
      method: "POST",
      redirect: "manual",
      headers: {
        Authorization: await vapidHeader(env, sub.endpoint, nowMs),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(TTL_SECONDS),
        Urgency: "normal",
      },
      body: await encrypt(JSON.stringify(message), sub),
      signal: AbortSignal.timeout(10_000),
    });
    await res.body?.cancel();
    if (res.status === 404 || res.status === 410) return "weg";
    return res.status >= 200 && res.status < 300 ? "ok" : "mislukt";
  } catch (err) {
    console.error("push", err?.message ?? String(err));
    return "mislukt";
  }
}

// ---------- abonnementen ----------

const MAX_DEVICES = 5;

export async function subscribe(env, user, body, now) {
  const sub = validSubscription(body.subscription);
  if (!sub) throw new HttpError(400, "Dit apparaat geeft geen bruikbaar meldingenadres.");
  vapidJwk(env);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO push_subs (user_id, endpoint, p256dh, auth, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
         created_at = CASE WHEN push_subs.user_id = excluded.user_id THEN push_subs.created_at ELSE excluded.created_at END`,
    ).bind(user.id, sub.endpoint, sub.p256dh, sub.auth, now),
    env.DB.prepare(`DELETE FROM push_subs WHERE user_id = ?1 AND id NOT IN (SELECT id FROM push_subs WHERE user_id = ?1 ORDER BY created_at DESC, id DESC LIMIT ?2)`).bind(user.id, MAX_DEVICES),
  ]);
}

export async function unsubscribe(env, user, body) {
  await env.DB.prepare(`DELETE FROM push_subs WHERE user_id = ?1 AND endpoint = ?2`).bind(user.id, String(body.endpoint ?? "")).run();
}

export async function sendToUser(env, userId, message, fetchImpl = fetch) {
  const subs = (await env.DB.prepare(`SELECT id, endpoint, p256dh, auth FROM push_subs WHERE user_id = ?1`).bind(userId).all()).results;
  let ok = 0;
  for (const sub of subs) {
    const outcome = await sendPush(env, sub, message, { fetchImpl });
    if (outcome === "ok") ok++;
    if (outcome === "weg") await env.DB.prepare(`DELETE FROM push_subs WHERE id = ?1`).bind(sub.id).run();
  }
  return subs.length ? (ok ? "verstuurd" : "mislukt") : "geen_apparaat";
}
