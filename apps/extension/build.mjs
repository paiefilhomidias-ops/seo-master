// Gera dist/ pronto para "Carregar sem compactação" (chrome://extensions) ou para empacotar na Chrome Web Store.
// --test: concede acesso a localhost na instalação (testes automatizados não conseguem clicar no pedido de permissão).
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const test = process.argv.includes("--test");
const out = test ? "dist-test" : "dist";
mkdirSync(out, { recursive: true });
const common = { bundle: true, platform: "browser", target: "chrome120", logLevel: "warning" };
await build({ ...common, format: "esm", entryPoints: ["src/background.ts"], outfile: `${out}/background.js` });
await build({ ...common, format: "iife", entryPoints: ["src/popup.ts"], outfile: `${out}/popup.js` });
const manifest = JSON.parse(readFileSync("static/manifest.json", "utf8"));
if (test) manifest.host_permissions = ["http://localhost/*", "http://127.0.0.1/*"];
writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 2));
cpSync("static/popup.html", `${out}/popup.html`);
cpSync("static/popup.css", `${out}/popup.css`);
