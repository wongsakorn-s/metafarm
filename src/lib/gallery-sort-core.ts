// กติกาการเรียงรูปฝั่งหน้าจอ (แบบบริสุทธิ์ ไม่แตะ DOM) ใช้ใน src/scripts/gallery-sort.ts
// ทุกฟังก์ชันรับ/คืน "ลำดับ" เป็นอาร์เรย์ id ตามที่แสดงบนจอ (บนสุดก่อน) — การย้าย DOM ทำในสคริปต์

/**
 * ลำดับใหม่เมื่อลากรูป dragged ไปชิดรูป target: ถ้า target อยู่ก่อนรูปที่ลาก → แทรกก่อน target, ถ้าอยู่หลัง → แทรกหลัง target
 * (เลือกทิศแบบนี้ ทำให้เมาส์ที่อยู่บนรูปเดิมไม่สั่นไปมา) · id ที่ไม่อยู่ในรายการ หรือ target = รูปที่ลาก → ลำดับเดิม
 */
export function placeNear(order: readonly string[], dragged: string, target: string): string[] {
  const from = order.indexOf(dragged);
  const to = order.indexOf(target);
  if (from < 0 || to < 0 || from === to) return [...order];
  const rest = order.filter((id) => id !== dragged);
  const at = rest.indexOf(target);
  return from > to ? [...rest.slice(0, at), dragged, ...rest.slice(at)] : [...rest.slice(0, at + 1), dragged, ...rest.slice(at + 1)];
}

/** ย้ายรูปไปทีละตำแหน่ง (dir = -1 ขึ้น, +1 ลง) สำหรับคีย์บอร์ด · สุดทางแล้วหรือไม่รู้จัก id → null */
export function stepOrder(order: readonly string[], id: string, dir: -1 | 1): string[] | null {
  const i = order.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return null;
  return placeNear(order, id, order[j]!);
}

/**
 * คืนลำดับเดิมหลังบันทึกไม่สำเร็จ/ยกเลิก: รูปที่เพิ่งเข้ามาระหว่างนั้น (ไม่อยู่ในลำดับเดิม) ไปไว้ข้างหน้า
 * ส่วนรูปที่เคยอยู่ในลำดับเดิมเรียงตาม before (รูปที่ถูกลบไปแล้วถูกข้าม)
 */
export function restoreOrder(current: readonly string[], before: readonly string[]): string[] {
  const known = new Set(before);
  const present = new Set(current);
  return [...current.filter((id) => !known.has(id)), ...before.filter((id) => present.has(id))];
}

/** ลำดับเหมือนกันทุกตำแหน่งหรือไม่ (ใช้ข้ามการบันทึกเมื่อไม่มีอะไรเปลี่ยน) */
export const sameOrder = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, i) => id === b[i]);

/** ค่าที่ส่งให้เซิร์ฟเวอร์ (intent=reorder, order=id,id,…) */
export const orderPayload = (order: readonly string[]): string => order.join(',');
