// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK 2026 - Expired Orders Sweeper
 * Closes overdue PENDING_UPLOAD orders and elapsed REJECTED_GRACE windows.
 * Guarded D1 batches restore category capacity, release linked physical seats
 * and retain expiry outbox work. DO notifications reconcile the released state.
 *
 * CRITICAL RETENTION REQUIREMENT:
 * ZERO calls to env.BUCKET.delete.
 * Existing uploaded documents remain in R2; this worker never deletes them.
 */

import { dispatchBundledTask } from "./lib/queue-producer";
import type { BundledTaskMessage } from "./queue/consumer";
import { prepareOutboxTask } from "./lib/task-outbox";
import { assertPreviousWrite, isAtomicWriteConflict } from "./lib/atomic-write";
import { generateCsprngId } from "./lib/crypto";

let isSweeperRunning = false;

function isTransientSweepError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /Network connection lost|Replica disconnected from primary|storage caused object to be reset|reset because its code was updated|transient issue on remote node/i.test(message);
}

export async function sweepExpiredOrders(
  env: any,
  ctx?: { waitUntil: (promise: Promise<any>) => void },
) {
  // Rescan on retry: committed EXPIRED orders are excluded. Never blindly replay
  // the previous batch after a lost response; its commit outcome is unknown.
  for (let attempt = 0; ; attempt++) {
    const result = await sweepExpiredOrdersOnce(env, ctx);
    if (!result.error || !isTransientSweepError(result.error) || attempt >= 2) return result;
    console.warn(JSON.stringify({ event: "expiry_sweep_retry", attempt: attempt + 1 }));
    await new Promise((resolve) => setTimeout(resolve, 300 * 2 ** attempt + Math.floor(Math.random() * 200)));
  }
}

