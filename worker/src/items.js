// Wat een ingelogde gebruiker ziet: zijn lijst en de details per item.
import { MAX_ACTIVE_OFFERS, MAX_WATCHES_PER_USER, VERDICT_DAYS } from "./config.js";
import { HttpError } from "./http.js";
import { resolveProductUrl, shopFromUrl, shopLabel } from "./shops.js";
import { lowestNow, seriesStats, shiftDay, weekDelta } from "./stats.js";
import { localDay } from "./time.js";
import { verdict } from "./verdict.js";

const OFFER_COLUMNS = `
  o.id, o.product_id, o.shop, o.url, o.last_status, o.last_checked_at,
  (SELECT status FROM price_points p WHERE p.offer_id = o.id ORDER BY checked_at DESC LIMIT 1) AS last_point_status,
  (SELECT price_cents FROM price_points p WHERE p.offer_id = o.id ORDER BY checked_at DESC LIMIT 1) AS last_price,
  (SELECT in_stock FROM price_points p WHERE p.offer_id = o.id ORDER BY checked_at DESC LIMIT 1) AS last_in_stock,
  (SELECT checked_at FROM price_points p WHERE p.offer_id = o.id AND status = 'ok' ORDER BY checked_at DESC LIMIT 1) AS last_ok_at,
  (SELECT price_cents FROM price_points p WHERE p.offer_id = o.id AND status = 'ok' ORDER BY checked_at DESC LIMIT 1) AS last_ok_price`;

// productFilter: SQL die product-id's oplevert, met ?2 als parameter. Geen lange IN-lijst: D1 staat
// hooguit 100 parameters per query toe.
async function dailyLows(db, productFilter, param, fromDay) {
  const rows = (
    await db
      .prepare(
        `SELECT o.product_id, d.day, min(d.min_cents) AS low FROM price_daily d JOIN offers o ON o.id = d.offer_id
         WHERE d.day >= ?1 AND o.active = 1 AND o.product_id IN (${productFilter}) GROUP BY o.product_id, d.day ORDER BY d.day`,
      )
      .bind(fromDay, param)
      .all()
  ).results;
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.product_id)) map.set(r.product_id, []);
    map.get(r.product_id).push({ day: r.day, low: r.low });
  }
  return map;
}

// Oordeel per item, op de geschiedenis van de winkel die nu het goedkoopst is. Een oordeel over een duurdere winkel
// zou misleiden. Per winkel één rij met de reeks als tekst: scheelt duizenden rijen heen en weer.
async function verdicts(db, bests, today) {
  const ids = bests.filter(Boolean).map((b) => b.offerId).slice(0, 90);
  if (!ids.length) return new Map();
  const rows = (
    await db
      .prepare(
        `SELECT offer_id, group_concat(day || ':' || min_cents) AS days FROM price_daily
         WHERE day >= ?1 AND day < ?2 AND offer_id IN (${ids.map((_, i) => `?${i + 3}`).join(",")}) GROUP BY offer_id`,
      )
      .bind(shiftDay(today, -VERDICT_DAYS), today, ...ids)
      .all()
  ).results;
  const history = new Map(
    rows.map((r) => [
      r.offer_id,
      r.days
        .split(",")
        .map((x) => ({ day: x.slice(0, 10), low: Number(x.slice(11)) }))
        .sort((a, b) => (a.day < b.day ? -1 : 1)),
    ]),
  );
  return new Map(bests.filter(Boolean).map((b) => [b.offerId, verdict(b.cents, history.get(b.offerId) ?? [], today)]));
}

const REFUSED = ["geblokkeerd", "robots"];

const WATCHED = "SELECT product_id FROM watches WHERE user_id = ?2";

