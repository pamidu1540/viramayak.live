// SPDX-License-Identifier: MPL-2.0
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const generatedHtml = path.join(root, "src", "pos.html");
const localAstro = path.join(root, "node_modules", "astro", "bin", "astro.mjs");
const astro = fs.existsSync(localAstro) ? localAstro : null;
if (!astro) {
  throw new Error("Astro is required to build the POS page. Run pnpm install in the Ops project.");
}

execFileSync(process.execPath, [astro, "build"], {
  cwd: root,
  env: { ...process.env, ASTRO_TELEMETRY_DISABLED: "1" },
  stdio: "inherit",
});
fs.copyFileSync(path.join(root, ".astro-pos", "index.html"), generatedHtml);
