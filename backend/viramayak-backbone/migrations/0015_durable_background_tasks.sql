-- SPDX-License-Identifier: MPL-2.0
-- Apply before deploying the Workers that use the transactional outbox.
ALTER TABLE orders ADD COLUMN version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE background_tasks (
  event_id TEXT PRIMARY KEY,
  order_id TEXT,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','RUNNING','RETRY','DONE','FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_id TEXT,
  lease_until TEXT,
  next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT,
  last_error TEXT
);
CREATE INDEX idx_background_tasks_due ON background_tasks(status, next_attempt_at, lease_until);
CREATE TABLE background_task_actions (
  event_id TEXT NOT NULL REFERENCES background_tasks(event_id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  completed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (event_id, action)
);
