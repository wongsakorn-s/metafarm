// รูปหน้า Gallery (หลังบ้าน /admin/gallery) — อัปโหลด ลบ แก้คำบรรยาย · หน้าสาธารณะอ่านผ่าน getGallery ใน src/server/public.ts
import { and, desc, eq, sql } from 'drizzle-orm';
import { auditLogs, galleryPhotos } from '../db/schema.ts';
import { GALLERY_MAX_PER_CATEGORY, galleryCategory, galleryKey, type GalleryCategory } from '../lib/gallery.ts';
import { batchIdOf } from '../lib/media.ts';
import { movedOrder, reorderedIds, type PhotoDir } from '../lib/photo-order.ts';
import { posterKeyOf } from '../lib/video.ts';
import type { SessionUser } from './auth.ts';
import type { Db } from './db.ts';
import { deleteKeyFiles, ingestImages, type Skipped } from './media.ts';
import { commitVideoSlot, deleteVideoFiles } from './video.ts';

export type GalleryRow = typeof galleryPhotos.$inferSelect;

const audit = (db: Db, user: SessionUser, action: string, entityId: number | null, diff?: unknown) =>
  db.insert(auditLogs).values({ userId: user.id, action, entity: 'gallery', entityId, diff: diff ?? null });

/** ทุกรูป (หลังบ้าน) ใหม่ก่อนในแต่ละหมวด */
export async function listGalleryAdmin(db: Db): Promise<GalleryRow[]> {
  return db.select().from(galleryPhotos).orderBy(galleryPhotos.category, desc(galleryPhotos.sortOrder), desc(galleryPhotos.id));
}

/**
 * อัปโหลดรูปเข้าหมวด: ตรวจชนิดจากไบต์จริง ขนาด และจำนวนต่อหมวด · ลบ GPS/ข้อมูลกล้องก่อนเก็บ (รูปขึ้นหน้าสาธารณะ)
 * batch = รหัสชุดจากเบราว์เซอร์ — ส่งชุดเดิมซ้ำ (เน็ตหลุด/คิวรอส่ง) ไม่บันทึกรูปซ้ำ (คีย์ {batch}-{i})
 */
export async function uploadGalleryPhotos(
  db: Db,
  bucket: R2Bucket,
  user: SessionUser,
  category: GalleryCategory,
  files: File[],
  opts: { batch?: string; thumbs?: File[]; mediums?: File[]; caption?: string } = {},
): Promise<{ added: number; skipped: Skipped[] }> {
  const [stat] = await db
    .select({ n: sql<number>`count(*)`, top: sql<number>`coalesce(max(${galleryPhotos.sortOrder}), 0)` })
    .from(galleryPhotos)
    .where(eq(galleryPhotos.category, category));
  return ingestImages(bucket, files, {
    slots: GALLERY_MAX_PER_CATEGORY - (stat?.n ?? 0),
    fullReason: `หมวดนี้เต็มแล้ว (สูงสุด ${GALLERY_MAX_PER_CATEGORY} รูป — ลบรูปเก่าก่อน)`,
    batch: batchIdOf(opts.batch),
    thumbs: opts.thumbs ?? [],
    mediums: opts.mediums ?? [],
    firstOrder: (stat?.top ?? 0) + 1, // รูปใหม่ขึ้นบนสุด
    step: 1,
    keyFor: (id, ext) => galleryKey(category, id, ext),
    exists: async (key) => (await db.select({ id: galleryPhotos.id }).from(galleryPhotos).where(eq(galleryPhotos.r2Key, key)).limit(1)).length > 0,
    save: (key, order) =>
      db
        .batch([
          db.insert(galleryPhotos).values({ category, r2Key: key, caption: opts.caption ?? null, sortOrder: order, createdBy: user.id }),
          audit(db, user, 'gallery.add', null, { category, key }),
        ])
        .then(() => undefined),
  });
}

/**
 * บันทึกวิดีโอเข้าหมวดแกลเลอรี (ไฟล์ใน R2 อัปโหลดผ่าน receiveVideo แล้ว)
 */
