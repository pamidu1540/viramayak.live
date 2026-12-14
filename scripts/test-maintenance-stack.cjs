// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { pathToFileURL } = require("node:url");
const root = path.resolve(__dirname, "..");
const ts = require(path.join(root, "node_modules/typescript"));

function load(relative, dependencies = {}) {
  const module = { exports: {} };
  const file = path.join(root, relative);
  const source = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    module, exports: module.exports, require: (name) => dependencies[name] || {},
    URL, Request, Response, Headers, console, crypto: require("node:crypto").webcrypto,
    TextEncoder, TextDecoder, btoa, atob,
  }, { filename: file });
  return module.exports;
}

async function checkUnavailable(response, head = false, api = false) {
  assert.equal(response.status, 503);
  assert.match(response.headers.get("Cache-Control"), /no-store/);
  assert.equal(response.headers.get("CDN-Cache-Control"), "no-store");
  assert.equal(response.headers.get("Retry-After"), "300");
  if (head) assert.equal(await response.text(), "");
  else if (api) assert.equal((await response.json()).code, "MAINTENANCE");
  else assert.match(await response.text(), /data:image\/png;base64,/);
}

async function main() {
  const frontend = load("src/lib/maintenance-page.ts");
  const middleware = load("functions/_middleware.ts", {
    "../src/lib/maintenance-page": frontend,
  });
  for (const pathname of ["/tickets", "/tickets/", "/tickets/print", "/ticket", "/ticket/"]) {
    await checkUnavailable(await middleware.onRequest({
      request: new Request(`https://viramayak.live${pathname}`),
      env: { MAINTENANCE_MODE: "true" },
      next: () => { throw new Error("Paused ticket routes must not load checkout"); },
    }));
  }
  for (const pathname of ["/", "/my-tickets/", "/sign-in/", "/assets/site.css", "/indexnow-key.txt"]) {
    const response = await middleware.onRequest({
      request: new Request(`https://viramayak.live${pathname}`), env: { MAINTENANCE_MODE: "true" },
      next: async () => new Response("original-page"),
    });
    assert.equal(await response.text(), "original-page", `${pathname} must pass through unchanged`);
  }
  const restored = await middleware.onRequest({
    request: new Request("https://viramayak.live/tickets/"), env: { MAINTENANCE_MODE: "false" },
    next: async () => new Response("original-checkout"),
  });
  assert.equal(await restored.text(), "original-checkout");
  const pagesRoutes = JSON.parse(fs.readFileSync(path.join(root, "public/_routes.json")));
  assert.ok(!pagesRoutes.include.includes("/*"), "the homepage must stay outside Pages Functions routing");

  const opsPage = load("backend/viramayak-ops/src/maintenance-page.ts");
  const ops = load("backend/viramayak-ops/src/index.ts", {
    "./maintenance-page": opsPage,
    "./lib/validation": load("backend/viramayak-ops/src/lib/validation.ts"),
    // Observe maintenance behavior without emitting production telemetry.
    "./lib/honeybadger": { logRequestOutcome() {} },
  }).default;
  const env = { MAINTENANCE_MODE: "true", DB: { prepare() { throw new Error("No database access during maintenance"); } } };
  for (const host of ["pos.viramayak.live", "payment.viramayak.live"]) {
    await checkUnavailable(await ops.fetch(new Request(`https://${host}/`), env, {}));
    await checkUnavailable(await ops.fetch(new Request(`https://${host}/`, { method: "HEAD" }), env, {}), true);
    await checkUnavailable(await ops.fetch(new Request(`https://${host}/api/pos/issue`, { method: "POST" }), env, {}), false, true);
  }
  assert.equal(typeof ops.scheduled, "function");
  assert.equal(typeof ops.queue, "function");
  const summary = (await import(pathToFileURL(path.join(root, "ticket-summary/worker/index.mjs")))).default;
  await checkUnavailable(await summary.fetch(new Request("https://summary.example/"), env));
  await checkUnavailable(await summary.fetch(new Request("https://summary.example/summary.json"), env), false, true);
  const asset = await summary.fetch(new Request("https://summary.example/"), {
    MAINTENANCE_MODE: "false", ASSETS: { fetch: async () => new Response("original-summary-ui") },
  });
  assert.equal(await asset.text(), "original-summary-ui", "disabling maintenance restores asset serving");
  const html = fs.readFileSync(path.join(root, "public/maintenance/503.html"), "utf8");
  const image = fs.readFileSync(path.join(root, "src/assets/maintenance-503.png"));
  assert.ok(html.includes(image.toString("base64")), "use the supplied image without altering its pixels");
  assert.equal(frontend.MAINTENANCE_HTML, opsPage.MAINTENANCE_HTML);
  console.log("Maintenance integration checks passed: ticket routes, homepage pass-through, 503 headers, HEAD/API behavior, staff write blocking, summary restoration, and original image.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
