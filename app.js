// Prijswacht: een paar schermen, een hash-router, geen framework.
import { api, ApiError, getToken, setToken } from "./api.js";
import { priceChart } from "./chart.js";
import { h, icon, ICONS, s } from "./dom.js";
import { blackFriday, dayLabel, euro, offerMeta, parseEuro, plural, shopName, startCase, when } from "./format.js";
import * as meldingen from "./meldingen.js";
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "./vendor/simplewebauthn-browser-14.0.0.js";

// Pages kan geen frame-ancestors sturen; daarom hier. Een geframede app doet niets.
if (window.top !== window.self) {
  document.body.replaceChildren(h("p", { class: "pad" }, "Prijswacht werkt niet in een frame. Open prijs.prulwerk.nl zelf."));
  throw new Error("geframed");
}

const app = document.getElementById("app");
const INVITE_KEY = "prijswacht.uitnodiging";
let me = null;

// ---------- omgeving ----------

const ua = navigator.userAgent;
const isIos = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
// Browsers in apps (whatsapp, instagram, ...) kunnen meestal geen passkey maken.
const inAppBrowser =
  /FBAN|FBAV|Instagram|Line\/|WhatsApp|Snapchat|TikTok|; wv\)/.test(ua) ||
  (isIos && !/Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua) && !isStandalone);

// ---------- router ----------

function readInviteFromHash() {
  const m = location.hash.match(/^#uitnodiging=([A-Za-z0-9_-]{20,100})$/);
  if (!m) return;
  try {
    sessionStorage.setItem(INVITE_KEY, m[1]);
  } catch {
    // zonder sessionStorage onthouden we hem alleen in deze variabele
  }
  pendingInvite = m[1];
  // Token direct uit de adresbalk halen: niet in geschiedenis, niet per ongeluk gedeeld.
  history.replaceState(null, "", location.pathname + "#/uitnodiging");
}
let pendingInvite = null;

// Android: gedeeld vanuit een winkel-app komt binnen als /?url=...&text=... (share_target in het manifest).
let sharedLink = null;
function readShareFromQuery() {
  const q = new URLSearchParams(location.search);
  const shared = q.get("url") || q.get("text") || q.get("title");
  if (!shared) return;
  sharedLink = shared.slice(0, 2000);
  history.replaceState(null, "", "/#/toevoegen");
}
readShareFromQuery();
// Wie eerst nog moest inloggen, komt daarna alsnog bij zijn gedeelde link uit.
const home = () => (sharedLink ? "#/toevoegen" : "#/");
function currentInvite() {
  if (pendingInvite) return pendingInvite;
  try {
    return sessionStorage.getItem(INVITE_KEY);
  } catch {
    return null;
  }
}
function clearInvite() {
  pendingInvite = null;
  try {
    sessionStorage.removeItem(INVITE_KEY);
  } catch {
    /* niets */
  }
}

// Elke render krijgt een nummer. Komt een oud antwoord te laat binnen (traag 4g, snel terugtikken), dan
// tekent hij niet over het scherm dat er inmiddels staat.
let renderId = 0;
let shownRoute = null;
const currentRoute = () => location.hash.replace(/^#/, "") || "/";

async function render() {
  const id = ++renderId;
  readInviteFromHash();
  const route = currentRoute();
  const show = (node) => {
    if (id === renderId) paint(node, route);
  };

  if (route === "/uitnodiging" && currentInvite()) return show(await inviteScreen(currentInvite()));
  if (route === "/klaar") return show(doneScreen());

  const login = () => id === renderId && paint(loginScreen(), "inloggen");
  if (!getToken()) return login();
  try {
    me ??= await api("/api/ik");
    const item = route.match(/^\/item\/(\d+)$/);
    if (item) return show(await itemScreen(Number(item[1])));
    if (route === "/account") return show(await accountScreen());
    if (route === "/toevoegen") return show(addScreen());
    return show(await listScreen());
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      me = null;
      return login();
    }
    return show(errorScreen(err));
  }
}

function paint(node, route) {
  const fresh = route !== shownRoute;
  shownRoute = route;
  // Zelfde scherm, verse gegevens: niet naar boven springen en niet opnieuw bewegen.
  app.classList.toggle("nieuw", fresh);
  app.replaceChildren(node);
  if (!fresh) return;
  window.scrollTo(0, 0);
  const heading = app.querySelector("h1");
  if (heading) {
    heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
  }
}

// Terug in de app na een tijd: dan zijn de prijzen van toen niet meer die van nu.
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > 10 * 60_000 && !typing() && getToken()) render();
});

