import { describe, expect, it } from "vitest";
import { shiftDay } from "../src/stats.js";
import { verdict } from "../src/verdict.js";

const TODAY = "2026-11-27";
// prijzen in euro's, laatste is gisteren
const days = (...euros) => euros.map((e, i) => ({ day: shiftDay(TODAY, i - euros.length), low: e * 100 }));
const flat = (n, e) => Array(n).fill(e);
const kind = (now, hist) => verdict(Math.round(now * 100), hist, TODAY)?.kind ?? null;

describe("oordeel", () => {
  it("echte deal: laagste in de periode en minstens 10% onder de mediaan", () => {
    expect(kind(279, days(...flat(60, 349)))).toBe("echte_deal");
    expect(kind(314.1, days(...flat(60, 349)))).toBe("echte_deal"); // precies 10%
    expect(kind(315, days(...flat(60, 349)))).toBe("gewoon"); // net niet: nieuw laagste punt, maar geen 10%
  });

  it("een deal blijft een deal op dag twee", () => {
    expect(kind(279, days(...flat(60, 349), 279))).toBe("echte_deal");
  });

  it("nep-korting: eerst opgehoogd, dan terug naar het oude niveau", () => {
    const h = days(...flat(50, 449), ...flat(14, 519));
    expect(verdict(46900, h, TODAY)).toMatchObject({ kind: "nep_korting", before: 44900, peak: 51900 });
    expect(kind(449, h)).toBe("nep_korting");
  });

  it("opgehoogd in stapjes is ook opgehoogd", () => {
    expect(kind(449, days(...flat(50, 449), 459, 469, 489, ...flat(10, 519)))).toBe("nep_korting");
  });

  it("opgehoogd maar daarna echt lager dan ooit: echte deal", () => {
    expect(kind(379, days(...flat(50, 449), ...flat(14, 519)))).toBe("echte_deal");
  });

  it("een ophoging van langer dan 30 dagen geleden is gewoon de nieuwe prijs", () => {
    expect(kind(469, days(...flat(40, 449), ...flat(45, 519)))).toBe("meh");
  });

  it("schommeling van een paar cent is geen ophoging", () => {
    expect(kind(300, days(...flat(50, 300), ...flat(10, 303)))).toBe("meh");
  });

  it("meh: lager dan gisteren, maar die prijs zagen we al", () => {
    const h = days(...flat(10, 189), ...flat(50, 199));
    expect(verdict(18900, h, TODAY)).toMatchObject({ kind: "meh", low: 18900 });
  });

  it("geen daling: geen oordeel over een korting", () => {
    expect(kind(349, days(...flat(60, 349)))).toBe("gewoon");
    expect(kind(369, days(...flat(60, 349)))).toBe("gewoon");
  });

  it("te weinig geschiedenis: te vroeg, met hoeveel dagen er zijn", () => {
    expect(verdict(10000, days(...flat(20, 200)), TODAY)).toEqual({ kind: "te_vroeg", days: 20, needed: 21 });
    expect(kind(100, days(...flat(21, 200)))).toBe("echte_deal");
    expect(kind(100, [])).toBe("te_vroeg");
  });

  it("gaten in de geschiedenis tellen niet als dagen", () => {
    const h = days(...flat(60, 349)).filter((_, i) => i % 4 === 0); // 15 dagen
    expect(kind(279, h)).toBe("te_vroeg");
  });

  it("vandaag zelf telt niet mee, en zonder prijs geen oordeel", () => {
    expect(kind(279, [...days(...flat(60, 349)), { day: TODAY, low: 27900 }])).toBe("echte_deal");
    expect(verdict(null, days(...flat(60, 349)), TODAY)).toBeNull();
  });
});