export async function listItems(env, user, now) {
  const db = env.DB;
  const products = (
    await db
      .prepare(
        `SELECT p.id, p.name, p.image_url, w.target_cents FROM watches w JOIN products p ON p.id = w.product_id
         WHERE w.user_id = ?1 ORDER BY p.name COLLATE NOCASE`,
      )
      .bind(user.id)
      .all()
  ).results;
  const offers = (
    await db.prepare(`SELECT ${OFFER_COLUMNS} FROM offers o WHERE o.active = 1 AND o.product_id IN (SELECT product_id FROM watches WHERE user_id = ?1)`).bind(user.id).all()
  ).results;
  const today = localDay(now);
  const lows = await dailyLows(db, WATCHED, user.id, shiftDay(today, -8));

  const byProduct = new Map(products.map((p) => [p.id, offers.filter((o) => o.product_id === p.id)]));
  const bests = new Map(products.map((p) => [p.id, lowestNow(byProduct.get(p.id))]));
  const judged = await verdicts(db, [...bests.values()], today);
  const items = products.map((p) => {
    const mine = byProduct.get(p.id);
    const best = bests.get(p.id);
    return {
      id: p.id,
      name: p.name,
      shops: mine.length,
      price: best?.cents ?? null,
      shop: best?.shop ?? null,
      target: p.target_cents,
      pending: mine.every((o) => !o.last_point_status),
      // Weigert elke winkel, dan komt er nooit een prijs: dat hoort de gebruiker in de lijst te zien.
      refused: mine.length > 0 && mine.every((o) => REFUSED.includes(o.last_point_status)) ? mine[0].shop : null,
      verdict: best ? judged.get(best.offerId)?.kind ?? null : null,
      delta: weekDelta(best?.cents, lows.get(p.id) ?? [], today),
    };
  });
  const lastCheck = offers.reduce((max, o) => (o.last_checked_at && o.last_checked_at > max ? o.last_checked_at : max), "");
  const lastOk = offers.reduce((max, o) => (o.last_ok_at && o.last_ok_at > max ? o.last_ok_at : max), "");
  return { items, shops: offers.length, last_check: lastCheck || null, last_ok: lastOk || null };
}

export async function itemDetail(env, user, productId, now) {
  const db = env.DB;
  const product = await db
    .prepare(
      `SELECT p.id, p.name, p.ean, p.image_url, w.target_cents, w.alert_every_drop,
         (SELECT count(*) FROM watches x WHERE x.product_id = p.id) AS followers
       FROM watches w JOIN products p ON p.id = w.product_id
       WHERE w.user_id = ?1 AND p.id = ?2`,
    )
    .bind(user.id, productId)
    .first();
  if (!product) throw new HttpError(404, "Niet gevonden.");

  const offers = (await db.prepare(`SELECT ${OFFER_COLUMNS} FROM offers o WHERE o.active = 1 AND o.product_id = ?1 ORDER BY o.shop`).bind(productId).all()).results;
  const today = localDay(now);
  const series = (await dailyLows(db, "?2", productId, shiftDay(today, -89))).get(productId) ?? [];
  const best = lowestNow(offers);
  const judged = await verdicts(db, [best], today);

  return {
    id: product.id,
    name: product.name,
    ean: product.ean,
    target: product.target_cents,
    every_drop: product.alert_every_drop === 1,
    followers: product.followers,
    verdict: best ? judged.get(best.offerId) ?? null : null,
    price: best?.cents ?? null,
    shop: best?.shop ?? null,
    pending: offers.every((o) => !o.last_point_status),
    stats: seriesStats(series),
    series,
    offers: offers
      .map((o) => ({
        id: o.id,
        shop: o.shop,
        url: o.url,
        status: o.last_point_status,
        price: o.last_point_status === "ok" ? o.last_price : null,
        in_stock: o.last_point_status === "ok" && o.last_in_stock != null ? o.last_in_stock === 1 : null,
        checked_at: o.last_checked_at,
        last_ok_at: o.last_ok_at,
        last_ok_price: o.last_ok_price,
      }))
      .sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity)),
  };
}

// ---------- toevoegen, winkel erbij, niet meer volgen ----------

async function cleanUrl(input, fetchImpl) {
  const url = await resolveProductUrl(input, fetchImpl);
  if (!url) throw new HttpError(400, "Dat is geen winkellink die we kunnen volgen. Kopieer de link van de productpagina.");
  return url;
}

