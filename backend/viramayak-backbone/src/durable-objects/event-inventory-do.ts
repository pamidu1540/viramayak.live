// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK 2026 - EventInventoryDO (Durable Object)
 * Coordinates physical-seat leases and temporary category/count holds in DO SQLite.
 * LOCKED seats have a deadline; linked review holds remain PENDING until D1
 * confirms approval or a terminal order transition. Approved seats become ISSUED.
 * D1 remains the order/ticket ledger. Durable dirty flags, guarded mirror writes
 * and alarms reconcile the two stores after failed or delayed calls.
 * D1 remains authoritative for category availability after order commit; the DO
 * serializes temporary holds across storefront and POS before the D1 transaction.
 */

import { reportErrorToHoneybadger } from "../lib/honeybadger";
import { verifyInventoryDoRequest } from "../lib/inventory-do-auth";

export interface SeatRow {
  seat_id: string;
  category_id: string;
  section_name: string;
  row_label: string;
  seat_number: number;
  display_label: string;
  status: "AVAILABLE" | "LOCKED" | "PENDING" | "ISSUED";
  user_id: string | null;
  order_id: string | null;
  expires_at: number | null; // epoch ms
  updated_at: number;
  sync_status: "synced" | "failed" | "pending";
  release_token?: string | null;
  release_expires_at?: number | null;
}

export class EventInventoryDO {
  private state: DurableObjectState;
  private env: any;
  private initialized: boolean = false;
  private initialization: Promise<void> | null = null;
  private pendingReconciliation: Promise<void> | null = null;
  private lastPendingReconciliation = 0;
  private mirroring: Promise<void> | null = null;
  private lastFullReconciliation = 0;
  private failureReports = new Map<string, number>();
  private lastCategoryHoldReconciliation = 0;

  private reportFailure(error: unknown, action: string): void {
    const now = Date.now();
    if (now - (this.failureReports.get(action) || 0) < 300_000) return;
    this.failureReports.set(action, now);
    reportErrorToHoneybadger(error, this.env.HONEYBADGER_API_KEY, this.state,
      { service: "event_inventory", action }, this.env.HONEYBADGER_ENVIRONMENT || "production");
  }

  constructor(state: DurableObjectState, env: any) {
    this.state = state;
    this.env = env;
  }

  /**
   * Safe SQLite query execution converting SqlStorageCursor to Array
   */
  private sqlQuery<T = any>(query: string, ...params: any[]): T[] {
    const cursor = (this.state.storage as any).sql.exec(query, ...params);
    return Array.from(cursor) as T[];
  }

  /**
   * Safe SQLite run command for INSERT/UPDATE/DELETE
   */
  private sqlRun(query: string, ...params: any[]): void {
    // Every seat mutation retains a durable mirror intent unless it explicitly
    // acknowledges a mirror. Retrying always reads the latest local version.
    const dirty = /^\s*UPDATE\s+seats\s+SET\s/i.test(query) && !/\bsync_status\s*=/i.test(query);
    if (dirty) query = query.replace(/(UPDATE\s+seats\s+SET\s)/i, "$1sync_status = 'pending', ");
    if (/^\s*UPDATE\s+seats\s+SET\s/i.test(query) && /\bstatus\s*=\s*'AVAILABLE'/i.test(query)) {
      query = query.replace(/(UPDATE\s+seats\s+SET\s)/i, "$1release_token = user_id, release_expires_at = expires_at, ");
    }
    (this.state.storage as any).sql.exec(query, ...params);
    if (dirty) this.state.waitUntil(this.scheduleNextAlarm());
  }

  private flushSeatMirrors(): Promise<void> {
    if (!this.env?.DB) return Promise.resolve();
    if (this.mirroring) return this.mirroring;
    this.mirroring = (async () => {
      await this.reconcilePendingSeats();
      const rows = this.sqlQuery<SeatRow>(
        "SELECT * FROM seats WHERE sync_status != 'synced' ORDER BY COALESCE(mirror_attempt_at, 0), updated_at, seat_id LIMIT 50",
      );
      for (const row of rows) {
        try {
          // Conflicting rows rotate behind untouched work instead of starving the next batch.
          this.sqlRun("UPDATE seats SET mirror_attempt_at = ?, sync_status = sync_status WHERE seat_id = ?", Date.now(), row.seat_id);
          let statement: D1PreparedStatement;
          if (row.status === "ISSUED" && row.order_id) {
            statement = this.env.DB.prepare(
              `UPDATE seats SET status = 'BOOKED', order_id = ?, held_by_token = NULL, held_until = NULL
              WHERE id = ? AND (order_id IS NULL OR order_id = ?) AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'APPROVED')`,
            ).bind(row.order_id, row.seat_id, row.order_id, row.order_id);
          } else if ((row.status === "LOCKED" || row.status === "PENDING") && row.order_id) {
            statement = this.env.DB.prepare(
              `UPDATE seats SET status = 'HELD', order_id = ?, held_by_token = ?, held_until = datetime(?)
              WHERE id = ? AND status != 'BOOKED' AND (order_id IS NULL OR order_id = ?)
                AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status IN ('PENDING_UPLOAD','UNDER_REVIEW','REJECTED_GRACE'))`,
            ).bind(
              row.order_id,
              row.user_id,
              row.expires_at && Number.isFinite(row.expires_at)
                ? new Date(row.expires_at).toISOString()
                : null,
              row.seat_id,
              row.order_id,
              row.order_id,
            );
          } else if (row.status === "LOCKED") {
            const expiresIso =
              row.expires_at && Number.isFinite(row.expires_at)
                ? new Date(row.expires_at).toISOString()
                : new Date(Date.now() + 15 * 60_000).toISOString();
            statement = this.env.DB.prepare(
              `UPDATE seats SET status = 'HELD', held_by_token = ?, held_until = datetime(?)
              WHERE id = ? AND order_id IS NULL AND status != 'BOOKED'`,
            ).bind(row.user_id, expiresIso, row.seat_id);
          } else if (row.status === "AVAILABLE") {
            statement = this.env.DB.prepare(
              `UPDATE seats SET status = 'AVAILABLE', order_id = NULL, held_by_token = NULL, held_until = NULL
              WHERE id = ? AND (
                (order_id IS NULL AND (status = 'AVAILABLE' OR
                  (status = 'HELD' AND (datetime(held_until) <= datetime(?) OR
                    (held_by_token = ? AND datetime(held_until) <= datetime(?))))))
                OR EXISTS (SELECT 1 FROM orders WHERE id = seats.order_id AND status IN ('EXPIRED','REJECTED','CANCELLED','REVOKED')))`,
            ).bind(row.seat_id, new Date(row.updated_at).toISOString(), row.release_token || null,
              row.release_expires_at ? new Date(row.release_expires_at).toISOString() : null);
          } else continue;
          const result = await statement.run();
          const changes = result?.meta?.changes ?? (result as any)?.changes;
          if (!changes) {
            this.reportFailure(new Error("Seat mirror conflicts with central inventory"), "mirror_conflict");
            continue;
          }
          this.sqlRun(
            "UPDATE seats SET sync_status = 'synced', release_token = NULL, release_expires_at = NULL WHERE seat_id = ? AND updated_at = ? AND status = ? AND order_id IS ? AND user_id IS ?",
            row.seat_id,
            row.updated_at,
            row.status,
            row.order_id,
            row.user_id,
          );
        } catch (error) {
          console.error("[EventInventoryDO] Durable mirror retry failed:", error);
          this.reportFailure(error, "mirror_retry");
        }
      }
    })().finally(() => {
      this.mirroring = null;
    });
    return this.mirroring;
  }

