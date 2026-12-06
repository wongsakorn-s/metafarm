import { env } from 'cloudflare:workers';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from '../db/schema.ts';

const make = (binding: D1Database) => drizzle(binding, { schema });
export type Db = ReturnType<typeof make>;

// drizzle() ประมวลผลทั้ง schema ทุกครั้งที่เรียก (extractTablesRelationalConfig ~4% ของ CPU ใน profile ของ production 2026-12-06)
// และมีเรียก getDb() ทั่วโปรเจกต์ → เก็บไว้ใช้ซ้ำต่อ binding ตัวเดียว · Db เป็นแค่ตัวห่อไม่มี I/O หรือสถานะของคำขอ
let cached: { binding: D1Database; db: Db } | undefined;

export const getDb = (): Db => {
  const binding = env.DB;
  if (cached?.binding !== binding) cached = { binding, db: make(binding) };
  return cached.db;
};
export const getMedia = () => env.MEDIA;