if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (typeof e.data?.open !== "string" || !e.data.open.startsWith("#/")) return;
    if (location.hash === e.data.open) render();
    else location.hash = e.data.open;
  });
}

// Staat iemand iets in te vullen, dan het scherm niet onder zijn handen vernieuwen.
function typing() {
  return [...app.querySelectorAll('input[type="text"], input[type="url"]')].some((i) => i === document.activeElement || i.value !== i.defaultValue);
}

// ---------- onderdelen ----------

function top() {
  return h(
    "header",
    { class: "top" },
    h("img", { src: "/favicon.svg", alt: "", width: 32, height: 32 }),
    h("span", { class: "naam" }, "Prijswacht"),
    h("a", { class: "merk", href: "https://prulwerk.nl/" }, "prulwerk", h("span", {}, ".nl")),
  );
}

// Grogg zegt wat er toe doet. Hooguit één keer per scherm.
function grogg(...children) {
  return h(
    "div",
    { class: "grogg" },
    h("img", { src: "/grogg.webp", alt: "", width: 343, height: 264 }),
    h(
      "div",
      { class: "ballon" },
      children,
      s(
        "svg",
        { class: "punt", width: 16, height: 22, viewBox: "0 0 16 22", "aria-hidden": "true" },
        s("path", { d: "M14.5 1.5 L1.5 11 L14.5 20.5" }),
        s("rect", { x: 14.2, y: 2.6, width: 2.2, height: 17.8 }),
      ),
    ),
  );
}

function tabs(active) {
  const tab = (href, label, paths) => h("a", { href, "aria-current": active === label ? "page" : null }, icon(paths, 24), startCase(label));
  return h("nav", { class: "tabs", "aria-label": "Hoofdmenu" }, tab("#/", "lijst", ICONS.lijst), tab("#/toevoegen", "toevoegen", ICONS.plus), tab("#/account", "account", ICONS.persoon));
}

const page = (active, ...children) => h("div", { class: "los" }, h("section", { class: "scherm" }, children), tabs(active));

function button(label, onclick, { kind = "", paths } = {}) {
  return h("button", { class: `knop ${kind}`, type: "button", onclick }, paths ? icon(paths, 20) : null, label);
}

function errorLine() {
  return h("p", { class: "fout", role: "alert" });
}

// Knop op "even wachten", fout in beeld als het misgaat.
async function run(btn, err, work, explain = (e) => e.message) {
  err.textContent = "";
  const old = [...btn.childNodes];
  btn.disabled = true;
  btn.replaceChildren("Even wachten…");
  try {
    return await work();
  } catch (e) {
    err.textContent = explain(e);
    err.scrollIntoView({ block: "nearest" });
  } finally {
    btn.disabled = false;
    btn.replaceChildren(...old);
  }
}

async function copyText(btn, text) {
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = "Gekopieerd";
  } catch {
    btn.replaceWith(h("p", { class: "kopie" }, text));
  }
}

function errorScreen(err) {
  return h("section", { class: "scherm" }, top(), grogg(h("h1", {}, "Dat ging mis."), h("p", {}, err.message || "Er ging iets mis.")), button("Nog een keer", render));
}

// Inloggen kan hier niet: geen https, of een browser binnen een app als WhatsApp.
function inAppWarning() {
  if (!window.isSecureContext) {
    return h("div", { class: "vlak" }, h("h2", {}, "Open deze pagina via https"), h("p", { class: "zacht" }, "Inloggen werkt alleen over een beveiligde verbinding."));
  }
  const browser = isIos ? "Safari" : "Chrome";
  const copy = button("Link kopiëren", () => {
    // De link opnieuw opbouwen; het token staat niet meer in de adresbalk.
    const invite = currentInvite();
    copyText(copy, invite ? `${location.origin}/#uitnodiging=${invite}` : location.origin);
  }, { kind: "primair" });
  return h(
    "div",
    { class: "vlak" },
    h("h2", {}, `Open deze link in ${browser}`),
    h("p", { class: "zacht" }, `Vanuit deze app lukt inloggen niet. Kies in het menu 'Open in ${isIos ? "Safari" : "browser"}', of kopieer de link.`),
    copy,
  );
}

