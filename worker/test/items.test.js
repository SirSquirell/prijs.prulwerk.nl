import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth.js";
import worker, { runChecks } from "../src/index.js";
import { addItem } from "../src/items.js";

// Sessies lopen af tegen de echte klok, dus geen vaste datum: anders valt deze test na 30 dagen om.
const NOW = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
const ld = (name, price, gtin) =>
  `<html><head><title>${name} | Winkel</title></head><body><script type="application/ld+json">${JSON.stringify({
    "@type": "Product",
    name,
    gtin13: gtin,
    image: "https://img.example/x.jpg",
    offers: { "@type": "Offer", price, priceCurrency: "EUR", availability: "InStock" },
  })}</script></body></html>`;

const CB = "https://www.coolblue.nl/product/1/switch-2.html";
const MM = "https://www.mediamarkt.nl/nl/product/_switch-2-123.html";
const EAN = "4548736173293";

function shops(pages) {
  return async (url) => {
    const u = String(url);
    if (u.endsWith("/robots.txt")) return new Response("", { status: 200 });
    const p = pages[u];
    return p ? new Response(p, { headers: { "content-type": "text/html" } }) : new Response("weg", { status: 404 });
  };
}

async function call(path, token, { body, method } = {}) {
  const headers = { Origin: "https://prijs.prulwerk.nl", Authorization: `Bearer ${token}` };
  if (body) headers["Content-Type"] = "application/json";
  const res = await worker.fetch(new Request(`https://api.test${path}`, { method: method ?? (body ? "POST" : "GET"), headers, body: body ? JSON.stringify(body) : undefined }), env);
  return { status: res.status, body: await res.json() };
}

let mathijs;
let sanne;
beforeEach(async () => {
  for (const t of ["watches", "sessions", "passkeys", "invites", "users", "price_points", "price_daily", "robots", "offers", "products"]) {
    await env.DB.prepare(`DELETE FROM ${t}`).run();
  }
  await env.DB.batch([
    env.DB.prepare("INSERT INTO users (id, name, webauthn_id, is_admin, created_at) VALUES (1, 'Mathijs', 'w1', 1, ?1)").bind(NOW),
    env.DB.prepare("INSERT INTO users (id, name, webauthn_id, is_admin, created_at) VALUES (2, 'Sanne', 'w2', 0, ?1)").bind(NOW),
  ]);
  mathijs = await createSession(env.DB, 1, "test", NOW);
  sanne = await createSession(env.DB, 2, "test", NOW);
});

// Elke cron-aanroep doet één aanbieding; draai er een paar.
async function cron(pages, n = 3) {
  for (let i = 0; i < n; i++) await runChecks(env, NOW, shops(pages));
}

