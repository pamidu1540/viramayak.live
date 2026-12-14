// SPDX-License-Identifier: MPL-2.0
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { createReceiptSelection } from "../src/lib/receipt-selection.ts";
import { validateImageFile } from "../src/lib/validation.ts";
import { checkoutToken } from "../src/lib/checkout-auth.ts";

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const photo = (name) => new File(["synthetic image"], name, { type: "image/jpeg" });
const prepared = (file) => ({
  file,
  dataUrl: `data:image/jpeg;base64,`,
  originalSize: file.size,
  compressedSize: file.size,
  isCompressed: false,
});

test("replacement preparation clears the old receipt and prevents submission", async () => {
  const replacement = deferred();
  const selection = createReceiptSelection((file) =>
    file.name === "replacement.jpg" ? replacement.promise : Promise.resolve(prepared(file)),
  );
  await selection.prepare(photo("previous.jpg"));
  const preparing = selection.prepare(photo("replacement.jpg"));
  assert.equal(selection.file, null);
  assert.equal(selection.preparing, true);
  assert.equal(selection.beginSubmission(), null);
  replacement.resolve(prepared(photo("replacement.jpg")));
  await preparing;
  assert.equal(selection.beginSubmission().name, "replacement.jpg");
  assert.equal(selection.beginSubmission(), null);
  assert.equal(await selection.prepare(photo("late.jpg")), null);
  selection.endSubmission();
  assert.equal(selection.submitting, false);
});

test("only the newest preparation may update a receipt, including stale failures", async () => {
  const old = deferred(),
    recent = deferred();
  const selection = createReceiptSelection((file) =>
    file.name === "old.jpg" ? old.promise : recent.promise,
  );
  const oldPreparation = selection.prepare(photo("old.jpg"));
  const recentPreparation = selection.prepare(photo("recent.jpg"));
  recent.resolve(prepared(photo("recent.jpg")));
  await recentPreparation;
  old.reject(new Error("synthetic stale decoder failure"));
  assert.equal(await oldPreparation, null);
  assert.equal(selection.file.name, "recent.jpg");
  assert.equal(selection.preparing, false);
});

test("closing or resetting invalidates in-flight image preparation", async () => {
  const pending = deferred();
  const selection = createReceiptSelection(() => pending.promise);
  const preparing = selection.prepare(photo("closed.jpg"));
  selection.reset();
  pending.resolve(prepared(photo("closed.jpg")));
  assert.equal(await preparing, null);
  assert.equal(selection.file, null);
  assert.equal(selection.preparing, false);
});