const canLogin = () => !inAppBrowser && browserSupportsWebAuthn();

// ---------- inloggen ----------

// Safari staat een passkey-vraag alleen toe direct na een tik. Daarom halen we de opties van tevoren op,
// zodat de tik meteen de passkey vraagt zonder netwerk ertussen. Ze zijn 5 minuten geldig, dus elke 4 verversen
// zolang de knop in beeld is.
function prefetch(load, anchor) {
  let current;
  const refresh = () => (current = load().catch(() => null));
  refresh();
  const timer = setInterval(() => (anchor.isConnected ? refresh() : clearInterval(timer)), 4 * 60_000);
  return {
    async take() {
      const value = await current;
      refresh(); // een challenge werkt één keer; meteen de volgende klaarzetten
      return value ?? (await load());
    },
    stop: () => clearInterval(timer),
  };
}

function passkeyError(e, what) {
  if (e?.name === "NotAllowedError") return `${what} is afgebroken. Tik nog een keer op de knop.`;
  if (e?.name === "InvalidStateError") return "Dit apparaat heeft al een passkey voor dit account. Log gewoon in.";
  return e instanceof ApiError ? e.message : "Dat lukte niet. Probeer het nog een keer, of vraag Mathijs om een nieuwe link.";
}

function loginScreen() {
  const err = errorLine();
  const btn = button("Inloggen met passkey", () =>
    run(btn, err, async () => {
      const { options, challengeToken } = await prepared.take();
      const response = await startAuthentication({ optionsJSON: options });
      const res = await api("/api/inloggen", { body: { challengeToken, response } });
      signedIn(res, home());
    }, (e) => passkeyError(e, "Inloggen")), { kind: "primair", paths: ICONS.sleutel });
  const prepared = canLogin() ? prefetch(() => api("/api/inloggen/opties", { body: {} }), btn) : null;

  return h(
    "section",
    { class: "scherm" },
    top(),
    grogg(h("h1", {}, "Zeg wat je wilt hebben. Ik let op de prijs.")),
    prepared ? h("div", { class: "stapel" }, btn, err) : inAppWarning(),
    h("p", { class: "zacht klein onderaan" }, "Alleen op uitnodiging."),
  );
}

function signedIn(res, to) {
  setToken(res.token);
  me = res.user;
  if (location.hash === to) render();
  else location.hash = to;
}

// ---------- uitnodiging ----------

async function inviteScreen(invite) {
  let info;
  try {
    info = await api("/api/uitnodiging", { body: { invite } });
  } catch (e) {
    if (e.status !== 410) return errorScreen(e); // geen bereik: de uitnodiging zelf is nog goed
    clearInvite();
    return h("section", { class: "scherm" }, top(), grogg(h("h1", {}, "Deze link werkt niet meer."), h("p", {}, "Hij is al gebruikt of verlopen. Vraag Mathijs om een nieuwe.")), h("a", { class: "knop", href: "#/" }, "Naar inloggen"));
  }

  const err = errorLine();
  const input = h("input", { id: "naam", type: "text", autocomplete: "given-name", maxlength: 40, value: info.name ?? "" });
  const btn = button("Maak passkey", () => {
    const name = input.value.trim();
    if (!info.existing && !name) {
      err.textContent = "Vul je naam in.";
      input.focus();
      return;
    }
    run(btn, err, async () => {
      prepare();
      const { options, challengeToken } = await prepared.take();
      const response = await startRegistration({ optionsJSON: options });
      const res = await api("/api/registreren", { body: { invite, challengeToken, response } });
      clearInvite();
      signedIn(res, "#/klaar");
    }, (e) => passkeyError(e, "Een passkey maken"));
  }, { kind: "primair", paths: ICONS.sleutel });

  // De naam komt in je wachtwoordbeheer te staan, dus bij een andere naam horen andere opties.
  let prepared = null;
  let preparedFor = null;
  const prepare = () => {
    const name = input.value.trim();
    if (name === preparedFor || (!name && !info.existing)) return;
    preparedFor = name;
    prepared?.stop();
    prepared = prefetch(() => api("/api/registreren/opties", { body: { invite, name } }), btn);
  };
  let timer;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(prepare, 400);
  });
  if (canLogin()) prepare();

  return h(
    "section",
    { class: "scherm" },
    top(),
    grogg(
      h("h1", {}, info.existing ? `Nieuwe passkey voor ${info.name}.` : info.name ? `Hoi ${info.name}.` : "Je bent uitgenodigd."),
      h("p", {}, "Met een passkey log je in met je gezicht of vingerafdruk. Geen wachtwoord."),
    ),
    canLogin()
      ? h("div", { class: "stapel" }, info.existing ? null : h("div", { class: "veld" }, h("label", { for: "naam" }, "Je naam"), input), btn, err)
      : inAppWarning(),
  );
}

