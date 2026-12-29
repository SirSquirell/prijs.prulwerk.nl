# Design

De app volgt de huisstijl van prulwerk.nl ("Grogg vertelt", december 2026). Bron: de skill `prulwerk-huisstijl`. Hier staat
alleen wat voor prijswacht geldt.

- **Tokens:** `tokens.css`, geplakt in `styles.css`. Tekst haalt 4,5:1 op wit en op de grond, de rand van velden 3:1.
- **Lettertype:** Plus Jakarta Sans, zelf gehost in `/fonts`. Er zitten geen pijltjes in; gebruik de iconen uit `dom.js`.
- **Grogg:** één keer per scherm. Lijst: het nieuws. Item: het oordeel. Toevoegen: de vraag.
- **Oordelen** verschillen niet alleen in kleur: elk heeft een eigen icoon en woord. Rood (`--let-op`) is alleen voor
  nep-korting, prijsstijging, een winkel die weigert, fouten en stoppen.
- **Icoon:** de dalende lijn `112,160 → 208,232 → 272,200 → 400,352` in wit op een groene kaart, 512-grid, radius 104.
- Tikdoelen minstens 44 px. Controleer elk scherm op 320, 390 en 1280 px.

`schermen/` is het ontwerp van oktober 2026 in de oude donkere stijl. Bruikbaar voor de indeling, niet voor kleur of tekst.
