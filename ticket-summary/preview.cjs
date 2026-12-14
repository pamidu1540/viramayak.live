// SPDX-License-Identifier: MPL-2.0
"use strict";

const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Readable } = require("node:stream");
const { DatabaseSync } = require("node:sqlite");

const files = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
]);

async function start() {
  const { handleReportRequest, SECURITY_HEADERS } = await import("./worker/access.mjs");
  // Preview has a separate ephemeral store; it never connects to live D1.
  const attempts = new DatabaseSync(":memory:");
  attempts.exec(
    "CREATE TABLE verifier_pin_attempts (ip_key TEXT PRIMARY KEY, attempt_count INTEGER NOT NULL, window_started_at TEXT NOT NULL, locked_until TEXT, updated_at TEXT NOT NULL)",
  );
  const localDatabase = {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) {
          values = args;
          return this;
        },
        async run() {
          attempts.prepare(sql).run(...values);
          return { success: true };
        },
        execute() {
          return { success: true, results: attempts.prepare(sql).all(...values) };
        },
      };
    },
    async batch(statements) {
      attempts.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.execute());
        attempts.exec("COMMIT");
        return results;
      } catch (error) {
        attempts.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const env = {
    PORTAL_PIN: process.env.PORTAL_PIN,
    PORTAL_SESSION_KEY: process.env.PORTAL_SESSION_KEY,
    PORTAL_LOCAL_PREVIEW: true,
    DB: localDatabase,
  };
  if (
    !/^\d{8}$/.test(env.PORTAL_PIN || "") ||
    !env.PORTAL_SESSION_KEY ||
    env.PORTAL_SESSION_KEY.length < 32
  ) {
    throw new Error(
      "Load the portal secrets through start-preview.ps1 before starting the preview.",
    );
  }
  // Read once. Refresh retrieves this published version rather than collecting live data.
  const snapshot = JSON.parse(
    await fs.readFile(path.join(__dirname, "generated", "summary.json"), "utf8"),
  );
  const server = http.createServer(async (incoming, outgoing) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) outgoing.setHeader(name, value);
    outgoing.setHeader("Cache-Control", "no-cache");
    try {
      const origin = `http://127.0.0.1:${server.address().port}`;
      const url = new URL(incoming.url, origin);
      if (url.origin !== origin || incoming.headers.host !== new URL(origin).host) {
        outgoing.writeHead(400);
        outgoing.end("Invalid request");
        return;
      }
      const options = { method: incoming.method, headers: incoming.headers };
      if (!["GET", "HEAD"].includes(incoming.method)) {
        options.body = Readable.toWeb(incoming);
        options.duplex = "half";
      }
      const request = new Request(url, options);
      const result = await handleReportRequest(request, env, snapshot);
      if (result) {
        for (const [name, value] of result.headers) outgoing.setHeader(name, value);
        outgoing.writeHead(result.status);
        outgoing.end(Buffer.from(await result.arrayBuffer()));
        incoming.resume();
        return;
      }
      const entry = files.get(url.pathname);
      if (!entry) {
        outgoing.writeHead(404);
        outgoing.end("Not found");
        incoming.resume();
        return;
      }
      if (!["GET", "HEAD"].includes(incoming.method)) {
        outgoing.writeHead(405, { Allow: "GET, HEAD" });
        outgoing.end("Method not allowed");
        incoming.resume();
        return;
      }
      const content = await fs.readFile(path.join(__dirname, "public", entry[0]));
      outgoing.writeHead(200, { "Content-Type": entry[1], "Content-Length": content.length });
      outgoing.end(incoming.method === "HEAD" ? undefined : content);
    } catch {
      if (!outgoing.headersSent)
        outgoing.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
      outgoing.end("Preview unavailable");
    }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  server.on("error", (error) => {
    process.stderr.write(`Preview could not start: ${error.message}\n`);
    process.exitCode = 1;
  });
  server.listen(Number(process.env.PORTAL_PREVIEW_PORT || 64769), "127.0.0.1", () => {
    process.stdout.write(`Local preview: http://127.0.0.1:${server.address().port}\n`);
    process.stdout.write("PIN required. Sample data only. Press Ctrl+C to stop.\n");
  });
}

start().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