function doneScreen() {
  const steps = isIos
    ? ["Tik op het deelicoon, het vierkantje met de pijl.", "Kies 'Zet op beginscherm'.", "Open Prijswacht vanaf je beginscherm en log daar in."]
    : ["Open het menu van je browser.", "Kies 'App installeren' of 'Toevoegen aan startscherm'."];
  return h(
    "section",
    { class: "scherm" },
    top(),
    grogg(h("h1", {}, "Klaar.")),
    isStandalone ? null : h("div", { class: "vlak" }, h("h2", {}, "Zet hem op je beginscherm"), h("ol", { class: "stappen" }, steps.map((t) => h("li", {}, t))), isIos ? h("p", { class: "zacht klein" }, "Alleen dan werken meldingen op een iPhone.") : null),
    h("a", { class: "knop primair", href: home() }, "Naar je lijst"),
  );
}

// ---------- oordeel ----------

// Elk oordeel een eigen icoon en woord, niet alleen een kleur.
const VERDICTS = {
  echte_deal: { label: "Echte deal", paths: ICONS.vink, cls: "omlaag" },
  nep_korting: { label: "Nep-korting", paths: ICONS.weg, cls: "omhoog" },
  meh: { label: "Meh", paths: ICONS.streep, cls: "zacht" },
};

function verdictBubble(it) {
  const say = (title, text, v) => grogg(h("p", { class: `kop oordeel ${v?.cls ?? ""}` }, v ? icon(v.paths, 26) : null, h("span", {}, title)), text ? h("p", {}, text) : null);
  const v = it.verdict;
  if (it.pending) return say("Ik haal de prijs op.", "Duurt meestal een minuut.");
  if (it.price == null) {
    const refused = it.offers.filter((o) => ["geblokkeerd", "robots"].includes(o.status));
    if (refused.length === it.offers.length) return say(`${startCase(shopName(refused[0].shop))} laat me niet binnen.`, "Plak hieronder een link van een andere winkel.");
    if (it.offers.some((o) => o.in_stock === false)) return say("Nergens op voorraad.");
    return say("Ik krijg nu geen prijs.");
  }
  if (targetHit(it)) return say(`Onder je doelprijs van ${euro(it.target)}.`, v && VERDICTS[v.kind] ? `${VERDICTS[v.kind].label}. ${verdictText(v)}` : null, { paths: ICONS.vink, cls: "omlaag" });
  if (!v) return null; // server zonder oordeel
  if (VERDICTS[v.kind]) return say(`${VERDICTS[v.kind].label}.`, verdictText(v), VERDICTS[v.kind]);
  if (v.kind === "te_vroeg") return say("Te vroeg voor een oordeel.", `Ik heb ${plural(v.days, "dag", "dagen")} van de ${v.needed} die ik nodig heb.`);
  return say("Gewone prijs.", `Laagste in ${v.days} dagen was ${euro(v.low)}.`);
}

function verdictText(v) {
  if (v.kind === "echte_deal") return `Laagste in ${v.days} dagen. Meestal kost hij ${euro(v.median)}.`;
  if (v.kind === "nep_korting") return `Eerst opgehoogd van ${euro(v.before)} naar ${euro(v.peak)}.`;
  return v.seen ? `Lager dan gisteren, maar op ${dayLabel(v.seen)} was hij ook zo laag.` : "Lager dan gisteren, maar we zagen hem al lager.";
}

const pill = (label, paths, cls = "") => h("span", { class: `pil ${cls}` }, icon(paths, 14), label);

// ---------- je lijst ----------

