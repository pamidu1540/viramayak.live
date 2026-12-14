// SPDX-License-Identifier: MPL-2.0
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { createCheckoutDraftLogger } from "../src/lib/checkout-draft.ts";

const snapshot = (phone = "077") => ({
  ownerId: "fixture_owner", referenceCode: "VMKDRF22", attendeeName: "Fixture Buyer",
  attendeePhone: phone, attendeeEmail: "fixture@example.invalid",
  items: [{ categoryId: "cat_std", quantity: 3 }],
});
const settle = async () => { await Promise.resolve(); await Promise.resolve(); };

test("typing is debounced and an unchanged checkout is sent only once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent = [];
  const logger = createCheckoutDraftLogger(async (draft) => { sent.push(draft); return true; });
  t.after(() => logger.clear());
  logger.schedule(snapshot());
  t.mock.timers.tick(900);
  logger.schedule(snapshot("0770000000"));
  t.mock.timers.tick(999);
  assert.equal(sent.length, 0);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].attendeePhone, "0770000000");
  logger.schedule(snapshot("0770000000"));
  await logger.flush();
  assert.equal(sent.length, 1);
});

test("capture failure is contained and automatically retried", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const logger = createCheckoutDraftLogger(async () => {
    calls++;
    if (calls === 1) throw new Error("Synthetic network outage");
    return true;
  });
  t.after(() => logger.clear());
  logger.schedule(snapshot());
  await assert.doesNotReject(logger.flush());
  assert.equal(calls, 1);
  t.mock.timers.tick(3999);
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(calls, 2);
});

test("a contact update during a pending request is sent afterward without racing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let completeFirst;
  const pending = new Promise((resolve) => { completeFirst = resolve; });
  const sent = [];
  const logger = createCheckoutDraftLogger(async (draft) => {
    sent.push(draft);
    return sent.length === 1 ? pending : true;
  });
  t.after(() => logger.clear());
  logger.schedule(snapshot());
  const first = logger.flush();
  logger.schedule(snapshot("0770000000"));
  await logger.flush();
  assert.equal(sent.length, 1);
  completeFirst(true);
  await first;
  await logger.flush();
  assert.deepEqual(sent.map((draft) => draft.attendeePhone), ["077", "0770000000"]);
  logger.schedule(snapshot("0771111111"));
  logger.clear();
  t.mock.timers.tick(60_000);
  await logger.flush();
  assert.equal(sent.length, 2, "ending capture after order creation cancels queued snapshots");
});

test("incomplete checkout captures its account/reference without requiring a receipt or NIC", () => {
  const source = ts.createSourceFile("tickets.ts", readFileSync(new URL("../src/scripts/tickets.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  const declaration = source.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "captureCheckoutDraft");
  const code = ts.transpileModule(declaration.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const sent = [];
  const values = { "attendee-name": "Fixture Buyer", "attendee-phone": "077", "attendee-email": "" };
  const context = {
    checkoutReviewOpen: true, activeCreatedOrderId: null, ticketCount: () => 3,
    activeSessionRef: "VMKDRF22", cart: { cat_std: { quantity: 3 } },
    $userStore: { get: () => ({ id: "fixture_owner", primaryEmailAddress: { emailAddress: "fixture@example.invalid" } }) },
    document: { getElementById: (id) => ({ value: values[id] || "" }) },
    checkoutDraftLogger: { schedule: (draft) => sent.push(draft) }, window: {},
  };
  vm.createContext(context);
  vm.runInContext(code, context);
  context.captureCheckoutDraft();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].referenceCode, "VMKDRF22");
  assert.equal(sent[0].ownerId, "fixture_owner");
  assert.equal(sent[0].attendeePhone, "077");
  assert.equal(sent[0].attendeeEmail, "fixture@example.invalid");
  assert.equal("attendeeNic" in sent[0], false);
  context.activeCreatedOrderId = "ord_fixture";
  context.captureCheckoutDraft();
  assert.equal(sent.length, 1, "submitted reservations use the existing order flow");
});
