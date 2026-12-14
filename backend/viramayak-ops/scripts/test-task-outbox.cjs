// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadTaskOutbox(fullPath = path.join(__dirname, "../src/lib/task-outbox.ts")) {
  const source = ts.transpileModule(fs.readFileSync(fullPath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(source, { module, exports: module.exports, console, setTimeout, Math, JSON, String, Error, Set });
  return module.exports;
}

function createDb(task, transientFailures = {}) {
  const calls = new Map();
  const operationFor = (sql) => {
    if (sql.includes("status = 'FAILED'")) return "fail-exhausted";
    if (sql.includes("SELECT event_id FROM")) return "select-exhausted";
    if (sql.includes("SELECT event_id, message")) return "select-due";
    if (sql.includes("INSERT OR IGNORE INTO background_tasks")) return "insert-task";
    if (sql.includes("SET next_attempt_at")) return "defer-task";
    return "other";
  };
  const runOperation = async (operation) => {
    const attempt = (calls.get(operation) || 0) + 1;
    calls.set(operation, attempt);
    const remaining = transientFailures[operation] ?? 0;
    if (remaining === Infinity || attempt <= remaining) {
      throw new Error("D1_ERROR: internal error; reference = test-transient");
    }
    return { meta: { changes: 1 } };
  };
  return {
    calls,
    DB: {
      prepare(sql) {
        const operation = operationFor(sql);
        return {
          bind() { return this; },
          run() { return runOperation(operation); },
          async all() {
            await runOperation(operation);
            return { results: [{ event_id: task.eventId, message: JSON.stringify(task) }] };
          },
        };
      },
    },
  };
}

async function main() {
  const { replayOutboxTasks } = loadTaskOutbox();
  const task = {
    eventId: "event-test",
    orderId: "order-test",
    eventType: "ORDER_APPROVED",
    actions: ["SYNC_DR"],
    payload: { drSyncPayload: {} },
    timestamp: 1,
  };
  const store = createDb(task, {
    "select-exhausted": 1,
    "fail-exhausted": 1,
    "select-due": 1,
    "insert-task": 1,
    "defer-task": 1,
  });
  let sends = 0;
  const result = await replayOutboxTasks({
    DB: store.DB,
    TASK_QUEUE: { async send() { sends++; } },
  });
  assert.equal(result, 1, "the retried outbox row should count as replayed");
  assert.equal(sends, 1, "a D1 retry must not duplicate the queue send");
  for (const operation of ["select-exhausted", "fail-exhausted", "select-due", "insert-task", "defer-task"]) {
    assert.equal(store.calls.get(operation), 2, `${operation} should retry once after a transient D1 error`);
  }

  const permanent = createDb(task);
  permanent.DB.prepare = () => ({
    bind() { return this; },
    async all() { throw new Error("D1_ERROR: SQLITE_CONSTRAINT"); },
    async run() { throw new Error("D1_ERROR: SQLITE_CONSTRAINT"); },
  });
  await assert.rejects(
    replayOutboxTasks({ DB: permanent.DB, TASK_QUEUE: { async send() {} } }),
    /SQLITE_CONSTRAINT/,
  );

  const exhausted = createDb(task, { "fail-exhausted": Infinity });
  await assert.rejects(
    replayOutboxTasks({ DB: exhausted.DB, TASK_QUEUE: { async send() {} } }),
    /internal error/,
  );
  assert.equal(exhausted.calls.get("fail-exhausted"), 3, "persistent transient failures stop after three total attempts");
  for (const method of ["all", "run"]) {
    const memory = createDb(task);
    const prepare = memory.DB.prepare;
    let failures = 0;
    memory.DB.prepare = (sql) => {
      const statement = prepare(sql);
      statement[method] = async () => {
        failures++;
        throw new Error("D1_ERROR: out of memory: SQLITE_NOMEM");
      };
      return statement;
    };
    await assert.rejects(replayOutboxTasks({ DB: memory.DB, TASK_QUEUE: { async send() {} } }), /SQLITE_NOMEM/);
    assert.equal(failures, 1, "memory pressure must not cause a retry storm");
  }
  await testBoundedCleanup(replayOutboxTasks);
  const backboneOutbox = path.join(__dirname, "../../viramayak-backbone/src/lib/task-outbox.ts");
  if (fs.existsSync(backboneOutbox)) await testBoundedCleanup(loadTaskOutbox(backboneOutbox).replayOutboxTasks);
  console.log("Outbox D1 retry regression checks passed.");
}

async function testBoundedCleanup(replay) {
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(":memory:");
    try {
      const migrationRoot = path.join(__dirname, "../../viramayak-backbone/migrations");
      const schemaPath = path.join(migrationRoot, "0015_durable_background_tasks.sql");
      // Ops CI checks out this repository alone; use the same contract fixture there.
      const schema = fs.existsSync(schemaPath) ? fs.readFileSync(schemaPath, "utf8") : `
        CREATE TABLE background_tasks (
          event_id TEXT PRIMARY KEY, order_id TEXT, message TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'PENDING', attempts INTEGER NOT NULL DEFAULT 0,
          lease_id TEXT, lease_until TEXT, next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, completed_at TEXT, last_error TEXT
        );
        CREATE INDEX idx_background_tasks_due ON background_tasks(status, next_attempt_at, lease_until);`;
      db.exec(schema.slice(schema.indexOf("CREATE TABLE background_tasks")));
      const insert = db.prepare("INSERT INTO background_tasks (event_id, message, status, attempts, lease_until) VALUES (?, ?, ?, ?, ?)");
      for (let i = 0; i < 101; i++) insert.run(`expired-${i}`, "x".repeat(32 * 1024), "RETRY", 8, null);
      insert.run("leased", "{}", "RUNNING", 8, "2999-01-01 00:00:00");
      insert.run("done", "{}", "DONE", 8, null);
      insert.run("renewed", "{}", "RUNNING", 8, null);
      insert.run("completed-race", "{}", "RUNNING", 8, null);
      const statements = [];
      let cleanupRows = 0;
      const DB = {
        prepare(sql) {
          let params = [];
          return {
            bind(...values) { params = values; return this; },
            async all() {
              statements.push(sql);
              const results = db.prepare(sql).all(...params);
              if (sql.includes("SELECT event_id FROM")) {
                cleanupRows = results.length;
                assert.ok(cleanupRows <= 20);
                // Simulate a consumer acquiring/completing work after selection.
                if (results.some(row => row.event_id === "renewed")) db.prepare("UPDATE background_tasks SET lease_until = '2999-01-01 00:00:00' WHERE event_id = 'renewed'").run();
                if (results.some(row => row.event_id === "completed-race")) db.prepare("UPDATE background_tasks SET status = 'DONE' WHERE event_id = 'completed-race'").run();
              }
              return { results };
            },
            async run() {
              statements.push(sql);
              assert.match(sql, /WHERE event_id = \?/, "cleanup writes must be primary-key bounded");
              const result = db.prepare(sql).run(...params);
              return { meta: { changes: Number(result.changes) } };
            },
          };
        },
      };
      const env = { DB, TASK_QUEUE: { async send() { assert.fail("exhausted or actively leased tasks must not be replayed"); } } };
      // Also exercise the safe rollout before the additive index is installed.
      await replay(env);
      assert.equal(cleanupRows, 20);
      assert.equal(db.prepare("SELECT count(*) AS n FROM background_tasks WHERE status = 'FAILED'").get().n, 20);
      const indexPath = path.join(migrationRoot, "0021_outbox_exhausted_cleanup_index.sql");
      db.exec(fs.existsSync(indexPath) ? fs.readFileSync(indexPath, "utf8") : `
        CREATE INDEX IF NOT EXISTS idx_background_tasks_exhausted
        ON background_tasks(status, attempts, lease_until, event_id) WHERE status IN ('RUNNING','RETRY');`);
      const selection = statements.find(sql => sql.includes("SELECT event_id FROM"));
      const plan = db.prepare(`EXPLAIN QUERY PLAN ${selection}`).all();
      assert.ok(plan.some(row => row.detail.includes("COVERING INDEX idx_background_tasks_exhausted")), JSON.stringify(plan));
      assert.ok(plan.every(row => !row.detail.includes("TEMP B-TREE")));
      for (let i = 0; i < 7; i++) await replay(env);
      assert.equal(db.prepare("SELECT count(*) AS n FROM background_tasks WHERE status = 'FAILED'").get().n, 101);
      for (const id of ["leased", "renewed"]) assert.equal(db.prepare("SELECT status FROM background_tasks WHERE event_id = ?").get(id).status, "RUNNING");
      assert.equal(db.prepare("SELECT status FROM background_tasks WHERE event_id = 'completed-race'").get().status, "DONE");
      statements.length = 0;
      await replay(env);
      assert.ok(statements.every(sql => !sql.startsWith("UPDATE")), "idle cron must not issue cleanup writes");
    } finally { db.close(); }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