async function listScreen() {
  const { items, ...data } = await api("/api/items");
  if (items.some((i) => i.pending)) refreshSoon("/");
  const bf = blackFriday();
  const stale = items.length && "last_ok" in data && (!data.last_ok || Date.now() - Date.parse(data.last_ok) > 6 * 3_600_000);

  return page(
    "lijst",
    top(),
    grogg(h("h1", {}, listHeadline(items))),
    bf && items.length
      ? h(
          "div",
          { class: "vlak" },
          h("div", { class: "tussen" }, h("h2", {}, "Black Friday"), h("span", { class: "zacht" }, bf.left ? `Nog ${plural(bf.left, "dag", "dagen")}` : "Vandaag")),
          h("div", { class: "balk" }, h("div", { style: { width: `${Math.round(bf.progress * 100)}%` } })),
        )
      : null,
    items.length
      ? h("div", { class: "stapel" }, [...items].sort((a, b) => news(b) - news(a)).map(itemRow), stale && !items.some((i) => i.pending) ? h("p", { class: "omhoog klein" }, data.last_ok ? `Laatste prijs kwam binnen op ${when(data.last_ok)}.` : "Er kwam nog geen enkele prijs binnen.") : null)
      : h("a", { class: "knop primair", href: "#/toevoegen" }, "Iets toevoegen"),
  );
}

const targetHit = (i) => i.target != null && i.price != null && i.price <= i.target;
// Nieuws bovenaan; de rest blijft op naam (sorteren is stabiel).
const news = (i) => (targetHit(i) ? 3 : i.verdict === "echte_deal" ? 2 : i.delta?.cents < 0 && i.verdict !== "nep_korting" ? 1 : 0);

// Eén zin: het belangrijkste dat er nu te melden is.
function listHeadline(items) {
  if (!items.length) return "Wat wil je hebben?";
  const names = (list, one, many) => (list.length === 1 ? one(list[0]) : many(list.length));
  const hit = items.filter(targetHit);
  if (hit.length) return names(hit, (i) => `${i.name} zit onder je doelprijs.`, (n) => `${n} dingen zitten onder je doelprijs.`);
  const deals = items.filter((i) => i.verdict === "echte_deal");
  if (deals.length) return names(deals, (i) => `${i.name} is een echte deal.`, (n) => `${n} echte deals.`);
  const down = items.filter((i) => i.delta?.cents < 0 && i.verdict !== "nep_korting");
  if (down.length) return names(down, (i) => `${i.name} zakte ${euro(-i.delta.cents)}.`, (n) => `${n} dingen zijn gezakt.`);
  if (items.some((i) => i.pending)) return "Ik haal de prijs op.";
  const refused = items.filter((i) => i.refused);
  if (refused.length === items.length) return `${startCase(shopName(refused[0].refused))} laat me niet binnen. Plak een andere winkel.`;
  if (items.every((i) => i.price == null)) return "Ik krijg nu geen enkele prijs.";
  return "Niets gezakt deze week.";
}

function itemRow(it) {
  const v = VERDICTS[it.verdict];
  const change = it.delta?.cents;
  const sub = it.pending
    ? "Prijs wordt opgehaald"
    : it.price != null
      ? `${startCase(shopName(it.shop))}${it.shops > 1 ? `, laagste van ${it.shops}` : ""}`
      : it.refused
        ? `${startCase(shopName(it.refused))} weigert ons`
        : plural(it.shops, "winkel", "winkels");
  const pills = [
    targetHit(it) ? pill("Doelprijs", ICONS.vink, "omlaag") : null,
    v ? pill(v.label, v.paths, v.cls) : null,
    // Een daling die nep-korting is krijgt geen groen.
    change ? pill(`${euro(Math.abs(change))} deze week`, change < 0 ? ICONS.omlaag : ICONS.omhoog, change > 0 ? "omhoog" : it.verdict === "nep_korting" ? "zacht" : "omlaag") : null,
  ].filter(Boolean);
  return h(
    "a",
    { class: "rij", href: `#/item/${it.id}` },
    h("div", { class: "tussen" }, h("span", { class: "naam" }, it.name), it.pending ? null : h("span", { class: `prijs${it.price == null ? " geen" : ""}` }, it.price == null ? "Geen prijs" : euro(it.price))),
    h("span", { class: `klein ${it.refused ? "omhoog" : "zacht"}` }, sub),
    pills.length ? h("div", { class: "pillen" }, pills) : null,
  );
}

// ---------- item ----------

