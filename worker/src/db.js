// Alle SQL op één plek.
import { BACKOFF_AFTER, BACKOFF_INTERVAL_MIN, CHECK_INTERVAL_MIN, SUSPECT_DROP, SUSPECT_RETRY_MIN } from "./config.js";
import { localDay, minutesAgo } from "./time.js";

// Pakt de aanbiedingen die aan de beurt zijn en zet ze meteen op "bezig".
// Stond een aanbieding nog op "bezig", dan is de vorige poging halverwege gestopt (bijv. CPU-limiet):
// die poging wordt alsnog als fout vastgelegd, zodat hij zichtbaar is en niet stil verdwijnt.
export async function claimDue(db, now, intervalMin, limit) {
  const due = await db
    .prepare(
      `SELECT o.id, o.product_id, o.shop, o.url, o.last_status, o.last_checked_at,
              CASE WHEN EXISTS (SELECT 1 FROM offers x WHERE x.product_id = o.product_id AND x.active = 1 AND x.id <> o.id) THEN p.ean END AS product_ean
       FROM offers o JOIN products p ON p.id = o.product_id
       WHERE o.active = 1 AND (o.last_checked_at IS NULL OR o.last_checked_at <= CASE WHEN o.fail_count >= ?3 THEN ?4 ELSE ?1 END)
       ORDER BY o.last_checked_at IS NOT NULL, o.last_checked_at
       LIMIT ?2`,
    )
    .bind(minutesAgo(now, intervalMin), limit, BACKOFF_AFTER, minutesAgo(now, BACKOFF_INTERVAL_MIN))
    .all();
  const offers = due.results ?? [];
  if (!offers.length) return [];

  const stmts = [];
  for (const o of offers) {
    if (o.last_status === "bezig") {
      stmts.push(
        db
          .prepare(`INSERT INTO price_points (offer_id, checked_at, status, detail) VALUES (?1, ?2, 'fout', 'afgebroken')`)
          .bind(o.id, o.last_checked_at),
      );
    }
    stmts.push(db.prepare(`UPDATE offers SET last_checked_at = ?2, last_status = 'bezig' WHERE id = ?1`).bind(o.id, now));
  }
  await db.batch(stmts);
  return offers;
}

// Eén verkeerd gelezen prijs zou 90 dagen het oordeel bederven en een valse melding geven. Zakt een prijs verder dan de
// helft, dan telt hij pas als een tweede check hetzelfde zegt.
async function confirmSuspect(db, offer, result) {
  if (result.status !== "ok" || !result.priceCents) return result;
  const last = (
    await db.prepare(`SELECT status, price_cents, detail FROM price_points WHERE offer_id = ?1 AND status IN ('ok', 'bevestigen') ORDER BY checked_at DESC LIMIT 1`).bind(offer.id).all()
  ).results[0];
  if (last?.status === "bevestigen" && last.detail === String(result.priceCents)) return result;
  const ok =
    last?.status === "ok"
      ? last
      : ((await db.prepare(`SELECT price_cents FROM price_points WHERE offer_id = ?1 AND status = 'ok' ORDER BY checked_at DESC LIMIT 1`).bind(offer.id).first()) ??
        // Eerste prijs bij deze winkel: dan vergelijken met de andere winkels. Vangt een geplakt accessoire.
        (await db
          .prepare(
            `SELECT min((SELECT price_cents FROM price_points p WHERE p.offer_id = o.id AND p.status = 'ok' ORDER BY checked_at DESC LIMIT 1)) AS price_cents
             FROM offers o WHERE o.product_id = ?1 AND o.active = 1 AND o.id <> ?2`,
          )
          .bind(offer.product_id, offer.id)
          .first()));
  if (!ok?.price_cents || result.priceCents >= ok.price_cents * SUSPECT_DROP) return result;
  return { ...result, status: "bevestigen", priceCents: null, inStock: null, gtin: null, detail: String(result.priceCents) };
}

