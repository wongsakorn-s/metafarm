import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { auditLogs, hiveMedia, hives } from '../db/schema.ts';
import {
  batchIdOf,
  detectImageType,
  LIMITS,
  MAX_MEDIUM_BYTES,
  MAX_THUMB_BYTES,
  imageKeysOf,
  mediumKeyOf,
  thumbKeyOf,
  MAX_FILES_PER_REQUEST,
  MAX_UPLOAD_BYTES,
  mediaKey,
  parseYoutubeId,
  remainingSlots,
  stripMetadata,
  type ImageKind,
  type ImageType,
} from '../lib/media.ts';
import { movedOrder, reorderedIds } from '../lib/photo-order.ts';
import { posterKeyOf } from '../lib/video.ts';
import type { SessionUser } from './auth.ts';
import type { Db } from './db.ts';
import { commitVideoSlot } from './video.ts';

type Hive = typeof hives.$inferSelect;
export type MediaRow = typeof hiveMedia.$inferSelect;
export type Skipped = { name: string; reason: string };

export async function listMedia(db: Db, hiveId: number): Promise<MediaRow[]> {
  return db.select().from(hiveMedia).where(eq(hiveMedia.hiveId, hiveId)).orderBy(asc(hiveMedia.kind), asc(hiveMedia.sortOrder), asc(hiveMedia.id));
}

const audit = (db: Db, user: SessionUser, action: string, hiveId: number, diff?: unknown) =>
  db.insert(auditLogs).values({ userId: user.id, action, entity: 'hive', entityId: hiveId, diff: diff ?? null });

/** ไฟล์ทั้งหมดของรูป/วิดีโอหนึ่งรายการใน R2: รูปเต็ม รูปย่อ รูปกลาง และภาพปกวิดีโอ (ถ้าเป็น .mp4) */
export const filesOfKey = (key: string): string[] => [...new Set([...imageKeysOf(key), ...(key.endsWith('.mp4') ? [posterKeyOf(key)] : [])])];

/** ลบไฟล์ของรายการใน R2 (ไม่ทิ้ง error — ลบซ้ำได้) */
export async function deleteKeyFiles(bucket: R2Bucket, key: string): Promise<void> {
  await bucket.delete(filesOfKey(key)).catch(() => {});
}

/**
 * แผนการบันทึกชุดรูป (ส่วนที่แต่ละชุดต่างกัน): จำนวนช่องว่าง ลำดับเริ่มต้น การสร้างคีย์ และการบันทึกแถวในฐานข้อมูล
 * ส่วนที่เหมือนกัน (ตรวจไฟล์ ตรวจซ้ำจากชุดเดิม เก็บใน R2 ลบเมื่อบันทึกไม่สำเร็จ) อยู่ใน ingestImages
 */
export interface IngestPlan {
  /** ช่องว่างที่ยังเพิ่มได้ในชุดนี้ */
  slots: number;
  /** ข้อความเมื่อเต็มแล้ว (ขึ้นให้ผู้ใช้เห็นต่อไฟล์นั้น) */
  fullReason: string;
  /** รหัสชุดจาก batchIdOf (null = ไม่ได้ส่ง) */
  batch: string | null;
  thumbs: File[];
  mediums: File[];
  /** เลขลำดับของรูปแรกที่เพิ่ม และทิศทางของรูปถัดไป (+1 หรือ -1) */
  firstOrder: number;
  step: 1 | -1;
  keyFor: (id: string, ext: ImageType['ext']) => string;
  /** มีคีย์นี้ในฐานข้อมูลแล้วหรือยัง (ใช้กับการส่งซ้ำ) */
  exists: (key: string) => Promise<boolean>;
  /** บันทึกแถวและ audit ใน batch เดียว (ตั้ง cover ด้วยถ้าต้องใช้) */
  save: (key: string, order: number) => Promise<void>;
}