async function itemScreen(id) {
  let it;
  try {
    it = await api(`/api/items/${id}`);
  } catch (e) {
    // Samengevoegd met een ander item (zelfde EAN) of niet meer gevolgd: terug naar de lijst.
    if (e.status !== 404) throw e;
    history.replaceState(null, "", "#/");
    return listScreen();
  }
  if (it.pending) refreshSoon(`/item/${id}`);

  return page(
    "lijst",
    h("a", { class: "terug", href: "#/" }, icon(ICONS.terug, 20), "Je lijst"),
    h(
      "div",
      { class: "stapel" },
      h("h1", { style: { fontSize: "26px" } }, it.name),
      it.price == null ? null : h("div", {}, h("div", { class: "prijs groot" }, euro(it.price)), h("p", { class: "zacht" }, `Bij ${shopName(it.shop)}`)),
    ),
    verdictBubble(it),
    it.series.length >= 2
      ? h(
          "div",
          { class: "vlak" },
          priceChart(it.series),
          h("dl", { class: "cijfers" }, [["Laagste", it.stats.low], ["Meestal", it.stats.median], ["Hoogste", it.stats.high]].map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, euro(v))))),
        )
      : null,
    shopsCard(it),
    // Een server van voor fase 4 kent deze instellingen niet; dan ook niet tonen.
    "every_drop" in it ? watchCard(it) : null,
    stopButton(it),
  );
}

function shopsCard(it) {
  const err = errorLine();
  const rows = it.offers.map((o) => {
    const remove = h("button", { class: "icoon", type: "button", "aria-label": `${shopName(o.shop)} weghalen` }, icon(ICONS.weg, 18));
    remove.addEventListener("click", async () => {
      if (!confirm(`${startCase(shopName(o.shop))} weghalen bij dit item?${it.followers > 1 ? " Dat geldt ook voor de anderen die het volgen." : ""}`)) return;
      try {
        await api(`/api/items/${it.id}/winkels/${o.id}`, { method: "DELETE" });
        render();
      } catch (e) {
        err.textContent = e.message;
      }
    });
    return h(
      "div",
      { class: "winkel" },
      h("span", { class: "wat" }, h("b", {}, startCase(shopName(o.shop))), h("span", { class: "zacht klein" }, offerMeta(o))),
      o.price == null ? null : h("span", { class: `prijs${o.in_stock === false ? " geen" : ""}` }, euro(o.price)),
      h("a", { class: "icoon", href: o.url, target: "_blank", rel: "noopener noreferrer", "aria-label": `Open ${shopName(o.shop)}` }, icon(ICONS.open, 18)),
      it.offers.length > 1 && o.id && (it.followers === 1 || me.isAdmin) ? remove : null,
    );
  });
  return h("div", { class: "stapel" }, h("h2", {}, "Winkels"), h("div", { class: "vlak winkels" }, rows), err, addShopForm(it.id));
}

function addShopForm(id) {
  const err = errorLine();
  const input = linkInput("winkel");
  const btn = button("Winkel toevoegen", () => submit());
  const submit = () => {
    if (!input.value.trim()) return needLink(err, input);
    run(btn, err, async () => {
      await api(`/api/items/${id}/winkels`, { body: { url: input.value } });
      render();
    });
  };
  onEnter(input, submit);
  return h("div", { class: "vlak" }, h("div", { class: "veld" }, h("label", { for: "link-winkel" }, "Zelfde product bij een andere winkel"), input), h("div", { class: "knoppen" }, btn, pasteButton(input)), err);
}

function watchCard(it) {
  const err = errorLine();
  const input = h("input", { id: "doel", type: "text", inputmode: "decimal", autocomplete: "off", placeholder: it.stats.low ? euro(it.stats.low) : "€ 299", value: it.target == null ? "" : euro(it.target) });
  const drops = h("input", { type: "checkbox", checked: it.every_drop });
  const btn = button("Bewaren", () => {
    const target = parseEuro(input.value);
    if (Number.isNaN(target)) {
      err.textContent = "Vul een bedrag in, zoals 299 of 299,95.";
      input.focus();
      return;
    }
    run(btn, err, async () => {
      await api(`/api/items/${it.id}`, { method: "PUT", body: { target, every_drop: drops.checked } });
      input.defaultValue = input.value;
      render();
    });
  });
  onEnter(input, () => btn.click());
  return h(
    "div",
    { class: "stapel" },
    h("h2", {}, "Meld het me"),
    h("div", { class: "vlak" }, h("div", { class: "veld" }, h("label", { for: "doel" }, "Vanaf deze prijs"), input), h("label", { class: "vink" }, drops, "Ook bij elke daling van 2% of meer"), btn, err),
  );
}

