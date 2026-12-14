// SPDX-License-Identifier: MPL-2.0
const path = require("node:path");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const run = (script, args = []) => execFileSync(process.execPath, [path.join(root, script), ...args], {
  cwd: root, env: { ...process.env, ASTRO_TELEMETRY_DISABLED: "1" }, stdio: "inherit",
});
const tailwind = "node_modules/@tailwindcss/cli/dist/index.mjs";
run(tailwind, ["-i", "src/cockpit-tailwind.css", "-o", "dist/cockpit.css", "--minify"]);
run("scripts/sync-cockpit.cjs");
run("scripts/build-pos-astro.cjs");
run(tailwind, ["-i", "src/pos-tailwind.css", "-o", "dist/pos.css", "--minify"]);
run("scripts/sync-pos.cjs");
run("scripts/sync-summary.cjs");
for (const [bundle, source, key] of [
  ["src/pos-html.ts", "src/pos.html", "POS_HTML_B64"],
  ["src/pos-html.ts", "src/pos-client.js", "POS_CLIENT_JS_B64"],
  ["src/pos-html.ts", "dist/pos.css", "POS_CSS_B64"],
  ["src/cockpit-html.ts", "src/cockpit.html", "COCKPIT_HTML_B64"],
  ["src/cockpit-client-bundle.ts", "src/cockpit-client.js", "COCKPIT_CLIENT_JS_B64"],
  ["src/cockpit-css-bundle.ts", "dist/cockpit.css", "COCKPIT_CSS_B64"],
  ["src/summary-html.ts", "src/summary.html", "SUMMARY_HTML_B64"],
  ["src/summary-html.ts", "src/summary-client.js", "SUMMARY_CLIENT_JS_B64"],
  ["src/summary-html.ts", "src/summary-styles.css", "SUMMARY_CSS_B64"],
]) {
  const match = fs.readFileSync(path.join(root, bundle), "utf8").match(new RegExp(`const ${key} = "([^"]+)"`));
  if (!match || !Buffer.from(match[1], "base64").equals(fs.readFileSync(path.join(root, source)))) {
    throw new Error(`Generated staff artifact differs from source: ${key}`);
  }
}
console.log("All nine generated staff artifacts match their sources.");
