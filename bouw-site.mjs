// Zet alleen de bestanden van de site in dist/. Alles wat hier niet staat (docs, worker, CLAUDE.md) blijft privé.
// Nieuw bestand voor de site? Zet het hier bij.
import { cpSync, mkdirSync, rmSync } from "node:fs";

const SITE = [
  "index.html", "styles.css", "sw.js", "manifest.webmanifest",
  "app.js", "api.js", "chart.js", "dom.js", "format.js",
  "apple-touch-icon.png", "favicon-32.png", "favicon-light.svg", "favicon.svg", "icon-512.png", "icon-maskable-512.png",
  "vendor",
];

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist");
for (const f of SITE) cpSync(f, `dist/${f}`, { recursive: true });
