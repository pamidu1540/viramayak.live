// SPDX-License-Identifier: MPL-2.0
"use strict";

const path = require("node:path");
const { execFileSync } = require("node:child_process");

const MIGRATION = "0017_seat_metadata_columns.sql";
const COLUMNS = [
  { table: "orders", column: "seat_numbers_json" },
  { table: "issued_tickets", column: "seat_number" },
];

async function inspect(execute) {
  const migrations = await execute("SELECT name FROM d1_migrations ORDER BY id");
  const names = new Set(migrations.map((row) => row.name));
  if (!names.has("0016_order_items_and_ticket_prices.sql")) {
    throw new Error("Apply migrations 0001–0016 before reconciling the seat metadata.");
  }
  const missing = [];
  for (const target of COLUMNS) {
    const columns = await execute(`PRAGMA table_info(${target.table})`);
    const found = columns.find((row) => row.name === target.column);
    if (!found) missing.push(target);
    else if (String(found.type).toUpperCase() !== "TEXT" || Number(found.notnull) !== 0) {
      throw new Error(
        `Unexpected schema for ${target.table}.${target.column}; no changes applied.`,
      );
    }
  }
  return { missing, recorded: names.has(MIGRATION) };
}

async function prepare(execute, apply = false) {
  const before = await inspect(execute);
  if (before.recorded && before.missing.length) {
    throw new Error(
      "Migration 0017 is recorded but its columns are missing. Investigate schema drift.",
    );
  }
  const plan = before.missing.map(
    ({ table, column }) => `ALTER TABLE ${table} ADD COLUMN ${column} TEXT`,
  );
  if (!before.recorded) plan.push(`Record ${MIGRATION} after both columns are verified`);
  if (!apply) return { applied: false, plan };
  // Every step is additive and restartable. Do not mark a partially completed
  // preparation as a completed migration, including after a CLI/network error.
  for (const sql of plan.filter((statement) => statement.startsWith("ALTER TABLE")))
    await execute(sql);
  const after = await inspect(execute);
  if (after.missing.length)
    throw new Error("Seat metadata validation failed; migration was not recorded.");
  if (!after.recorded) {
    await execute(
      `INSERT INTO d1_migrations (name) SELECT '${MIGRATION}' WHERE NOT EXISTS (SELECT 1 FROM d1_migrations WHERE name = '${MIGRATION}')`,
    );
  }
  if (!(await inspect(execute)).recorded) throw new Error("Migration history validation failed.");
  return { applied: true, plan };
}

async function main() {
  const args = process.argv.slice(2);
  const target = args.includes("--remote")
    ? "--remote"
    : args.includes("--local")
      ? "--local"
      : null;
  if (!target || (args.includes("--local") && args.includes("--remote"))) {
    throw new Error(
      "Specify exactly one of --local or --remote. Default is inspection only; add --apply to make additive changes.",
    );
  }
  const allowed = new Set(["--local", "--remote", "--apply"]);
  if (args.some((arg) => !allowed.has(arg))) throw new Error("Unknown argument.");
  const project = path.resolve(__dirname, "..");
  const wrangler = path.join(project, "node_modules", "wrangler", "bin", "wrangler.js");
  const execute = (sql) => {
    const output = execFileSync(
      process.execPath,
      [wrangler, "d1", "execute", "viramayak-db", target, "--json", "--command", sql],
      {
        cwd: project,
        encoding: "utf8",
        env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const result = JSON.parse(output);
    if (!Array.isArray(result) || result.some((entry) => entry.success === false))
      throw new Error("D1 command failed.");
    return result.flatMap((entry) => entry.results || []);
  };
  const result = await prepare(execute, args.includes("--apply"));
  console.log(
    JSON.stringify({ database: "viramayak-db", target: target.slice(2), ...result }, null, 2),
  );
}

module.exports = { MIGRATION, COLUMNS, inspect, prepare };
if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
