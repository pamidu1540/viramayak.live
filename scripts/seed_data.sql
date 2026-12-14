-- SPDX-License-Identifier: MPL-2.0
-- VIRAMAYAK 2026: Local D1 Fixtures (synthetic identities only)
-- Execute via: npx wrangler d1 execute viramayak-db --local --file=scripts/seed_data.sql

-- 1. Ensure Categories Exist
INSERT OR REPLACE INTO ticket_categories (id, name, description, price, total_seats, available_seats, is_active)
VALUES
  ('cat_std', 'Standard Pass', 'Auditorium seating across Left & Right Wings A, B, and C with full live concert access', 1000, 476, 420, 1),
  ('cat_gen', 'General Pass', 'Tiered auditorium seating in Left & Right Wing D with elevated stage sightlines', 2000, 312, 260, 1),
  ('cat_prem', 'Premium Pass', 'Central auditorium seating with balanced acoustics and prime viewing angle', 3000, 55, 45, 1),
  ('cat_vip', 'VIP Pass', 'Front-row VIP Center lounge seating with priority fast-track entrance and complimentary drink', 5000, 10, 8, 1);

-- 2. Clear Existing Orders & Tickets
DELETE FROM issued_tickets WHERE order_id LIKE 'ord_%';
DELETE FROM orders WHERE id LIKE 'ord_%';