async function sweepExpiredOrdersOnce(
  env: any,
  ctx?: { waitUntil: (promise: Promise<any>) => void },
) {
  if (!env.DB) return { reclaimed: 0 };
  if (isSweeperRunning) {
    console.warn(
      "[Expired Sweeper] Previous sweep job still running. Skipping overlapping execution.",
    );
    return { reclaimed: 0, skipped: true };
  }
  isSweeperRunning = true;

  try {
    await env.DB.prepare(
      "DELETE FROM verifier_pin_attempts WHERE updated_at <= datetime('now', '-1 day')",
    )
      .run()
      .catch((error: any) =>
        console.warn("[Expired Sweeper] PIN lockout cleanup skipped:", error?.message || error),
      );

    // 1. Query orders expired > 15 mins without slip or expired grace
    const { results } = await env.DB.prepare(
      `
      SELECT o.id, o.reference_code, o.category_id, o.quantity, o.amount_due,
             o.attendee_name, o.attendee_phone, o.clerk_user_id, o.attendee_email,
             o.items_json, o.seat_numbers_json, o.status, o.slip_r2_key
      FROM orders o
      WHERE (
        (o.status = 'PENDING_UPLOAD' AND datetime(o.expires_at) <= datetime('now'))
        OR
        (o.status = 'REJECTED_GRACE' AND datetime(o.rejection_grace_until) <= datetime('now'))
      )
      LIMIT 50
    `,
    ).all();

    // 2. Also reclaim orphaned seat holds (held on map but abandoned without creating order)
    try {
      await env.DB.prepare(
        `
        UPDATE seats INDEXED BY idx_seats_orphan_hold_expiry_expr
        SET status = 'AVAILABLE', held_by_token = NULL, held_until = NULL
        WHERE status = 'HELD' AND order_id IS NULL AND datetime(held_until) <= datetime('now')
      `,
      ).run();
    } catch {}

    const expiredOrders = (results || []) as any[];
    if (expiredOrders.length === 0) return { reclaimed: 0 };

    let reclaimedCount = 0;
    for (const ord of expiredOrders) {
      const claimToken = generateCsprngId("expire", 16);
      const categoryQuantities = new Map<string, number>();
      try {
        if (ord.items_json) {
          const items = JSON.parse(ord.items_json);
          if (!Array.isArray(items) || items.length === 0) throw new Error("Invalid order items");
          for (const item of items) {
            if (typeof item?.categoryId !== "string" || !item.categoryId.trim()) {
              throw new Error("Order item has no category ID");
            }
            const quantity = Math.floor(Number(item.quantity));
            if (!Number.isFinite(quantity) || quantity < 1)
              throw new Error("Invalid item quantity");
            const categoryId = item.categoryId.trim();
            categoryQuantities.set(
              categoryId,
              (categoryQuantities.get(categoryId) || 0) + quantity,
            );
          }
        } else if (ord.category_id && Number(ord.quantity) > 0) {
          categoryQuantities.set(ord.category_id, Math.floor(Number(ord.quantity)));
        } else {
          throw new Error("Order has no valid category quantity");
        }
      } catch (parseErr) {
        console.error(
          `[Expired Sweeper] Failed to determine inventory for order ${ord.id}:`,
          parseErr,
        );
        continue;
      }

      const expiryTask: BundledTaskMessage = {
        eventId: `expiry_${ord.id}`,
        eventType: "ORDER_EXPIRED",
        orderId: ord.id,
        payload: {
          drSyncPayload: {
            eventType: "ORDER_EXPIRED",
            orderId: ord.id,
            referenceCode: ord.reference_code,
            attendeeName: ord.attendee_name,
            attendeePhone: ord.attendee_phone || "",
            attendeeEmail: ord.attendee_email || "",
            totalAmount: ord.amount_due,
            decisionNotes:
              ord.status === "REJECTED_GRACE"
                ? "Receipt correction grace period expired; seats returned to inventory."
                : "Booking upload window expired; seats returned to inventory.",
          },
        },
        actions: ["SYNC_DR"],
        timestamp: Date.now(),
      };
      const claimStatements: any[] = [
        env.DB.prepare(
          `UPDATE orders SET status = 'EXPIRED', version = version + 1, expiry_claim_token = ?, updated_at = datetime('now')
           WHERE id = ? AND status IN ('PENDING_UPLOAD', 'REJECTED_GRACE')
             AND ((status = 'PENDING_UPLOAD' AND datetime(expires_at) <= datetime('now'))
               OR (status = 'REJECTED_GRACE' AND datetime(rejection_grace_until) <= datetime('now')))`,
        ).bind(claimToken, ord.id),
        assertPreviousWrite(env.DB, 1, "expiration_cron", "ORDER_EXPIRED", ord.id),
        env.DB.prepare(
          `UPDATE seats SET status = 'AVAILABLE', order_id = NULL, held_by_token = NULL, held_until = NULL
           WHERE order_id = ? AND EXISTS (
             SELECT 1 FROM orders WHERE id = ? AND expiry_claim_token = ?
           )`,
        ).bind(ord.id, ord.id, claimToken),
      ];

      for (const [categoryId, quantity] of categoryQuantities) {
        claimStatements.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO expired_inventory_releases (order_id, category_id, quantity, released)
             SELECT ?, ?, ?, 0 WHERE EXISTS (
               SELECT 1 FROM orders WHERE id = ? AND expiry_claim_token = ?
             )`,
          ).bind(ord.id, categoryId, quantity, ord.id, claimToken),
          env.DB.prepare(
            `UPDATE ticket_categories SET available_seats = available_seats + ?
             WHERE id = ? AND EXISTS (
               SELECT 1 FROM expired_inventory_releases
               WHERE order_id = ? AND category_id = ? AND released = 0
             ) AND EXISTS (
               SELECT 1 FROM orders WHERE id = ? AND expiry_claim_token = ?
             )`,
          ).bind(quantity, categoryId, ord.id, categoryId, ord.id, claimToken),
          env.DB.prepare(
            `UPDATE expired_inventory_releases SET released = 1
             WHERE order_id = ? AND category_id = ? AND released = 0
               AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND expiry_claim_token = ?)`,
          ).bind(ord.id, categoryId, ord.id, claimToken),
        );
      }

      claimStatements.push(prepareOutboxTask(env.DB, expiryTask));
      let batchRes;
      try {
        batchRes = await env.DB.batch(claimStatements);
      } catch (error) {
        if (isAtomicWriteConflict(error)) continue;
        throw error;
      }
      const orderClaimed = Boolean((batchRes[0] as any)?.meta?.changes);

      if (orderClaimed) {
        reclaimedCount++;
        const publish = dispatchBundledTask(env, ctx || { waitUntil() {} }, expiryTask).catch(() =>
          console.error("[EXPIRY_OUTBOX_PUBLISH_PENDING]", { orderId: ord.id }),
        );
        if (ctx) ctx.waitUntil(publish);
        else await publish;

        // Coherence: Notify Durable Object if bound to immediately free memory state
        if (env.EVENT_INVENTORY) {
          try {
            const doId = env.EVENT_INVENTORY.idFromName("viramayak-2026");
            const stub = env.EVENT_INVENTORY.get(doId);
            const doWaitCtx = ctx || {
              waitUntil: (p: Promise<any>) => {
                p.catch(() => {});
              },
            };
            doWaitCtx.waitUntil(
              stub
                .fetch("https://event-inventory/reject", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ orderId: ord.id }),
                })
                .catch((e: any) =>
                  console.warn(`[Expired Sweeper] DO notification failed for order ${ord.id}:`, e),
                ),
            );
          } catch (doErr) {
            console.warn(
              `[Expired Sweeper] Failed to dispatch DO reject for order ${ord.id}:`,
              doErr,
            );
          }
        }

        // CRITICAL: Existing R2 documents are retained; this flow never deletes uploads.
        // ZERO calls to env.BUCKET.delete.
      }
    }

    return { reclaimed: reclaimedCount };
  } catch (sweepErr) {
    console.error("[Expired Sweeper Error]", sweepErr);
    return { reclaimed: 0, error: sweepErr };
  } finally {
    isSweeperRunning = false;
  }
}
