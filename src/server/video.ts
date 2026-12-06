// วิดีโอ: รับไฟล์เป็นสตรีม → R2 → ตรวจซ้ำ (MP4/H.264/ไม่มีพิกัด) · ผูกกับรัง (hive_media) หรือหน้าแรก (settings)
// ไม่อ่านไฟล์เข้าหน่วยความจำ (Worker มี 128 MB) — ตรวจโดยอ่านเป็นช่วงจาก R2
import { and, eq, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { auditLogs, hiveMedia, products, settings } from '../db/schema.ts';
import { checkVideo, hasLocation, MAX_POSTER_BYTES, MAX_VIDEO_BYTES, posterKeyOf, VIDEO_MIME, type Reader } from '../lib/video.ts';
import { detectImageType, parseYoutubeId, stripMetadata } from '../lib/media.ts';
import type { SessionUser } from './auth.ts';
import type { Db } from './db.ts';

type Hive = { id: number; code: string };

export type Received = { ok: true; key: string; bytes: number; durationSec: number | null } | { ok: false; status: number; error: string };

/** ภาพปกของวิดีโอ (ไฟล์ .jpg ข้าง ๆ) มีจริงใน R2 หรือไม่ — ภาพปกเป็นของเสริม วิดีโอเก่าอาจไม่มี */
export const posterExists = async (bucket: R2Bucket, videoKey: string) => (await bucket.head(posterKeyOf(videoKey))) !== null;

/** อ่านช่วงไบต์จาก R2 (ไม่เกินท้ายไฟล์) */
const r2Reader =
  (bucket: R2Bucket, key: string, size: number): Reader =>
  async (offset, length) => {
    const len = Math.min(length, size - offset);
    if (len <= 0) return new Uint8Array();
    const o = await bucket.get(key, { range: { offset, length: len } });
    return o ? new Uint8Array(await o.arrayBuffer()) : new Uint8Array();
  };

function pipeFixed(src: ReadableStream, length: number): ReadableStream {
  const { readable, writable } = new FixedLengthStream(length);
  src.pipeTo(writable).catch(() => {}); // ส่งไม่ครบ/ไม่ตรงความยาว → readable error → put ล้มเหลว
  return readable;
}

/**
 * รับวิดีโอจาก body ของคำขอ PUT โดยตรง (ไม่ผ่าน formData) แล้วเก็บเป็น `videos/<target>/<uuid>.mp4`
 * ไฟล์ที่ตรวจไม่ผ่านถูกลบออกจาก R2 ทันที
 */
export async function receiveVideo(bucket: R2Bucket, request: Request, target: string): Promise<Received> {
  const length = Number(request.headers.get('content-length'));
  if (!request.body || !Number.isFinite(length) || length <= 0) return { ok: false, status: 411, error: 'ไม่พบไฟล์ที่ส่งมา' };
  if (length > MAX_VIDEO_BYTES) return { ok: false, status: 413, error: `ไฟล์ใหญ่เกิน ${MAX_VIDEO_BYTES / 1048576} MB — ลดคุณภาพ/ตัดคลิปให้สั้นลง (แนะนำ 720p)` };

  const key = `videos/${target}/${crypto.randomUUID()}.mp4`;
  const discard = async (status: number, error: string): Promise<Received> => {
    await bucket.delete(key).catch(() => {});
    return { ok: false, status, error };
  };
  try {
    // FixedLengthStream = R2 รับสตรีมที่ระบุความยาวชัด ๆ และไบต์ที่ส่งมาไม่ตรง Content-Length = ล้มเหลว (ไม่เก็บไฟล์ขาด) · ใน Node (vitest) ไม่มี จึงอ่านทั้งก้อน — ใช้เฉพาะไฟล์เล็กในเทสต์
    const body = typeof FixedLengthStream === 'function' ? pipeFixed(request.body, length) : await request.arrayBuffer();
    await bucket.put(key, body, { httpMetadata: { contentType: VIDEO_MIME, cacheControl: 'public, max-age=86400' } });
  } catch {
    return discard(502, 'บันทึกไฟล์ไม่สำเร็จ — ลองอีกครั้ง');
  }
  const head = await bucket.head(key);
  if (!head || head.size !== length) return discard(422, 'ไฟล์มาไม่ครบ (สัญญาณหลุดระหว่างส่ง) — ลองอีกครั้ง');

  const read = r2Reader(bucket, key, head.size);
  const check = await checkVideo(head.size, read);
  if (!check.ok) return discard(422, check.error);
  if (hasLocation(await read(check.moov.offset, check.moov.size))) {
    return discard(422, 'วิดีโอยังมีพิกัด GPS ฝังอยู่ (ไม่ได้ผ่านหน้าอัปโหลดที่ลบพิกัดให้) — เปิดหน้านี้ใหม่แล้วอัปโหลดอีกครั้ง');
  }
  return { ok: true, key, bytes: head.size, durationSec: check.durationSec };
}

/** ภาพปกวิดีโอ (JPEG ที่เบราว์เซอร์ดึงเฟรมมา) — เก็บคู่กับวิดีโอที่ผูกไว้แล้วเท่านั้น (`owns` = วิดีโอนี้เป็นของรัง/หน้าแรกที่กำลังแก้) */
export async function receivePoster(bucket: R2Bucket, request: Request, videoKey: string, owns: boolean): Promise<{ ok: boolean; error?: string }> {
  if (!owns || !videoKey.endsWith('.mp4')) return { ok: false, error: 'ไม่พบวิดีโอนี้' };
  const length = Number(request.headers.get('content-length'));
  if (!Number.isFinite(length) || length <= 0 || length > MAX_POSTER_BYTES) return { ok: false, error: 'ภาพปกใหญ่เกินไป' };
  const bytes = new Uint8Array(await request.arrayBuffer());
  const type = detectImageType(bytes);
  if (type?.mime !== 'image/jpeg') return { ok: false, error: 'ภาพปกต้องเป็น JPEG' };
  await bucket.put(posterKeyOf(videoKey), stripMetadata(bytes), { httpMetadata: { contentType: 'image/jpeg', cacheControl: 'public, max-age=86400' } });
  return { ok: true };
}

const audit = (db: Db, user: SessionUser, action: string, entity: string, entityId: number | null, diff: unknown) =>
  db.insert(auditLogs).values({ userId: user.id, action, entity, entityId, diff });

/** ไฟล์ของวิดีโอหนึ่งคลิปใน R2: ตัววิดีโอ + ภาพปก (ถ้ามี) */
export const videoFilesOf = (key: string): string[] => [key, posterKeyOf(key)];

/** ลบไฟล์วิดีโอกับภาพปกของคีย์เหล่านี้ (ข้ามค่าว่าง ลบซ้ำได้ ไม่ทิ้ง error) */
export async function deleteVideoFiles(bucket: R2Bucket, keys: (string | null | undefined)[]): Promise<void> {
  const files = [...new Set(keys.filter((k): k is string => !!k).flatMap(videoFilesOf))];
  if (files.length) await bucket.delete(files).catch(() => {});
}

/**
 * เขียนช่องวิดีโอหนึ่งครั้ง (ช่องหนึ่งเก็บไฟล์ได้ไม่เกินหนึ่งคลิป — ใช้ทั้งรัง สินค้า หน้าแรก และแกลเลอรี):
 * - เขียนฐานข้อมูลล้ม → ลบไฟล์ใหม่ (ถ้ามี) แล้วโยน error ต่อ ไม่ทิ้งไฟล์ค้างใน R2
 * - สำเร็จ → ลบไฟล์เดิมของช่องที่ไม่ใช่ไฟล์ใหม่ (ไฟล์เดิมยังอยู่จนกว่าการเขียนใหม่จะสำเร็จ)
 */
export async function commitVideoSlot(
  bucket: R2Bucket,
  slot: { old: (string | null | undefined)[]; newKey: string | null; write: () => Promise<unknown> },
): Promise<void> {
  try {
    await slot.write();
  } catch (e) {
    await deleteVideoFiles(bucket, [slot.newKey]);
    throw e;
  }
  await deleteVideoFiles(
    bucket,
    slot.old.filter((k) => k !== slot.newKey),
  );
}

/** ผูกไฟล์ที่อัปโหลดแล้วเป็นวิดีโอของรัง (แทนวิดีโอเดิม — ไฟล์เดิมใน R2 ถูกลบ) */
export async function attachHiveVideo(db: Db, bucket: R2Bucket, user: SessionUser, hive: Hive, key: string, durationSec: number | null): Promise<void> {
  const old = await db
    .select({ key: hiveMedia.r2Key })
    .from(hiveMedia)
    .where(and(eq(hiveMedia.hiveId, hive.id), eq(hiveMedia.kind, 'video')));
  await commitVideoSlot(bucket, {
    old: old.map((o) => o.key),
    newKey: key,
    write: () =>
      db.batch([
        db.delete(hiveMedia).where(and(eq(hiveMedia.hiveId, hive.id), eq(hiveMedia.kind, 'video'))),
        db.insert(hiveMedia).values({ hiveId: hive.id, kind: 'video', r2Key: key, sortOrder: 0 }),
        audit(db, user, 'media.video.upload', 'hive', hive.id, { key, durationSec }),
      ]),
  });
}

// ---------- วิดีโอแนะนำฟาร์ม (หน้าแรก) ----------

export type HomeVideo = { key: string; youtubeId?: undefined } | { youtubeId: string; key?: undefined } | null;

const upsert = (db: Db, key: string, value: string) =>
  db
    .insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))` } });

async function homeVideoKey(db: Db): Promise<string | null> {
  const [r] = await db.select({ v: settings.value }).from(settings).where(eq(settings.key, 'home.videoKey'));
  return r?.v || null;
}

/** ตั้งวิดีโอหน้าแรก: ไฟล์ที่เพิ่งอัปโหลด (key) · ลิงก์ YouTube · หรือว่าง = เอาออก */
export async function setHomeVideo(
  db: Db,
  bucket: R2Bucket,
  user: SessionUser,
  v: { key: string; durationSec?: number | null } | { youtube: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  let key = '';
  let youtube = '';
  if ('key' in v) key = v.key;
  else if (v.youtube.trim()) {
    const id = parseYoutubeId(v.youtube.trim());
    if (!id) return { ok: false, error: 'ลิงก์ YouTube ไม่ถูกต้อง (วางลิงก์ youtube.com/watch?v=… หรือ youtu.be/…)' };
    youtube = id;
  }
  const old = await homeVideoKey(db);
  const stmts: BatchItem<'sqlite'>[] = [
    upsert(db, 'home.videoKey', key),
    upsert(db, 'home.videoYoutube', youtube),
    upsert(db, 'home.videoSec', key && 'key' in v && v.durationSec ? String(Math.round(v.durationSec)) : ''),
    audit(db, user, key ? 'settings.homeVideo.upload' : youtube ? 'settings.homeVideo.youtube' : 'settings.homeVideo.remove', 'settings', null, {
      key: key || null,
      youtubeId: youtube || null,
      durationSec: 'key' in v ? (v.durationSec ?? null) : null,
    }),
  ];
  await commitVideoSlot(bucket, { old: [old], newKey: key || null, write: () => db.batch(stmts as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]) });
  return { ok: true };
}

// ---------- วิดีโอสินค้า ----------

export async function attachProductVideo(
  db: Db,
  bucket: R2Bucket,
  user: SessionUser,
  productId: number,
  key: string,
  durationSec: number | null,
): Promise<{ ok: boolean; error?: string }> {
  const prod = await db.query.products.findFirst({ where: eq(products.id, productId) });
  if (!prod) {
    await bucket.delete([key, posterKeyOf(key)]).catch(() => {});
    return { ok: false, error: 'ไม่พบสินค้านี้' };
  }
  await commitVideoSlot(bucket, {
    old: [prod.videoKey],
    newKey: key,
    write: () =>
      db.batch([
        db
          .update(products)
          .set({ videoKey: key, videoYoutubeId: null, updatedAt: sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))` })
          .where(eq(products.id, productId)),
        audit(db, user, 'product.video.upload', 'product', productId, { key, durationSec }),
      ]),
  });
  return { ok: true };
}