async function ensureCapacity(db) {
  const { n } = await db.prepare(`SELECT count(*) AS n FROM offers WHERE active = 1`).first();
  if (n >= MAX_ACTIVE_OFFERS) throw new HttpError(503, "Prijswacht volgt al zoveel winkels als hij aankan. Haal eerst iets anders uit je lijst.");
}

// Link plakken: bestaat de winkellink al, dan volg je dat item (met zijn geschiedenis). Anders een nieuw item.
export async function addItem(env, user, body, now, fetchImpl = fetch) {
  const db = env.DB;
  const url = await cleanUrl(body?.url, fetchImpl);
  const { n } = await db.prepare(`SELECT count(*) AS n FROM watches WHERE user_id = ?1`).bind(user.id).first();
  if (n >= MAX_WATCHES_PER_USER) throw new HttpError(400, `Je volgt al ${MAX_WATCHES_PER_USER} items. Haal er eerst een uit je lijst.`);

  let offer = await db.prepare(`SELECT id, product_id, active FROM offers WHERE url = ?1`).bind(url).first();
  let existing = !!offer;
  // Uit staat terwijl het item nog andere winkels heeft: iemand haalde deze link daar weg. Dan niet terug bij dat item,
  // maar een eigen item, met de prijzen die er al waren. Is het toch hetzelfde product, dan voegt de EAN ze weer samen.
  const removed = offer && !offer.active && (await db.prepare(`SELECT 1 FROM offers WHERE product_id = ?1 AND active = 1`).bind(offer.product_id).first());
  if (removed) {
    await ensureCapacity(db);
    const product = await db.prepare(`INSERT INTO products (name, named, created_at) VALUES (?1, 0, ?2) RETURNING id`).bind(`Nieuw item bij ${shopLabel(shopFromUrl(url))}`, now).first();
    const moved = await db
      .prepare(`UPDATE offers SET product_id = ?2, active = 1, last_checked_at = NULL, fail_count = 0 WHERE id = ?1 AND product_id = ?3 AND active = 0 RETURNING product_id`)
      .bind(offer.id, product.id, offer.product_id)
      .first();
    if (moved) {
      existing = false;
    } else {
      // Iemand anders voegde dezelfde weggehaalde link net tegelijk toe: volg dat item.
      await db.prepare(`DELETE FROM products WHERE id = ?1`).bind(product.id).run();
    }
    offer = moved ?? (await db.prepare(`SELECT product_id FROM offers WHERE id = ?1`).bind(offer.id).first());
  } else if (!offer) {
    await ensureCapacity(db);
    const shop = shopFromUrl(url);
    const product = await db.prepare(`INSERT INTO products (name, named, created_at) VALUES (?1, 0, ?2) RETURNING id`).bind(`Nieuw item bij ${shopLabel(shop)}`, now).first();
    offer = await db
      .prepare(`INSERT INTO offers (product_id, shop, url, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (url) DO NOTHING RETURNING id, product_id, active`)
      .bind(product.id, shop, url, now)
      .first();
    if (!offer) {
      // Iemand anders plakte dezelfde link net tegelijk.
      await db.prepare(`DELETE FROM products WHERE id = ?1`).bind(product.id).run();
      offer = await db.prepare(`SELECT id, product_id, active FROM offers WHERE url = ?1`).bind(url).first();
      existing = true;
    }
  } else if (!offer.active) {
    await ensureCapacity(db);
    await db
      .prepare(
        `UPDATE offers SET active = 1, last_checked_at = NULL, fail_count = 0
         WHERE product_id = ?1 AND (id = ?2 OR NOT EXISTS (SELECT 1 FROM watches WHERE product_id = ?1))`,
      )
      .bind(offer.product_id, offer.id)
      .run();
  }
  await db.prepare(`INSERT OR IGNORE INTO watches (user_id, product_id, created_at) VALUES (?1, ?2, ?3)`).bind(user.id, offer.product_id, now).run();
  return { id: offer.product_id, existing };
}

