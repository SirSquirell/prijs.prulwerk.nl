import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { alertKind, alertMessage, euro, isQuiet, queueAlerts, queueWatchdog, sendNextAlert } from "../src/alerts.js";
import { revokeUser } from "../src/auth.js";
import { b64url, fromB64url } from "../src/crypto.js";
import { mergeByEan, saveResult } from "../src/db.js";
import { encrypt, publicKey, subscribe, validSubscription } from "../src/push.js";

const RFC = {
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
};
const sub = (n = 1) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys: RFC });

// 9 oktober 2026, 12:00 in Amsterdam
const T = (uur, dag = 9) => `2026-10-${String(dag).padStart(2, "0")}T${String(uur).padStart(2, "0")}:00:00Z`;
let e;

beforeEach(async () => {
  const jwk = await crypto.subtle.exportKey("jwk", (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])).privateKey);
  e = { DB: env.DB, ORIGIN: "https://prijs.prulwerk.nl", VAPID_JWK: JSON.stringify(jwk) };
  for (const t of ["alerts", "push_subs", "watches", "sessions", "passkeys", "invites", "price_points", "price_daily", "offers", "products", "users"]) await env.DB.prepare(`DELETE FROM ${t}`).run();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO users (id, name, webauthn_id, is_admin, created_at) VALUES (1, 'Mathijs', 'w1', 1, '2026-09-01T00:00:00Z'), (2, 'Sanne', 'w2', 0, '2026-09-01T00:00:00Z')"),
    env.DB.prepare("INSERT INTO products (id, name, created_at) VALUES (1, 'Sony', '2026-09-01T00:00:00Z')"),
    env.DB.prepare("INSERT INTO offers (id, product_id, shop, url, created_at) VALUES (1, 1, 'coolblue', 'https://a', '2026-09-01T00:00:00Z'), (2, 1, 'amazon', 'https://b', '2026-09-01T00:00:00Z')"),
    env.DB.prepare("INSERT INTO watches (user_id, product_id, created_at) VALUES (1, 1, '2026-09-01T00:00:00Z')"),
  ]);
  await subscribe(e, { id: 1 }, { subscription: sub() }, "2026-09-01T00:00:00Z");
});

// Een check zoals de cron hem doet.
async function check(offerId, euros, now, extra = {}) {
  const offer = { id: offerId, product_id: 1, shop: offerId === 1 ? "coolblue" : "amazon" };
  const r = await saveResult(env.DB, offer, { status: euros == null ? "fout" : "ok", priceCents: euros == null ? null : Math.round(euros * 100), inStock: true, ...extra }, now);
  await queueAlerts(env.DB, offer, r, now);
}
const alerts = async () => (await env.DB.prepare("SELECT kind, price_cents, shop, outcome FROM alerts ORDER BY id").all()).results;
const target = (cents, every = 1) => env.DB.prepare("UPDATE watches SET target_cents = ?1, alert_every_drop = ?2").bind(cents, every).run();

function mailbox(status = 201) {
  const f = async (url, init) => {
    f.sent.push({ url, init });
    return new Response(null, { status });
  };
  f.sent = [];
  return f;
}

