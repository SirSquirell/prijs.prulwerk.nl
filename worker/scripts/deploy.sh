#!/usr/bin/env bash
# Eén commando voor de hele uitrol. Veilig om vaker te draaien.
# Nodig: toegang tot Cloudflare. In een cloudsessie zit het token in de network secrets van de environment en vult de
# proxy het in; wrangler wil dan alleen een niet-lege CLOUDFLARE_API_TOKEN zien. Lokaal: `npx wrangler login`.
set -euo pipefail
cd "$(dirname "$0")/.."

DB=prijswacht

# Eerst een kopie: in deze database zit de prijsgeschiedenis, en die krijg je niet opnieuw.
mkdir -p .backup
npx wrangler d1 export "$DB" --remote --output ".backup/$(date -u +%Y%m%dT%H%M%SZ).sql"

npx vitest run

# Geheimen één keer zelf aanmaken. Bestaan ze al, dan nooit vernieuwen: met een nieuwe VAPID_JWK werkt geen enkel
# meldingenabonnement meer.
secrets=$(npx wrangler secret list --format json)
has() { node -e 'process.exit(JSON.parse(process.argv[1]).some(s=>s.name===process.argv[2])?0:1)' "$secrets" "$1"; }
has AUTH_SECRET || openssl rand -base64 48 | tr -d '\n' | npx wrangler secret put AUTH_SECRET
has VAPID_JWK || node -e '
  const { privateKey } = require("node:crypto").generateKeyPairSync("ec", { namedCurve: "P-256" });
  process.stdout.write(JSON.stringify(privateKey.export({ format: "jwk" })));' | npx wrangler secret put VAPID_JWK

npx wrangler d1 migrations apply "$DB" --remote
npx wrangler deploy
curl -fsS https://prijswacht.prijswacht-worker.workers.dev/ && echo
