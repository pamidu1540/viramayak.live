-- SPDX-License-Identifier: MPL-2.0
-- Migration 0008: Enforce append-only integrity for disaster recovery and audit logs (M-06)
-- Prevents deletion or tampering of historical transaction records in dr_sync_logs

CREATE TRIGGER IF NOT EXISTS no_delete_dr_logs
BEFORE DELETE ON dr_sync_logs
BEGIN
  SELECT RAISE(ABORT, 'Audit log rows cannot be deleted (append-only policy).');
END;

CREATE TRIGGER IF NOT EXISTS no_update_dr_logs
BEFORE UPDATE ON dr_sync_logs
BEGIN
  SELECT RAISE(ABORT, 'Audit log rows cannot be modified (append-only policy).');
END;