-- Exercise review, rejection, expiry and approval with synthetic identities.
INSERT INTO orders (
  id, clerk_user_id, category_id, reference_code, quantity, amount_due, status,
  attendee_name, attendee_phone, attendee_nic, student_reg_no,
  slip_r2_key, slip_sha256, slip_ocr_text,
  previous_slip_r2_key, previous_slip_ocr_text, verification_attempt,
  rejection_reason, rejection_grace_until,
  locked_by_verifier_id, locked_by_verifier_name, locked_at, lock_expires_at,
  expires_at, created_at, updated_at, items_json
) VALUES
  -- 1. VIP Pass x 2 (Awaiting Review)
  (
    'ord_vip_002', 'fixture_user_vip', 'cat_vip', 'VMKVIP2', 2, 10000.0, 'UNDER_REVIEW',
    'Example Attendee 1', '+94000000000', NULL, NULL,
    'slips/ord_vip_002-receipt.svg', 'sha256_mock_ord_vip_002',
    '{"amount":10000,"reference_number":"VMKVIP2","bank_name":"Sampath Bank","transaction_date":"2026-09-09 11:45:00","confidence":"HIGH","fallback":false}',
    NULL, NULL, 1, NULL, NULL,
    NULL, NULL, NULL, NULL,
    datetime('now', '+45 minutes'), datetime('now', '-20 minutes'), CURRENT_TIMESTAMP,
    '[{"categoryId":"cat_vip","name":"VIP Pass","unitPrice":5000,"quantity":2,"subtotal":10000}]'
  ),

  -- 3. Standard Pass x 3 (Awaiting Review)
  (
    'ord_std_003', 'fixture_user_std', 'cat_std', 'VMKSTD3', 3, 3000.0, 'UNDER_REVIEW',
    'Example Attendee 2', '+94000000000', NULL, NULL,
    'slips/ord_std_003-receipt.svg', 'sha256_mock_ord_std_003',
    '{"amount":3000,"reference_number":"VMKSTD3","bank_name":"Bank of Ceylon","transaction_date":"2026-09-09 09:30:15","confidence":"HIGH","fallback":false}',
    NULL, NULL, 1, NULL, NULL,
    NULL, NULL, NULL, NULL,
    datetime('now', '+45 minutes'), datetime('now', '-18 minutes'), CURRENT_TIMESTAMP,
    '[{"categoryId":"cat_std","name":"Standard Pass","unitPrice":1000,"quantity":3,"subtotal":3000}]'
  ),

  -- 4. General Pass (Locked by another station verifier)
  (
    'ord_gen_004', 'fixture_user_gen', 'cat_gen', 'VMKGEN4', 1, 2000.0, 'UNDER_REVIEW',
    'Example Attendee 3', '+94000000000', NULL, NULL,
    'slips/ord_gen_004-receipt.svg', 'sha256_mock_ord_gen_004',
    '{"amount":2000,"reference_number":"VMKGEN4","bank_name":"Hatton National Bank","transaction_date":"2026-09-09 12:05:18","confidence":"MEDIUM","fallback":false}',
    NULL, NULL, 1, NULL, NULL,
    'station-2@example.invalid', 'Example verifier 2', CURRENT_TIMESTAMP, datetime('now', '+14 minutes'),
    datetime('now', '+45 minutes'), datetime('now', '-15 minutes'), CURRENT_TIMESTAMP,
    '[{"categoryId":"cat_gen","name":"General Pass","unitPrice":2000,"quantity":1,"subtotal":2000}]'
  ),

  -- 5. VIP Pass with Amount Mismatch (LKR 1,000 paid vs 5,000 due)
  (
    'ord_mismatch_005', 'fixture_user_err', 'cat_vip', 'VMKERR5', 1, 5000.0, 'UNDER_REVIEW',
    'Example Attendee 4', '+94000000000', NULL, NULL,
    'slips/ord_mismatch_005-receipt.svg', 'sha256_mock_ord_mismatch_005',
    '{"amount":1000,"reference_number":"VMKERR5","bank_name":"Nations Trust Bank","transaction_date":"2026-09-09 11:10:00","confidence":"HIGH","fallback":false,"warning":"MISMATCH: Detected amount LKR 1000 is less than required LKR 5000"}',
    NULL, NULL, 1, NULL, NULL,
    NULL, NULL, NULL, NULL,
    datetime('now', '+45 minutes'), datetime('now', '-12 minutes'), CURRENT_TIMESTAMP,
    '[{"categoryId":"cat_vip","name":"VIP Pass","unitPrice":5000,"quantity":1,"subtotal":5000}]'
  ),

  -- 6. Rejected Grace Period (Blurry Slip)
  (
    'ord_grace_006', 'fixture_user_grc', 'cat_std', 'VMKGRC6', 1, 1000.0, 'REJECTED_GRACE',
    'Example Attendee 5', '+94000000000', NULL, NULL,
    'slips/ord_grace_006-receipt.svg', 'sha256_mock_ord_grace_006',
    '{"raw_text":"BLURRY_IMAGE_UNREADABLE","confidence":"LOW","fallback":true}',
    NULL, NULL, 1,
    'Deposit slip was blurry and reference code unreadable. Please upload a high-resolution photo or mobile banking screenshot.',
    datetime('now', '+2 hours'),
    NULL, NULL, NULL, NULL,
    datetime('now', '+45 minutes'), datetime('now', '-10 minutes'), CURRENT_TIMESTAMP,
    '[{"categoryId":"cat_std","name":"Standard Pass","unitPrice":1000,"quantity":1,"subtotal":1000}]'
  ),

  -- 7. Approved VIP Order
  (
    'ord_approved_mock_007', 'attendee-007@example.invalid', 'cat_vip', 'VMKAPP7', 1, 5000.0, 'APPROVED',
    'VIP Attendee (Mock)', '+94000000000', NULL, NULL,
    'slips/ord_approved_007-receipt.svg', 'sha256_mock_ord_approved_007',
    '{"amount":5000,"reference_number":"VMKAPP7","bank_name":"Commercial Bank","confidence":"HIGH"}',
    NULL, NULL, 1, NULL, NULL,
    NULL, NULL, NULL, NULL,
    datetime('now', '+45 minutes'), datetime('now', '-8 minutes'), CURRENT_TIMESTAMP,
    '[{"categoryId":"cat_vip","name":"VIP Pass","unitPrice":5000,"quantity":1,"subtotal":5000}]'
  ),

  -- 8. Approved Quad General Passes
  (
    'ord_approved_quad_008', 'fixture_user_quad', 'cat_gen', 'VMKAPP8', 4, 8000.0, 'APPROVED',
    'Example Attendee 6', '+94000000000', NULL, NULL,
    'slips/ord_approved_quad_008-receipt.svg', 'sha256_mock_ord_approved_quad_008',
    '{"amount":8000,"reference_number":"VMKAPP8","bank_name":"Sampath Bank","confidence":"HIGH"}',
    NULL, NULL, 1, NULL, NULL,
    NULL, NULL, NULL, NULL,
    datetime('now', '+45 minutes'), datetime('now', '-5 minutes'), CURRENT_TIMESTAMP,
    '[{"categoryId":"cat_gen","name":"General Pass","unitPrice":2000,"quantity":4,"subtotal":8000}]'
  ),

  -- 9. Re-Verification Comparison Order (Attempt 2)
  (
    'ord_reverify_009', 'fixture_user_reverify', 'cat_std', 'VMKREV9', 2, 2000.0, 'UNDER_REVIEW',
    'Example Attendee 7', '+94000000000', NULL, NULL,
    'slips/ord_reverify_009-receipt.svg', 'sha256_mock_ord_reverify_009',
    '{"amount":2000,"reference_number":"VMKREV9","bank_name":"Hatton National Bank","confidence":"HIGH","transaction_date":"2026-09-09 14:10:00"}',
    'slips/ord_reverify_009-previous-receipt.svg',
    '{"bank_name":"Unknown / Low Contrast","raw_text":"BLURRY_IMAGE_LOW_CONTRAST","confidence":"LOW","fallback":true}',
    2,
    'Previous deposit slip was blurry and reference could not be verified', NULL,
    NULL, NULL, NULL, NULL,
    datetime('now', '+45 minutes'), datetime('now', '-3 minutes'), CURRENT_TIMESTAMP,
    '[{"categoryId":"cat_std","name":"Standard Pass","unitPrice":1000,"quantity":2,"subtotal":2000}]'
  );

