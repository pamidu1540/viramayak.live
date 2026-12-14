// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../src/cockpit-client.js"), "utf8");
const ast = ts.createSourceFile("cockpit-client.js", source, ts.ScriptTarget.Latest, true);
const functions = new Map(ast.statements.filter(ts.isFunctionDeclaration)
  .map(node => [node.name.text, node.getText(ast)]));
const notices = [];
const timers = new Map();
let timerId = 0;
const window = {
  setTimeout(callback, delay) {
    if (delay === 600) return queueMicrotask(callback);
    timers.set(++timerId, callback);
    return timerId;
  },
  clearTimeout: id => timers.delete(id),
  Honeybadger: { notify: error => notices.push(error.name) },
};
const context = vm.createContext({
  window, navigator: { onLine: true }, AbortController, DOMException, TypeError, URLSearchParams,
  document: { visibilityState: "visible" }, dashboardReadFailures: new Set(),
  verifierSession: {}, currentActiveOrder: null, pendingQueueLoadActive: false,
  queueRefreshRequested: false, allCachedOrders: [{ id: "cached" }], filteredOrders: [],
  currentStatusFilter: "all", currentCategoryFilter: "general", searchQuery: "",
  currentPage: 1, pageSize: 20, totalQueueOrders: 1,
  refreshQueueBtn: { setAttribute() {} }, ordersList: { setAttribute() {} },
  queueLastUpdated: {}, statPending: {}, statApproved: {}, statRejected: {}, statGrace: {},
  renderCurrentPage() {}, loadRecentActivities() {},
});
for (const name of ["cockpitFetch", "fetchDashboardRead", "reportDashboardReadFailure", "loadPendingQueue", "refreshDashboardReads"])
  vm.runInContext(functions.get(name), context);

async function main() {
  let calls = 0;
  window.fetch = async () => {
    calls++;
    throw new TypeError("Failed to fetch");
  };
  assert.equal(await context.loadPendingQueue(), false);
  assert.equal(await context.loadPendingQueue(), false);
  assert.equal(calls, 4);
  assert.equal(context.allCachedOrders[0].id, "cached");
  assert.deepEqual(notices, ["CockpitReadTransportError"]);

  context.navigator.onLine = false;
  context.refreshDashboardReads();
  assert.equal(await context.loadPendingQueue(), false);
  assert.equal(calls, 4);
  assert.equal(notices.length, 1);
  context.navigator.onLine = true;

  window.fetch = (_url, { signal }) => new Promise((_resolve, reject) => {
    calls++;
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  const timedOut = context.loadPendingQueue();
  context.refreshDashboardReads();
  assert.equal(context.queueRefreshRequested, false, "a scheduled poll cannot queue another read during a slow request");
  for (const expire of timers.values()) expire();
  assert.equal(await timedOut, false);
  assert.equal(calls, 5, "a timed out read waits for the next refresh");
  assert.equal(context.refreshQueueBtn.disabled, false);

  window.fetch = async url => {
    assert.match(url, /category=general/);
    return Response.json({ orders: [{ id: "fresh" }], total: 1 });
  };
  assert.equal(await context.loadPendingQueue(), true);
  assert.equal(context.allCachedOrders[0].id, "fresh");
  assert.match(context.queueLastUpdated.innerText, /^Updated /);
  assert.equal(context.dashboardReadFailures.size, 0);

  window.fetch = async () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(context.cockpitFetch("/api/admin/orders/verify", { method: "POST" }), TypeError);
  assert.equal(timers.size, 0);
  console.log("Cockpit queue checks passed: retry, timeout, overlap, offline preservation and recovery.");
}
main().catch(error => { console.error(error); process.exitCode = 1; });