function stopButton(it) {
  const err = errorLine();
  const btn = h("button", { class: "tekstknop omhoog", type: "button" }, "Stop met volgen");
  btn.addEventListener("click", () => {
    if (!confirm(`${it.name} niet meer volgen?`)) return;
    run(btn, err, async () => {
      await api(`/api/items/${it.id}`, { method: "DELETE" });
      location.hash = "#/";
    });
  });
  return h("div", {}, btn, err);
}

// ---------- toevoegen ----------

function linkInput(key) {
  return h("input", { id: `link-${key}`, type: "url", inputmode: "url", autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: "Plak de link van het product" });
}

function needLink(err, input) {
  err.textContent = "Plak eerst een link.";
  input.focus();
}

function onEnter(input, fn) {
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") fn();
  });
}

// Plakken uit het klembord. Safari vraagt dan zelf om toestemming ("Plak").
function pasteButton(input) {
  if (!navigator.clipboard?.readText) return null;
  return h("button", {
    class: "knop",
    type: "button",
    onclick: async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) input.value = text.trim();
      } catch {
        input.focus();
      }
    },
  }, "Plakken");
}

function addScreen() {
  const err = errorLine();
  const input = linkInput("nieuw");
  if (sharedLink) {
    input.value = sharedLink;
    sharedLink = null;
  }
  const btn = button("Volgen", () => submit(), { kind: "primair" });
  const submit = () => {
    if (!input.value.trim()) return needLink(err, input);
    run(btn, err, async () => {
      const { id } = await api("/api/items", { body: { url: input.value } });
      location.hash = `#/item/${id}`;
    });
  };
  onEnter(input, submit);
  // bol weigert ons al sinds oktober: dat hoor je hier, niet pas na het toevoegen.
  const bol = h("p", { class: "omhoog", role: "status" });
  const warn = () => (bol.textContent = /\bbol\.com\//i.test(input.value) ? "Bol laat ons niet binnen. Zoek hetzelfde product bij een andere winkel, anders komt er geen prijs." : "");
  input.addEventListener("input", warn);
  warn();
  const paste = pasteButton(input);
  paste?.addEventListener("click", () => setTimeout(warn, 500));

  return page(
    "toevoegen",
    grogg(h("h1", {}, "Welk product?"), h("p", {}, /Android/.test(ua) ? "Deel het vanuit de winkel-app naar Prijswacht, of plak de link." : "Kopieer de link in de winkel-app en plak hem hier.")),
    h("div", { class: "stapel" }, h("div", { class: "veld" }, h("label", { for: "link-nieuw" }, "Link"), input), bol, h("div", { class: "knoppen" }, btn, paste), err),
  );
}

// Zolang er een prijs onderweg is, het scherm na 20 seconden opnieuw laden (alleen als je er nog bent).
let refreshTimer;
function refreshSoon(route) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (currentRoute() !== route) return;
    if (document.visibilityState === "visible" && !typing()) render();
    else refreshSoon(route);
  }, 20_000);
}

// ---------- account ----------

async function accountScreen() {
  const [push, admin] = await Promise.all([pushCard(), me.isAdmin ? adminPanel() : null]);
  const logout = h("button", { class: "tekstknop omhoog", type: "button" }, "Uitloggen op dit apparaat");
  logout.addEventListener("click", async () => {
    await meldingen.disable().catch(() => {});
    await api("/api/uitloggen", { body: {} }).catch(() => {}); // token is lokaal toch weg
    setToken(null);
    me = null;
    location.hash = "#/";
  });
  return page("account", h("h1", { style: { fontSize: "28px" } }, me.name), push, admin, logout);
}

