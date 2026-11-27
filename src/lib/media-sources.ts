// ทุกคอลัมน์ในฐานข้อมูลที่เก็บคีย์ไฟล์สื่อ (รูป/วิดีโอ/ภาพปก) ใน R2
// ใช้ตอนสำรองรูป (scripts/backup-media.mjs) — เทสต์ src/lib/media-sources.test.ts จะแจ้งทันทีเมื่อมีคอลัมน์ใหม่ที่ยังไม่อยู่ในรายการนี้
// ไม่มี import เพื่อให้สคริปต์ Node/Bun เรียกใช้ได้โดยตรง

export interface MediaKeySource {
  table: string;
  column: string;
  /** เงื่อนไขเพิ่มเติม (SQL) — ใช้กับตาราง settings ที่เก็บหลายค่าในคอลัมน์เดียว */
  where?: string;
}

export const MEDIA_KEY_SOURCES: readonly MediaKeySource[] = [
  { table: 'hive_media', column: 'r2_key' }, // รูปรัง (สมุดพก/ขาย) และวิดีโอรัง
  { table: 'products', column: 'image_key' }, // รูปปกสินค้า (ซิงก์จาก product_photos)
  { table: 'products', column: 'video_key' }, // วิดีโอสินค้า
  { table: 'product_photos', column: 'r2_key' }, // รูปสินค้าทุกรูป
  { table: 'gallery_photos', column: 'r2_key' }, // แกลเลอรี (รูปและวิดีโอ)
  { table: 'gallery_photos', column: 'poster_key' }, // ภาพปกวิดีโอแกลเลอรี
  { table: 'settings', column: 'value', where: "key = 'home.videoKey'" }, // วิดีโอแนะนำฟาร์มหน้าแรก
];

/**
 * คิวรีหนึ่งอันต่อหนึ่งแหล่ง (คอลัมน์ชื่อ k, ตัดค่าว่าง/NULL) — แยกเป็นหลายคิวรีเพราะ D1 ในเครื่องรับ UNION ได้ไม่เกิน 5 ส่วน
 * ผู้เรียกรวมผลและตัดซ้ำเอง
 */
export function mediaKeyQueries(): string[] {
  return MEDIA_KEY_SOURCES.map((s) => {
    const conds = [`${s.column} IS NOT NULL`, `${s.column} != ''`];
    if (s.where) conds.push(s.where);
    return `SELECT ${s.column} AS k FROM ${s.table} WHERE ${conds.join(' AND ')}`;
  });
}
