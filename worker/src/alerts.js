// Meldingen: na een check klaarzetten, in een latere cron-minuut versturen (besluit 0011).
import { ALERT_MIN_DROP, ALERT_WINDOW_DAYS, CHECK_INTERVAL_MIN, QUIET_FROM_HOUR, QUIET_TO_HOUR, VERDICT_DAYS } from "./config.js";
import { sendToUser } from "./push.js";
import { shopLabel } from "./shops.js";
import { shiftDay } from "./stats.js";
import { localDay, localHour, minutesAgo } from "./time.js";
import { verdict } from "./verdict.js";

const DAY_MIN = 24 * 60;

// Laatste check per winkel van een item, met of hij nu een prijs geeft waar je iets aan hebt.
async function currentPrices(db, productId) {
  return (
    await db
      .prepare(
        `SELECT o.id, o.shop, p.checked_at, p.price_cents FROM offers o
         JOIN price_points p ON p.offer_id = o.id AND p.checked_at = (SELECT max(checked_at) FROM price_points WHERE offer_id = o.id)
         WHERE o.product_id = ?1 AND o.active = 1 AND p.status = 'ok' AND p.price_cents IS NOT NULL AND coalesce(p.in_stock, 1) = 1
         ORDER BY p.price_cents`,
      )
      .bind(productId)
      .all()
  ).results;
}

// Puur: wat krijgt deze volger te horen? "doel", "daling" of null.
//   price          nieuwe prijs, al de laagste van het item
//   reference      waar we een daling tegen afmeten (null = nog niets om mee te vergelijken)
//   target         doelprijs, of null
//   lastTarget     laatste doelprijsmelding die aankwam: { price_cents, recent }, of null
//   aboveSince     stond de prijs sinds die melding weer boven het doel?
export function alertKind({ price, reference, target, everyDrop, lastTarget, aboveSince }) {
  if (target != null && price <= target) {
    // Eén keer per keer dat hij onder het doel zakt. Een melding die verviel telt niet: dan komt hij alsnog.
    const forThisTarget = lastTarget && lastTarget.price_cents <= target;
    const flipflop = forThisTarget && lastTarget.recent && lastTarget.price_cents <= price;
    if (!flipflop && (!forThisTarget || aboveSince)) return "doel";
  }
  if (!everyDrop || !Number.isFinite(reference)) return null;
  return price <= reference * (1 - ALERT_MIN_DROP) ? "daling" : null;
}

const NOT_DELIVERED = "('vervallen', 'geen_apparaat', 'mislukt')";

