import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';
import * as schema from '../db/schema.ts';
import { MEDIA_KEY_SOURCES, mediaKeyQueries } from './media-sources.ts';

// คอลัมน์ชื่อแบบนี้ (ในฐานข้อมูล) คือคีย์ไฟล์ใน R2 เสมอ — ถ้ามีตารางใหม่ที่เก็บคีย์แบบนี้ ต้องเพิ่มใน MEDIA_KEY_SOURCES
// ไม่งั้นสำรองรูปไม่ครบ (ผลตรวจสถาปัตยกรรม: เคยขาด products.video_key และภาพปกวิดีโอ)
const KEY_COLUMN = /(^|_)(r2_key|image_key|video_key|poster_key)$/;

/** ตารางทั้งหมดใน schema (ไม่รวมค่าคงที่อื่นที่ export จากไฟล์เดียวกัน) */
const tablesOf = (): { name: string; columns: string[] }[] =>
  (Object.values(schema) as unknown[])
    .filter((v): v is SQLiteTable => typeof v === 'object' && v !== null && !Array.isArray(v) && Symbol.for('drizzle:Name') in v)
    .map((t) => {
      const cfg = getTableConfig(t);
      return { name: cfg.name, columns: cfg.columns.map((c) => c.name) };
    });

describe('MEDIA_KEY_SOURCES ครอบคลุมทุกคอลัมน์ที่เก็บคีย์สื่อ', () => {
  it('ทุกคอลัมน์คีย์ใน schema อยู่ในรายการสำรอง', () => {
    const found = tablesOf().flatMap((t) => t.columns.filter((c) => KEY_COLUMN.test(c)).map((c) => `${t.name}.${c}`));
    const listed = MEDIA_KEY_SOURCES.map((s) => `${s.table}.${s.column}`);
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((f) => !listed.includes(f))).toEqual([]);
  });

  it('ทุกแหล่งในรายการมีตารางและคอลัมน์นั้นจริงในฐานข้อมูล', () => {
    const tables = tablesOf();
    for (const s of MEDIA_KEY_SOURCES) {
      const t = tables.find((x) => x.name === s.table);
      expect(t, s.table).toBeDefined();
      expect(t!.columns, `${s.table}.${s.column}`).toContain(s.column);
    }
  });
});

describe('mediaKeyQueries', () => {
  const qs = mediaKeyQueries();
  it('มีคิวรีของวิดีโอสินค้าและภาพปกวิดีโอแกลเลอรี (สองอย่างที่เคยหายไป)', () => {
    expect(qs).toContain('SELECT video_key AS k FROM products WHERE video_key IS NOT NULL AND video_key != \'\'');
    expect(qs.some((q) => q.includes('poster_key AS k FROM gallery_photos'))).toBe(true);
  });
  it('ตารางตั้งค่าดึงเฉพาะ home.videoKey และแต่ละคิวรีไม่เกิน 1 ตาราง', () => {
    const settingsQ = qs.filter((q) => q.includes('FROM settings'));
    expect(settingsQ).toHaveLength(1);
    expect(settingsQ[0]).toContain("key = 'home.videoKey'");
  });
});
