-- SPDX-License-Identifier: MPL-2.0
-- Migration 0020: Assign distinct row letters to Left vs Right wings and Center column
-- Left Wing A: Rows A1-A6 (IDs: LWA-A01-xx to LWA-A06-xx, Labels: Left Wing A A1-x)
-- Right Wing A: Rows B1-B6 (IDs: RWA-B01-xx to RWA-B06-xx, Labels: Right Wing A B1-x)
-- Left Wing B: Rows C1-C8 (IDs: LWB-C01-xx to LWB-C08-xx, Labels: Left Wing B C1-x)
-- Right Wing B: Rows D1-D8 (IDs: RWB-D01-xx to RWB-D08-xx, Labels: Right Wing B D1-x)
-- Left Wing D: Rows E1-E10 (IDs: LWD-E01-xx to LWD-E10-xx, Labels: Left Wing D E1-x)
-- Right Wing D: Rows F1-F10 (IDs: RWD-F01-xx to RWD-F10-xx, Labels: Right Wing D F1-x)
-- Premium Center Top: Row P1 (IDs: PREM-P01-xx, Labels: Premium Center P1-x)
-- VIP Center: Rows V1-V2 (IDs: VIP-V01-xx to VIP-V02-xx, Labels: VIP Center V1-x to V2-x)
-- Premium Center Main: Rows P2-P6 (IDs: PREM-P02-xx to PREM-P06-xx, Labels: Premium Center P2-x to P6-x)

-- Left Wing A
UPDATE seats
SET id = 'LWA-A' || substr(id, 6),
    row_label = 'A' || substr(row_label, 2),
    display_label = 'Left Wing A A' || substr(row_label, 2) || '-' || seat_number
WHERE section_name = 'Left Wing A' AND row_label LIKE 'R%';

-- Right Wing A
UPDATE seats
SET id = 'RWA-B' || substr(id, 6),
    row_label = 'B' || substr(row_label, 2),
    display_label = 'Right Wing A B' || substr(row_label, 2) || '-' || seat_number
WHERE section_name = 'Right Wing A' AND row_label LIKE 'R%';

-- Left Wing B
UPDATE seats
SET id = 'LWB-C' || substr(id, 6),
    row_label = 'C' || substr(row_label, 2),
    display_label = 'Left Wing B C' || substr(row_label, 2) || '-' || seat_number
WHERE section_name = 'Left Wing B' AND row_label LIKE 'R%';

-- Right Wing B
UPDATE seats
SET id = 'RWB-D' || substr(id, 6),
    row_label = 'D' || substr(row_label, 2),
    display_label = 'Right Wing B D' || substr(row_label, 2) || '-' || seat_number
WHERE section_name = 'Right Wing B' AND row_label LIKE 'R%';

-- Left Wing D
UPDATE seats
SET id = 'LWD-E' || substr(id, 6),
    row_label = 'E' || substr(row_label, 2),
    display_label = 'Left Wing D E' || substr(row_label, 2) || '-' || seat_number
WHERE section_name = 'Left Wing D' AND row_label LIKE 'R%';

-- Right Wing D
UPDATE seats
SET id = 'RWD-F' || substr(id, 6),
    row_label = 'F' || substr(row_label, 2),
    display_label = 'Right Wing D F' || substr(row_label, 2) || '-' || seat_number
WHERE section_name = 'Right Wing D' AND row_label LIKE 'R%';

-- Premium Center Top: Row P1
UPDATE seats
SET id = 'PREM-P01-' || printf('%02d', seat_number),
    row_label = 'P1',
    display_label = 'Premium Center P1-' || seat_number
WHERE section_name = 'Premium Center Top' AND (row_label = 'R1' OR row_label = 'P1');

-- VIP Center: Row R2 -> V1, Row R3 -> V2
UPDATE seats
SET id = 'VIP-V01-' || printf('%02d', seat_number),
    row_label = 'V1',
    display_label = 'VIP Center V1-' || seat_number
WHERE section_name = 'VIP Center' AND (row_label = 'R2' OR row_label = 'V1');

UPDATE seats
SET id = 'VIP-V02-' || printf('%02d', seat_number),
    row_label = 'V2',
    display_label = 'VIP Center V2-' || seat_number
WHERE section_name = 'VIP Center' AND (row_label = 'R3' OR row_label = 'V2');

-- Premium Center Main: Rows R4-R8 -> P2-P6
UPDATE seats
SET id = 'PREM-P' || printf('%02d', CAST(substr(row_label, 2) AS INTEGER) - 2) || '-' || printf('%02d', seat_number),
    row_label = 'P' || (CAST(substr(row_label, 2) AS INTEGER) - 2),
    display_label = 'Premium Center P' || (CAST(substr(row_label, 2) AS INTEGER) - 2) || '-' || seat_number
WHERE section_name = 'Premium Center Main' AND row_label LIKE 'R%';
