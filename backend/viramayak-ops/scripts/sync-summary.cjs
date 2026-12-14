// SPDX-License-Identifier: MPL-2.0
const fs = require("fs");
const path = require("path");
const { createHash } = require("node:crypto");

const htmlPath = path.resolve(__dirname, "..", "src", "summary.html");
const clientPath = path.resolve(__dirname, "..", "src", "summary-client.js");
const cssPath = path.resolve(__dirname, "..", "src", "summary-styles.css");
const tsPath = path.resolve(__dirname, "..", "src", "summary-html.ts");

const htmlB64 = fs.readFileSync(htmlPath).toString("base64");
const clientB64 = fs.readFileSync(clientPath).toString("base64");
const cssB64 = fs.readFileSync(cssPath).toString("base64");
const version = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const clientVersion = version(clientPath);
const cssVersion = version(cssPath);

const content = String.raw`// SPDX-License-Identifier: MPL-2.0
// Auto-generated Base64 Sales Summary UI bundles
const SUMMARY_HTML_B64 = "${htmlB64}";
const SUMMARY_CLIENT_JS_B64 = "${clientB64}";
const SUMMARY_CSS_B64 = "${cssB64}";
export const SUMMARY_CLIENT_JS_VERSION = "${clientVersion}";
export const SUMMARY_CSS_VERSION = "${cssVersion}";
let cachedClient: string | undefined;
let cachedCss: string | undefined;
let cachedTemplate: string | undefined;

export function renderSummaryHtml(
  zeroTrustEmail: string = "",
): string {
  let decoded = cachedTemplate ??= decodeSummaryBundle(SUMMARY_HTML_B64);
  decoded = decoded
    .replace('href="/styles.css"', 'href="/summary.css?v=' + SUMMARY_CSS_VERSION + '"')
    .replace('src="/app.js"', 'src="/summary.js?v=' + SUMMARY_CLIENT_JS_VERSION + '"');
  return decoded;
}

function decodeSummaryBundle(encoded: string): string {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function renderSummaryClientJs(): string {
  return cachedClient ??= decodeSummaryBundle(SUMMARY_CLIENT_JS_B64);
}

export function renderSummaryCss(): string {
  return cachedCss ??= decodeSummaryBundle(SUMMARY_CSS_B64);
}
`;

fs.writeFileSync(tsPath, content, "utf8");
console.log("Successfully generated src/summary-html.ts from summary source files.");