describe("link plakken", () => {
  it("nieuw item: tijdelijke naam, na de eerste check de echte naam en prijs", async () => {
    const added = await call("/api/items", mathijs, { body: { url: `bekijk dit: ${CB}?utm_source=app` } });
    expect(added.status).toBe(200);
    let list = (await call("/api/items", mathijs)).body;
    expect(list.items[0]).toMatchObject({ name: "Nieuw item bij Coolblue", price: null, pending: true });

    await cron({ [CB]: ld("Nintendo Switch 2", 469, EAN) }, 1);
    list = (await call("/api/items", mathijs)).body;
    expect(list.items[0]).toMatchObject({ name: "Nintendo Switch 2", price: 46900, shop: "coolblue", pending: false });
    const p = await env.DB.prepare("SELECT ean, image_url, named FROM products").first();
    expect(p).toEqual({ ean: EAN, image_url: "https://img.example/x.jpg", named: 1 });
  });

  it("dezelfde link bij een vriend: hetzelfde item, met de geschiedenis die er al is", async () => {
    const a = await call("/api/items", mathijs, { body: { url: CB } });
    const b = await call("/api/items", sanne, { body: { url: CB } });
    expect(b.body).toEqual({ id: a.body.id, existing: true });
    expect((await env.DB.prepare("SELECT count(*) AS n FROM offers").first()).n).toBe(1);
  });

  it("zelfde EAN bij een andere winkel: één item met twee winkels, beide mensen volgen het", async () => {
    const a = await call("/api/items", mathijs, { body: { url: CB } });
    await call("/api/items", sanne, { body: { url: MM } });
    await cron({ [CB]: ld("Nintendo Switch 2", 469, EAN), [MM]: ld("Nintendo Switch 2 console", 459, EAN) }, 2);

    expect((await env.DB.prepare("SELECT count(*) AS n FROM products").first()).n).toBe(1);
    for (const token of [mathijs, sanne]) {
      const list = (await call("/api/items", token)).body;
      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject({ id: a.body.id, shops: 2, price: 45900, shop: "mediamarkt" });
    }
  });

  it("winkel erbij plakken bij een item", async () => {
    const a = await call("/api/items", mathijs, { body: { url: CB } });
    expect((await call(`/api/items/${a.body.id}/winkels`, mathijs, { body: { url: MM } })).status).toBe(200);
    expect((await call(`/api/items/${a.body.id}`, mathijs)).body.offers).toHaveLength(2);
    // niet bij een item dat je niet volgt
    expect((await call(`/api/items/${a.body.id}/winkels`, sanne, { body: { url: MM } })).status).toBe(404);
  });

  it("niet meer volgen: ophalen stopt als niemand het volgt, de geschiedenis blijft", async () => {
    const a = await call("/api/items", mathijs, { body: { url: CB } });
    await cron({ [CB]: ld("Switch", 469, EAN) }, 1);
    await call("/api/items", sanne, { body: { url: CB } });

    await call(`/api/items/${a.body.id}`, mathijs, { method: "DELETE" });
    expect((await env.DB.prepare("SELECT active FROM offers").first()).active).toBe(1);
    await call(`/api/items/${a.body.id}`, sanne, { method: "DELETE" });
    expect((await env.DB.prepare("SELECT active FROM offers").first()).active).toBe(0);
    expect((await env.DB.prepare("SELECT count(*) AS n FROM price_points").first()).n).toBe(1);

    await call("/api/items", mathijs, { body: { url: CB } });
    expect((await env.DB.prepare("SELECT active, last_checked_at FROM offers").first())).toEqual({ active: 1, last_checked_at: null });
  });

  it("geen winkellink: duidelijke fout", async () => {
    const r = await call("/api/items", mathijs, { body: { url: "kijk hier eens naar" } });
    expect(r.status).toBe(400);
    expect(r.body.fout).toContain("geen winkellink");
  });

  it("zonder inloggen kan niemand iets toevoegen", async () => {
    expect((await call("/api/items", "x".repeat(43), { body: { url: CB } })).status).toBe(401);
  });

  it("korte link uit de amazon-app wordt eerst gevolgd", async () => {
    const f = async (url) => {
      expect(url).toBe("https://amzn.eu/d/abc123");
      return new Response(null, { status: 301, headers: { Location: "https://www.amazon.nl/dp/B0F2TT8Q7M?ref_=cm_sw_r" } });
    };
    await addItem(env, { id: 1 }, { url: "Kijk https://amzn.eu/d/abc123" }, NOW, f);
    expect(await env.DB.prepare("SELECT shop, url FROM offers").first()).toEqual({ shop: "amazon", url: "https://www.amazon.nl/dp/B0F2TT8Q7M" });
    const dood = async () => new Response("", { status: 404 });
    await expect(addItem(env, { id: 1 }, { url: "https://a.co/d/x" }, NOW, dood)).rejects.toMatchObject({ status: 400 });
  });

  it("andere EAN bij hetzelfde item geplakt: die prijs telt niet", async () => {
    const a = await call("/api/items", mathijs, { body: { url: CB } });
    await cron({ [CB]: ld("Switch 2", 469, EAN) }, 1);
    await call(`/api/items/${a.body.id}/winkels`, mathijs, { body: { url: MM } });
    await cron({ [CB]: ld("Switch 2", 469, EAN), [MM]: ld("Switch Lite", 199, "0012345678905") }, 1);
    const d = (await call(`/api/items/${a.body.id}`, mathijs)).body;
    expect(d).toMatchObject({ price: 46900, shop: "coolblue" });
    expect(d.offers.find((o) => o.shop === "mediamarkt")).toMatchObject({ status: "ander_product", price: null });
  });

  it("winkel weghalen; de laatste niet, en andermans item niet", async () => {
    const a = await call("/api/items", mathijs, { body: { url: CB } });
    await call(`/api/items/${a.body.id}/winkels`, mathijs, { body: { url: MM } });
    const offers = (await call(`/api/items/${a.body.id}`, mathijs)).body.offers;
    const mm = offers.find((o) => o.shop === "mediamarkt").id;
    expect((await call(`/api/items/${a.body.id}/winkels/${mm}`, sanne, { method: "DELETE" })).status).toBe(404);
    expect((await call(`/api/items/${a.body.id}/winkels/${mm}`, mathijs, { method: "DELETE" })).status).toBe(200);
    const over = (await call(`/api/items/${a.body.id}`, mathijs)).body.offers;
    expect(over.map((o) => o.shop)).toEqual(["coolblue"]);
    expect((await call(`/api/items/${a.body.id}/winkels/${over[0].id}`, mathijs, { method: "DELETE" })).status).toBe(400);
    // opnieuw plakken zet hem weer aan
    await call(`/api/items/${a.body.id}/winkels`, mathijs, { body: { url: MM } });
    expect((await call(`/api/items/${a.body.id}`, mathijs)).body.offers).toHaveLength(2);
  });

  it("doelprijs bewaren, en alleen bij je eigen item", async () => {
    const a = await call("/api/items", mathijs, { body: { url: CB } });
    const put = (token, body) => call(`/api/items/${a.body.id}`, token, { method: "PUT", body });
    expect((await put(mathijs, { target: 29900, every_drop: false })).status).toBe(200);
    expect((await call(`/api/items/${a.body.id}`, mathijs)).body).toMatchObject({ target: 29900, every_drop: false });
    expect((await put(mathijs, { target: null })).status).toBe(200);
    expect((await call(`/api/items/${a.body.id}`, mathijs)).body).toMatchObject({ target: null, every_drop: true });
    expect((await put(mathijs, { target: -5 })).status).toBe(400);
    expect((await put(mathijs, { target: 1.5 })).status).toBe(400);
    expect((await put(sanne, { target: 100 })).status).toBe(404);
  });

  it("elke winkel weigert: dat staat in de lijst", async () => {
    await call("/api/items", mathijs, { body: { url: CB } });
    await runChecks(env, NOW, async (u) => new Response("", { status: String(u).endsWith("robots.txt") ? 200 : 403 }));
    expect((await call("/api/items", mathijs)).body.items[0]).toMatchObject({ refused: "coolblue", price: null, verdict: null });
  });

  it("weggehaalde verkeerde link opnieuw toevoegen: een eigen item, niet terug bij het oude", async () => {
    const { body } = await call("/api/items", mathijs, { body: { url: CB } });
    await call(`/api/items/${body.id}/winkels`, mathijs, { body: { url: MM } });
    const wrong = await env.DB.prepare("SELECT id FROM offers WHERE url = ?1").bind(MM).first();
    await call(`/api/items/${body.id}/winkels/${wrong.id}`, mathijs, { method: "DELETE" });

    const again = await call("/api/items", mathijs, { body: { url: MM } });
    expect(again.status).toBe(200);
    expect(again.body.id).not.toBe(body.id);
    expect(again.body.existing).toBe(false);
    const list = (await call("/api/items", mathijs)).body.items;
    expect(list.map((i) => i.shops)).toEqual([1, 1]);
  });

  it("weggehaalde link tegelijk door twee mensen toegevoegd: samen één item, geen leeg item", async () => {
    const { body } = await call("/api/items", mathijs, { body: { url: CB } });
    await call(`/api/items/${body.id}/winkels`, mathijs, { body: { url: MM } });
    const wrong = await env.DB.prepare("SELECT id FROM offers WHERE url = ?1").bind(MM).first();
    await call(`/api/items/${body.id}/winkels/${wrong.id}`, mathijs, { method: "DELETE" });

    const [a, b] = await Promise.all([
      call("/api/items", mathijs, { body: { url: MM } }),
      call("/api/items", sanne, { body: { url: MM } }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.id).toBe(b.body.id);
    expect([a.body.existing, b.body.existing].sort()).toEqual([false, true]);
    const { n } = await env.DB.prepare("SELECT count(*) AS n FROM products p WHERE NOT EXISTS (SELECT 1 FROM offers WHERE product_id = p.id)").first();
    expect(n).toBe(0);
  });

  it("verkeerde winkel weg: de goede wordt daarna gewoon geaccepteerd", async () => {
    const AMZ = "https://www.amazon.nl/dp/B0F2TT8Q7M";
    const noEan = `<script type="application/ld+json">{"@type":"Product","name":"Switch 2","offers":{"@type":"Offer","price":460}}</script>`;
    const pages = { [AMZ]: noEan, [CB]: ld("Switch Lite", 400, "0012345678905"), [MM]: ld("Switch 2", 459, EAN) };
    const a = await call("/api/items", mathijs, { body: { url: AMZ } });
    await cron(pages, 1);
    await call(`/api/items/${a.body.id}/winkels`, mathijs, { body: { url: CB } });
    await cron(pages, 1);
    const bad = (await call(`/api/items/${a.body.id}`, mathijs)).body.offers.find((o) => o.shop === "coolblue").id;
    await call(`/api/items/${a.body.id}/winkels/${bad}`, mathijs, { method: "DELETE" });
    await call(`/api/items/${a.body.id}/winkels`, mathijs, { body: { url: MM } });
    await cron(pages, 1);
    expect((await call(`/api/items/${a.body.id}`, mathijs)).body).toMatchObject({ price: 45900, shop: "mediamarkt" });
  });

  it("een volger kan geen winkel weghalen bij een item dat anderen ook volgen; de beheerder wel", async () => {
    const a = await call("/api/items", mathijs, { body: { url: CB } });
    await call("/api/items", sanne, { body: { url: CB } });
    await call(`/api/items/${a.body.id}/winkels`, mathijs, { body: { url: MM } });
    const d = (await call(`/api/items/${a.body.id}`, sanne)).body;
    expect(d.followers).toBe(2);
    const path = `/api/items/${a.body.id}/winkels/${d.offers[0].id}`;
    expect((await call(path, sanne, { method: "DELETE" })).status).toBe(403);
    expect((await call(path, mathijs, { method: "DELETE" })).status).toBe(200);
  });
});
