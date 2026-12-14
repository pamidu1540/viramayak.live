// SPDX-License-Identifier: MPL-2.0
import assert from "node:assert/strict";
import test from "node:test";
import worker from "./index.mjs";

test("gate scopes are enforced in the attendance SQL and supervisor can switch gates", async () => {
  const origin = "https://attendance.example";
  const queries = [];
  const env = {
    PORTAL_SESSION_KEY: "test-session-key-only-for-local-verification",
    GATE_PIN_1: "159753",
    GATE_PIN_2: "264835",
    ATTENDANCE_SUPERVISOR_PIN: "482619",
    DB: {
      prepare(sql) {
        const statement = {
          bind(...args) { this.args = args; return this; },
          async run() {},
          async all() {
            queries.push({ sql, args: this.args });
            return { results: [] };
          },
        };
        return statement;
      },
      async batch() {
        return [0, 1].map(() => ({ results: [{ attempt_count: 1, window_started_at: new Date().toISOString() }] }));
      },
    },
  };
  const request = (path, options) => worker.fetch(new Request(origin + path, options), env);
  const unlock = async pin => {
    const response = await request("/api/unlock", {
      method: "POST", body: JSON.stringify({ pin }),
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.1" },
    });
    assert.equal(response.status, 200);
    return { headers: { Cookie: response.headers.get("Set-Cookie").split(";")[0] } };
  };
  assert.equal((await request("/api/attendance")).status, 401);
  const gate = await unlock(env.GATE_PIN_1);
  assert.equal((await request("/api/attendance?gate=gate-2", gate)).status, 403);
  assert.equal(queries.length, 0);
  const ownGate = await request("/api/attendance", gate);
  assert.equal((await ownGate.json()).selectedGate, "gate-1");
  assert.match(queries.at(-1).sql, /t\.checked_in_by = \?/);
  assert.deepEqual(queries.at(-1).args, ["gate-1"]);
  const supervisor = await unlock(env.ATTENDANCE_SUPERVISOR_PIN);
  assert.equal((await request("/api/attendance", supervisor)).status, 200);
  assert.doesNotMatch(queries.at(-1).sql, /t\.checked_in_by = \?/);
  assert.equal((await request("/api/attendance?gate=gate-2", supervisor)).status, 200);
  assert.deepEqual(queries.at(-1).args, ["gate-2"]);
  env.GATE_PIN_1 = "739482";
  assert.equal((await request("/api/attendance", gate)).status, 401);
});
