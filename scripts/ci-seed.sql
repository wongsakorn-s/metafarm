-- ข้อมูลตัวอย่างขั้นต่ำสำหรับ CI (ตรวจ accessibility ของหน้ารัง: scripts/axe-check.mjs)
--   bunx wrangler d1 execute metafarm-db --local --file scripts/ci-seed.sql
-- ใช้กับฐานข้อมูลในเครื่อง/CI ที่ว่างเท่านั้น — ห้ามรันกับ production (--remote)
-- ไม่ลบอะไรและรันซ้ำได้ (เช็กรหัสรัง Z901/Z902 ก่อนเพิ่ม) · ข้อมูลทั้งหมดเป็นของสมมติ ไม่มีข้อมูลบุคคลจริง
-- Z901 = รังที่เปิดขาย (หน้า /products/hives/Z901 + สมุดพก) · Z902 = รังแยกขยายจาก Z901 (สายพันธุ์/รังลูก) พร้อมบันทึกน้ำผึ้ง

INSERT INTO species (name_th, name_sci)
SELECT 'ชันโรงขนเงิน', 'Lepidotrigona terminata' WHERE NOT EXISTS (SELECT 1 FROM species);

INSERT INTO hives (code, species_id, origin, origin_place, acquired_on, acquired_on_precision, box_type, status, public_note, purchase_price, for_sale, sale_price, notes)
SELECT 'Z901', (SELECT id FROM species ORDER BY id LIMIT 1), 'purchased', 'ตัวอย่าง', '2025-03-01', 'day', 'metafarm', 'active', 'รังตัวอย่างสำหรับทดสอบระบบ', 500, 1, 1500, 'ข้อมูลทดสอบ'
WHERE NOT EXISTS (SELECT 1 FROM hives WHERE code = 'Z901');

INSERT INTO hives (code, species_id, origin, acquired_on, acquired_on_precision, queen_born_on, queen_source_hive_id, brood_source_hive_id, box_type, status, notes)
SELECT 'Z902', (SELECT id FROM species ORDER BY id LIMIT 1), 'split', '2025-09-15', 'day', '2025-08-20',
  (SELECT id FROM hives WHERE code = 'Z901'), (SELECT id FROM hives WHERE code = 'Z901'), 'teak_2room', 'active', 'ข้อมูลทดสอบ'
WHERE NOT EXISTS (SELECT 1 FROM hives WHERE code = 'Z902');

INSERT INTO hive_events (hive_id, type, occurred_on, occurred_on_precision, honey_ml, note, is_public, idempotency_key)
SELECT (SELECT id FROM hives WHERE code = 'Z902'), 'honey_harvest', '2026-05-10', 'day', 120, 'เก็บน้ำผึ้งตัวอย่าง', 1, 'ci-seed-honey-z902'
WHERE NOT EXISTS (SELECT 1 FROM hive_events WHERE idempotency_key = 'ci-seed-honey-z902');

INSERT INTO hive_events (hive_id, type, occurred_on, occurred_on_precision, note, is_public, idempotency_key)
SELECT (SELECT id FROM hives WHERE code = 'Z901'), 'note', '2026-06-01', 'day', 'บันทึกตัวอย่าง', 1, 'ci-seed-note-z901'
WHERE NOT EXISTS (SELECT 1 FROM hive_events WHERE idempotency_key = 'ci-seed-note-z901');
