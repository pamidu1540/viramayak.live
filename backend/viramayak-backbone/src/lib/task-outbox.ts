// SPDX-License-Identifier: MPL-2.0
export interface OutboxTask {
  eventId: string;
  orderId: string;
  eventType: string;
  actions: string[];
  payload: unknown;
  timestamp: number;
}

/** Include in the same D1 batch as the business transition. */
export function prepareOutboxTask(db: D1Database, task: OutboxTask): D1PreparedStatement {
  return db
    .prepare(
      "INSERT OR IGNORE INTO background_tasks (event_id, order_id, message) VALUES (?, ?, ?)",
    )
    .bind(task.eventId, task.orderId, JSON.stringify(task));
}

/** Sending is an optimization; the Ops cron replays retained, unfinished rows. */
export async function publishOutboxTask(
  env: { DB: D1Database; TASK_QUEUE?: Queue },
  task: OutboxTask,
): Promise<void> {
  await prepareOutboxTask(env.DB, task).run();
  if (!env.TASK_QUEUE) return;
  try {
    await env.TASK_QUEUE.send(task);
    await env.DB.prepare(
      "UPDATE background_tasks SET next_attempt_at = datetime('now', '+5 minutes') WHERE event_id = ? AND status IN ('PENDING','RETRY')",
    )
      .bind(task.eventId)
      .run();
  } catch (error) {
    console.error("[OUTBOX_PUBLISH_PENDING]", {
      eventId: task.eventId,
      error: error instanceof Error ? error.message : "Queue unavailable",
    });
  }
}

export async function replayOutboxTasks(env: {
  DB: D1Database;
  TASK_QUEUE?: Queue;
}): Promise<number> {
  if (!env.DB || !env.TASK_QUEUE) return 0;
  // Keep cleanup bounded and avoid idle writes. Recheck eligibility when writing
  // so a task whose lease changed after selection cannot be failed prematurely.
  const { results: exhausted } = await env.DB.prepare(
    `SELECT event_id FROM background_tasks
     WHERE attempts >= 8 AND status IN ('RUNNING','RETRY')
       AND (lease_until IS NULL OR datetime(lease_until) <= datetime('now'))
     LIMIT 20`,
  ).all<{ event_id: string }>();
  for (const row of exhausted) {
    await env.DB.prepare(
      "UPDATE background_tasks SET status = 'FAILED', lease_id = NULL, lease_until = NULL, last_error = 'Retry limit reached' WHERE event_id = ? AND attempts >= 8 AND status IN ('RUNNING','RETRY') AND (lease_until IS NULL OR datetime(lease_until) <= datetime('now'))",
    ).bind(row.event_id).run();
  }
  const { results } = await env.DB.prepare(
    `SELECT event_id, message FROM background_tasks
    WHERE status IN ('PENDING','RETRY','RUNNING') AND attempts < 8 AND datetime(next_attempt_at) <= datetime('now')
      AND (lease_until IS NULL OR datetime(lease_until) <= datetime('now'))
    ORDER BY next_attempt_at LIMIT 20`,
  ).all<{ event_id: string; message: string }>();
  let count = 0;
  for (const row of results) {
    try {
      await publishOutboxTask(env, JSON.parse(row.message) as OutboxTask);
      count++;
    } catch {
      console.error("[OUTBOX_REPLAY_FAILED]", { eventId: row.event_id });
    }
  }
  return count;
}
