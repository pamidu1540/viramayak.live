// SPDX-License-Identifier: MPL-2.0
export interface OutboxTask {
  eventId: string;
  orderId: string;
  eventType: string;
  actions: string[];
  payload: unknown;
  timestamp: number;
}

const D1_MAX_ATTEMPTS = 3;
const D1_RETRY_BASE_DELAY_MS = 100;

function errorMessages(error: unknown): string[] {
  const messages: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    if (current instanceof Error) {
      messages.push(current.message);
      current = current.cause;
    } else if (typeof current === "object" && "message" in current) {
      messages.push(String(current.message));
      current = "cause" in current ? current.cause : undefined;
    } else {
      messages.push(String(current));
      break;
    }
  }
  return messages;
}

function isTransientD1Error(error: unknown): boolean {
  const messages = errorMessages(error);
  return messages.some((message) =>
    /D1_ERROR:\s*(?:internal error|network connection lost|cannot resolve D1 DB due to transient issue|replica disconnected from primary)|storage caused object to be reset|reset because its code was updated/i.test(
      message,
    ),
  );
}

/** Retry only idempotent D1 statements on Cloudflare's documented transient errors. */
async function runD1WithRetry<T>(operation: string, run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= D1_MAX_ATTEMPTS || !isTransientD1Error(error)) throw error;
      const delay = D1_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1) + Math.floor(Math.random() * 50);
      console.warn("[OUTBOX_D1_TRANSIENT_RETRY]", {
        operation,
        attempt,
        maxAttempts: D1_MAX_ATTEMPTS,
        message: errorMessages(error)[0] || "D1 transient error",
      });
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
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
  await runD1WithRetry("insert-outbox-task", () => prepareOutboxTask(env.DB, task).run());
  if (!env.TASK_QUEUE) return;
  try {
    await env.TASK_QUEUE.send(task);
    await runD1WithRetry("defer-outbox-replay", () =>
      env.DB.prepare(
        "UPDATE background_tasks SET next_attempt_at = datetime('now', '+5 minutes') WHERE event_id = ? AND status IN ('PENDING','RETRY')",
      )
        .bind(task.eventId)
        .run(),
    );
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
  // Never run an unbounded status-changing UPDATE on the status index. Read only
  // small identifiers first; idle ticks do no cleanup writes, and a backlog is
  // drained over multiple ticks without materializing every matching row ID.
  const { results: exhausted } = await runD1WithRetry("select-exhausted-outbox-tasks", () =>
    env.DB.prepare(
      `SELECT event_id FROM background_tasks
       WHERE attempts >= 8 AND status IN ('RUNNING','RETRY')
         AND (lease_until IS NULL OR datetime(lease_until) <= datetime('now'))
       LIMIT 20`,
    ).all<{ event_id: string }>(),
  );
  for (const row of exhausted) {
    await runD1WithRetry("fail-exhausted-outbox-task", () =>
      env.DB.prepare(
        "UPDATE background_tasks SET status = 'FAILED', lease_id = NULL, lease_until = NULL, last_error = 'Retry limit reached' WHERE event_id = ? AND attempts >= 8 AND status IN ('RUNNING','RETRY') AND (lease_until IS NULL OR datetime(lease_until) <= datetime('now'))",
      ).bind(row.event_id).run(),
    );
  }
  const { results } = await runD1WithRetry("select-due-outbox-tasks", () =>
    env.DB.prepare(
      `SELECT event_id, message FROM background_tasks
    WHERE status IN ('PENDING','RETRY','RUNNING') AND attempts < 8 AND datetime(next_attempt_at) <= datetime('now')
      AND (lease_until IS NULL OR datetime(lease_until) <= datetime('now'))
    ORDER BY next_attempt_at LIMIT 20`,
    ).all<{ event_id: string; message: string }>(),
  );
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