async function pushCard() {
  let key;
  try {
    ({ key } = await api("/api/meldingen"));
  } catch (e) {
    if (e.status === 401) throw e;
    return null; // server zonder meldingen
  }
  const card = (...children) => h("div", { class: "stapel" }, h("h2", {}, "Meldingen"), h("div", { class: "vlak" }, children));
  if (!meldingen.supported) return card(h("p", {}, isIos && !isStandalone ? "Op een iPhone werken meldingen alleen als Prijswacht op je beginscherm staat." : "Deze browser kan geen meldingen ontvangen."));

  const err = errorLine();
  const note = h("p", { class: "zacht", role: "status" });
  const sub = await meldingen.currentSubscription().catch(() => null);
  if (sub) {
    // De server kan het abonnement kwijt zijn (opgeruimd na een fout). Opnieuw aanmelden is gratis.
    api("/api/meldingen", { body: { subscription: sub.toJSON() } }).catch(() => {});
    const test = button("Stuur een test", () =>
      run(test, err, async () => {
        const { outcome } = await api("/api/meldingen/test", { body: {} });
        if (outcome !== "verstuurd") throw new Error("De test kwam niet aan. Zet meldingen uit en weer aan.");
        note.textContent = "Verstuurd.";
      }));
    const off = h("button", { class: "tekstknop", type: "button" }, "Uitzetten");
    off.addEventListener("click", () => run(off, err, async () => { await meldingen.disable(); render(); }));
    return card(h("p", {}, "Aan op dit apparaat. Tussen 23:00 en 8:00 blijft het stil."), h("div", { class: "knoppen" }, test, off), note, err);
  }
  const on = button("Meldingen aanzetten", () => run(on, err, async () => { await meldingen.enable(key); render(); }), { kind: "primair", paths: ICONS.bel });
  return card(on, err);
}

async function adminPanel() {
  const [{ invites }, { users }] = await Promise.all([api("/api/beheer/uitnodigingen"), api("/api/beheer/gebruikers")]);
  const err = errorLine();
  const result = h("div", { class: "stapel" });
  const input = h("input", { id: "uitnodigen", type: "text", maxlength: 40, autocomplete: "off", placeholder: "Sanne" });
  const invite = (btn, body, name) =>
    run(btn, err, async () => {
      const { link, expires_at } = await api("/api/beheer/uitnodigingen", { body });
      result.replaceChildren(...inviteResult(link, expires_at, name));
      result.scrollIntoView({ block: "nearest" });
    });
  const make = button("Maak uitnodiging", () => invite(make, { name: input.value.trim() || null }, input.value.trim()));
  onEnter(input, () => make.click());

  const people = users.map((u) => {
    const again = h("button", { class: "tekstknop", type: "button" }, "Nieuwe link");
    again.addEventListener("click", () => invite(again, { userId: u.id }, u.name));
    const revoke = h("button", { class: "tekstknop omhoog", type: "button" }, "Intrekken");
    revoke.addEventListener("click", () => {
      if (!confirm(`${u.name} overal uitloggen en de passkeys verwijderen?`)) return;
      run(revoke, err, async () => {
        await api(`/api/beheer/gebruikers/${u.id}/intrekken`, { body: {} });
        render();
      });
    });
    return h(
      "div",
      { class: "winkel" },
      h("span", { class: "wat" }, h("b", {}, u.name), h("span", { class: "zacht klein" }, u.passkeys ? (u.last_seen_at ? `Gezien ${when(u.last_seen_at)}` : "Nog niet gezien") : "Geen passkey")),
      u.id === me.id ? null : h("span", { class: "knoppen" }, again, u.passkeys ? revoke : null),
    );
  });
  const open = invites.filter((i) => i.status === "open");

  return h(
    "div",
    { class: "stapel" },
    h("h2", {}, "Iemand uitnodigen"),
    h("div", { class: "vlak" }, h("div", { class: "veld" }, h("label", { for: "uitnodigen" }, "Naam"), input), make, err, result),
    h("h2", {}, "Mensen"),
    h("div", { class: "vlak winkels" }, people, open.map((i) => h("div", { class: "winkel" }, h("span", { class: "wat" }, h("b", {}, i.name || "Zonder naam"), h("span", { class: "zacht klein" }, `Uitgenodigd, tot ${when(i.expires_at)}`))))),
  );
}

function inviteResult(link, expiresAt, name) {
  const share = navigator.share
    ? button("Delen", () => navigator.share({ text: "Je uitnodiging voor Prijswacht. Open hem in Safari of Chrome:", url: link }).catch(() => {}), { kind: "primair", paths: ICONS.deel })
    : null;
  const copy = button("Kopiëren", () => copyText(copy, link));
  return [h("p", {}, `${name ? `Voor ${name}. ` : ""}Werkt één keer, tot ${when(expiresAt)}.`), h("p", { class: "kopie" }, link), h("div", { class: "knoppen" }, share, copy)];
}

// ---------- start ----------

// Onderaan, want de schermen hierboven gebruiken constanten die dan pas bestaan.
addEventListener("hashchange", render);
render();
