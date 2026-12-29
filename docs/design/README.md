# Design

Zes telefoonschermen, 390 × 844, in `schermen/`. Ze komen uit een designcanvas
(https://claude.ai/artifact/WogmLLTJpzGdwJq75xuxfU, privé, alleen voor Mathijs zichtbaar). De
`.dc.html`-bestanden draaien buiten dat canvas niet los. Lees ze als markup: indeling, teksten, maten
en stijlen staan er letterlijk in.

| Bestand | Scherm |
|---|---|
| `Main.dc.html` | inloggen (wordt uitnodiging + passkey, zie besluit 0003) |
| `Overzicht.dc.html` | je lijst, met black friday-aftelling |
| `Toevoegen.dc.html` | item toevoegen, winkels aanvinken |
| `Item.dc.html` | item detail: grafiek 90 dagen, prijs per winkel, doelprijs |
| `Deal.dc.html` | black friday-oordeel: echte deal, nep-korting, meh |
| `Meldingen.dc.html` | account, kanalen, wanneer melden, apparaten |

De prijzen in de schermen zijn voorbeelden.

## Stijl

De schermen in `schermen/` zijn van vóór besluit 0011: indeling en teksten gelden nog, kleuren en
letters niet.

- Tokens: `tokens.css`. Eén lichte modus. Geen donkere modus, geen schakelaar.
- Accent: groen `#1F7A4D`. `--warn` is alleen voor nep-korting, prijsstijging, een verouderde prijs,
  fouten en destructieve acties.
- Letter: Plus Jakarta Sans 200-800, zelf gehost (`fonts/plus-jakarta-sans.woff2`). Koppen 700,
  letter-spacing `-0.02em`. Niets kleiner dan 13px, geen monospace labels.
- Vlakken: wit, rand 1,5px `--lijn`, radius 22px. Knoppen en invoervelden volledig rond; invoervelden
  met rand `--veldrand`.
- Grogg (`grogg.webp`) met tekstballon: hooguit één keer per scherm, alleen met wat er toe doet.
  Nu op het inlogscherm en de lege lijst.
- Oordelen verschillen niet alleen in kleur: elk heeft een eigen icoon en woord (vinkje + "echte
  deal", kruis + "nep-korting", streep + "meh").
- Tikdoelen minimaal 44 px. Echte `<button>`, `<a>`, `<input>` met `<label>`.

## Icoon

Groene kaart `#1F7A4D` (512 grid, radius 96) met de dalende lijn in wit: punten
`112,160 → 208,232 → 272,200 → 400,352`, lijndikte 44, ronde uiteinden. In de repo-root:
`favicon.svg`, `favicon-32.png`, `apple-touch-icon.png` (180 px, vol vlak), `icon-512.png` en
`icon-maskable-512.png` (vol vlak).

Head-blok:

```html
<meta name="theme-color" content="#EAF4EE">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon-32.png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
```

## Wordmark

Linksboven het icoon en "prijswacht". Rechtsboven `prulwerk.nl`, gelinkt naar
`https://prulwerk.nl/`: "prulwerk" in `--tekst`, ".nl" in `--accent`.