/** อัปโหลดชุดรูป: ตรวจชนิดจากไบต์จริง ขนาด จำนวน และลบ GPS ก่อนเก็บ — ใช้ร่วมกันทุกชุดรูป */
export async function ingestImages(bucket: R2Bucket, files: File[], plan: IngestPlan): Promise<{ added: number; skipped: Skipped[] }> {
  const skipped: Skipped[] = [];
  let added = 0;
  let slots = plan.slots;
  let order = plan.firstOrder;

  for (const [i, file] of files.entries()) {
    const name = file.name || `ไฟล์ที่ ${i + 1}`;
    if (i >= MAX_FILES_PER_REQUEST) {
      skipped.push({ name, reason: `ครั้งละไม่เกิน ${MAX_FILES_PER_REQUEST} ไฟล์` });
      continue;
    }
    if (file.size === 0) {
      skipped.push({ name, reason: 'ไฟล์ว่าง' });
      continue;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      skipped.push({ name, reason: `ใหญ่เกิน ${MAX_UPLOAD_BYTES / 1024 / 1024} MB` });
      continue;
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = detectImageType(bytes);
    if (!type) {
      skipped.push({ name, reason: 'ไม่ใช่รูป JPEG/PNG/WebP' });
      continue;
    }

    const key = plan.keyFor(plan.batch ? `${plan.batch}-${i}` : crypto.randomUUID(), type.ext);
    if (plan.batch && (await plan.exists(key))) {
      added++;
      continue;
    } // บันทึกไว้แล้วจากครั้งก่อน — นับว่าสำเร็จ ไม่ใช้ช่องเพิ่ม
    if (slots <= 0) {
      skipped.push({ name, reason: plan.fullReason });
      continue;
    }

    await bucket.put(key, stripMetadata(bytes), { httpMetadata: { contentType: type.mime } });
    await putVariants(bucket, key, plan.thumbs[i], plan.mediums[i]);
    try {
      await plan.save(key, order);
    } catch (e) {
      // คำขอชุดเดิมที่มาพร้อมกันบันทึกคีย์นี้ไปแล้ว (ชน unique r2_key) → ไฟล์ใน R2 เป็นของแถวนั้น ห้ามลบ
      if (plan.batch && (await plan.exists(key))) {
        added++;
        continue;
      }
      await deleteKeyFiles(bucket, key); // ไม่ทิ้งไฟล์ค้างใน R2 ถ้าบันทึกฐานข้อมูลไม่สำเร็จ
      throw e;
    }
    added++;
    slots--;
    order += plan.step;
  }
  return { added, skipped };
}

/** แยกชิ้นส่วนของฟอร์มอัปโหลด: ไฟล์ต้นฉบับ (ข้ามไฟล์ว่าง) รูปย่อ/รูปกลาง (ลำดับเดียวกัน) และรหัสชุด */
export function formPhotoParts(form: FormData): { files: File[]; thumbs: File[]; mediums: File[]; batch: string } {
  const asFile = (f: FormDataEntryValue) => (f instanceof File ? f : new File([], ''));
  return {
    files: form.getAll('file').filter((f): f is File => f instanceof File && f.size > 0),
    thumbs: form.getAll('thumb').map(asFile),
    mediums: form.getAll('medium').map(asFile),
    batch: String(form.get('batch') ?? ''),
  };
}

/** อัปโหลดรูปรัง: ตรวจชนิดจากไบต์จริง, ขนาด, และจำนวนสูงสุดต่อชนิด */
export async function uploadImages(
  db: Db,
  bucket: R2Bucket,
  user: SessionUser,
  hive: Hive,
  kind: ImageKind,
  files: File[],
  /** รหัสชุดอัปโหลดจากเบราว์เซอร์ — ส่งชุดเดิมซ้ำ (เน็ตหลุดหลังเซิร์ฟเวอร์ได้รับแล้ว) จะไม่บันทึกรูปซ้ำ */
  batch?: string,
  /** รูปย่อจากเบราว์เซอร์ ลำดับเดียวกับ files (ไม่บังคับ — ไม่มี/ไม่ถูกต้องก็ข้าม หน้าเว็บจะใช้รูปเต็มแทน) */
  thumbs: File[] = [],
  /** รูปขนาดกลาง 800px จากเบราว์เซอร์ ลำดับเดียวกับ files (ไม่บังคับ เหมือนรูปย่อ) */
  mediums: File[] = [],
): Promise<{ added: number; skipped: Skipped[] }> {
  const existing = (await listMedia(db, hive.id)).filter((m) => m.kind === kind);
  return ingestImages(bucket, files, {
    slots: remainingSlots(kind, existing.length),
    fullReason: `เต็มแล้ว (สูงสุด ${LIMITS[kind]} รูป)`,
    batch: batchIdOf(batch),
    thumbs,
    mediums,
    firstOrder: existing.reduce((m, r) => Math.max(m, r.sortOrder), -1) + 1,
    step: 1,
    keyFor: (id, ext) => mediaKey(hive.code, kind, id, ext),
    exists: async (key) => (await db.select({ id: hiveMedia.id }).from(hiveMedia).where(eq(hiveMedia.r2Key, key)).limit(1)).length > 0,
    save: async (key, order) => {
      await db.batch([
        db.insert(hiveMedia).values({
          hiveId: hive.id,
          kind,
          r2Key: key,
          alt: kind === 'sale' ? `ความสมบูรณ์ภายในรังชันโรงขนเงิน ${hive.code}` : `รูปรัง ${hive.code} และสถานที่ตั้งในสวน`,
          sortOrder: order,
        }),
        audit(db, user, 'media.add', hive.id, { kind, key }),
      ]);
    },
  });
}

async function validVariant(f: File | undefined, maxBytes: number): Promise<{ bytes: Uint8Array; mime: string } | null> {
  if (!(f instanceof File) || f.size === 0 || f.size > maxBytes) return null;
  const bytes = new Uint8Array(await f.arrayBuffer());
  const type = detectImageType(bytes);
  return type ? { bytes: stripMetadata(bytes), mime: type.mime } : null;
}

export const validThumb = (f: File | undefined) => validVariant(f, MAX_THUMB_BYTES);
export const validMedium = (f: File | undefined) => validVariant(f, MAX_MEDIUM_BYTES);

/** เก็บรูปย่อ + รูปกลางของรูปที่เพิ่งเก็บ (ตรวจชนิดจากไบต์จริง ลบ EXIF/GPS; ที่ไม่มี/ไม่ถูกต้องข้ามไป หน้าเว็บใช้รูปเต็มแทน) */
export async function putVariants(bucket: R2Bucket, key: string, thumbFile: File | undefined, mediumFile: File | undefined): Promise<void> {
  const [thumb, medium] = await Promise.all([validThumb(thumbFile), validMedium(mediumFile)]);
  if (thumb) await bucket.put(thumbKeyOf(key), thumb.bytes, { httpMetadata: { contentType: thumb.mime } });
  if (medium) await bucket.put(mediumKeyOf(key), medium.bytes, { httpMetadata: { contentType: medium.mime } });
}

export async function deleteMedia(db: Db, bucket: R2Bucket, user: SessionUser, hive: Hive, mediaId: number): Promise<{ ok: boolean; error?: string }> {
  const row = await db.query.hiveMedia.findFirst({ where: and(eq(hiveMedia.id, mediaId), eq(hiveMedia.hiveId, hive.id)) });
  if (!row) return { ok: false, error: 'ไม่พบรูปนี้ในรังนี้' };
  await db.batch([
    db.delete(hiveMedia).where(eq(hiveMedia.id, row.id)),
    audit(db, user, 'media.delete', hive.id, { kind: row.kind, key: row.r2Key, youtubeId: row.youtubeId }),
  ]);
  if (row.r2Key) await deleteKeyFiles(bucket, row.r2Key);
  return { ok: true };
}

/** ตั้ง/เปลี่ยน/ลบวิดีโอ YouTube (มีได้ 1 คลิป) — ส่งค่าว่างเพื่อลบ · ไฟล์วิดีโอเดิมใน R2 (ถ้ามี) ถูกลบด้วย */
export async function setVideo(db: Db, bucket: R2Bucket, user: SessionUser, hive: Hive, urlOrId: string): Promise<{ ok: boolean; error?: string }> {
  const input = urlOrId.trim();
  const id = input ? parseYoutubeId(input) : null;
  if (input && !id) return { ok: false, error: 'ลิงก์ YouTube ไม่ถูกต้อง (วางลิงก์ youtube.com/watch?v=… หรือ youtu.be/…)' };
  const old = await db
    .select({ key: hiveMedia.r2Key })
    .from(hiveMedia)
    .where(and(eq(hiveMedia.hiveId, hive.id), eq(hiveMedia.kind, 'video')));
  const stmts: BatchItem<'sqlite'>[] = [
    db.delete(hiveMedia).where(and(eq(hiveMedia.hiveId, hive.id), eq(hiveMedia.kind, 'video'))),
    ...(id ? [db.insert(hiveMedia).values({ hiveId: hive.id, kind: 'video' as const, youtubeId: id, sortOrder: 0 })] : []),
    audit(db, user, id ? 'media.video.set' : 'media.video.remove', hive.id, { youtubeId: id }),
  ];
  // ไม่มีไฟล์ใหม่ (YouTube หรือเอาออก) → ลบไฟล์วิดีโอเดิมใน R2 หลังบันทึกสำเร็จ
  await commitVideoSlot(bucket, { old: old.map((o) => o.key), newKey: null, write: () => db.batch(stmts as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]) });
  return { ok: true };
}
/** สรุปความพร้อมของรังที่ตั้งขาย (ใช้เตือนในหน้ารัง) */
export function saleReadiness(media: MediaRow[]) {
  const n = (k: string) => media.filter((m) => m.kind === k).length;
  return { passport: n('passport'), sale: n('sale'), video: n('video') };
}

