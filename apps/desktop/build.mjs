// Empacota o núcleo (Node), a CLI, o processo principal do Electron e a interface local.
import { build } from "esbuild";
import { cpSync, mkdirSync } from "node:fs";

mkdirSync("dist/renderer", { recursive: true });
const common = { bundle: true, platform: "node", target: "node20", format: "cjs", sourcemap: false, logLevel: "warning" };
await build({ ...common, entryPoints: ["src/cli.ts"], outfile: "dist/cli.cjs", banner: { js: "#!/usr/bin/env node" } });
await build({ ...common, entryPoints: ["src/electron/main.ts"], outfile: "dist/main.cjs", external: ["electron"] });
await build({ ...common, entryPoints: ["src/electron/preload.ts"], outfile: "dist/preload.cjs", external: ["electron"] });
await build({ bundle: true, platform: "browser", target: "chrome120", format: "iife", entryPoints: ["src/renderer/app.ts"], outfile: "dist/renderer/app.js", logLevel: "warning" });
cpSync("src/renderer/index.html", "dist/renderer/index.html");
cpSync("src/renderer/style.css", "dist/renderer/style.css");