-- 4. Seed Issued Passes for Approved Orders
INSERT INTO issued_tickets (
  id, order_id, clerk_user_id, category_id, attendee_name, ticket_token, hmac_signature, secondary_security_key, is_used, created_at
) VALUES
  ('tkt_app_007_1', 'ord_approved_mock_007', 'attendee-007@example.invalid', 'cat_vip', 'VIP Attendee (Mock)', 'v1_tk_app7_vip_1', 'hmac_mock_app7', 'sec_key_app7', 0, CURRENT_TIMESTAMP),
  ('tkt_app_008_1', 'ord_approved_quad_008', 'fixture_user_quad', 'cat_gen', 'Example Attendee 6', 'v1_tk_app8_gen_1', 'hmac_mock_app8_1', 'sec_key_app8_1', 0, CURRENT_TIMESTAMP),
  ('tkt_app_008_2', 'ord_approved_quad_008', 'fixture_user_quad', 'cat_gen', 'Guest 2 of Example Attendee 6', 'v1_tk_app8_gen_2', 'hmac_mock_app8_2', 'sec_key_app8_2', 0, CURRENT_TIMESTAMP),
  ('tkt_app_008_3', 'ord_approved_quad_008', 'fixture_user_quad', 'cat_gen', 'Guest 3 of Example Attendee 6', 'v1_tk_app8_gen_3', 'hmac_mock_app8_3', 'sec_key_app8_3', 0, CURRENT_TIMESTAMP),
  ('tkt_app_008_4', 'ord_approved_quad_008', 'fixture_user_quad', 'cat_gen', 'Guest 4 of Example Attendee 6', 'v1_tk_app8_gen_4', 'hmac_mock_app8_4', 'sec_key_app8_4', 0, CURRENT_TIMESTAMP);
