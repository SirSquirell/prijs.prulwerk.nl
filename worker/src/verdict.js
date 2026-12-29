// Het oordeel: echte deal, nep-korting of meh. Vaste regels, geen AI. Puur, zodat het te testen is.
//
// history: [{ day, low }] van één winkel, oplopend, alleen dagen vóór vandaag binnen VERDICT_DAYS.
// Eén winkel en niet het minimum over alle winkels: valt de goedkoopste een paar dagen uit, dan springt dat
// minimum omhoog en lijkt de terugkeer op een korting.
import { VERDICT_BELOW_MEDIAN, VERDICT_MIN_DAYS, VERDICT_RAISED_BY, VERDICT_RAISED_DAYS } from "./config.js";
import { median, shiftDay } from "./stats.js";

export function verdict(nowCents, history, today) {
  if (!Number.isFinite(nowCents)) return null;
  const past = history.filter((d) => Number.isFinite(d.low) && d.day < today);
  const days = past.length;
  if (days < VERDICT_MIN_DAYS) return { kind: "te_vroeg", days, needed: VERDICT_MIN_DAYS };

  const lows = past.map((d) => d.low);
  const low = Math.min(...lows);
  const mid = median(lows);
  const facts = { days, low, median: mid };

  if (nowCents <= low && nowCents <= mid * (1 - VERDICT_BELOW_MEDIAN)) return { kind: "echte_deal", ...facts };

  // Eerst opgehoogd en nu "afgeprijsd" tot niet onder het oude niveau?
  const raisedFrom = shiftDay(today, -VERDICT_RAISED_DAYS);
  const peakAt = past.reduce((best, d, i) => (d.day >= raisedFrom && (best < 0 || d.low > past[best].low) ? i : best), -1);
  if (peakAt > 0) {
    const before = levelBeforeRaise(past, peakAt, raisedFrom);
    const peak = past[peakAt].low;
    if (before != null && peak >= before * (1 + VERDICT_RAISED_BY) && nowCents < peak && nowCents >= before) {
      return { kind: "nep_korting", ...facts, before, peak };
    }
  }

  const yesterday = lows[lows.length - 1];
  if (nowCents < yesterday && nowCents >= low) return { kind: "meh", ...facts, seen: past.findLast((d) => d.low <= nowCents)?.day ?? null };

  return { kind: "gewoon", ...facts };
}

// Het niveau van vóór de ophoging: de mediaan van de week voordat de prijs richting de piek ging stijgen.
// Alleen als die stijging zelf binnen de 30 dagen begon.
function levelBeforeRaise(past, peakAt, raisedFrom) {
  let i = peakAt;
  while (i > 0 && past[i - 1].low >= past[i].low * 0.995) i--; // het plateau van de piek terug
  while (i > 0 && past[i - 1].low < past[i].low) i--; // de helling omlaag
  if (past[i + 1] && past[i + 1].day < raisedFrom) return null;
  return median(past.slice(Math.max(0, i - 6), i + 1).map((d) => d.low));
}