export async function attachGalleryVideo(
  db: Db,
  bucket: R2Bucket,
  user: SessionUser,
  category: GalleryCategory,
  key: string,
  caption?: string,
): Promise<{ ok: boolean; error?: string }> {
  const [stat] = await db
    .select({ n: sql<number>`count(*)`, top: sql<number>`coalesce(max(${galleryPhotos.sortOrder}), 0)` })
    .from(galleryPhotos)
    .where(eq(galleryPhotos.category, category));
  if ((stat?.n ?? 0) >= GALLERY_MAX_PER_CATEGORY) {
    await deleteVideoFiles(bucket, [key]);
    return { ok: false, error: `หมวดนี้เต็มแล้ว (สูงสุด ${GALLERY_MAX_PER_CATEGORY} รายการ — ลบรูป/วิดีโอเก่าก่อน)` };
  }
  const order = (stat?.top ?? 0) + 1;
  // วิดีโอแกลเลอรีเพิ่มต่อท้ายได้ ไม่มีไฟล์เดิมให้ลบ — ล้มเหลวเมื่อไหร่ก็ลบไฟล์ใหม่ (commitVideoSlot)
  await commitVideoSlot(bucket, {
    old: [],
    newKey: key,
    write: () =>
      db.batch([
        db.insert(galleryPhotos).values({
          category,
          mediaType: 'video',
          r2Key: key,
          posterKey: posterKeyOf(key),
          caption: caption ?? null,
          sortOrder: order,
          createdBy: user.id,
        }),
        audit(db, user, 'gallery.video.add', null, { category, key, caption }),
      ]),
  });
  return { ok: true };
}

export type MoveDir = PhotoDir;

type OrderRow = { id: number; sortOrder: number };

/** รูปทั้งหมวดตามลำดับที่แสดง (บนสุดก่อน) */
const categoryRows = (db: Db, category: GalleryCategory): Promise<OrderRow[]> =>
  db
    .select({ id: galleryPhotos.id, sortOrder: galleryPhotos.sortOrder })
    .from(galleryPhotos)
    .where(eq(galleryPhotos.category, category))
    .orderBy(desc(galleryPhotos.sortOrder), desc(galleryPhotos.id));

/**
 * เรียงเลขใหม่ทั้งหมวดตามลำดับ order (บนสุด = เลขมากสุด) ในรอบเดียว — เขียนเฉพาะรูปที่เลขเปลี่ยน
 * เรียงทั้งหมวดทุกครั้ง จึงไม่มีเลขซ้ำ/หาย แม้สองเครื่องจัดลำดับพร้อมกัน (คนหลังชนะ แต่ลำดับยังสมบูรณ์)
 */
async function applyOrder(db: Db, user: SessionUser, category: GalleryCategory, rows: OrderRow[], order: number[], action: string, diff: unknown) {
  const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;
  const byId = new Map(rows.map((r) => [r.id, r.sortOrder]));
  const target = order.map((photoId, i) => ({ photoId, n: order.length - i }));
  if (target.every((x) => byId.get(x.photoId) === x.n)) return; // ลำดับเดิมอยู่แล้ว (ไม่เขียน/ไม่ลง audit)
  // เขียนเลขของ "ทุกรูป" ในหมวดเสมอ (ไม่ข้ามรูปที่เลขตรงกับที่อ่านไว้): อีกเครื่องอาจเปลี่ยนเลขไปแล้วระหว่างนี้
  // ชุดคำสั่งทำงานเป็นหนึ่งเดียว ผลสุดท้ายจึงเป็นลำดับเต็มของเครื่องที่ทำทีหลัง ไม่มีเลขซ้ำ
  const stmts = [
    ...target.map((x) => db.update(galleryPhotos).set({ sortOrder: x.n, updatedAt: now }).where(eq(galleryPhotos.id, x.photoId))),
    audit(db, user, action, null, { category, ...(diff as object) }),
  ];
  await db.batch(stmts as unknown as [(typeof stmts)[0], ...(typeof stmts)[number][]]);
}