describe("wanneer melden", () => {
  it("eerste prijs en ruis geven niets, een echte daling wel", async () => {
    await check(1, 300, T(8));
    await check(1, 299, T(11));
    expect(await alerts()).toEqual([]);
    await check(1, 290, T(14));
    expect(await alerts()).toMatchObject([{ kind: "daling", price_cents: 29000, shop: "coolblue" }]);
  });

  it("kruipende daling: opgeteld meer dan 2% telt ook", async () => {
    for (let d = 1; d <= 3; d++) await check(1, 300 - d * 2.5, T(10, d));
    expect(await alerts()).toEqual([]);
    await check(1, 291, T(10, 4));
    expect(await alerts()).toHaveLength(1);
  });

  it("heen en weer springen meldt maar één keer", async () => {
    await check(1, 300, T(5));
    await check(1, 280, T(8));
    await sendNextAlert(e, T(8), mailbox());
    await check(1, 300, T(11));
    await check(1, 280, T(14));
    expect(await alerts()).toHaveLength(1);
    await check(1, 270, T(17));
    expect(await alerts()).toHaveLength(2);
  });

  it("goedkoopste winkel valt even uit en komt terug: geen daling", async () => {
    await check(1, 280, T(5));
    await check(2, 350, T(5));
    await check(1, null, T(8));
    await check(2, 350, T(8));
    await check(1, 280, T(11));
    expect(await alerts()).toEqual([]);
  });

  it("daling bij de duurdere winkel, of een nieuwe winkel erbij: niets", async () => {
    await check(1, 280, T(5));
    await check(2, 350, T(6));
    await check(2, 320, T(9));
    expect(await alerts()).toEqual([]);
  });

  it("doelprijs meldt altijd, ook bij een klein stapje en zonder 'elke daling'", async () => {
    await target(29900, 0);
    await check(1, 300, T(5));
    await check(1, 299, T(8));
    expect(await alerts()).toMatchObject([{ kind: "doel", price_cents: 29900 }]);
    await check(1, 250, T(11));
    expect(await alerts()).toHaveLength(1);
  });

  it("een eerdere daling houdt de doelprijs niet tegen", () => {
    const base = { price: 27900, reference: 28000, everyDrop: true, lastTarget: null, aboveSince: false };
    expect(alertKind({ ...base, target: 28000 })).toBe("doel");
    expect(alertKind({ ...base, target: null })).toBeNull();
  });

  it("uitverkocht telt niet, en zonder apparaat ook niet", async () => {
    await check(1, 300, T(5));
    await check(1, 200, T(8), { inStock: false });
    expect(await alerts()).toEqual([]);
    await env.DB.prepare("DELETE FROM push_subs").run();
    await check(1, 200, T(11));
    expect(await alerts()).toEqual([]);
  });

  it("een daling van voordat je het volgde meldt niet", async () => {
    await env.DB.prepare("UPDATE watches SET created_at = ?1").bind(T(6, 9)).run();
    await check(1, 350, T(10, 7));
    await check(1, 300, T(10, 8));
    await check(1, 300, T(10, 9));
    expect((await alerts()).filter((a) => a.price_cents === 30000)).toEqual([]);
  });
});

describe("gevallen uit de QA-review", () => {
  it("een blijvende daling meldt na een week niet nog eens", async () => {
    await check(1, 320, T(5, 5));
    await check(1, 280, T(12, 5));
    await sendNextAlert(e, T(12, 5), mailbox());
    for (let d = 6; d <= 20; d++) for (const h of [6, 15]) await check(1, 280, T(h, d));
    expect(await alerts()).toHaveLength(1);
  });

  it("doelprijs 's nachts gehaald en om 08:00 iets hoger maar nog onder het doel: toch gemeld", async () => {
    await target(30000, 0);
    await check(1, 320, T(18));
    await check(1, 290, T(23));
    await check(1, 295, T(5, 10));
    const f = mailbox();
    expect(await sendNextAlert(e, T(6, 10), f)).toBe(true);
    expect(f.sent).toHaveLength(1);
  });

  it("doelmelding vervalt door een mislukte check: komt bij de volgende prijs alsnog", async () => {
    await target(30000, 0);
    await check(1, 320, T(18));
    await check(1, 290, T(23));
    await check(1, null, T(5, 10));
    const f = mailbox();
    await sendNextAlert(e, T(6, 10), f);
    expect(f.sent).toHaveLength(0);
    await check(1, 290, T(8, 10));
    await sendNextAlert(e, T(8, 10), f);
    expect(f.sent).toHaveLength(1);
    await check(1, 285, T(11, 10));
    expect((await alerts()).filter((a) => a.outcome !== "vervallen")).toHaveLength(1);
  });

  it("weer op voorraad onder de doelprijs meldt", async () => {
    await target(30000, 0);
    await check(1, 290, T(5), { inStock: false });
    expect(await alerts()).toEqual([]);
    await check(1, 290, T(8));
    expect(await alerts()).toMatchObject([{ kind: "doel" }]);
  });

  it("weken later opnieuw onder het doel meldt opnieuw", async () => {
    await target(30000, 0);
    await check(1, 290, T(8, 1));
    await sendNextAlert(e, T(8, 1), mailbox());
    await check(1, 350, T(8, 5));
    await check(1, 290, T(8, 20));
    expect(await alerts()).toHaveLength(2);
  });

  it("een piek van één check is geen 'was'", async () => {
    await check(1, 298, T(8, 8));
    await check(1, 899, T(5));
    await check(1, 298, T(8));
    await check(1, 298, T(11));
    expect(await alerts()).toEqual([]);
  });

  it("meldingen net aangezet: geen oud nieuws, ook niet na het openen van het accountscherm", async () => {
    await env.DB.prepare("DELETE FROM push_subs").run();
    await check(1, 320, T(8, 6));
    await check(1, 270, T(8, 7));
    await subscribe(e, { id: 1 }, { subscription: sub() }, T(7, 9));
    await check(1, 300, T(8, 9));
    expect(await alerts()).toEqual([]);
    await subscribe(e, { id: 1 }, { subscription: sub() }, T(9, 9));
    expect((await env.DB.prepare("SELECT created_at FROM push_subs").first()).created_at).toBe(T(7, 9));
  });

  it("accessoire erbij geplakt: de eerste prijs onder de helft van de andere winkel wacht op een tweede check", async () => {
    await target(30000);
    await check(1, 350, T(5));
    await check(2, 20, T(6));
    expect(await alerts()).toEqual([]);
    expect((await env.DB.prepare("SELECT status FROM price_points WHERE offer_id = 2").first()).status).toBe("bevestigen");
  });

  it("doel verlaagd terwijl er een melding klaarligt: vervalt", async () => {
    await target(30000, 0);
    await check(1, 350, T(18));
    await check(1, 290, T(22));
    await target(25000, 0);
    await check(1, 290, T(5, 10));
    const f = mailbox();
    await sendNextAlert(e, T(6, 10), f);
    expect(f.sent).toHaveLength(0);
  });

  it("storing bij de pushdienst: één keer opnieuw", async () => {
    await check(1, 350, T(5));
    await check(1, 280, T(8));
    const stuk = mailbox(503);
    await sendNextAlert(e, T(8), stuk);
    await sendNextAlert(e, T(8), stuk);
    expect(await sendNextAlert(e, T(8), stuk)).toBe(false);
    expect(stuk.sent).toHaveLength(2);
    expect((await alerts())[0].outcome).toBe("mislukt");
  });
});