export async function queueAlerts(db, offer, result, now) {
  if (result.status !== "ok" || !result.priceCents || result.inStock === false) return;
  const productId = result.productId;
  const price = result.priceCents;
  // Alleen wie een apparaat heeft aangemeld; meestal is dit leeg en zijn we klaar. Dalingen tellen vanaf het moment dat
  // iemand het item volgt én meldingen aan heeft staan, anders begint hij met oud nieuws.
  const watches = (
    await db
      .prepare(
        `SELECT w.user_id, w.target_cents, w.alert_every_drop, max(w.created_at, min(s.created_at)) AS since
         FROM watches w JOIN push_subs s ON s.user_id = w.user_id WHERE w.product_id = ?1 GROUP BY w.user_id`,
      )
      .bind(productId)
      .all()
  ).results;
  if (!watches.length) return;

  const lowest = (await currentPrices(db, productId))[0];
  if (!lowest || lowest.price_cents < price) return;

  const today = localDay(now);
  const weekAgo = minutesAgo(now, ALERT_WINDOW_DAYS * DAY_MIN);
  // Een dag verder terug dan de dagprijzen hieronder: anders is de melding net vergeten als de oude prijs nog meetelt.
  const lookback = minutesAgo(now, (ALERT_WINDOW_DAYS + 1) * DAY_MIN);
  const [prev, daily, recent, targets] = await db.batch([
    db
      .prepare(`SELECT price_cents, checked_at FROM price_points WHERE offer_id = ?1 AND status = 'ok' AND coalesce(in_stock, 1) = 1 AND checked_at < ?2 ORDER BY checked_at DESC LIMIT 1`)
      .bind(offer.id, now),
    db.prepare(`SELECT day, min_cents FROM price_daily WHERE offer_id = ?1 AND day >= ?2 AND day < ?3`).bind(offer.id, shiftDay(today, -ALERT_WINDOW_DAYS), today),
    db
      .prepare(`SELECT id, user_id, price_cents, done_at FROM alerts WHERE product_id = ?1 AND created_at >= ?2 AND coalesce(outcome, '') NOT IN ${NOT_DELIVERED} ORDER BY id DESC`)
      .bind(productId, lookback),
    db
      .prepare(
        `SELECT user_id, price_cents, max(created_at) AS created_at FROM alerts
         WHERE product_id = ?1 AND kind = 'doel' AND coalesce(outcome, '') NOT IN ${NOT_DELIVERED} GROUP BY user_id`,
      )
      .bind(productId),
  ]);

  const stmts = [];
  for (const w of watches) {
    const last = recent.results.find((a) => a.user_id === w.user_id);
    const lastTarget = targets.results.find((a) => a.user_id === w.user_id);
    // Per dag de laagste prijs, en daarvan de hoogste: een piek van één check telt zo niet als "was".
    const days = daily.results.filter((d) => d.day >= localDay(w.since)).map((d) => d.min_cents);
    const before = prev.results[0]?.checked_at >= w.since ? prev.results[0].price_cents : null;
    const reference = last?.price_cents ?? (days.length ? Math.max(...days) : before);
    const aboveSince =
      lastTarget && w.target_cents != null && price <= w.target_cents
        ? !!(await db
            .prepare(`SELECT 1 FROM price_points WHERE offer_id = ?1 AND status = 'ok' AND price_cents > ?2 AND checked_at > ?3 LIMIT 1`)
            .bind(offer.id, w.target_cents, lastTarget.created_at)
            .first())
        : false;
    const kind = alertKind({
      price,
      reference,
      target: w.target_cents,
      everyDrop: w.alert_every_drop === 1,
      lastTarget: lastTarget && { price_cents: lastTarget.price_cents, recent: lastTarget.created_at >= weekAgo },
      aboveSince,
    });
    if (!kind) continue;
    // Ligt er nog een te wachten (stille uren), dan die bijwerken: één melding per item.
    stmts.push(
      last && !last.done_at
        ? db.prepare(`UPDATE alerts SET price_cents = ?2, shop = ?3, kind = CASE WHEN kind = 'doel' THEN kind ELSE ?4 END WHERE id = ?1`).bind(last.id, price, offer.shop, kind)
        : db
            .prepare(`INSERT INTO alerts (user_id, product_id, kind, price_cents, was_cents, shop, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`)
            .bind(w.user_id, productId, kind, price, reference, offer.shop, now),
    );
  }
  if (stmts.length) await db.batch(stmts);
}

export function isQuiet(now) {
  const hour = localHour(now);
  return hour >= QUIET_FROM_HOUR || hour < QUIET_TO_HOUR;
}

// Verstuurt hooguit één melding. true = deze cron-minuut is gebruikt, geen prijs ophalen (CPU per aanroep).
export async function sendNextAlert(env, now, fetchImpl = fetch) {
  if (isQuiet(now)) return false;
  // Claimen vóór het versturen: gaat het halverwege mis, dan liever één melding te weinig dan twee keer dezelfde.
  const alert = await env.DB.prepare(
    `UPDATE alerts SET done_at = ?1, outcome = CASE outcome WHEN 'opnieuw' THEN 'laatste' ELSE 'bezig' END WHERE id = (SELECT id FROM alerts WHERE done_at IS NULL ORDER BY id LIMIT 1) AND done_at IS NULL
     RETURNING id, user_id, product_id, kind, price_cents, was_cents, shop, outcome`,
  )
    .bind(now)
    .first();
  if (!alert) return false;

  const message = alert.kind === "bewaking" ? WATCHDOG_MESSAGE : await productMessage(env.DB, alert, now);
  const outcome = message ? await sendToUser(env, alert.user_id, message, fetchImpl) : "vervallen";
  // De pushdienst had een storing: de volgende minuut nog één keer.
  if (outcome === "mislukt" && alert.outcome === "bezig") await env.DB.prepare(`UPDATE alerts SET outcome = 'opnieuw', done_at = NULL WHERE id = ?1`).bind(alert.id).run();
  else await env.DB.prepare(`UPDATE alerts SET outcome = ?2 WHERE id = ?1`).bind(alert.id, outcome).run();
  return true;
}