// ---------- เรียงลำดับ (รูปสมุดพกกับรูปสำหรับขายเรียงแยกกัน) ----------

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;
const photoRows = (db: Db, hiveId: number, kind: ImageKind) =>
  db
    .select({ id: hiveMedia.id, sortOrder: hiveMedia.sortOrder })
    .from(hiveMedia)
    .where(and(eq(hiveMedia.hiveId, hiveId), eq(hiveMedia.kind, kind), isNotNull(hiveMedia.r2Key)))
    .orderBy(asc(hiveMedia.sortOrder), asc(hiveMedia.id));

/** เรียงเลขใหม่ทั้งชุดตามลำดับที่ส่งมา (0,1,2…) — เขียนทุกรูปทุกครั้ง ไม่มีเลขซ้ำแม้สองเครื่องเรียงพร้อมกัน (ดู gallery.ts) */
async function applyOrder(db: Db, user: SessionUser, hive: Hive, rows: { id: number; sortOrder: number }[], order: number[], action: string, diff: unknown) {
  const byId = new Map(rows.map((r) => [r.id, r.sortOrder]));
  if (order.every((id, i) => byId.get(id) === i)) return;
  const stmts = [
    ...order.map((id, i) => db.update(hiveMedia).set({ sortOrder: i, updatedAt: now }).where(eq(hiveMedia.id, id))),
    audit(db, user, action, hive.id, diff),
  ];
  await db.batch(stmts as unknown as [(typeof stmts)[0], ...(typeof stmts)[number][]]);
}