describe("versturen", () => {
  beforeEach(async () => {
    await check(1, 350, T(5));
  });

  it("stuurt één versleutelde melding en daarna niets meer", async () => {
    await check(1, 280, T(8));
    const f = mailbox();
    expect(await sendNextAlert(e, T(8), f)).toBe(true);
    expect(await sendNextAlert(e, T(8), f)).toBe(false);
    expect(f.sent).toHaveLength(1);
    const { headers, body } = f.sent[0].init;
    expect(headers["Content-Encoding"]).toBe("aes128gcm");
    expect(headers.Authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=B[\w-]{86}$/);
    expect(new TextDecoder().decode(body)).not.toContain("Sony");
    expect((await alerts())[0].outcome).toBe("verstuurd");
  });

  it("stille uren: wachten tot 08:00, dan met de prijs van dat moment", async () => {
    await check(1, 280, T(21)); // 23:00 in Amsterdam
    const f = mailbox();
    expect(await sendNextAlert(e, T(21), f)).toBe(false);
    await check(1, 270, T(4, 10));
    expect(await alerts()).toMatchObject([{ price_cents: 27000 }]);
    expect(await sendNextAlert(e, T(5, 10), f)).toBe(false); // 07:00
    expect(await sendNextAlert(e, T(6, 10), f)).toBe(true); // 08:00
    expect(f.sent).toHaveLength(1);
  });

  it("prijs intussen weer hoger, te oud of niet meer gevolgd: vervalt", async () => {
    const f = mailbox();
    await check(1, 280, T(8));
    await check(1, 350, T(11));
    await sendNextAlert(e, T(11), f);
    expect((await alerts())[0].outcome).toBe("vervallen");
    await check(1, 270, T(12));
    await sendNextAlert(e, T(19), f); // laatste check 7 uur oud
    expect((await alerts())[1].outcome).toBe("vervallen");
    await check(1, 260, T(20));
    await env.DB.prepare("DELETE FROM watches").run();
    await sendNextAlert(e, T(20), f);
    expect(f.sent).toHaveLength(0);
  });

  it("verlopen abonnement wordt opgeruimd", async () => {
    await check(1, 280, T(8));
    await sendNextAlert(e, T(8), mailbox(410));
    expect((await env.DB.prepare("SELECT count(*) AS n FROM push_subs").first()).n).toBe(0);
    await sendNextAlert(e, T(8), mailbox(410));
    expect((await alerts())[0].outcome).toBe("geen_apparaat");
  });

  it("intrekken haalt ook de meldingen weg; samenvoegen neemt ze mee", async () => {
    await subscribe(e, { id: 2 }, { subscription: sub(2) }, T(1));
    await revokeUser(e, { id: 1 }, 2);
    expect((await env.DB.prepare("SELECT count(*) AS n FROM push_subs WHERE user_id = 2").first()).n).toBe(0);
    await check(1, 280, T(8));
    await env.DB.prepare("INSERT INTO products (id, name, ean, created_at) VALUES (9, 'Sony', '4548736173293', 'x')").run();
    expect(await mergeByEan(env.DB, 1, "4548736173293")).toBe(9);
    expect((await env.DB.prepare("SELECT product_id FROM alerts").first()).product_id).toBe(9);
  });
});