// Klopt de melding nog? De prijs moet er nu nog zijn, en recent gecheckt. Zo niet: null.
async function productMessage(db, alert, now) {
  const watch = await db
    .prepare(`SELECT p.name, w.target_cents FROM watches w JOIN products p ON p.id = w.product_id WHERE w.user_id = ?1 AND w.product_id = ?2`)
    .bind(alert.user_id, alert.product_id)
    .first();
  const best = (await currentPrices(db, alert.product_id))[0];
  if (!watch || !best || best.checked_at < minutesAgo(now, 2 * CHECK_INTERVAL_MIN)) return null;
  // Bij een doelprijs telt of hij er nu onder zit, niet of hij nog precies zo laag is.
  if (best.price_cents > (alert.kind === "doel" ? watch.target_cents ?? 0 : alert.price_cents)) return null;

  const today = localDay(now);
  const history = (
    await db.prepare(`SELECT day, min_cents AS low FROM price_daily WHERE offer_id = ?1 AND day >= ?2 AND day < ?3 ORDER BY day`).bind(best.id, shiftDay(today, -VERDICT_DAYS), today).all()
  ).results;
  return alertMessage({ ...alert, name: watch.name, target: watch.target_cents, price: best.price_cents, shop: best.shop, verdict: verdict(best.price_cents, history, today) });
}

export function alertMessage({ kind, product_id, name, price, was_cents, target, shop, verdict: v }) {
  const at = `${euro(price)} bij ${shopLabel(shop)}`;
  const first = kind === "doel" && target != null ? `${at}. Onder je doelprijs van ${euro(target)}.` : was_cents > price ? `${at}, was ${euro(was_cents)}.` : `${at}.`;
  const second = v?.kind === "echte_deal" ? ` Echte deal, laagste in ${v.days} dagen.` : v?.kind === "nep_korting" ? ` Nep-korting, hij was eerst ${euro(v.before)}.` : "";
  return { title: name, body: first + second, url: `/#/item/${product_id}`, tag: `item-${product_id}` };
}

export function euro(cents) {
  const [whole, frac] = (cents / 100).toFixed(2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ".");
  return `€ ${grouped}${frac === "00" ? "" : `,${frac}`}`;
}

// ---------- bewaking ----------

const WATCHDOG_MESSAGE = { title: "Er komt geen prijs meer binnen", body: "Al een etmaal geen enkele geslaagde check. Kijk in je lijst welke winkel weigert.", url: "/#/", tag: "bewaking" };

// Eens per dag: kwam er een etmaal geen enkele prijs binnen, dan horen de beheerders dat. Hooguit eens per week.
export async function queueWatchdog(db, now) {
  const row = await db
    .prepare(
      `SELECT count(*) AS offers, coalesce(sum(EXISTS (SELECT 1 FROM price_points p WHERE p.offer_id = o.id AND p.checked_at >= ?1 AND p.status = 'ok')), 0) AS ok
       FROM offers o WHERE o.active = 1`,
    )
    .bind(minutesAgo(now, DAY_MIN))
    .first();
  if (!row.offers || row.ok) return false;
  await db
    .prepare(
      `INSERT INTO alerts (user_id, kind, created_at) SELECT u.id, 'bewaking', ?1 FROM users u
       WHERE u.is_admin = 1 AND EXISTS (SELECT 1 FROM push_subs s WHERE s.user_id = u.id)
         AND NOT EXISTS (SELECT 1 FROM alerts a WHERE a.user_id = u.id AND a.kind = 'bewaking' AND a.created_at >= ?2)`,
    )
    .bind(now, minutesAgo(now, 7 * DAY_MIN))
    .run();
  return true;
}