// Nog een winkel bij een item dat je al volgt.
export async function addShop(env, user, productId, body, now, fetchImpl = fetch) {
  const db = env.DB;
  const watch = await db.prepare(`SELECT 1 FROM watches WHERE user_id = ?1 AND product_id = ?2`).bind(user.id, productId).first();
  if (!watch) throw new HttpError(404, "Niet gevonden.");
  const url = await cleanUrl(body?.url, fetchImpl);
  const offer = await db.prepare(`SELECT id, product_id, active FROM offers WHERE url = ?1`).bind(url).first();
  if (offer?.active && offer.product_id === productId) return { id: productId };
  if (offer?.active) throw new HttpError(409, "Die link hoort al bij een ander item in prijswacht.");
  await ensureCapacity(db);
  if (offer) {
    // Niemand volgt deze winkel nog: de link verhuist hierheen, met de prijzen die er al waren.
    await db.prepare(`UPDATE offers SET product_id = ?2, active = 1, last_checked_at = NULL, fail_count = 0 WHERE id = ?1`).bind(offer.id, productId).run();
  } else {
    await db.prepare(`INSERT INTO offers (product_id, shop, url, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (url) DO NOTHING`).bind(productId, shopFromUrl(url), url, now).run();
  }
  return { id: productId };
}

// Niet meer volgen. Volgt niemand het meer, dan stopt het ophalen; de geschiedenis blijft bewaard.
export async function unwatch(env, user, productId) {
  const db = env.DB;
  await db.batch([
    db.prepare(`DELETE FROM watches WHERE user_id = ?1 AND product_id = ?2`).bind(user.id, productId),
    db.prepare(`UPDATE offers SET active = 0 WHERE product_id = ?1 AND NOT EXISTS (SELECT 1 FROM watches WHERE product_id = ?1)`).bind(productId),
  ]);
}

// Eén winkel van een item halen, bijvoorbeeld na een verkeerd geplakte link. De laatste blijft: daarvoor is ontvolgen.
export async function removeShop(env, user, productId, offerId) {
  const db = env.DB;
  const { n, mine, others } = await db
    .prepare(
      `SELECT count(*) AS n, coalesce(sum(id = ?3), 0) AS mine, (SELECT count(*) FROM watches WHERE product_id = ?2 AND user_id <> ?1) AS others FROM offers
       WHERE product_id = ?2 AND active = 1 AND EXISTS (SELECT 1 FROM watches WHERE user_id = ?1 AND product_id = ?2)`,
    )
    .bind(user.id, productId, offerId)
    .first();
  if (!mine) throw new HttpError(404, "Niet gevonden.");
  if (n < 2) throw new HttpError(400, "Dit is de enige winkel. Stop met volgen als je hem niet meer wilt.");
  if (others && !user.isAdmin) throw new HttpError(403, "Anderen volgen dit item ook. Vraag Mathijs om de winkel weg te halen.");
  await db.batch([
    db.prepare(`UPDATE offers SET active = 0 WHERE id = ?1`).bind(offerId),
    // De EAN kan van deze winkel komen. Laat de winkels die overblijven hem opnieuw bepalen.
    db.prepare(`UPDATE products SET ean = NULL WHERE id = ?1`).bind(productId),
  ]);
}

// Doelprijs en of elke daling gemeld wordt.
export async function saveWatch(env, user, productId, body) {
  const target = body.target ?? null;
  if (target !== null && !(Number.isInteger(target) && target > 0 && target < 10_000_000)) throw new HttpError(400, "Dat is geen geldige doelprijs.");
  const row = await env.DB.prepare(`UPDATE watches SET target_cents = ?3, alert_every_drop = ?4 WHERE user_id = ?1 AND product_id = ?2 RETURNING product_id`)
    .bind(user.id, productId, target, body.every_drop === false ? 0 : 1)
    .first();
  if (!row) throw new HttpError(404, "Niet gevonden.");
}
