// Bedragen, tijden en winkelnamen zoals de app ze laat zien.
const TZ = "Europe/Amsterdam";

export function euro(cents) {
  const whole = cents % 100 === 0;
  return "€ " + (cents / 100).toLocaleString("nl-NL", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
}

// "299", "€ 299,95", "1.299" of "1299.50" → centen. Leeg → null, onleesbaar → NaN.
export function parseEuro(text) {
  let t = text.replace(/[€\s]/g, "").replace(/,-+$/, "");
  if (!t) return null;
  t = /,\d{1,2}$/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t.replace(/[.,](?=\d{3}(\D|$))/g, "");
  return /^\d+(\.\d{1,2})?$/.test(t) && Number(t) > 0 ? Math.round(Number(t) * 100) : NaN;
}

const SHOPS = { bol: "bol", mediamarkt: "MediaMarkt" };
export function shopName(shop) {
  return SHOPS[shop] ?? (shop.includes(".") ? shop : shop[0].toUpperCase() + shop.slice(1));
}
// Aan het begin van een zin, ook bij bol.
export const startCase = (text) => text[0].toUpperCase() + text.slice(1);

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const dayKey = (d) => d.toLocaleDateString("en-CA", { timeZone: TZ });

export function when(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const time = d.toLocaleTimeString("nl-NL", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  return dayKey(d) === dayKey(new Date()) ? time : `${dayLabel(dayKey(d))}, ${time}`;
}

export function dayLabel(day) {
  const d = new Date(`${day}T12:00:00Z`);
  const year = day.slice(0, 4) === dayKey(new Date()).slice(0, 4) ? undefined : "numeric";
  return d.toLocaleDateString("nl-NL", { timeZone: TZ, day: "numeric", month: "short", year }).replace(".", "");
}

const STATUS = {
  geblokkeerd: "weigert ons",
  robots: "wil geen bots",
  geen_prijs: "geen prijs op de pagina",
  ander_product: "ander product (andere EAN)",
  bevestigen: "ineens veel lager, we kijken nog een keer",
  fout: "ophalen mislukt",
};

export function offerMeta(o) {
  if (o.status === "ok") return o.in_stock === false ? `Uitverkocht, ${when(o.checked_at)}` : when(o.checked_at);
  const reason = startCase(STATUS[o.status] ?? "wordt zo gecheckt");
  return o.last_ok_at ? `${reason}. Was ${euro(o.last_ok_price)} op ${when(o.last_ok_at)}` : reason;
}

// Black Friday is de vrijdag na de vierde donderdag van november. null buiten het seizoen.
export function blackFriday(now = new Date()) {
  const today = dayKey(now);
  const year = Number(today.slice(0, 4));
  const first = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const thursday = 1 + ((4 - first + 7) % 7) + 21;
  const at = Date.UTC(year, 10, thursday + 1);
  const start = Date.UTC(year, 9, 1);
  const t = Date.parse(`${today}T00:00:00Z`);
  if (t < start || t > at) return null;
  return { day: new Date(at).toISOString().slice(0, 10), left: Math.round((at - t) / 86_400_000), progress: (t - start) / (at - start) };
}