  /**
   * Initialize local dense SQLite table pre-seeded from D1
   */
  private ensureInitialized(): Promise<void> {
    if (this.initialized) return Promise.resolve();
    if (!this.initialization) {
      this.initialization = this.initialize().catch((err) => {
        this.initialization = null;
        throw err;
      });
    }
    return this.initialization;
  }

  private async initialize(): Promise<void> {
    this.sqlRun(`
      CREATE TABLE IF NOT EXISTS seats (
        seat_id TEXT PRIMARY KEY,
        category_id TEXT,
        section_name TEXT,
        row_label TEXT,
        seat_number INTEGER,
        display_label TEXT,
        status TEXT NOT NULL DEFAULT 'AVAILABLE',
        user_id TEXT,
        order_id TEXT,
        expires_at INTEGER,
        updated_at INTEGER,
        sync_status TEXT DEFAULT 'synced'
      );
    `);
    const columns = new Set(this.sqlQuery<{ name: string }>("PRAGMA table_info(seats)").map((row) => row.name));
    if (!columns.has("release_token")) this.sqlRun("ALTER TABLE seats ADD COLUMN release_token TEXT");
    if (!columns.has("release_expires_at")) this.sqlRun("ALTER TABLE seats ADD COLUMN release_expires_at INTEGER");
    if (!columns.has("mirror_attempt_at")) this.sqlRun("ALTER TABLE seats ADD COLUMN mirror_attempt_at INTEGER");
    this.sqlRun(`CREATE INDEX IF NOT EXISTS idx_seats_status ON seats(status);`);
    this.sqlRun(`CREATE INDEX IF NOT EXISTS idx_seats_expires_at ON seats(expires_at);`);
    this.sqlRun(`CREATE INDEX IF NOT EXISTS idx_seats_order_id ON seats(order_id);`);
    this.sqlRun(`CREATE TABLE IF NOT EXISTS category_holds (
      owner_id TEXT NOT NULL, reference_code TEXT NOT NULL, category_id TEXT NOT NULL, order_id TEXT,
      quantity INTEGER NOT NULL CHECK(quantity > 0), expires_at INTEGER NOT NULL,
      PRIMARY KEY(owner_id, reference_code, category_id)
    );`);
    const categoryHoldColumns = new Set(this.sqlQuery<{ name: string }>("PRAGMA table_info(category_holds)").map((row) => row.name));
    if (!categoryHoldColumns.has("order_id")) this.sqlRun("ALTER TABLE category_holds ADD COLUMN order_id TEXT");
    this.sqlRun(`CREATE INDEX IF NOT EXISTS idx_category_holds_expiry ON category_holds(expires_at);`);
    this.sqlRun(`CREATE INDEX IF NOT EXISTS idx_category_holds_category ON category_holds(category_id, expires_at);`);
    this.sqlRun(`CREATE TABLE IF NOT EXISTS internal_request_nonces (
      nonce TEXT PRIMARY KEY, expires_at INTEGER NOT NULL
    );`);
    this.sqlRun(`CREATE INDEX IF NOT EXISTS idx_internal_request_nonces_expiry ON internal_request_nonces(expires_at);`);

    const countResult = this.sqlQuery<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM seats;`);
    const count = countResult[0]?.cnt || 0;

    // Seed only an empty store. Existing leases and unsynced writes must survive
    // restarts; old layout labels are never a reason to reset reservation state.
    if (count === 0 && this.env?.DB) {
      try {
        const { results } = await this.env.DB.prepare(
          `SELECT s.id, s.category_id, s.section_name, s.row_label, s.seat_number,
                  s.display_label, s.status, s.order_id, s.held_by_token, s.held_until,
                  o.status AS order_status, o.expires_at AS order_expires_at
           FROM seats s LEFT JOIN orders o ON o.id = s.order_id
           ORDER BY s.category_id ASC, s.section_name ASC, s.row_label ASC, s.seat_number ASC`,
        ).all();

        const now = Date.now();
        for (const row of results || []) {
          let status: "AVAILABLE" | "LOCKED" | "PENDING" | "ISSUED" = "AVAILABLE";
          let expiresAt: number | null = null;
          let userId: string | null = row.held_by_token || null;
          let orderId: string | null = row.order_id || null;

          if (row.status === "BOOKED" || row.status === "SOLD" || row.order_status === "APPROVED") {
            status = "ISSUED";
          } else if (orderId && ["UNDER_REVIEW", "REJECTED_GRACE"].includes(row.order_status)) {
            // Review and grace-period reservations are released only by the order sweeper.
            status = "PENDING";
          } else if (row.status === "HELD") {
            const deadline =
              row.order_status === "PENDING_UPLOAD" ? row.order_expires_at : row.held_until;
            const heldUntilMs = deadline
              ? new Date(
                  /(?:Z|[+-]\d\d:\d\d)$/.test(deadline)
                    ? deadline
                    : deadline.replace(" ", "T") + "Z",
                ).getTime()
              : 0;
            if (heldUntilMs > now) {
              status = "LOCKED";
              expiresAt = heldUntilMs;
            } else {
              status = "AVAILABLE";
              userId = null;
              orderId = null;
            }
          }

          this.sqlRun(
            `INSERT OR REPLACE INTO seats
             (seat_id, category_id, section_name, row_label, seat_number, display_label, status, user_id, order_id, expires_at, updated_at, sync_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')`,
            row.id,
            row.category_id,
            row.section_name,
            row.row_label,
            row.seat_number,
            row.display_label,
            status,
            userId,
            orderId,
            expiresAt,
            now,
          );
        }

