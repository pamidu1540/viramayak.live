// SPDX-License-Identifier: MPL-2.0
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function createHarness(fetchHandler) {
  const html = fs.readFileSync(path.join(__dirname, "public/index.html"), "utf8");
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
  class Element {
    constructor() {
      this.children = [];
      this.attributes = {};
      this.listeners = {};
      this.hidden = false;
      this.disabled = false;
      this.value = "";
      this.clientWidth = 900;
      this.style = { setProperty() {} };
      this.classList = { add() {}, remove() {}, toggle() {} };
    }
    addEventListener(name, handler) {
      this.listeners[name] = handler;
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    }
    getAttribute(name) {
      return this.attributes[name];
    }
    removeAttribute(name) {
      delete this.attributes[name];
    }
    append(...children) {
      this.children.push(...children);
    }
    replaceChildren(...children) {
      this.children = children;
    }
    querySelector() {
      return new Element();
    }
    querySelectorAll() {
      return [];
    }
    focus() {}
  }
  const elements = new Map([...ids].map((id) => [id, new Element()]));
  const get = (id) => {
    assert.ok(elements.has(id), `The real HTML must contain ${id}`);
    return elements.get(id);
  };
  const timers = new Map();
  let timerId = 0;
  const requests = [];
  let source = fs.readFileSync(path.join(__dirname, "public/app.js"), "utf8").replace(/\r\n/g, "\n");
  const startup = "  load();\n})();";
  assert.ok(source.includes(startup));
  source = source.replace(startup, "  globalThis.loadingTest = { load };\n})();");
  const context = {
    document: {
      getElementById: get,
      createElement: () => new Element(),
      createElementNS: () => new Element(),
      createDocumentFragment: () => new Element(),
      createTextNode: (text) => ({ textContent: text }),
    },
    window: { addEventListener() {} },
    AbortController,
    Intl,
    Date,
    console,
    setTimeout(callback, delay) {
      const id = ++timerId;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    fetch(url, options) {
      requests.push({ url, options });
      return fetchHandler(url, options);
    },
  };
  vm.runInNewContext(source, context);
  return {
    get,
    requests,
    ui: context.loadingTest,
    submit() {
      get("portal-pin").value = "12345678";
      return get("pin-form").listeners.submit({ preventDefault() {} });
    },
    advance(delay) {
      for (const [id, timer] of [...timers])
        if (timer.delay <= delay) {
          timers.delete(id);
          timer.callback();
        }
    },
    expire() {
      for (const timer of [...timers.values()]) timer.callback();
    },
  };
}

function fixture() {
  const channels = ["POS Cash", "POS Card", "POS Complimentary", "Online"].map((label) => ({
    label,
    sales: 0,
    paidTickets: 0,
    complimentaryTickets: 0,
    approvedOrders: 0,
  }));
  const categories = ["cat_std", "cat_gen", "cat_prem", "cat_vip"].map((id) => ({
    id,
    label: id,
    paidTickets: 0,
    complimentaryTickets: 0,
  }));
  return {
    sample: true,
    complete: true,
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    timezone: "Asia/Colombo",
    reportDate: "2026-10-25",
    awaitingReview: 0,
    todayPreviousSales: null,
    inventory: {
      capacity: 40,
      remainingSeats: 40,
      categories: categories.map(({ id }) => ({ id, capacity: 10, remainingSeats: 10 })),
    },
    days: [
      {
        date: "2026-10-25",
        confirmedSales: 0,
        paidTickets: 0,
        complimentaryTickets: 0,
        approvedOrders: 0,
        channels,
        categories,
        verifiers: [],
        operators: [],
      },
    ],
    hourly: {},
  };
}
const response = (data, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data,
});
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function main() {
  const locked = createHarness(async () => response(null, 401));
  await locked.ui.load();
  assert.equal(locked.get("pin-form").hidden, false);
  assert.equal(locked.get("gate-loading").hidden, true);

  let resolveSummary;
  const success = createHarness(async (url) =>
    url === "/api/unlock"
      ? response({ ok: true })
      : new Promise((resolve) => {
          resolveSummary = resolve;
        }),
  );
  success.get("refresh-button").disabled = true;
  const submitting = success.submit();
  await settle();
  assert.equal(success.get("gate-status").textContent, "Loading your sales summary…");
  assert.equal(success.get("pin-form").hidden, true);
  assert.equal(success.get("gate-loading").hidden, false);
  assert.equal(success.requests.filter(({ url }) => url === "/summary.json").length, 1);
  resolveSummary(response(fixture()));
  await settle();
  assert.equal(
    success.get("pin-gate").hidden,
    true,
    "a ready report opens without advancing any artificial timer",
  );
  await submitting;
  assert.equal(success.get("pin-gate").hidden, true);
  assert.equal(success.get("sales-page").hidden, false);
  assert.equal(success.get("refresh-button").disabled, false);
  assert.equal(success.get("unlock-button").disabled, false);

  const loadedRequests = success.requests.length;
  success.get("period-select").listeners.change({ target: { value: "custom" } });
  assert.equal(success.get("custom-range").hidden, false);
  assert.equal(success.get("exact-date-field").hidden, true);
  success.get("period-select").listeners.change({ target: { value: "date" } });
  assert.equal(success.get("custom-range").hidden, true);
  assert.equal(success.get("exact-date-field").hidden, false);
  success.get("period-select").listeners.change({ target: { value: "overall" } });
  assert.equal(success.get("custom-range").hidden, true);
  assert.equal(success.get("exact-date-field").hidden, true);
  assert.equal(success.requests.length, loadedRequests, "date controls filter locally");

  const stalledBody = createHarness(async () => ({
    ok: true,
    status: 200,
    json: () => new Promise(() => {}),
  }));
  const loading = stalledBody.ui.load();
  await settle();
  stalledBody.expire();
  await loading;
  assert.equal(stalledBody.get("gate-retry").hidden, false);
  assert.equal(stalledBody.get("gate-loading").hidden, true);
  assert.equal(stalledBody.get("sales-page").hidden, true);
  assert.equal(stalledBody.get("refresh-button").disabled, false);

  const stalledUnlock = createHarness(async () => ({
    ok: true,
    status: 200,
    json: () => new Promise(() => {}),
  }));
  const unlocking = stalledUnlock.submit();
  await settle();
  stalledUnlock.expire();
  await unlocking;
  assert.equal(stalledUnlock.get("pin-form").hidden, false);
  assert.equal(stalledUnlock.get("pin-error").hidden, false);
  assert.equal(stalledUnlock.get("unlock-button").disabled, false);

  const incorrect = createHarness(async () => response(null, 401));
  await incorrect.submit();
  assert.match(incorrect.get("pin-error").textContent, /Incorrect PIN/);
  assert.equal(incorrect.requests.length, 1);

  const missingSession = createHarness(async (url) =>
    url === "/api/unlock" ? response({ ok: true }) : response(null, 401),
  );
  await missingSession.submit();
  assert.match(missingSession.get("gate-status").textContent, /Sign-in did not complete/);
  assert.equal(missingSession.get("pin-form").hidden, false);
  assert.equal(missingSession.get("gate-loading").hidden, true);

  let releaseOld;
  let reads = 0;
  const racing = createHarness(async (url) => {
    if (url === "/api/unlock") return response({ ok: true });
    return ++reads === 1
      ? new Promise((resolve) => {
          releaseOld = resolve;
        })
      : response(fixture());
  });
  const oldRead = racing.ui.load();
  await settle();
  const newUnlock = racing.submit();
  await settle();
  await newUnlock;
  releaseOld(response(null, 401));
  await oldRead;
  assert.equal(racing.get("pin-gate").hidden, true, "stale reads cannot reopen the PIN gate");
  assert.equal(racing.get("sales-page").hidden, false);
  assert.equal(racing.get("refresh-button").disabled, false);

  const rendering = createHarness(async () => response(fixture()));
  rendering.get("trend-chart").replaceChildren = () => {
    throw new Error("Rendering failure");
  };
  await rendering.ui.load();
  assert.equal(rendering.get("gate-retry").hidden, false);
  assert.equal(
    rendering.get("sales-page").hidden,
    true,
    "failed rendering must not leave a half-open report",
  );
  console.log(
    "Portal loading passed: no artificial delay, exclusive date/range controls, busy refresh, stalled bodies, retry, wrong PIN, missing cookie, stale reads and render failure.",
  );
}

module.exports = { createHarness };
if (require.main === module)
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
