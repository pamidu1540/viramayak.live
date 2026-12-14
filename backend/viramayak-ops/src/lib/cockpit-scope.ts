// SPDX-License-Identifier: MPL-2.0
/** Shared SQL scope for cockpit lists, totals, activity, and inspection access.
 * All callers alias orders as `o`. The clock comes from the same database as
 * the state predicates, so expired correction windows disappear before cron.
 */
export const COCKPIT_ORDER_SCOPE = `
  TRIM(COALESCE(o.slip_r2_key, '')) <> ''
  AND COALESCE(o.clerk_user_id, '') <> 'pos_box_office'
  AND COALESCE(o.bank_tx_ref, '') NOT LIKE 'POS%'
  AND o.status IN ('UNDER_REVIEW', 'APPROVED', 'REJECTED', 'REJECTED_GRACE', 'REVOKED')
  AND (o.status <> 'REJECTED_GRACE'
       OR datetime(o.rejection_grace_until) > datetime('now'))
`;

export const COCKPIT_ACTIVITY_SCOPE = `
  ((${COCKPIT_ORDER_SCOPE}) OR l.event_type = 'ORDER_REVOKED')
  AND l.event_type IN (
    'SLIP_SUBMITTED', 'SLIP_REUPLOAD', 'ORDER_APPROVED', 'ORDER_REJECTED', 'ORDER_REVOKED',
    'INSPECTION_LOCKED', 'INSPECTION_RELEASED', 'LOCK_CONFLICT'
  )
`;
