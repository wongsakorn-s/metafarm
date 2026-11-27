// กติกาการเรียงรูปแบบบริสุทธิ์ (ไม่แตะฐานข้อมูล) ใช้ร่วมกันโดย hive media, gallery และ product photos (src/server/*)
// ทุกฟังก์ชันรับ "ลำดับที่แสดง" (รูปแรกที่เห็นก่อน) — การแปลงเป็นเลข sort_order ทำในแต่ละโมดูล

export type PhotoDir = 'up' | 'down' | 'top';

/**
 * เลื่อนรูปที่ตำแหน่ง from หนึ่งตำแหน่ง (หรือขึ้นบนสุด) ในลำดับที่แสดง
 * คืน null เมื่อไม่ต้องเปลี่ยน: ตำแหน่งไม่ถูกต้อง (รวมถึง from < 0 เมื่อรูปหายไประหว่างอ่านข้อมูล), อยู่ปลายทางแล้ว, หรือขึ้นบนสุดอยู่แล้ว
 */
export function movedOrder(ids: readonly number[], from: number, dir: PhotoDir): { order: number[]; to: number } | null {
  if (from < 0 || from >= ids.length) return null;
  const to = dir === 'top' ? 0 : dir === 'up' ? from - 1 : from + 1;
  if (to < 0 || to >= ids.length || to === from) return null;
  const order = [...ids];
  order.splice(to, 0, order.splice(from, 1)[0]!);
  return { order, to };
}

/**
 * ลำดับใหม่จากการลากวาง: wanted = id ที่หน้าเว็บส่งมา (ลำดับที่ต้องการ) · รูปที่ไม่อยู่ในรายการ (เพิ่งอัปโหลด) ไปไว้หน้า/หลังตาม restFirst
 * id ที่ไม่อยู่ใน current (ของอื่นหรือที่ลบแล้ว) ถูกข้าม · id ซ้ำนับครั้งเดียว · คืน null ถ้าไม่มี id ใดตรงเลย
 * picked = จำนวน id ที่ตรงกับรูปจริง (ใช้ลงบันทึก audit)
 */
export function reorderedIds(current: readonly number[], wanted: readonly number[], restFirst: boolean): { order: number[]; picked: number } | null {
  const known = new Set(current);
  const picked = [...new Set(wanted)].filter((id) => known.has(id));
  if (!picked.length) return null;
  const pickedSet = new Set(picked);
  const rest = current.filter((id) => !pickedSet.has(id));
  return { order: restFirst ? [...rest, ...picked] : [...picked, ...rest], picked: picked.length };
}