/** ลากวางเรียงรูป: ids = ลำดับใหม่ (รูปแรกก่อน) · รูปที่ไม่อยู่ในรายการ (เพิ่งอัปโหลด) ต่อท้าย · id ของรังอื่น/ที่ลบแล้วถูกข้าม */
export async function reorderHiveMedia(db: Db, user: SessionUser, hive: Hive, kind: ImageKind, ids: number[]): Promise<{ ok: boolean; error?: string }> {
  const rows = await photoRows(db, hive.id, kind);
  const next = reorderedIds(
    rows.map((r) => r.id),
    ids,
    false,
  ); // รูปใหม่ (ไม่อยู่ในรายการ) ต่อท้าย
  if (!next) return { ok: false, error: 'ไม่พบรูปในรายการ — โหลดหน้าใหม่แล้วลองอีกครั้ง' };
  await applyOrder(db, user, hive, rows, next.order, 'media.reorder', { kind, count: next.picked });
  return { ok: true };
}

/** เลื่อนทีละตำแหน่ง/ไปบนสุด — ใช้เมื่อไม่มี JavaScript */
export async function moveHiveMedia(
  db: Db,
  user: SessionUser,
  hive: Hive,
  mediaId: number,
  dir: 'up' | 'down' | 'top',
): Promise<{ ok: boolean; error?: string }> {
  const target = await db.query.hiveMedia.findFirst({ where: and(eq(hiveMedia.id, mediaId), eq(hiveMedia.hiveId, hive.id)), columns: { kind: true } });
  if (!target || (target.kind !== 'passport' && target.kind !== 'sale')) return { ok: false, error: 'ไม่พบรูปนี้ในรังนี้' };
  const rows = await photoRows(db, hive.id, target.kind);
  const from = rows.findIndex((r) => r.id === mediaId);
  if (from < 0) return { ok: false, error: 'ไม่พบรูปนี้ในรังนี้' };
  const m = movedOrder(
    rows.map((r) => r.id),
    from,
    dir,
  );
  if (!m) return { ok: true };
  await applyOrder(db, user, hive, rows, m.order, 'media.move', { kind: target.kind, id: mediaId, dir, from: from + 1, to: m.to + 1 });
  return { ok: true };
}
