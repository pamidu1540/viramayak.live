// SPDX-License-Identifier: MPL-2.0
const fs = require("fs");
const path = require("path");
const { createHash } = require("node:crypto");

const htmlPath = path.resolve(__dirname, "..", "src", "pos.html");
const clientPath = path.resolve(__dirname, "..", "src", "pos-client.js");
const cssPath = path.resolve(__dirname, "..", "dist", "pos.css");
const tsPath = path.resolve(__dirname, "..", "src", "pos-html.ts");

const htmlB64 = fs.readFileSync(htmlPath).toString("base64");
const clientB64 = fs.readFileSync(clientPath).toString("base64");
const cssB64 = fs.readFileSync(cssPath).toString("base64");
const version = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const clientVersion = version(clientPath);
const cssVersion = version(cssPath);

const content = String.raw`// SPDX-License-Identifier: MPL-2.0
// Auto-generated Base64 POS UI bundles
const POS_HTML_B64 = "${htmlB64}";
const POS_CLIENT_JS_B64 = "${clientB64}";
const POS_CSS_B64 = "${cssB64}";
export const POS_CLIENT_JS_VERSION = "${clientVersion}";
export const POS_CSS_VERSION = "${cssVersion}";
let cachedClient: string | undefined;
let cachedCss: string | undefined;
let cachedTemplate: string | undefined;

export function renderPosHtml(
  zeroTrustEmail: string = "",
  honeybadgerApiKey: string = "",
  honeybadgerEnvironment: string = "production",
  honeybadgerRevision: string = "",
): string {
  let decoded = cachedTemplate ??= decodePosBundle(POS_HTML_B64);
  decoded = decoded
    .replace('href="/pos.css"', 'href="/pos.css?v=' + POS_CSS_VERSION + '"')
    .replace('src="/pos.js"', 'src="/pos.js?v=' + POS_CLIENT_JS_VERSION + '"');
  const jsString = (value: string) => JSON.stringify(value).slice(1, -1).replace(/</g, String.fromCharCode(92) + "u003c");
  decoded = decoded
    .replace("<!--HONEYBADGER_API_KEY-->", jsString(honeybadgerApiKey))
    .replace("<!--HONEYBADGER_ENVIRONMENT-->", jsString(honeybadgerEnvironment))
    .replace("<!--HONEYBADGER_REVISION-->", jsString(honeybadgerRevision));
  if (zeroTrustEmail) {
    const escapedEmail = zeroTrustEmail.replace(/[&<>"']/g, (char) => {
      if (char === "&") return "&amp;";
      if (char === "<") return "&lt;";
      if (char === ">") return "&gt;";
      if (char === String.fromCharCode(34)) return "&quot;";
      return "&#39;";
    });
    decoded = decoded.replace(
      /(<span[^>]*operator-email[^>]*>)[^<]*<\/span>/i,
      (_match, opening) => opening + escapedEmail + "</span>",
    );
  }
  return decoded;
}

function decodePosBundle(encoded: string): string {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

export function renderPosClientJs(): string {
  return cachedClient ??= decodePosBundle(POS_CLIENT_JS_B64);
}

export function renderPosCss(): string {
  return cachedCss ??= decodePosBundle(POS_CSS_B64);
}
`;

fs.writeFileSync(tsPath, content, "utf8");
console.log("Successfully synced POS HTML, client, and stylesheet into Worker bundles");