/**
 * ลากวางเรียงรูปทั้งหมวด: ids = ลำดับใหม่ที่หน้าเว็บส่งมา (บนสุดก่อน)
 * รูปที่ไม่อยู่ในรายการ (อัปโหลดเข้ามาระหว่างที่จัดลำดับอยู่) ขึ้นไว้บนสุด · id ของหมวดอื่น/ที่ถูกลบแล้วถูกข้าม
 */
export async function reorderGalleryPhotos(db: Db, user: SessionUser, category: GalleryCategory, ids: number[]): Promise<{ ok: boolean; error?: string }> {
  const rows = await categoryRows(db, category);
  const next = reorderedIds(
    rows.map((r) => r.id),
    ids,
    true,
  );
  if (!next) return { ok: false, error: 'ไม่พบรูปในรายการ — โหลดหน้าใหม่แล้วลองอีกครั้ง' };
  await applyOrder(db, user, category, rows, next.order, 'gallery.reorder', { count: next.picked });
  return { ok: true };
}

/** เลื่อนทีละตำแหน่ง/ไปบนสุด — ใช้เมื่อไม่มี JavaScript (ปุ่มใน noscript) */
export async function moveGalleryPhoto(db: Db, user: SessionUser, id: number, dir: MoveDir): Promise<{ ok: boolean; error?: string }> {
  const row = await db.query.galleryPhotos.findFirst({ where: eq(galleryPhotos.id, id), columns: { id: true, category: true } });
  if (!row) return { ok: false, error: 'ไม่พบรูปนี้ (อาจถูกลบไปแล้ว)' };
  const rows = await categoryRows(db, row.category);
  const from = rows.findIndex((r) => r.id === id);
  if (from < 0) return { ok: false, error: 'ไม่พบรูปนี้ (อาจถูกลบไปแล้ว)' }; // ถูกลบระหว่างอ่านสองครั้ง
  const m = movedOrder(
    rows.map((r) => r.id),
    from,
    dir,
  );
  if (!m) return { ok: true }; // อยู่ปลายทางแล้ว (กดซ้ำ/อีกเครื่องเลื่อนไปก่อน)
  await applyOrder(db, user, row.category, rows, m.order, 'gallery.move', { id, dir, from: from + 1, to: m.to + 1 });
  return { ok: true };
}

export async function updateGalleryCaption(db: Db, user: SessionUser, id: number, caption: string | undefined): Promise<{ ok: boolean; error?: string }> {
  const row = await db.query.galleryPhotos.findFirst({ where: eq(galleryPhotos.id, id), columns: { id: true } });
  if (!row) return { ok: false, error: 'ไม่พบรูปนี้' };
  await db.batch([
    db
      .update(galleryPhotos)
      .set({ caption: caption ?? null, updatedAt: sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))` })
      .where(eq(galleryPhotos.id, row.id)),
    audit(db, user, 'gallery.caption', row.id, { caption: caption ?? null }),
  ]);
  return { ok: true };
}

/** ลบรูป (ทั้งรูปเต็มและรูปย่อ) — รูปที่สำรองไว้แล้วยังอยู่ใน metafarm-backups */
export async function deleteGalleryPhoto(db: Db, bucket: R2Bucket, user: SessionUser, id: number): Promise<{ ok: boolean; error?: string }> {
  const row = await db.query.galleryPhotos.findFirst({ where: eq(galleryPhotos.id, id) });
  if (!row) return { ok: true }; // ลบไปแล้ว (กดซ้ำ)
  await db.batch([
    db.delete(galleryPhotos).where(and(eq(galleryPhotos.id, row.id))),
    audit(db, user, 'gallery.delete', row.id, {
      category: row.category,
      key: row.r2Key,
      caption: row.caption,
      mediaType: row.mediaType,
      label: galleryCategory[row.category].label,
    }),
  ]);
  await deleteKeyFiles(bucket, row.r2Key);
  return { ok: true };
}
