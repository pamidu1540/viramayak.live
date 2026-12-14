// SPDX-License-Identifier: MPL-2.0
const fs = require("fs");
const path = require("path");
const { createHash } = require("node:crypto");

const htmlPath = path.resolve(__dirname, "..", "src", "cockpit.html");
const clientPath = path.resolve(__dirname, "..", "src", "cockpit-client.js");
const cssPath = path.resolve(__dirname, "..", "dist", "cockpit.css");
const tsPath = path.resolve(__dirname, "..", "src", "cockpit-html.ts");
const clientTsPath = path.resolve(__dirname, "..", "src", "cockpit-client-bundle.ts");
const cssTsPath = path.resolve(__dirname, "..", "src", "cockpit-css-bundle.ts");

const html = fs.readFileSync(htmlPath);
const b64 = html.toString("base64");
const client = fs.readFileSync(clientPath);
const clientB64 = client.toString("base64");
const css = fs.readFileSync(cssPath);
const cssB64 = css.toString("base64");
const clientVersion = createHash("sha256").update(client).digest("hex");
const cssVersion = createHash("sha256").update(css).digest("hex");

const content = `// SPDX-License-Identifier: MPL-2.0
// Auto-generated Base64 Cockpit HTML
import { COCKPIT_CLIENT_JS_VERSION } from "./cockpit-client-bundle";
import { COCKPIT_CSS_VERSION } from "./cockpit-css-bundle";
const COCKPIT_HTML_B64 = "${b64}";
let cachedTemplate: string | undefined;

export function renderCockpitHtml(
  honeybadgerApiKey: string = "",
  honeybadgerEnvironment: string = "production",
  honeybadgerRevision: string = "",
): string {
  if (cachedTemplate === undefined) {
    const binary = atob(COCKPIT_HTML_B64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    cachedTemplate = new TextDecoder("utf-8").decode(bytes);
  }
  let html = cachedTemplate
    .replace('href="/cockpit.css"', 'href="/cockpit.css?v=' + COCKPIT_CSS_VERSION + '"')
    .replace('src="/cockpit.js"', 'src="/cockpit.js?v=' + COCKPIT_CLIENT_JS_VERSION + '"');
  const jsString = (value: string) => JSON.stringify(value).slice(1, -1).replace(/</g, String.fromCharCode(92) + "u003c");
  html = html
    .replace("<!--HONEYBADGER_ENVIRONMENT-->", jsString(honeybadgerEnvironment))
    .replace("<!--HONEYBADGER_REVISION-->", jsString(honeybadgerRevision));
  if (honeybadgerApiKey) {
    html = html.replace("<!--HONEYBADGER_API_KEY-->", jsString(honeybadgerApiKey));
  }
  return html;
}
`;

fs.writeFileSync(tsPath, content, "utf8");
const clientContent = `// SPDX-License-Identifier: MPL-2.0
// Auto-generated Base64 Cockpit client bundle
const COCKPIT_CLIENT_JS_B64 = "${clientB64}";
export const COCKPIT_CLIENT_JS_VERSION = "${clientVersion}";
let cachedClient: string | undefined;

export function renderCockpitClientJs(): string {
  if (cachedClient !== undefined) return cachedClient;
  const binary = atob(COCKPIT_CLIENT_JS_B64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return cachedClient = new TextDecoder("utf-8").decode(bytes);
}
`;

fs.writeFileSync(clientTsPath, clientContent, "utf8");
const cssContent = `// SPDX-License-Identifier: MPL-2.0
// Auto-generated Base64 Cockpit stylesheet bundle
const COCKPIT_CSS_B64 = "${cssB64}";
export const COCKPIT_CSS_VERSION = "${cssVersion}";
let cachedCss: string | undefined;

export function renderCockpitCss(): string {
  if (cachedCss !== undefined) return cachedCss;
  const binary = atob(COCKPIT_CSS_B64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return cachedCss = new TextDecoder("utf-8").decode(bytes);
}
`;

fs.writeFileSync(cssTsPath, cssContent, "utf8");
console.log("Successfully synced Cockpit HTML, client, and stylesheet into Worker bundles");
