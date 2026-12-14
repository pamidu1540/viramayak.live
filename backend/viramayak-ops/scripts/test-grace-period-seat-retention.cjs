// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const admin = fs.readFileSync(path.join(__dirname, "../src/routes/admin.ts"), "utf8");
const sweeper = fs.readFileSync(path.join(__dirname, "../src/sweeper.ts"), "utf8");

assert.match(admin, /const graceUntil = isGrace\s*\? new Date\(Date\.now\(\) \+ 2 \* 60 \* 60 \* 1000\)\.toISOString\(\)\s*:\s*null/);
assert.match(admin, /if \(rejectionType === "INSTANT_RELEASE" && env\.EVENT_INVENTORY\)/);
assert.doesNotMatch(
  admin,
  /if \(env\.EVENT_INVENTORY\)\s*\{[\s\S]{0,300}event-inventory\/reject/,
  "grace rejection must not dispatch immediate inventory release",
);
assert.match(sweeper, /status = 'REJECTED_GRACE' AND datetime\(o\.rejection_grace_until\) <= datetime\('now'\)/);
assert.match(sweeper, /SET status = 'EXPIRED',[\s\S]*?status = 'REJECTED_GRACE' AND datetime\(rejection_grace_until\) <= datetime\('now'\)/);
assert.match(sweeper, /if \(orderClaimed\) \{[\s\S]*?if \(env\.EVENT_INVENTORY\) \{[\s\S]*?event-inventory\/reject/);

process.stdout.write("Grace-period seats remain reserved until expiry; instant rejection still releases immediately.\n");