describe("teksten", () => {
  const m = (x) => alertMessage({ kind: "daling", product_id: 1, name: "Sony", price: 27900, was_cents: 34900, shop: "coolblue", ...x }).body;
  it("zegt wat er is, en niet meer dan we weten", () => {
    expect(m({})).toBe("€ 279 bij Coolblue, was € 349.");
    expect(m({ kind: "doel", target: 29900 })).toBe("€ 279 bij Coolblue. Onder je doelprijs van € 299.");
    expect(m({ verdict: { kind: "echte_deal", days: 24 } })).toContain("Echte deal, laagste in 24 dagen.");
    expect(m({ verdict: { kind: "nep_korting", before: 27500 } })).toContain("Nep-korting, hij was eerst € 275.");
    expect(euro(123456789)).toBe("€ 1.234.567,89");
  });
  it("stille uren in Nederlandse tijd, ook in de winter", () => {
    expect(isQuiet("2026-07-01T06:00:00Z")).toBe(false); // 08:00 zomertijd
    expect(isQuiet("2026-12-01T06:59:00Z")).toBe(true); // 07:59 wintertijd
    expect(isQuiet("2026-12-01T22:00:00Z")).toBe(true); // 23:00
    expect(isQuiet("2026-12-01T21:59:00Z")).toBe(false);
  });
});

describe("bewaking", () => {
  it("een etmaal zonder prijs: één melding per week, alleen aan de beheerder", async () => {
    await subscribe(e, { id: 2 }, { subscription: sub(2) }, T(1));
    await check(1, 300, T(7, 7));
    expect(await queueWatchdog(env.DB, T(7, 8))).toBe(false);
    await check(1, null, T(7, 9));
    expect(await queueWatchdog(env.DB, T(7, 9))).toBe(true);
    await queueWatchdog(env.DB, T(7, 10));
    expect((await env.DB.prepare("SELECT user_id, kind FROM alerts").all()).results).toEqual([{ user_id: 1, kind: "bewaking" }]);
    const f = mailbox();
    expect(await sendNextAlert(e, T(8, 10), f)).toBe(true);
    expect(f.sent).toHaveLength(1);
  });
});

describe("web push", () => {
  it("versleutelt precies zoals het voorbeeld in RFC 8291", async () => {
    const pub = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
    const raw = fromB64url(pub);
    const jwk = { kty: "EC", crv: "P-256", x: b64url(raw.slice(1, 33)), y: b64url(raw.slice(33)), ext: true };
    const curve = { name: "ECDH", namedCurve: "P-256" };
    const keys = {
      publicKey: await crypto.subtle.importKey("jwk", jwk, curve, true, []),
      privateKey: await crypto.subtle.importKey("jwk", { ...jwk, d: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw" }, curve, false, ["deriveBits"]),
    };
    const out = await encrypt("When I grow up, I want to be a watermelon", RFC, { keys, salt: fromB64url("DGv6ra1nlYgDCS1FRnbzlw") });
    expect(b64url(out)).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
  });

  it("alleen bekende pushdiensten", () => {
    const v = (endpoint, keys = RFC) => validSubscription({ endpoint, keys });
    expect(v("https://web.push.apple.com/abc")).toBeTruthy();
    expect(v("https://updates.push.services.mozilla.com/wpush/v2/x")).toBeTruthy();
    expect(v("https://db5p.notify.windows.com/w/?token=x")).toBeTruthy();
    for (const bad of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.kwaad.nl/x", "https://kwaadpush.apple.com.nl/", "https://localhost/", "https://evilpush.apple.com/", "x"]) expect(v(bad)).toBeNull();
    expect(v("https://web.push.apple.com/abc", { p256dh: "AA", auth: "AA" })).toBeNull();
    expect(publicKey(e)).toHaveLength(87);
  });

  it("hooguit vijf apparaten per persoon", async () => {
    for (let i = 2; i <= 8; i++) await subscribe(e, { id: 1 }, { subscription: sub(i) }, T(i));
    expect((await env.DB.prepare("SELECT count(*) AS n FROM push_subs").first()).n).toBe(5);
  });
});
