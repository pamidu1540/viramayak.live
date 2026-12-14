// SPDX-License-Identifier: MPL-2.0
/**
 * Put immediately after a guarded write in the SAME D1 batch. A no-op is not
 * an SQL error: deliberately violate audit_logs.actor_clerk_id's NOT NULL
 * constraint when the expected row count differs, rolling back the whole batch.
 * On success this also records the transition. Never execute it separately.
 */
export function assertPreviousWrite(
  db: D1Database,
  expectedRows: number,
  actor: string,
  action: string,
  orderId: string,
  details: Record<string, unknown> = {},
): D1PreparedStatement {
  return db
    .prepare(
      `
    INSERT INTO audit_logs (actor_clerk_id, action, target_order_id, details)
    VALUES (CASE WHEN changes() = ? THEN ? ELSE NULL END, ?, ?, ?)
  `,
    )
    .bind(expectedRows, actor, action, orderId, JSON.stringify({ ...details, expectedRows }));
}

export function isAtomicWriteConflict(error: unknown): boolean {
  const visited = new Set<unknown>();
  let current: unknown = error;
  while (current instanceof Error && !visited.has(current)) {
    visited.add(current);
    if (current.message.includes("NOT NULL constraint failed: audit_logs.actor_clerk_id")) {
      return true;
    }
    current = current.cause;
  }
  return false;
}
