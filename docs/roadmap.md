# Roadmap

Bijgewerkt: 2026-12-29. Wat nu werkt staat in `status.md`. Volgorde is volgorde van waarde.

## 1. Eerst: weer prijzen (januari 2027)

- **Deployen.** De Worker van fase 4 en 5 ligt klaar, er is alleen Cloudflare-toegang nodig.
- **Links van winkels die werken.** Zonder geschiedenis is er niets te beoordelen en niets te melden.
- **Meten na de deploy:** CPU per aanroep (prijs ophalen en melding versturen), en per winkel hoeveel checks lukken.

## 2. Meer winkels die echt werken (februari en maart)

- **Varianten.** Veel winkels zetten kleuren en maten als `ProductGroup` in hun gegevens. Die lezen we nu niet. Kies de variant
  die bij de link hoort; geen match is geen prijs.
- **Proefrit per winkel.** Eén product per winkel, een week meten, en in de app tonen welke winkels betrouwbaar zijn.
- **Bewaren wat misgaat.** Bij "geen prijs op de pagina" een klein stukje van de pagina bewaren, zodat een parser te repareren is.

## 3. Samen (voorjaar)

- **Item doorsturen.** Een vriend tikt op je link en volgt hetzelfde item, met de geschiedenis die er is.
- **Naam aanpassen.** Winkels verzinnen lange namen.
- **iPhone-snelkoppeling.** Eén opdracht in het deelmenu die de link doorgeeft. Alleen als plakken echt stoort.

## 4. Black Friday 2027 (vrijdag 26 november)

- **Uiterlijk 1 september:** verlanglijsten erin. Dan is er bijna 90 dagen geschiedenis.
- **Oktober:** generale repetitie met nagespeelde prijzen, van check tot melding op een telefoon.
- **November:** in de week zelf elk uur kijken in plaats van elke 3 uur, als het aantal links dat toelaat. Eerst een council,
  want beleefd ophalen is besluit 0007.

## Onderhoud

- Kopie van de database voor elke deploy (zit in `deploy.sh`). Een automatische maandelijkse kopie buiten Cloudflare
  is de volgende stap: de geschiedenis is het enige dat niet opnieuw te maken is.
- De tests draaien maandelijks vanzelf op GitHub.

## Bewust niet

- Zoeken op productnaam bij alle winkels (besluit 0009) en AI (besluit 0011).
- Omwegen om winkels die weigeren, zoals een proxy of een nagemaakte browser (besluit 0007).
- Productfoto's: elke foto verraadt aan de winkel wie er kijkt.
- Geschiedenis van Tweakers of Kieskeurig, zolang hun voorwaarden dat verbieden.
- Telegram, instelbare stille uren, openbare aanmelding.
