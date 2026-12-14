-- SPDX-License-Identifier: MPL-2.0
-- Cover the bounded exhausted-task lookup without reading retained message bodies.
-- Safe before or after the Worker change; no task state or payload is changed.
CREATE INDEX IF NOT EXISTS idx_background_tasks_exhausted
ON background_tasks(status, attempts, lease_until, event_id)
WHERE status IN ('RUNNING','RETRY');
