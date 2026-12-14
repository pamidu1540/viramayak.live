// SPDX-License-Identifier: MPL-2.0
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;
const files = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/viramayak-logo.png": ["viramayak-logo.png", "image/png"],
};

http.createServer((request, response) => {
  const entry = files[new URL(request.url, "http://localhost").pathname];
  if (!entry) {
    response.writeHead(404, { "Cache-Control": "no-store" }).end("Not found");
    return;
  }
  const [file, contentType] = entry;
  response.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; img-src 'self' data:; connect-src 'self'",
  });
  fs.createReadStream(path.join(root, file)).pipe(response);
}).listen(4360, "127.0.0.1", () => {
  process.stdout.write("Attendance preview listening at http://127.0.0.1:4360\n");
});