export async function setProductYoutube(
  db: Db,
  bucket: R2Bucket,
  user: SessionUser,
  productId: number,
  youtubeUrl: string,
): Promise<{ ok: boolean; error?: string }> {
  const prod = await db.query.products.findFirst({ where: eq(products.id, productId) });
  if (!prod) return { ok: false, error: 'ไม่พบสินค้านี้' };
  const id = parseYoutubeId(youtubeUrl.trim());
  if (!id) return { ok: false, error: 'ลิงก์ YouTube ไม่ถูกต้อง (วางลิงก์ youtube.com/watch?v=… หรือ youtu.be/…)' };
  await commitVideoSlot(bucket, {
    old: [prod.videoKey],
    newKey: null,
    write: () =>
      db.batch([
        db
          .update(products)
          .set({ videoKey: null, videoYoutubeId: id, updatedAt: sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))` })
          .where(eq(products.id, productId)),
        audit(db, user, 'product.video.youtube', 'product', productId, { youtubeId: id }),
      ]),
  });
  return { ok: true };
}

export async function removeProductVideo(db: Db, bucket: R2Bucket, user: SessionUser, productId: number): Promise<{ ok: boolean; error?: string }> {
  const prod = await db.query.products.findFirst({ where: eq(products.id, productId) });
  if (!prod) return { ok: false, error: 'ไม่พบสินค้านี้' };
  await commitVideoSlot(bucket, {
    old: [prod.videoKey],
    newKey: null,
    write: () =>
      db.batch([
        db
          .update(products)
          .set({ videoKey: null, videoYoutubeId: null, updatedAt: sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))` })
          .where(eq(products.id, productId)),
        audit(db, user, 'product.video.remove', 'product', productId, { oldKey: prod.videoKey, oldYoutube: prod.videoYoutubeId }),
      ]),
  });
  return { ok: true };
}
