// Alle knoppen van het ophalen op één plek.

// Besluit 0007: eerlijke UA in browservorm, met contactadres.
export const USER_AGENT = "Mozilla/5.0 (compatible; prijswacht/1.0; +https://prijs.prulwerk.nl)";
// Het token waarmee we onszelf in robots.txt herkennen.
export const ROBOTS_TOKEN = "prijswacht";

// Hoe vaak een aanbieding opnieuw wordt opgehaald.
export const CHECK_INTERVAL_MIN = 180;
// Aanbiedingen per cron-aanroep. De cron draait elke minuut; het gratis plan geeft 10 ms CPU per
// aanroep, dus één per keer. 1440 checks per dag is genoeg voor 180 aanbiedingen elke 3 uur.
export const BATCH_SIZE = 1;
// Weigert een winkel een etmaal lang (8 checks), dan nog maar één keer per dag proberen. Besluit 0011.
// Alleen echte weigeringen tellen: fout en geen_prijs liggen vaak aan ons (netwerk, CPU, parser).
export const BACKOFF_AFTER = 8;
export const BACKOFF_INTERVAL_MIN = 24 * 60;

// Elke hop wordt opnieuw langs robots.txt van die host gehaald.
export const MAX_REDIRECTS = 3;
export const FETCH_TIMEOUT_MS = 15_000;
export const ROBOTS_TTL_MIN = 24 * 60;
export const ROBOTS_RETRY_MIN = 30;
export const ROBOTS_MAX_BYTES = 200_000;

export const TIME_ZONE = "Europe/Amsterdam";

// Capaciteit: één aanbieding per minuut, elke 3 uur → hooguit 180 actieve aanbiedingen. Iets eronder blijven.
export const MAX_ACTIVE_OFFERS = 170;
export const MAX_WATCHES_PER_USER = 50;

// Oordeel over een prijs. De eerste drie staan in de brief, het minimum in besluit 0011. Niet wijzigen zonder council.
export const VERDICT_DAYS = 90; // zo ver kijken we terug
export const VERDICT_BELOW_MEDIAN = 0.1; // echte deal: minstens zoveel onder de mediaan
export const VERDICT_RAISED_DAYS = 30; // nep-korting: in deze periode eerst opgehoogd
export const VERDICT_RAISED_BY = 0.03; // en wel met minstens zoveel, anders is het ruis
export const VERDICT_MIN_DAYS = 21; // minder dagen met een prijs bij deze winkel: te vroeg

// Meldingen (besluit 0011).
export const SUSPECT_DROP = 0.5; // zakt een prijs verder dan dit, dan eerst een tweede check
export const SUSPECT_RETRY_MIN = 15;
export const ALERT_MIN_DROP = 0.02;
export const ALERT_WINDOW_DAYS = 7;
export const QUIET_FROM_HOUR = 23;
export const QUIET_TO_HOUR = 8;