test("checkout handlers block submission during preparation and ignore stale preview results", async () => {
  const first = deferred(),
    latest = deferred();
  const h = portalHarness();
  const selection = createReceiptSelection(
    (file) => (file.name === "first.jpg" ? first.promise : latest.promise),
    () => {
      h.node("btn-submit-booking").disabled = selection.preparing || selection.submitting;
    },
  );
  Object.assign(h.context, {
    checkoutReceipt: selection,
    isSubmittingBooking: false,
    slipInput: h.node("slip-input"),
    slipPrompt: h.node("slip-prompt"),
    slipPreview: h.node("slip-preview"),
    slipThumb: h.node("slip-thumb"),
    slipFilename: h.node("slip-filename"),
    showSubmitError() {},
  });
  const source = ts.createSourceFile(
    "tickets.ts",
    readFileSync(new URL("../src/scripts/tickets.ts", import.meta.url), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const functions = source.statements.filter(
    (node) =>
      ts.isFunctionDeclaration(node) &&
      ["processSlipFile", "resetSlipInput"].includes(node.name?.text),
  );
  const subscription = source.statements.find(
    (node) =>
      ts.isExpressionStatement(node) &&
      node.getText(source).startsWith('checkoutForm?.addEventListener("submit"'),
  );
  const callback = subscription.expression.arguments[1];
  const code =
    functions.map((node) => node.getText(source)).join("\n") +
    `\nconst checkoutSubmit = ${callback.getText(source)};`;
  h.run(
    ts.transpileModule(code, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText,
  );
  h.context.fixture = photo("first.jpg");
  const oldPreparation = h.run("processSlipFile(fixture)");
  assert.equal(h.node("btn-submit-booking").disabled, true);
  await h.run("checkoutSubmit({ preventDefault() {} })");
  assert.equal(h.requests.length, 0);
  h.context.fixture = photo("latest.jpg");
  const recentPreparation = h.run("processSlipFile(fixture)");
  latest.resolve(prepared(photo("latest.jpg")));
  await recentPreparation;
  first.resolve(prepared(photo("first.jpg")));
  await oldPreparation;
  assert.equal(selection.file.name, "latest.jpg");
  assert.match(h.node("slip-filename").innerText, /^latest\.jpg/);
  assert.equal(h.node("btn-submit-booking").disabled, false);
});

test("a saved checkout remains recoverable after an upload state conflict", async () => {
  const h = portalHarness();
  const selection = createReceiptSelection(async (file) => prepared(file));
  await selection.prepare(photo("saved.jpg"));
  selection.beginSubmission();
  let resets = 0,
    failure;
  Object.assign(h.context, {
    checkoutReceipt: selection,
    isSubmittingBooking: true,
    activeCreatedOrderId: "synthetic-saved",
    activeCreatedOrderRef: "VMKSAVED",
    btnSubmitBooking: h.node("btn-submit-booking"),
    resetActiveOrderSession() {
      resets++;
      h.context.activeCreatedOrderId = null;
    },
    showSubmitError(title, message) {
      failure = { title, message };
    },
  });
  const source = ts.createSourceFile(
    "tickets.ts",
    readFileSync(new URL("../src/scripts/tickets.ts", import.meta.url), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const subscription = source.statements.find(
    (node) =>
      ts.isExpressionStatement(node) &&
      node.getText(source).startsWith('checkoutForm?.addEventListener("submit"'),
  );
  const submitBody = subscription.expression.arguments[1].body;
  const failureHandler = submitBody.statements.find(ts.isTryStatement).catchClause.block;
  h.run(
    ts.transpileModule(`const checkoutFailure = (err) => ${failureHandler.getText(source)};`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText,
  );
  h.run('checkoutFailure(new Error("Cannot accept payment slip in current state"))');
  assert.equal(resets, 0);
  assert.equal(h.context.activeCreatedOrderId, "synthetic-saved");
  assert.equal(h.context.activeCreatedOrderRef, "VMKSAVED");
  assert.equal(selection.submitting, false);
  assert.equal(failure.title, "Check Your Saved Checkout");
  assert.match(failure.message, /My Tickets/);
  assert.match(failure.message, /do not make another transfer/);
  assert.match(h.node("btn-submit-booking").innerHTML, /Retry Uploading Receipt/);
});

function portalHarness({
  compress = async (file) => prepared(file),
  respond = async () => Response.json({ orders: [] }),
} = {}) {
  const nodes = new Map(),
    requests = [],
    timers = [];
  const events = { document: {}, window: {} };
  const document = {
    activeElement: null,
    getElementById,
    addEventListener(name, callback) { events.document[name] = callback; },
    querySelectorAll: () => [],
  };
  function getElementById(id) {
    if (id === "toast-stack") return null;
    if (nodes.has(id)) return nodes.get(id);
    const classes = new Set(["hidden"]);
    const node = {
      id,
      value: "",
      innerHTML: "",
      innerText: "",
      src: "",
      disabled: false,
      dataset: {},
      listeners: {},
      clicks: 0,
      classList: {
        add: (...names) => names.forEach((name) => classes.add(name)),
        remove: (...names) => names.forEach((name) => classes.delete(name)),
        contains: (name) => classes.has(name),
        toggle(name, force) {
          const add = force ?? !classes.has(name);
          add ? classes.add(name) : classes.delete(name);
          return add;
        },
      },
      addEventListener(name, callback) {
        (this.listeners[name] ||= []).push(callback);
      },
      setAttribute(name, value) {
        this[name] = value;
        if (name === "disabled") this.disabled = true;
      },
      removeAttribute(name) {
        delete this[name];
        if (name === "disabled") this.disabled = false;
      },
      querySelectorAll: () => [],
      querySelector: () => null,
      focus() {
        document.activeElement = this;
      },
      getClientRects: () => [{ width: 1 }],
      scrollIntoView() {},
      closest(selector) {
        return this.selector === selector ? this : null;
      },
      click() {
        this.clicks++;
        for (const callback of this.listeners.click || [])
          callback({ target: this, stopPropagation() {}, preventDefault() {} });
      },
    };
    nodes.set(id, node);
    return node;
  }
  const schedule = (callback, ms) => {
    timers.push({ callback, ms });
    return timers.length;
  };
  const token = crypto.randomUUID(); // Synthetic, in memory only.
  const context = vm.createContext({
    document,
    URLSearchParams,
    FormData,
    File,
    Date,
    Promise,
    console,
    API_BASE: "",
    apiFetch: async (url, options = {}) => {
      requests.push({ url, options });
      return respond(url, options);
    },
    createReceiptSelection,
    checkoutToken,
    validateImageFile,
    compressImageToMax1_5MB: compress,
    userMessage: (value, fallback) =>
      typeof value === "string" ? value : value?.message || fallback,
    renderWebTicketCardHtml: () => {
      throw new Error("unexpected ticket rendering in a draft test");
    },
    $userStore: { get: () => null },
    $authStore: { get: () => null },
    $isLoadedStore: { subscribe: () => () => {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setTimeout: schedule,
    clearTimeout() {},
    window: {
      location: { search: "" },
      Clerk: { user: { id: 'fixture-user' }, session: { getToken: async () => token } },
      addEventListener(name, callback) { events.window[name] = callback; },
      setInterval: () => 1,
      clearInterval() {},
    },
  });
  const source = readFileSync(
    new URL("../src/scripts/my-tickets.ts", import.meta.url),
    "utf8",
  ).replace(/^import .*;\r?\n/gm, "");
  const script = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  vm.runInContext(script, context);
  return {
    nodes,
    requests,
    timers,
    context,
    events,
    run: (code) => vm.runInContext(code, context),
    node: getElementById,
  };
}
const draft = () => ({
  id: "synthetic-draft",
  reference_code: "VMKDRAFT",
  status: "PENDING_UPLOAD",
  quantity: 1,
  amount_due: 3000,
  attendee_name: "Synthetic attendee",
  items_json: '[{"name":"General","quantity":1}]',
  seats: ["SYNTHETIC-1"],
  created_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 600000).toISOString(),
});

test('looking up a cached pending booking refreshes its approved status', async () => {
  const order = { ...draft(), status: 'APPROVED' };
  const h = portalHarness({ respond: async () => Response.json({ found: true, order, tickets: [] }) });
  h.run(`userOrders = [${JSON.stringify({ ...order, status: 'UNDER_REVIEW' })}]; renderOrdersList = async () => {};`);
  await h.run("trackOrder('VMKDRAFT', false, true)");
  assert.equal(h.requests.length, 1, 'cached card must not bypass the authoritative request');
  assert.equal(h.run('userOrders[0].status'), 'APPROVED');
});

test('a delayed pending response cannot overwrite a newer approval', async () => {
  const old = deferred(); let calls = 0;
  const order = { ...draft(), status: 'APPROVED' };
  const h = portalHarness({ respond: async () => ++calls === 1 ? old.promise : Response.json({ order, tickets: [] }) });
  h.run('renderOrdersList = async () => {};');
  const earlier = h.run("trackOrder('VMKDRAFT', true, true)");
  await new Promise(setImmediate);
  await h.run("trackOrder('VMKDRAFT', true, true)");
  old.resolve(Response.json({ order: { ...order, status: 'UNDER_REVIEW' }, tickets: [] }));
  await earlier;
  assert.equal(h.run('userOrders[0].status'), 'APPROVED');
});

test('returning to the tab refreshes pending orders immediately without overlapping polls', async () => {
  const pending = deferred();
  const h = portalHarness({ respond: async () => pending.promise });
  h.run(`userOrders = [${JSON.stringify({ ...draft(), status: 'UNDER_REVIEW' })}]; document.visibilityState = 'visible'; renderOrdersList = async () => {};`);
  h.events.document.visibilitychange();
  h.events.window.pageshow({ persisted: true });
  await new Promise(setImmediate);
  assert.equal(h.requests.length, 1);
  pending.resolve(Response.json({ order: { ...draft(), status: 'APPROVED' }, tickets: [] }));
  await new Promise(setImmediate);
  assert.equal(h.run('userOrders[0].status'), 'APPROVED');
});

test('silent refresh preserves the booking the customer is viewing', async () => {
  const h = portalHarness({ respond: async () => Response.json({ order: { ...draft(), status: 'APPROVED' }, tickets: [] }) });
  h.run(`userOrders = [{ reference_code: 'VMKOTHER', status: 'APPROVED' }, ${JSON.stringify({ ...draft(), status: 'UNDER_REVIEW' })}]; activeExpandedRef = 'VMKOTHER'; renderOrdersList = async () => {};`);
  await h.run("trackOrder('VMKDRAFT', true, true)");
  assert.equal(h.run('activeExpandedRef'), 'VMKOTHER');
  assert.equal(h.run('userOrders[0].reference_code'), 'VMKOTHER', 'polling must preserve the list order');
});

test('an older lookup cannot hide the loading state of a newer booking lookup', async () => {
  const earlier = deferred(), latest = deferred(); let calls = 0;
  const h = portalHarness({ respond: async () => ++calls === 1 ? earlier.promise : latest.promise });
  h.run('renderOrdersList = async () => {};');
  const first = h.run("trackOrder('VMKFIRST', true)");
  await new Promise(setImmediate);
  const second = h.run("trackOrder('VMKLATEST', true)");
  await new Promise(setImmediate);
  earlier.resolve(Response.json({ order: { ...draft(), reference_code: 'VMKFIRST', status: 'APPROVED' }, tickets: [] }));
  await first;
  assert.equal(h.node('btn-lookup').disabled, true);
  latest.resolve(Response.json({ order: { ...draft(), reference_code: 'VMKLATEST', status: 'APPROVED' }, tickets: [] }));
  await second;
  assert.equal(h.node('btn-lookup').disabled, false);
  assert.equal(h.run('activeExpandedRef'), 'VMKLATEST');
});

test("account reload requests owner drafts and separates them from submitted bookings", async () => {
  const pending = draft();
  const h = portalHarness({
    respond: async () =>
      Response.json({
        orders: [
          {
            ...pending,
            id: "synthetic-reviewed",
            reference_code: "VMKREVIEW",
            status: "UNDER_REVIEW",
          },
          pending,
        ],
      }),
  });
  await h.run("loadUserOrders()");
  assert.equal(h.requests[0].url, "/api/order/user-orders?includePending=1");
  assert.ok(h.requests[0].options.headers.Authorization.startsWith("Bearer "));
  const html = h.node("result-container").innerHTML;
  assert.match(html, /Unfinished checkouts/);
  assert.match(html, /Your bookings/);
  assert.match(html, /Continue Receipt Upload/);
  assert.match(html, /have not been submitted for review/);
  assert.ok(html.indexOf("VMKDRAFT") < html.indexOf("VMKREVIEW"));
});

test("a known pending reference resumes one receipt upload without creating or locking seats", async () => {
  const pending = draft(),
    uploading = deferred();
  const h = portalHarness({
    respond: async (url) =>
      url.startsWith("/api/order/status")
        ? Response.json({ order: pending, tickets: [] })
        : uploading.promise,
  });
  await h.run('trackOrder("VMKDRAFT")');
  assert.match(h.node("result-container").innerHTML, /data-pending-checkout="true"/);
  const button = h.node("synthetic-resume-button");
  button.selector = ".btn-open-reupload";
  button.dataset = {
    orderId: pending.id,
    orderRef: pending.reference_code,
    pendingCheckout: "true",
  };
  await h.node("result-container").listeners.click[0]({ target: button });
  assert.equal(h.node("reupload-modal-title").innerText, "Continue Receipt Upload");
  assert.equal(h.node("reupload-modal").classList.contains("hidden"), false);
  h.context.fixture = photo("receipt.jpg");
  await h.run("handleReuploadFile(fixture)");
  const submit = h.node("reupload-form").listeners.submit[0]({ preventDefault() {} });
  await h.node("reupload-form").listeners.submit[0]({ preventDefault() {} });
  await Promise.resolve();
  await Promise.resolve();
  const uploads = h.requests.filter((request) => request.url === "/api/order/upload-slip");
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].options.body.get("orderId"), pending.id);
  assert.equal(uploads[0].options.body.get("slip").name, "receipt.jpg");
  assert.ok(uploads[0].options.headers.Authorization.startsWith("Bearer "));
  assert.equal(
    h.requests.some((request) => /seats\/lock|order\/create/.test(request.url)),
    false,
  );
  h.run("closeReuploadModal()");
  assert.equal(h.node("reupload-modal").classList.contains("hidden"), false);
  assert.equal(h.node("reupload-pick-btn").disabled, true);
  uploading.resolve(Response.json({ success: true }));
  await submit;
  const completed = h.timers.find((timer) => timer.ms === 1800);
  completed.callback();
  assert.equal(h.node("reupload-modal").classList.contains("hidden"), true);
});

test("reupload preparation disables submission and closed-modal results stay discarded", async () => {
  const decoding = deferred();
  const h = portalHarness({ compress: () => decoding.promise });
  h.context.fixture = photo("unready.jpg");
  h.node("reupload-order-id").value = "synthetic-draft";
  const preparation = h.run("handleReuploadFile(fixture)");
  assert.equal(h.node("reupload-submit-btn").disabled, true);
  await h.node("reupload-form").listeners.submit[0]({ preventDefault() {} });
  assert.equal(h.requests.length, 0);
  h.run("closeReuploadModal()");
  decoding.resolve(prepared(h.context.fixture));
  await preparation;
  assert.equal(h.run("reuploadReceipt.file"), null);
  assert.equal(h.node("reupload-preview-box").classList.contains("hidden"), true);
});

test("a lost upload response is reconciled against the authenticated saved order", async () => {
  const pending = draft();
  const h = portalHarness({
    respond: async (url) => {
      if (url === "/api/order/upload-slip") throw new Error("synthetic response loss");
      return Response.json({ order: { ...pending, status: "UNDER_REVIEW" }, tickets: [] });
    },
  });
  // The upload modal opens from an order already loaded in the authenticated list.
  h.run(`userOrders = [${JSON.stringify(pending)}]`);
  h.node("reupload-order-id").value = pending.id;
  h.node("reupload-order-ref").value = pending.reference_code;
  h.context.fixture = photo("accepted.jpg");
  await h.run("handleReuploadFile(fixture)");
  await h.node("reupload-form").listeners.submit[0]({ preventDefault() {} });
  assert.equal(h.requests.filter((request) => request.url === "/api/order/upload-slip").length, 1);
  assert.match(h.requests[1].url, /^\/api\/order\/status\?ref=/);
  assert.ok(h.requests[1].options.headers.Authorization.startsWith("Bearer "));
  assert.equal(h.node("reupload-state-success").classList.contains("hidden"), false);
  assert.equal(h.node("reupload-state-error").classList.contains("hidden"), true);
});

test("a lost replacement response cannot mistake an existing receipt for a new upload", async () => {
  const previous = { ...draft(), status: "UNDER_REVIEW", verification_attempt: 1 };
  const h = portalHarness({
    respond: async (url) => {
      if (url === "/api/order/upload-slip") throw new Error("synthetic response loss");
      return Response.json({ order: previous, tickets: [] });
    },
  });
  h.run(`userOrders = [${JSON.stringify(previous)}]`);
  h.node("reupload-order-id").value = previous.id;
  h.node("reupload-order-ref").value = previous.reference_code;
  h.context.fixture = photo("replacement.jpg");
  await h.run("handleReuploadFile(fixture)");
  await h.node("reupload-form").listeners.submit[0]({ preventDefault() {} });
  assert.equal(h.requests.filter((request) => request.url === "/api/order/upload-slip").length, 1);
  assert.equal(h.node("reupload-state-success").classList.contains("hidden"), true);
  assert.equal(h.node("reupload-state-error").classList.contains("hidden"), false);
  assert.notEqual(h.run("reuploadReceipt.file"), null, "the replacement remains available for retry");
});

test("an invalid replacement cannot leave the previous reupload file active", async () => {
  const h = portalHarness();
  h.context.fixture = photo("valid.jpg");
  await h.run("handleReuploadFile(fixture)");
  h.context.fixture = new File(["synthetic text"], "invalid.txt", { type: "text/plain" });
  await h.run("handleReuploadFile(fixture)");
  h.node("reupload-order-id").value = "synthetic-draft";
  await h.node("reupload-form").listeners.submit[0]({ preventDefault() {} });
  assert.equal(h.run("reuploadReceipt.file"), null);
  assert.equal(h.requests.length, 0);
});

test("cancelling the picker keeps the prepared receipt available for upload", async () => {
  const h = portalHarness();
  h.context.fixture = photo("selected.jpg");
  await h.run("handleReuploadFile(fixture)");
  h.node("reupload-file-input").value = "selected.jpg";
  h.node("reupload-dropzone").listeners.click[0]({ target: h.node("reupload-pick-btn") });
  // A cancelled native picker emits no change event; clearing its value enables same-file selection.
  assert.equal(h.node("reupload-file-input").value, "");
  assert.equal(h.run("reuploadReceipt.file.name"), "selected.jpg");
  assert.equal(h.node("reupload-submit-btn").disabled, false);
  assert.equal(h.node("reupload-preview-box").classList.contains("hidden"), false);
});

test("expired drafts offer no receipt action, and native picker activation opens once", () => {
  const h = portalHarness();
  h.context.fixture = { ...draft(), expires_at: new Date(Date.now() - 1000).toISOString() };
  const html = h.run("renderOrderBodyHtml(fixture, null)");
  assert.match(html, /reservation has expired/);
  assert.doesNotMatch(html, /btn-open-reupload/);
  const picker = h.node("reupload-pick-btn");
  h.node("reupload-dropzone").listeners.click[0]({ target: picker });
  assert.equal(h.node("reupload-file-input").clicks, 1);
  h.node("reupload-file-input").value = "previous.jpg";
  h.node("reupload-dropzone").listeners.click[0]({ target: picker });
  assert.equal(h.node("reupload-file-input").value, "");
  assert.equal(h.node("reupload-file-input").clicks, 2);
  for (const [page, id] of [
    ["tickets.astro", "slip-pick-btn"],
    ["my-tickets.astro", "reupload-pick-btn"],
  ]) {
    const source = readFileSync(new URL(`../src/pages/${page}`, import.meta.url), "utf8");
    assert.match(source, new RegExp(`<button\\s+id="${id}"\\s+type="button"`));
  }
});