        console.log(
          `[EventInventoryDO] Initialized and pre-seeded ${(results || []).length} seats into SQLite.`,
        );
      } catch (seedErr) {
        console.error("[EventInventoryDO] Failed to pre-seed seats from D1:", seedErr);
        throw seedErr;
      }
    }

    // Sweep any expired locks immediately upon wake-up
    await this.sweepExpiredLocks();
    await this.scheduleNextAlarm();

    this.initialized = true;
  }

  /**
   * Sweep expired LOCKED seats back to AVAILABLE
   */
  private async sweepExpiredLocks(): Promise<number> {
    const now = Date.now();
    this.sqlRun("DELETE FROM category_holds WHERE expires_at <= ?", now);
    this.sqlRun("DELETE FROM internal_request_nonces WHERE expires_at <= ?", now);
    if (
      this.sqlQuery<{ cnt: number }>(
        "SELECT COUNT(*) as cnt FROM seats WHERE status = 'LOCKED' AND order_id IS NULL AND expires_at <= ?",
        now,
      )[0]?.cnt
    ) {
      await this.reconcilePendingSeats(true);
    }
    const expiredSeats = this.sqlQuery<{ seat_id: string }>(
      `SELECT seat_id FROM seats WHERE status = 'LOCKED' AND order_id IS NULL AND expires_at IS NOT NULL AND expires_at <= ?`,
      now,
    );

    if (expiredSeats.length > 0) {
      this.sqlRun(
        `UPDATE seats
         SET status = 'AVAILABLE', user_id = NULL, order_id = NULL, expires_at = NULL, updated_at = ?
         WHERE status = 'LOCKED' AND order_id IS NULL AND expires_at IS NOT NULL AND expires_at <= ?`,
        now,
        now,
      );

      // Asynchronously sync releases to central D1 in background
      await this.scheduleNextAlarm();
      if (this.env?.DB) {
        const ids = expiredSeats.map((s) => s.seat_id);
        for (let offset = 0; offset < ids.length; offset += 90) {
          const chunk = ids.slice(offset, offset + 90);
          const placeholders = chunk.map(() => "?").join(",");
          this.state.waitUntil(
            this.env.DB.prepare(
              `UPDATE seats SET status = 'AVAILABLE', held_by_token = NULL, held_until = NULL, order_id = NULL
             WHERE id IN (${placeholders}) AND status = 'HELD' AND order_id IS NULL
               AND datetime(held_until) <= datetime(?)`,
            )
              .bind(...chunk, new Date(now).toISOString())
              .run()
              .catch((err: any) => console.error("[EventInventoryDO] D1 alarm sync error:", err)),
          );
        }
      }

      console.log(`[EventInventoryDO] Swept ${expiredSeats.length} expired locks to AVAILABLE.`);
    }

    return expiredSeats.length;
  }

  /** Recover review holds whose order was already closed by the D1 sweeper. */
  private async reconcilePendingSeats(force = false, targetSeatIds?: string[]): Promise<void> {
    if (!this.env?.DB) return;
    // A targeted mutation must validate its own seats after any in-flight scan.
    if (this.pendingReconciliation && !targetSeatIds) return this.pendingReconciliation;
    while (this.pendingReconciliation) await this.pendingReconciliation;
    if (!force && !targetSeatIds && Date.now() - this.lastPendingReconciliation < 60_000) return;
    const fullScan = !targetSeatIds && Date.now() - this.lastFullReconciliation >= 15 * 60_000;
    this.pendingReconciliation = (async () => {
      const candidates = this.sqlQuery<SeatRow>(
        targetSeatIds
          ? `SELECT * FROM seats WHERE seat_id IN (${targetSeatIds.map(() => "?").join(",")})`
          : fullScan ? "SELECT * FROM seats ORDER BY seat_id"
          : "SELECT * FROM seats WHERE order_id IS NOT NULL OR status != 'AVAILABLE' OR sync_status != 'synced'",
        ...(targetSeatIds || []),
      );
      for (let offset = 0; offset < candidates.length; offset += 90) {
        const chunk = candidates.slice(offset, offset + 90);
        const orderIds = [...new Set(chunk.map((row) => row.order_id).filter(Boolean))];
        const [seatResult, orderResult] = await Promise.all([
          this.env.DB.prepare(
            `SELECT s.id, s.status, s.order_id, s.held_by_token, s.held_until, o.status AS linked_status, o.expires_at AS linked_expiry
            FROM seats s LEFT JOIN orders o ON o.id = s.order_id WHERE s.id IN (${chunk.map(() => "?").join(",")})`,
          )
            .bind(...chunk.map((row) => row.seat_id))
            .all(),
          orderIds.length
            ? this.env.DB.prepare(
                `SELECT id, status, expires_at FROM orders WHERE id IN (${orderIds.map(() => "?").join(",")})`,
              )
                .bind(...orderIds)
                .all()
            : Promise.resolve({ results: [] }),
        ]);
        const seats = new Map<string, any>(
          (seatResult.results || []).map((seat: any) => [seat.id, seat]),
        );
        const orders = new Map<string, any>(
          (orderResult.results || []).map((order: any) => [order.id, order]),
        );
        for (const row of chunk) {
          const central = seats.get(row.seat_id);
          const canAdopt =
            !row.order_id && central?.order_id && (row.status === "AVAILABLE" || central.held_by_token === row.user_id);
          const orderId = canAdopt ? central.order_id : row.order_id;
          const order = canAdopt
            ? { status: central.linked_status, expires_at: central.linked_expiry }
            : orders.get(orderId!);
          let status = row.status;
          let nextOrderId = orderId;
          let userId = row.user_id;
          let expiry = row.expires_at;
          let adoptedCentralHold = false;
          const centralExpiry = central?.held_until ? Date.parse(central.held_until.replace(" ", "T") + (/(Z|[+-]\d\d:\d\d)$/.test(central.held_until) ? "" : "Z")) : 0;
          if (row.status === "AVAILABLE" && !row.order_id && !central?.order_id && central?.status === "HELD" && centralExpiry > Date.now() &&
              (row.sync_status === "synced" || central.held_by_token !== row.release_token || centralExpiry > (row.release_expires_at || 0))) {
            status = "LOCKED"; userId = central.held_by_token; expiry = centralExpiry; adoptedCentralHold = true;
          } else if (order?.status === "APPROVED" || (row.status === "AVAILABLE" && central?.status === "BOOKED")) {
            status = "ISSUED";
            userId = null;
            expiry = null;
          } else if (["UNDER_REVIEW", "REJECTED_GRACE"].includes(order?.status)) {
            status = "PENDING";
            expiry = null;
          } else if (canAdopt && order?.status === "PENDING_UPLOAD") {
            status = "LOCKED";
            expiry =
              order?.expires_at && typeof order.expires_at === "string"
                ? Date.parse(
                    order.expires_at.replace(" ", "T") +
                      (/(Z|[+-]\d\d:\d\d)$/.test(order.expires_at) ? "" : "Z"),
                  )
                : null;
          } else if (
            ["EXPIRED", "REJECTED", "CANCELLED", "REVOKED"].includes(order?.status) ||
            // D1 availability cannot erase a current standalone or POS lease:
            // the local hold may still be waiting for its first mirror/commit.
            (!order &&
              row.order_id !== null &&
              central?.status === "AVAILABLE" &&
              (row.status !== "LOCKED" ||
                row.expires_at === null ||
                row.expires_at <= Date.now())) ||
            (!order &&
              row.user_id === `pos:${row.order_id}` &&
              row.expires_at !== null &&
              row.expires_at <= Date.now())
          ) {
            status = "AVAILABLE";
            nextOrderId = null;
            userId = null;
            expiry = null;
          } else continue;
          if (
            row.status === status &&
            row.order_id === nextOrderId &&
            row.user_id === userId &&
            row.expires_at === expiry
          )
            continue;
          const isCentralAvailable = central?.status === "AVAILABLE" && status === "AVAILABLE";
          this.sqlRun(
            `UPDATE seats SET status = ?, user_id = ?, order_id = ?, expires_at = ?, sync_status = ?, updated_at = ?
            WHERE seat_id = ? AND order_id IS ? AND status = ? AND updated_at = ? AND user_id IS ?`,
            status,
            userId,
            nextOrderId,
            expiry,
            isCentralAvailable || adoptedCentralHold ? "synced" : "pending",
            Date.now(),
            row.seat_id,
            row.order_id,
            row.status,
            row.updated_at,
            row.user_id,
          );
        }
      }
      if (fullScan) this.lastFullReconciliation = Date.now();
      if (!targetSeatIds) this.lastPendingReconciliation = Date.now();
      await this.scheduleNextAlarm();
    })()
      .catch((error) => {
        this.lastPendingReconciliation = Date.now() - 50_000;
        console.error("[EventInventoryDO] Order reconciliation failed:", error);
        this.reportFailure(error, "reconcile");
        throw error;
      })
      .finally(() => {
        this.pendingReconciliation = null;
      });
    return this.pendingReconciliation;
  }

  /**
   * Schedule the next DO alarm at the earliest active lock expiration
   */
  private async scheduleNextAlarm(): Promise<void> {
    const now = Date.now();
    const expiry = this.sqlQuery<{ earliest: number }>(
      "SELECT MIN(expires_at) as earliest FROM seats WHERE status = 'LOCKED' AND expires_at > ?",
      now,
    )[0]?.earliest;
    const dirtyCount = this.sqlQuery<{ cnt: number }>(
      "SELECT COUNT(*) as cnt FROM seats WHERE sync_status != 'synced'",
    )[0]?.cnt;
    const hasPendingOrders = this.sqlQuery<{ cnt: number }>(
      "SELECT COUNT(*) as cnt FROM seats WHERE order_id IS NOT NULL AND status IN ('LOCKED','PENDING')",
    )[0]?.cnt;
    const categoryExpiry = this.sqlQuery<{ earliest: number }>(
      "SELECT MIN(expires_at) AS earliest FROM category_holds WHERE expires_at > ?", now,
    )[0]?.earliest;

    const nextCandidates = [
      expiry,
      categoryExpiry,
      dirtyCount ? now + 60_000 : Infinity,
      hasPendingOrders ? now + 15 * 60_000 : Infinity,
    ].filter((val): val is number => typeof val === "number" && Number.isFinite(val) && val > now);

    const next = nextCandidates.length ? Math.min(...nextCandidates) : Infinity;
    if (Number.isFinite(next)) await this.state.storage.setAlarm(next + 100);
    else await this.state.storage.deleteAlarm();
  }

  /**
   * D1 inventory already reflects every committed order. Remove any leftover
   * temporary DO hold whose linked order ID has reached D1, avoiding double-counts
   * after a worker interruption or a failed best-effort hold release.
   */
  private async reconcileCategoryHoldsWithOrders(force = false): Promise<void> {
    if (!this.env?.DB) return;
    const now = Date.now();
    if (!force && now - this.lastCategoryHoldReconciliation < 10_000) return;
    this.lastCategoryHoldReconciliation = now;
    const orderIds = [...new Set(this.sqlQuery<{ order_id: string }>(
      "SELECT DISTINCT order_id FROM category_holds WHERE expires_at > ? AND order_id IS NOT NULL ORDER BY order_id LIMIT 100",
      now,
    ).map((row) => row.order_id))];
    for (let offset = 0; offset < orderIds.length; offset += 80) {
      const chunk = orderIds.slice(offset, offset + 80);
      const matches = await this.env.DB.prepare(
        `SELECT id FROM orders WHERE id IN (${chunk.map(() => "?").join(",")})`,
      ).bind(...chunk).all();
      const committed = [...new Set((matches.results || []).map((row: any) => String(row.id)))];
      for (const orderId of committed) this.sqlRun("DELETE FROM category_holds WHERE order_id = ?", orderId);
    }
  }

  /**
   * Cloudflare DO Alarms Handler
   * Awakens to release expired locks and retries failed lazy-push syncs, then hibernates.
   */
  async alarm(): Promise<void> {
    try {
      await this.ensureInitialized();
      await this.sweepExpiredLocks();
      await this.reconcilePendingSeats(true);
      await this.flushSeatMirrors();
    } catch (err) {
      console.error("[EventInventoryDO] Unhandled exception in alarm():", err);
      this.reportFailure(err, "alarm");
      // Retain a retry even if initialization/reconciliation failed before a dirty flag existed.
      await this.state.storage.setAlarm(Date.now() + 60_000);
      return;
    }
    await this.scheduleNextAlarm().catch((error) => { this.reportFailure(error, "alarm_schedule"); throw error; });
  }

  /**
   * Route Request Handler
   */
  async fetch(request: Request): Promise<Response> {
    await this.ensureInitialized();
    const url = new URL(request.url);

    // Reserve in the authoritative inventory BEFORE a counter sale writes D1.
    // The lease remains linked until D1 confirms issuance or absence of an order.
    if (url.pathname === "/pos-reserve" && request.method === "POST") {
      const { orderId, seatIds } = (await request.json()) as {
        orderId?: string;
        seatIds?: string[];
      };
      if (
        !orderId?.startsWith("ord_pos_") ||
        !Array.isArray(seatIds) ||
        !seatIds.length ||
        seatIds.length > 20 ||
        seatIds.some((id) => typeof id !== "string") ||
        new Set(seatIds).size !== seatIds.length
      ) {
        return Response.json({ error: "Invalid counter reservation" }, { status: 400 });
      }
      await this.sweepExpiredLocks();
      await this.reconcilePendingSeats(true, seatIds);
      const placeholders = seatIds.map(() => "?").join(",");
      const rows = this.sqlQuery<SeatRow>(
        `SELECT * FROM seats WHERE seat_id IN (${placeholders})`,
        ...seatIds,
      );
      if (
        rows.length !== seatIds.length ||
        rows.some(
          (row) =>
            row.status !== "AVAILABLE" &&
            !(
              row.status === "LOCKED" &&
              row.order_id === orderId &&
              row.user_id === `pos:${orderId}`
            ),
        )
      ) {
        return Response.json(
          { error: "One or more seats are held or already sold. Please reselect." },
          { status: 409 },
        );
      }
      this.sqlRun(
        `UPDATE seats SET status = 'LOCKED', order_id = ?, user_id = ?, expires_at = ?, updated_at = ?
        WHERE seat_id IN (${placeholders})`,
        orderId,
        `pos:${orderId}`,
        Date.now() + 120_000,
        Date.now(),
        ...seatIds,
      );
      await this.scheduleNextAlarm();
      return Response.json({ success: true });
    }

    if (["/category-hold/acquire", "/category-hold/release", "/category-availability"].includes(url.pathname) && request.method === "POST") {
      const secret = String(this.env?.TICKET_HMAC_SECRET || "");
      const auth = await verifyInventoryDoRequest(request, secret);
      if (!auth.valid || !auth.payload || !auth.nonce)
        return Response.json({ error: "Unauthorized inventory request." }, { status: 401 });
      const p = auth.payload;
      if (url.pathname === "/category-hold/release" &&
          (typeof p.ownerId !== "string" || p.ownerId.length < 1 || p.ownerId.length > 128 ||
           typeof p.referenceCode !== "string" || !/^VMK[2-9A-HJ-NP-Z]{5}$/.test(p.referenceCode)))
        return Response.json({ error: "Invalid release request." }, { status: 400 });
      const now = Date.now();
      try {
        (this.state.storage as any).transactionSync(() => {
          this.sqlRun("DELETE FROM internal_request_nonces WHERE expires_at <= ?", now);
          this.sqlRun("INSERT INTO internal_request_nonces(nonce, expires_at) VALUES(?, ?)", auth.nonce, now + 60_000);
          if (url.pathname === "/category-hold/release") {
            this.sqlRun("DELETE FROM category_holds WHERE owner_id = ? AND reference_code = ?", p.ownerId, p.referenceCode);
          }
        });
      } catch (error) {
        if (String(error).includes("UNIQUE constraint failed")) return Response.json({ error: "Replayed inventory request." }, { status: 409 });
        console.error("[EventInventoryDO] Internal request authorization ledger failed.");
        return Response.json({ error: "Inventory temporarily unavailable." }, { status: 500 });
      }
      if (url.pathname === "/category-hold/release") {
        await this.scheduleNextAlarm().catch((error) => this.reportFailure(error, "category_hold_alarm"));
        return Response.json({ success: true });
      }
      if (!this.env?.DB) return Response.json({ error: "Inventory unavailable." }, { status: 503 });
      if (url.pathname === "/category-availability") {
        if (p.ownerId !== undefined && (typeof p.ownerId !== "string" || p.ownerId.length > 128)) return Response.json({ error: "Invalid availability request." }, { status: 400 });
        if (p.referenceCode !== undefined && (typeof p.referenceCode !== "string" || !/^VMK[2-9A-HJ-NP-Z]{5}$/.test(p.referenceCode))) return Response.json({ error: "Invalid availability request." }, { status: 400 });
        await this.reconcileCategoryHoldsWithOrders();
        const categories = await this.env.DB.prepare("SELECT id, name, price, total_seats, available_seats FROM ticket_categories WHERE is_active = 1 ORDER BY price ASC").all();
        const owner = typeof p.ownerId === "string" ? p.ownerId : "";
        const ref = typeof p.referenceCode === "string" ? p.referenceCode : "";
        const held = this.sqlQuery<any>("SELECT category_id, SUM(quantity) AS quantity FROM category_holds WHERE expires_at > ? AND NOT(owner_id = ? AND reference_code = ?) GROUP BY category_id", now, owner, ref);
        const heldMap = new Map<string, number>(held.map((row) => [row.category_id, Number(row.quantity) || 0]));
        return Response.json({ categories: (categories.results || []).map((category: any) => ({ ...category, available_seats: Math.max(0, Number(category.available_seats) - (heldMap.get(category.id) || 0)) })) });
      }

      if (typeof p.ownerId !== "string" || p.ownerId.length < 1 || p.ownerId.length > 128 ||
          typeof p.referenceCode !== "string" || !/^VMK[2-9A-HJ-NP-Z]{5}$/.test(p.referenceCode) ||
          (p.orderId !== undefined && (typeof p.orderId !== "string" || !/^ord_(?:pos_)?[A-Za-z0-9_-]{8,64}$/.test(p.orderId))) ||
          !Array.isArray(p.items) || !p.items.length || p.items.length > 10 ||
          p.items.some((item: any) => !item || typeof item.categoryId !== "string" || !/^cat_[a-z0-9_]{1,40}$/.test(item.categoryId) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20))
        return Response.json({ error: "Invalid category reservation." }, { status: 400 });
      const items = p.items as Array<{ categoryId: string; quantity: number }>;
      const ids = [...new Set(items.map((item) => item.categoryId))];
      if (items.reduce((sum, item) => sum + item.quantity, 0) > 20 || ids.length !== items.length)
        return Response.json({ error: "Invalid category reservation." }, { status: 400 });
      await this.reconcileCategoryHoldsWithOrders();
      if (!p.orderId) {
        const existingOrder = await this.env.DB.prepare(
          "SELECT id FROM orders WHERE clerk_user_id = ? AND reference_code = ? LIMIT 1",
        ).bind(p.ownerId, p.referenceCode).first();
        if (existingOrder) {
          this.sqlRun("DELETE FROM category_holds WHERE owner_id = ? AND reference_code = ?", p.ownerId, p.referenceCode);
          await this.scheduleNextAlarm().catch((error) => this.reportFailure(error, "category_hold_alarm"));
          return Response.json({ success: true, alreadyCommitted: true });
        }
      }
      const rows = await this.env.DB.prepare(`SELECT id, available_seats FROM ticket_categories WHERE is_active = 1 AND id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all();
      const available = new Map<string, number>((rows.results || []).map((row: any) => [String(row.id), Math.max(0, Number(row.available_seats) || 0)]));
      if (available.size !== ids.length) return Response.json({ error: "A selected category is unavailable." }, { status: 409 });

      const duration = Number.isInteger(p.durationMinutes) ? Math.max(1, Math.min(15, Number(p.durationMinutes))) : 15;
      const until = now + duration * 60_000;
      let insufficient = false;
      let soldOut = false;
      try {
        (this.state.storage as any).transactionSync(() => {
          this.sqlRun("DELETE FROM category_holds WHERE expires_at <= ?", now);
          this.sqlRun(
            `DELETE FROM category_holds WHERE owner_id = ? AND reference_code = ? AND category_id NOT IN (${ids.map(() => "?").join(",")})`,
            p.ownerId, p.referenceCode, ...ids,
          );
          for (const item of items) {
            const heldElsewhere = this.sqlQuery<{ quantity: number }>("SELECT COALESCE(SUM(quantity),0) AS quantity FROM category_holds WHERE category_id = ? AND expires_at > ? AND NOT(owner_id = ? AND reference_code = ?)", item.categoryId, now, p.ownerId, p.referenceCode)[0]?.quantity || 0;
            const d1Available = available.get(item.categoryId) || 0;
            if (d1Available < item.quantity) { insufficient = true; soldOut = true; break; }
            if (d1Available - Number(heldElsewhere) < item.quantity) { insufficient = true; break; }
          }
          if (insufficient) throw new Error("inventory_conflict");
          for (const item of items) {
            const existing = this.sqlQuery<{ expires_at: number }>("SELECT expires_at FROM category_holds WHERE owner_id = ? AND reference_code = ? AND category_id = ?", p.ownerId, p.referenceCode, item.categoryId)[0];
            const expiresAt = Math.max(until, Number(existing?.expires_at) || 0);
            this.sqlRun("INSERT INTO category_holds(owner_id, reference_code, category_id, order_id, quantity, expires_at) VALUES(?,?,?,?,?,?) ON CONFLICT(owner_id, reference_code, category_id) DO UPDATE SET order_id=excluded.order_id, quantity=excluded.quantity, expires_at=excluded.expires_at", p.ownerId, p.referenceCode, item.categoryId, p.orderId || null, item.quantity, expiresAt);
          }
        });
      } catch (error) {
        if (insufficient) return Response.json({
          code: soldOut ? "SOLD_OUT" : "TEMPORARILY_HELD",
          error: soldOut ? "This pass category is sold out. Please choose another category." : "These passes are temporarily held for another checkout. Please retry shortly or choose another category.",
        }, { status: 409 });
        if (String(error).includes("UNIQUE constraint failed")) return Response.json({ error: "Replayed inventory request." }, { status: 409 });
        throw error;
      }
      await this.scheduleNextAlarm().catch((error) => this.reportFailure(error, "category_hold_alarm"));
      return Response.json({ success: true, expiresAt: until });
    }

    if (url.pathname === "/pos-cancel" && request.method === "POST") {
      const { orderId } = (await request.json()) as { orderId?: string };
      if (!orderId?.startsWith("ord_pos_"))
        return Response.json({ error: "Invalid order" }, { status: 400 });
      const order = await this.env.DB.prepare("SELECT status FROM orders WHERE id = ?")
        .bind(orderId)
        .first();
      if (!order) {
        this.sqlRun(
          `UPDATE seats SET status = 'AVAILABLE', order_id = NULL, user_id = NULL, expires_at = NULL, updated_at = ?
          WHERE order_id = ? AND user_id = ? AND status = 'LOCKED'`,
          Date.now(),
          orderId,
          `pos:${orderId}`,
        );
      } else {
        await this.reconcilePendingSeats(true);
      }
      return Response.json({ success: true });
    }

    // 1. GET /stadium-base — Static auditorium layout grid
    if (url.pathname === "/stadium-base" && request.method === "GET") {
      const seats = this.sqlQuery<any>(
        `SELECT seat_id as id, category_id as categoryId, section_name as sectionName,
                row_label as rowLabel, row_label as row, seat_number as seatNumber, seat_number as number,
                display_label as displayLabel, display_label as label
         FROM seats
         ORDER BY category_id ASC, section_name ASC, row_label ASC, seat_number ASC`,
      );

      return new Response(JSON.stringify({ success: true, total: seats.length, seats }), {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=86400, s-maxage=86400",
        },
      });
    }

    // 2. GET /live-updates — 2-second micro-cached non-available seats state
    if (url.pathname === "/live-updates" && request.method === "GET") {
      await this.sweepExpiredLocks();
      await this.reconcilePendingSeats();
      const nonAvailable = this.sqlQuery<any>(
        `SELECT seat_id as id, status, expires_at as expiresAt
         FROM seats
         WHERE status != 'AVAILABLE'`,
      );

      return new Response(
        JSON.stringify({
          success: true,
          timestamp: Date.now(),
          count: nonAvailable.length,
          nonAvailable,
        }),
        {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=2, s-maxage=2",
          },
        },
      );
    }

    // 3. POST /lock — 15-Minute Countdown Lock (Transactional write)
    if (url.pathname === "/lock" && request.method === "POST") {
      const {
        seatIds,
        holdToken,
        durationMinutes = 15,
      } = (await request.json().catch(() => ({}))) as any;

      if (!Array.isArray(seatIds) || seatIds.length === 0 || !holdToken) {
        return new Response(JSON.stringify({ error: "Invalid seatIds or holdToken" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }

      await this.sweepExpiredLocks();
      await this.reconcilePendingSeats(true, seatIds);
      const now = Date.now();
      const expiresAt = now + durationMinutes * 60 * 1000;
      const expiryIso = new Date(expiresAt).toISOString();

      // Check conflict for all requested seats
      const placeholders = seatIds.map(() => "?").join(",");
      const seatRows = this.sqlQuery<SeatRow>(
        `SELECT seat_id, display_label, status, user_id, order_id, expires_at FROM seats WHERE seat_id IN (${placeholders})`,
        ...seatIds,
      );

      if (seatRows.length !== seatIds.length) {
        return new Response(
          JSON.stringify({ error: "One or more requested seats do not exist." }),
          {
            status: 404,
            headers: { "Content-Type": "application/json" },
          },
        );
      }

      for (const seat of seatRows) {
        if (seat.status === "ISSUED") {
          return new Response(
            JSON.stringify({ error: `Seat ${seat.display_label} has already been sold.` }),
            { status: 409, headers: { "Content-Type": "application/json" } },
          );
        }
        if (seat.status === "PENDING" || seat.order_id) {
          return new Response(
            JSON.stringify({
              error: `Seat ${seat.display_label} is currently pending payment review.`,
            }),
            { status: 409, headers: { "Content-Type": "application/json" } },
          );
        }
        if (
          seat.status === "LOCKED" &&
          seat.user_id !== holdToken &&
          seat.expires_at &&
          seat.expires_at > now
        ) {
          return new Response(
            JSON.stringify({
              error: `Seat ${seat.display_label} is currently held by another attendee.`,
            }),
            { status: 409, headers: { "Content-Type": "application/json" } },
          );
        }
      }

      // Atomically lock seats
      for (const seatId of seatIds) {
        this.sqlRun(
          `UPDATE seats SET status = 'LOCKED', user_id = ?, expires_at = ?, updated_at = ? WHERE seat_id = ?`,
          holdToken,
          expiresAt,
          now,
          seatId,
        );
      }

      // Background sync to D1 for DR
      await this.scheduleNextAlarm();
      this.state.waitUntil(this.flushSeatMirrors());

      await this.scheduleNextAlarm();

      return new Response(
        JSON.stringify({
          success: true,
          holdToken,
          expiresAt,
          heldUntil: expiryIso,
          seatIds,
          leaseDurationSeconds: durationMinutes * 60,
        }),
        { headers: { "Content-Type": "application/json" } },
      );
    }

    // 4. POST /release — Voluntary Seat Release
    if (url.pathname === "/release" && request.method === "POST") {
      const { seatIds, holdToken } = (await request.json().catch(() => ({}))) as any;
      if (!holdToken) {
        return new Response(JSON.stringify({ error: "Missing required holdToken" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }

      const now = Date.now();
      if (Array.isArray(seatIds) && seatIds.length > 0) {
        const placeholders = seatIds.map(() => "?").join(",");
        this.sqlRun(
          `UPDATE seats SET status = 'AVAILABLE', user_id = NULL, order_id = NULL, expires_at = NULL, updated_at = ?
           WHERE seat_id IN (${placeholders}) AND user_id = ? AND status = 'LOCKED' AND order_id IS NULL`,
          now,
          ...seatIds,
          holdToken,
        );
        await this.scheduleNextAlarm();
        this.state.waitUntil(this.flushSeatMirrors());
      } else {
        this.sqlRun(
          `UPDATE seats SET status = 'AVAILABLE', user_id = NULL, order_id = NULL, expires_at = NULL, updated_at = ?
           WHERE user_id = ? AND status = 'LOCKED' AND order_id IS NULL`,
          now,
          holdToken,
        );
        await this.scheduleNextAlarm();
        this.state.waitUntil(this.flushSeatMirrors());
      }

      await this.scheduleNextAlarm();
      return new Response(JSON.stringify({ success: true, message: "Held seats released." }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    // 5. POST /link-order & /claim-order — Atomically validate hold and link order_id upon /api/order/create
    if (
      (url.pathname === "/link-order" || url.pathname === "/claim-order") &&
      request.method === "POST"
    ) {
      const { seatIds, orderId, holdToken, heldUntilIso } = (await request
        .json()
        .catch(() => ({}))) as any;
      if (
        !Array.isArray(seatIds) ||
        seatIds.length === 0 ||
        typeof orderId !== "string" ||
        !orderId ||
        typeof holdToken !== "string" ||
        !holdToken.trim()
      ) {
        return new Response(JSON.stringify({ error: "Missing required seatIds or orderId" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }

      await this.sweepExpiredLocks();
      const now = Date.now();
      const expiresAt = heldUntilIso ? new Date(heldUntilIso).getTime() : now + 900000;
      const expiryIso = new Date(expiresAt).toISOString();

      const placeholders = seatIds.map(() => "?").join(",");
      const seatRows = this.sqlQuery<SeatRow>(
        `SELECT seat_id, display_label, status, user_id, order_id, expires_at FROM seats WHERE seat_id IN (${placeholders})`,
        ...seatIds,
      );

      if (seatRows.length !== seatIds.length) {
        return new Response(
          JSON.stringify({ error: "One or more requested seats do not exist." }),
          {
            status: 404,
            headers: { "Content-Type": "application/json" },
          },
        );
      }

      for (const seat of seatRows) {
        if (
          seat.status !== "LOCKED" ||
          seat.user_id !== holdToken ||
          (seat.order_id !== null && seat.order_id !== orderId) ||
          !seat.expires_at ||
          seat.expires_at <= now
        ) {
          return new Response(
            JSON.stringify({
              error: `Seat ${seat.display_label} no longer has an active hold for this booking.`,
            }),
            { status: 409, headers: { "Content-Type": "application/json" } },
          );
        }
      }

      for (const id of seatIds) {
        this.sqlRun(
          `UPDATE seats SET status = 'LOCKED', user_id = COALESCE(?, user_id), order_id = ?, expires_at = ?, updated_at = ? WHERE seat_id = ?`,
          holdToken,
          orderId,
          expiresAt,
          now,
          id,
        );
      }

      await this.scheduleNextAlarm();
      this.state.waitUntil(this.flushSeatMirrors());

      const confirmedSeatLabels = seatRows.map((s) => s.display_label || s.seat_id);
      return new Response(
        JSON.stringify({
          success: true,
          confirmedSeatLabels,
          expiresAt,
          heldUntil: expiryIso,
        }),
        { headers: { "Content-Type": "application/json" } },
      );
    }

    // 6. POST /mark-pending — Indefinite Review Hold (slip uploaded)
    if (url.pathname === "/mark-pending" && request.method === "POST") {
      const { orderId, seatIds } = (await request.json().catch(() => ({}))) as any;
      if (!orderId) {
        return new Response(JSON.stringify({ error: "Missing required orderId" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }

      const order = await this.env.DB.prepare("SELECT status FROM orders WHERE id = ?")
        .bind(orderId)
        .first();
      if (!["UNDER_REVIEW", "REJECTED_GRACE"].includes(order?.status)) {
        await this.reconcilePendingSeats(true);
        return Response.json({ error: "Order is no longer awaiting review." }, { status: 409 });
      }
      await this.reconcilePendingSeats(true);
      const now = Date.now();
      if (Array.isArray(seatIds) && seatIds.length > 0) {
        const placeholders = seatIds.map(() => "?").join(",");
        this.sqlRun(
          `UPDATE seats SET status = 'PENDING', expires_at = NULL, updated_at = ? WHERE order_id = ? AND seat_id IN (${placeholders})`,
          now,
          orderId,
          ...seatIds,
        );
      } else {
        this.sqlRun(
          `UPDATE seats SET status = 'PENDING', expires_at = NULL, updated_at = ? WHERE order_id = ?`,
          now,
          orderId,
        );
      }

      console.log(
        `[EventInventoryDO] Order ${orderId} transitioned to PENDING (Indefinite Review Hold).`,
      );
      return new Response(
        JSON.stringify({ success: true, message: "Seats held indefinitely for review." }),
        {
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    // 7. POST /approve — Verifier Approval & Asynchronous D1 Lazy Push
    if (url.pathname === "/approve" && request.method === "POST") {
      const { orderId, seatIds } = (await request.json().catch(() => ({}))) as any;
      if (!orderId) {
        return new Response(JSON.stringify({ error: "Missing required orderId" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }

      const order = await this.env.DB.prepare("SELECT status FROM orders WHERE id = ?")
        .bind(orderId)
        .first();
      if (order?.status !== "APPROVED")
        return Response.json({ error: "Order has not been approved." }, { status: 409 });
      await this.reconcilePendingSeats(true);
      const now = Date.now();
      // 1. Immediately update local SQLite status to ISSUED
      if (Array.isArray(seatIds) && seatIds.length > 0) {
        const placeholders = seatIds.map(() => "?").join(",");
        this.sqlRun(
          `UPDATE seats SET status = 'ISSUED', expires_at = NULL, sync_status = 'pending', updated_at = ?
           WHERE order_id = ? AND seat_id IN (${placeholders})`,
          now,
          orderId,
          ...seatIds,
        );
      } else {
        this.sqlRun(
          `UPDATE seats SET status = 'ISSUED', expires_at = NULL, sync_status = 'pending', updated_at = ?
           WHERE order_id = ?`,
          now,
          orderId,
        );
      }

      // 2. Asynchronously Lazy Push finalized ticket and order state to D1 central ledger
      await this.scheduleNextAlarm();
      this.state.waitUntil(this.flushSeatMirrors());

      return new Response(
        JSON.stringify({ success: true, message: "Order marked ISSUED; D1 lazy push initiated." }),
        { headers: { "Content-Type": "application/json" } },
      );
    }

    // 8. POST /reject — Verifier Rejection & Immediate Seat Release
    if (url.pathname === "/reject" && request.method === "POST") {
      const { orderId } = (await request.json().catch(() => ({}))) as any;
      if (!orderId) {
        return new Response(JSON.stringify({ error: "Missing required orderId" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }

      const order = await this.env.DB.prepare("SELECT status FROM orders WHERE id = ?")
        .bind(orderId)
        .first();
      if (!["REJECTED", "EXPIRED", "CANCELLED", "REVOKED"].includes(order?.status)) {
        return Response.json({ error: "Order still owns its reserved seats." }, { status: 409 });
      }
      const now = Date.now();
      // 1. Immediately free seats in local SQLite
      this.sqlRun(
        `UPDATE seats
         SET status = 'AVAILABLE', user_id = NULL, order_id = NULL, expires_at = NULL, sync_status = 'pending', updated_at = ?
         WHERE order_id = ?`,
        now,
        orderId,
      );

      // 2. Asynchronously sync release to central D1
      await this.scheduleNextAlarm();
      this.state.waitUntil(this.flushSeatMirrors());

      console.log(`[EventInventoryDO] Order ${orderId} rejected. Seats released to AVAILABLE.`);
      return new Response(
        JSON.stringify({ success: true, message: "Seats released to AVAILABLE." }),
        {
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    // 9. POST /pos-issue — Box Office Direct Atomic Issue
    if (url.pathname === "/pos-issue" && request.method === "POST") {
      const { orderId, seatIds } = (await request.json().catch(() => ({}))) as any;
      if (!orderId || !Array.isArray(seatIds) || seatIds.length === 0) {
        return new Response(JSON.stringify({ error: "Missing required orderId or seatIds" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }

      const order = await this.env.DB.prepare("SELECT status FROM orders WHERE id = ?")
        .bind(orderId)
        .first();
      if (order?.status !== "APPROVED")
        return Response.json({ error: "Counter issuance has not committed." }, { status: 409 });

      await this.sweepExpiredLocks();
      const now = Date.now();
      const placeholders = seatIds.map(() => "?").join(",");
      const seatRows = this.sqlQuery<SeatRow>(
        `SELECT seat_id, display_label, status, order_id, user_id FROM seats WHERE seat_id IN (${placeholders})`,
        ...seatIds,
      );

      // Verify all requested seats exist and are AVAILABLE or HELD by POS
      const unavailable = seatRows.filter(
        (s) =>
          s.order_id !== orderId ||
          (s.status !== "ISSUED" && !(s.status === "LOCKED" && s.user_id === `pos:${orderId}`)),
      );
      if (unavailable.length > 0 || seatRows.length !== seatIds.length) {
        const labels = unavailable.map((s) => s.display_label || s.seat_id).join(", ");
        return new Response(
          JSON.stringify({ error: `Seat(s) already issued or pending: ${labels}` }),
          {
            status: 409,
            headers: { "Content-Type": "application/json" },
          },
        );
      }

      // Atomically set to ISSUED
      this.sqlRun(
        `UPDATE seats SET status = 'ISSUED', order_id = ?, user_id = NULL, expires_at = NULL, updated_at = ?
         WHERE seat_id IN (${placeholders})`,
        orderId,
        now,
        ...seatIds,
      );

      // Lazy push to D1 in background
      await this.scheduleNextAlarm();
      this.state.waitUntil(this.flushSeatMirrors());

      return new Response(JSON.stringify({ success: true, orderId, seatIds }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    // 10. POST /resync-from-d1 — Explicit Force Resync with D1 Central Ledger
    if (
      (url.pathname === "/resync-from-d1" || url.pathname === "/resync") &&
      (request.method === "POST" || request.method === "GET")
    ) {
      await this.sweepExpiredLocks();
      // Public refreshes share the maintenance throttle. Repeated anonymous
      // resync requests must not force unbounded full-ledger reads.
      await this.reconcilePendingSeats();
      const nonAvailable = this.sqlQuery<any>(
        `SELECT seat_id as id, status, order_id as orderId, expires_at as expiresAt
         FROM seats
         WHERE status != 'AVAILABLE'`,
      );
      return new Response(
        JSON.stringify({
          success: true,
          timestamp: Date.now(),
          count: nonAvailable.length,
          nonAvailable,
        }),
        { headers: { "Content-Type": "application/json" } },
      );
    }

    // 11. GET /map — Backward-compatible full seat map
    if (url.pathname === "/map" && request.method === "GET") {
      await this.sweepExpiredLocks();
      await this.reconcilePendingSeats();
      const categoryId = url.searchParams.get("categoryId");
      const query = categoryId
        ? `SELECT seat_id as id, category_id as categoryId, section_name as sectionName,
                  row_label as rowLabel, row_label as row, seat_number as seatNumber, seat_number as number,
                  display_label as displayLabel, display_label as label,
                  CASE
                    WHEN status = 'ISSUED' THEN 'BOOKED'
                    WHEN status IN ('LOCKED', 'PENDING') THEN 'HELD'
                    ELSE 'AVAILABLE'
                  END as status,
                  expires_at as heldUntil
           FROM seats WHERE category_id = ?
           ORDER BY category_id ASC, section_name ASC, row_label ASC, seat_number ASC`
        : `SELECT seat_id as id, category_id as categoryId, section_name as sectionName,
                  row_label as rowLabel, row_label as row, seat_number as seatNumber, seat_number as number,
                  display_label as displayLabel, display_label as label,
                  CASE
                    WHEN status = 'ISSUED' THEN 'BOOKED'
                    WHEN status IN ('LOCKED', 'PENDING') THEN 'HELD'
                    ELSE 'AVAILABLE'
                  END as status,
                  expires_at as heldUntil
           FROM seats
           ORDER BY category_id ASC, section_name ASC, row_label ASC, seat_number ASC`;

      const seats = categoryId ? this.sqlQuery(query, categoryId) : this.sqlQuery(query);
      return new Response(JSON.stringify({ success: true, seats, total: seats.length }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response("Not Found", { status: 404 });
  }
}
