# 0011: oordeel het hele jaar, meldingen, winkels die weigeren, geen AI

Datum: 2026-12-29 · Status: besloten
Council: bouwer, dwarsligger en gebruiker kozen onafhankelijk hetzelfde: 1A, 2B, 3A, 4A. Geen veto.

**1. Oordeel.** Het hele jaar, niet alleen rond Black Friday. De drempels uit de brief blijven. Nieuw: minstens 21 dagen
met een prijs bij die winkel, anders "te vroeg". Gerekend per winkellink, op de winkel die nu het goedkoopst is.
Waarom: 14 dagen kan precies een actieperiode zijn. Het minimum over alle winkels springt als er een uitvalt.
De app zegt over hoeveel dagen het gaat, nooit "90 dagen" als die er niet zijn. Geen daling is geen oordeel.

**2. Meldingen.** Vanaf 2% daling (afwijking van "elke daling" in de brief: centenruis). De doelprijs meldt altijd.
- Vergeleken met de laatste melding van de afgelopen week, of anders de hoogste prijs bij die winkel in die week. Zo telt
  een kruipende daling ook, en geeft een winkel die even uitviel geen valse daling.
- Alleen als het de laagste prijs van het item is. Een eerste prijs of een nieuwe winkel is geen daling.
- Stil van 23:00 tot 08:00. Bij het versturen wordt opnieuw gekeken of de prijs er nog is. Eén melding per item.
- De rij wordt geclaimd vóór het versturen: liever één melding te weinig dan twee keer dezelfde.
- Een cron-minuut verstuurt óf een melding óf haalt een prijs op, vanwege de 10 ms CPU.
- Zakt een prijs meer dan de helft, dan telt hij pas na een tweede check een kwartier later.
- Komt er een etmaal geen enkele prijs binnen, dan krijgen beheerders een melding (hooguit eens per week).

**3. Weigerende winkels.** Na 8 weigeringen op rij nog één keer per dag proberen, na één geslaagde check weer elke 3 uur.
Alleen echte weigeringen tellen, geen storingen. De app zegt het meteen. Geen omwegen (besluit 0007).

**4. AI.** Vervalt; dit draait besluit 0005 terug. Matchen gaat op EAN, teksten zijn vaste zinnen.

Risico: `VAPID_JWK` mag nooit vernieuwd worden, dan werkt geen enkel abonnement meer. `deploy.sh` maakt hem alleen aan
als hij er niet is. De CPU van versleutelen is niet gemeten op de echte Worker; dat moet na de eerste deploy.
Terugdraaien kan door: alle getallen staan in `worker/src/config.js`.
