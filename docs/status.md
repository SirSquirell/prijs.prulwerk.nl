# Status

Bijgewerkt: 2026-12-29

## Waar we staan

- **App (prijs.prulwerk.nl):** live in de nieuwe huisstijl. Werkt ook met de oude Worker; wat die niet kent blijft verborgen.
- **Worker:** live is de versie van oktober (fase 1 tot 3). Fase 4 en 5 en de fixes van december zijn klaar en getest, maar
  **nog niet gedeployed**: het Cloudflare-token in de environment wordt geweigerd.
- **Data:** er wordt nog één winkellink opgehaald, bij bol, en die weigert al sinds oktober. Er komen dus geen prijzen binnen.

Oordeel en meldingen zijn getest met nagespeelde prijzen, nog niet met echte. Een melding is nog nooit op een telefoon aangekomen.

## Klaar voor deploy

- Oordeel per item: echte deal, nep-korting, meh, of te vroeg (besluit 0011).
- Doelprijs, meldingen (Web Push), stille uren, bewaking als er een etmaal geen prijs binnenkomt.
- Weigerende winkels nog één keer per dag, een winkel van een item halen, korte links uit de Amazon-app.
- Fixes uit de audit:
  - Amazon "niet op voorraad" werd gelezen als "op voorraad".
  - Een tweede winkel met een andere EAN telde mee als prijs van hetzelfde item.
  - Tweedehands aanbod kon als prijs tellen.
  - De openbare statuspagina las bij elk bezoek de hele prijstabel; een bot kon zo het dagbudget opmaken.
  - Een ongeldig teken in een paginatitel liet de check mislukken.
  - Een uitnodiging voor een onbekende gebruiker gaf een serverfout.

## Al live in de app

- Een half ingevulde link verdween als het scherm zichzelf ververste.
- Een gedeelde link ging verloren als je eerst moest inloggen.
- Na 5 minuten op het inlogscherm kon Safari de passkey weigeren.
- Geen bereik op het uitnodigingsscherm gaf ten onrechte "deze link werkt niet meer".
- De service worker kon oude en nieuwe bestanden door elkaar gebruiken.

## Beheer

- Deployen: `cd worker && npm ci && ./scripts/deploy.sh`. Maakt eerst een kopie van de database in `worker/.backup/`, draait
  de tests, maakt ontbrekende geheimen aan, past migraties toe en deployt. In een cloudsessie: `CLOUDFLARE_API_TOKEN=via-proxy`
  als het echte token in de network secrets staat.
- Eerste beheerder of passkey kwijt: `node worker/scripts/setup-invite.js` (of `--herstel`). De link verschijnt alleen in die
  uitvoer, 24 uur geldig. Nooit in een commit of in dit bestand zetten.
- Product toevoegen zonder app: `cd worker && npm run offer:add -- "naam" <url> [<url> ...]`.

## Volgende stap

1. Deployen, en daarna op de echte Worker meten: CPU van een prijscheck en van een melding.
2. Uitzoeken waarom er nog maar één link actief is (vermoeden: de Sony is eind oktober uit de lijst gehaald).
3. Testmelding op een iPhone en een Android.
4. Verder met `docs/roadmap.md`.