export async function saveResult(db, offer, raw, now) {
  const result = await confirmSuspect(db, offer, raw);
  const stmts = [
    db
      .prepare(
        `INSERT INTO price_points (offer_id, checked_at, status, http_status, price_cents, in_stock, source, omnibus_low_cents, detail)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'shop', ?7, ?8)`,
      )
      .bind(
        offer.id,
        now,
        result.status,
        result.httpStatus ?? null,
        result.priceCents,
        result.inStock == null ? null : result.inStock ? 1 : 0,
        result.omnibusLowCents ?? null,
        result.detail ?? null,
      ),
    db
      .prepare(`UPDATE offers SET last_checked_at = ?2, last_status = ?3, last_error = ?4, fail_count = CASE WHEN ?3 = 'ok' THEN 0 WHEN ?3 IN ('geblokkeerd', 'robots', 'ander_product') THEN fail_count + 1 ELSE fail_count END WHERE id = ?1`)
      .bind(offer.id, result.status === "bevestigen" ? minutesAgo(now, CHECK_INTERVAL_MIN - SUSPECT_RETRY_MIN) : now, result.status, result.status === "ok" ? null : result.detail ?? result.status),
  ];
  // Een uitverkochte of pre-orderprijs is geen prijs waar je voor kunt afrekenen; hij blijft in price_points
  // (in_stock = 0) maar vormt geen dagwaarde. inStock is null bij onbekend, dus !== false.
  if (result.status === "ok" && result.priceCents && result.inStock !== false) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO price_daily (offer_id, day, min_cents, max_cents, close_cents) VALUES (?1, ?2, ?3, ?3, ?3)
           ON CONFLICT (offer_id, day) DO UPDATE SET
             min_cents = min(min_cents, excluded.min_cents),
             max_cents = max(max_cents, excluded.max_cents),
             close_cents = excluded.close_cents`,
        )
        .bind(offer.id, localDay(now), result.priceCents),
    );
  }
  if (result.status === "ok") {
    // Een geplakte link heeft eerst een tijdelijke naam; de eerste geslaagde check geeft de echte.
    if (result.name) stmts.push(db.prepare(`UPDATE products SET name = ?2, named = 1 WHERE id = ?1 AND named = 0`).bind(offer.product_id, result.name));
    if (result.image) stmts.push(db.prepare(`UPDATE products SET image_url = ?2 WHERE id = ?1 AND image_url IS NULL`).bind(offer.product_id, result.image));
    if (result.gtin) {
      stmts.push(
        // Is dit de enige winkel, dan bepaalt die de EAN, ook als hij hem corrigeert.
        db
          .prepare(
            `UPDATE products SET ean = ?2 WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM products WHERE ean = ?2 AND id <> ?1)
             AND (ean IS NULL OR NOT EXISTS (SELECT 1 FROM offers WHERE product_id = ?1 AND active = 1 AND id <> ?3))`,
          )
          .bind(offer.product_id, result.gtin, offer.id),
      );
    }
  }
  await db.batch(stmts);
  const merged = result.status === "ok" && result.gtin ? await mergeByEan(db, offer.product_id, result.gtin) : null;
  return { ...result, productId: merged ?? offer.product_id };
}

// Hetzelfde product (zelfde EAN) bij twee winkels wordt één item. Het oudste item blijft; winkels, prijzen en
// wie het volgt verhuizen mee. Alles in één transactie.
export async function mergeByEan(db, productId, gtin) {
  const target = await db.prepare(`SELECT id FROM products WHERE ean = ?1 AND id <> ?2 ORDER BY id LIMIT 1`).bind(gtin, productId).first();
  if (!target) return null;
  const current = await db.prepare(`SELECT ean FROM products WHERE id = ?1`).bind(productId).first();
  if (!current || (current.ean != null && current.ean !== gtin)) return null;
  await db.batch([
    // Volgde niemand het oude item meer, dan gaan zijn winkels weer mee. Anders niet: een winkel die iemand weghaalde blijft weg.
    db
      .prepare(
        `UPDATE offers SET active = 1, fail_count = 0 WHERE product_id = ?2 AND NOT EXISTS (SELECT 1 FROM watches WHERE product_id = ?2)
         AND EXISTS (SELECT 1 FROM watches WHERE product_id = ?1)`,
      )
      .bind(productId, target.id),
    db
      .prepare(
        `INSERT OR IGNORE INTO watches (user_id, product_id, target_cents, alert_every_drop, created_at)
         SELECT user_id, ?2, target_cents, alert_every_drop, created_at FROM watches WHERE product_id = ?1`,
      )
      .bind(productId, target.id),
    db.prepare(`DELETE FROM watches WHERE product_id = ?1`).bind(productId),
    db.prepare(`UPDATE offers SET product_id = ?2 WHERE product_id = ?1`).bind(productId, target.id),
    db.prepare(`UPDATE alerts SET product_id = ?2 WHERE product_id = ?1`).bind(productId, target.id),
    db.prepare(`DELETE FROM products WHERE id = ?1`).bind(productId),
  ]);
  return target.id;
}

export async function getRobotsCache(db, origin) {
  return db.prepare(`SELECT fetched_at, http_status, body FROM robots WHERE origin = ?1`).bind(origin).first();
}

export async function putRobotsCache(db, origin, now, httpStatus, body) {
  await db
    .prepare(
      `INSERT INTO robots (origin, fetched_at, http_status, body) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (origin) DO UPDATE SET fetched_at = excluded.fetched_at, http_status = excluded.http_status, body = excluded.body`,
    )
    .bind(origin, now, httpStatus, body)
    .run();
}

// Voor /: per winkel hoe de checks van het afgelopen etmaal gingen. Geen productnamen.
// Deze pagina is openbaar, dus geen query die de hele prijstabel leest: dat kost dagbudget van D1. Per aanbieding
// via de index (CROSS JOIN legt die volgorde vast).
export async function healthSummary(db, now) {
  const since = minutesAgo(now, 24 * 60);
  const [counts, perShop, last] = await db.batch([
    db.prepare(`SELECT (SELECT count(*) FROM products) AS products, (SELECT count(*) FROM offers WHERE active = 1) AS offers, (SELECT max(rowid) FROM price_points) AS checks`),
    db
      .prepare(
        `SELECT o.shop, p.status, count(*) AS n FROM offers o CROSS JOIN price_points p ON p.offer_id = o.id
         WHERE o.active = 1 AND p.checked_at >= ?1 GROUP BY o.shop, p.status ORDER BY o.shop, p.status`,
      )
      .bind(since),
    db.prepare(`SELECT max(last_checked_at) AS last_check FROM offers`),
  ]);
  const shops = {};
  for (const row of perShop.results) (shops[row.shop] ??= {})[row.status] = row.n;
  const totals = counts.results[0];
  return { ...totals, checks: totals.checks ?? 0, last_check: last.results[0].last_check, last_24h: shops };
}
