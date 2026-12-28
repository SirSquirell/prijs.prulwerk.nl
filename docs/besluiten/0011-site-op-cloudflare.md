# 0011: de site op Cloudflare, repo privé

Datum: 2026-12-28

Besluit: de site draait als statische Worker `prijswacht-site` op `prijs.prulwerk.nl`. De repo wordt privé.
Waarom: Mathijs wil de broncode privé. Pages serveerde de hele repo-root, dus ook `docs/` en `worker/`.
Vervangt: de hosting uit 0006. De frontend blijft plain HTML, CSS en ES modules; `bouw-site.mjs` kopieert
alleen de bestanden van de site naar `dist/`.
Gevolg: het record `prijs` is geproxied. Dat mag hier, want er hangt geen GitHub-certificaat of mail aan.
Het adres blijft gelijk, dus passkeys en sessies blijven werken.
Terugdraaien: repo publiek, custom domain van de Worker halen, `CNAME prijs → sirsquirell.github.io` met
proxy uit terugzetten, Pages aanzetten op `main` `/`.
