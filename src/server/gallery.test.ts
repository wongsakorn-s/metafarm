// Gallery บน D1 + R2 ชั่วคราว: อัปโหลดลบ GPS · ส่งซ้ำไม่บันทึกซ้ำ · ลบแล้วรูปหายจากเว็บและ R2 · หน้าสาธารณะเห็นเฉพาะคอลัมน์ที่อนุญาต
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GALLERY_MAX_PER_CATEGORY } from '../lib/gallery.ts';
import {
  attachGalleryVideo,
  deleteGalleryPhoto,
  listGalleryAdmin,
  moveGalleryPhoto,
  reorderGalleryPhotos,
  updateGalleryCaption,
  uploadGalleryPhotos,
} from './gallery.ts';
import { getGallery, isPublicMediaKey, isPublicVideoKey } from './public.ts';
import { testDb } from './test-d1.ts';

let t: Awaited<ReturnType<typeof testDb>>;
beforeAll(async () => {
  t = await testDb();
}, 60_000);
afterAll(() => t?.close());

const txt = (s: string) => [...s].map((c) => c.charCodeAt(0));
const seg = (marker: number, payload: number[]) => [0xff, marker, ((payload.length + 2) >> 8) & 0xff, (payload.length + 2) & 0xff, ...payload];
const exif = [
  ...txt('Exif\0\0II'),
  42,
  0,
  8,
  0,
  0,
  0,
  2,
  0,
  0x12,
  0x01,
  3,
  0,
  1,
  0,
  0,
  0,
  6,
  0,
  0,
  0,
  0x25,
  0x88,
  4,
  0,
  1,
  0,
  0,
  0,
  38,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  ...txt('GPS 12.95N 101.14E'),
];
const jpeg = new Uint8Array([
  0xff,
  0xd8,
  ...seg(0xe1, exif),
  ...seg(0xdb, [0, ...Array<number>(64).fill(3)]),
  0xff,
  0xda,
  0,
  8,
  1,
  1,
  0,
  0,
  0x3f,
  0,
  0x55,
  0xff,
  0xd9,
]);
const photo = (name = 'delivery.jpg') => new File([jpeg], name, { type: 'image/jpeg' });

describe('อัปโหลด', () => {
  it('ลบพิกัด GPS ทั้งรูปเต็มและรูปย่อ · คำบรรยายติดทุกรูป · เปิดบนเว็บได้', async () => {
    const r = await uploadGalleryPhotos(t.db, t.media, t.owner, 'hive_delivery', [photo(), photo()], {
      thumbs: [photo('t.jpg')],
      mediums: [photo('m.jpg'), photo('m2.jpg')],
      caption: 'ส่งมอบรังที่ชลบุรี',
    });
    expect(r).toMatchObject({ added: 2, skipped: [] });
    const rows = (await listGalleryAdmin(t.db)).filter((x) => x.category === 'hive_delivery');
    expect(rows.map((x) => x.caption)).toEqual(['ส่งมอบรังที่ชลบุรี', 'ส่งมอบรังที่ชลบุรี']);
    const key = rows[0]!.r2Key;
    expect(key).toMatch(/^gallery\/hive_delivery\/[0-9a-f-]{36}\.jpg$/);
    for (const k of [rows[1]!.r2Key, `thumb/${rows[1]!.r2Key}`, `med/${rows[1]!.r2Key}`]) {
      const stored = new Uint8Array(await (await t.media.get(k))!.arrayBuffer());
      expect(Buffer.from(stored).includes('GPS', 0, 'latin1'), k).toBe(false);
    }
    expect(await isPublicMediaKey(t.db, key)).toBe(true);
    expect(await isPublicMediaKey(t.db, `thumb/${key}`)).toBe(false); // รูปย่อขอผ่าน ?w=thumb ของคีย์ที่เปิดเท่านั้น
    expect(await isPublicMediaKey(t.db, `med/${key}`)).toBe(false); // รูปกลางขอผ่าน ?w=med เช่นกัน
  });

  it('ส่งชุดเดิมซ้ำพร้อมกัน (คิวรอส่ง) → บันทึกครั้งเดียว', async () => {
    const batch = crypto.randomUUID();
    const rs = await Promise.all([1, 2].map(() => uploadGalleryPhotos(t.db, t.media, t.owner, 'woodshop', [photo()], { batch })));
    expect(rs.every((r) => r.added === 1)).toBe(true);
    expect((await listGalleryAdmin(t.db)).filter((x) => x.category === 'woodshop')).toHaveLength(1);
  });

  it('ไฟล์ที่ไม่ใช่รูปถูกข้าม · หมวดเต็มแล้วไม่รับเพิ่ม', async () => {
    const r = await uploadGalleryPhotos(t.db, t.media, t.owner, 'farm', [new File(['<svg/>'], 'x.svg')]);
    expect(r).toMatchObject({ added: 0, skipped: [{ name: 'x.svg' }] });
    const values = Array.from({ length: GALLERY_MAX_PER_CATEGORY }, (_, i) => `('farm', 'gallery/farm/fill-${i}.jpg', ${i})`).join(', ');
    await t.d1.prepare(`INSERT INTO gallery_photos (category, r2_key, sort_order) VALUES ${values}`).run();
    const full = await uploadGalleryPhotos(t.db, t.media, t.owner, 'farm', [photo()]);
    expect(full.added).toBe(0);
    expect(full.skipped[0]!.reason).toMatch(/เต็ม/);
  });
});

describe('หน้าสาธารณะ + แก้/ลบ', () => {
  it('getGallery ให้แค่หมวด คีย์ และคำบรรยาย · ใหม่ก่อน', async () => {
    const all = await getGallery(t.db);
    expect(Object.keys(all[0]!).sort()).toEqual(['caption', 'category', 'key', 'mediaType', 'posterKey']);
    const farm = all.filter((p) => p.category === 'farm');
    expect(farm[0]!.key).toBe(`gallery/farm/fill-${GALLERY_MAX_PER_CATEGORY - 1}.jpg`);
  });

  it('อัปโหลดวิดีโอแกลเลอรี · แสดงบนเว็บ · ลบแล้ววิดีโอและภาพปกหายจาก R2', async () => {
    const videoKey = 'videos/gallery/11111111-1111-1111-1111-111111111111.mp4';
    const posterKey = 'videos/gallery/11111111-1111-1111-1111-111111111111.jpg';
    await t.media.put(videoKey, new Uint8Array([1, 2, 3]));
    await t.media.put(posterKey, new Uint8Array([4, 5, 6]));

    const res = await attachGalleryVideo(t.db, t.media, t.owner, 'honey_delivery', videoKey, 'คลิปฟาร์ม');
    expect(res.ok).toBe(true);

    const items = await getGallery(t.db);
    const v = items.find((x) => x.key === videoKey);
    expect(v).toBeDefined();
    expect(v?.mediaType).toBe('video');
    expect(v?.caption).toBe('คลิปฟาร์ม');

    expect(await isPublicVideoKey(t.db, videoKey)).toBe(true);
    expect(await isPublicVideoKey(t.db, posterKey)).toBe(true);

    const row = (await listGalleryAdmin(t.db)).find((x) => x.r2Key === videoKey)!;
    await deleteGalleryPhoto(t.db, t.media, t.owner, row.id);

    expect(await isPublicVideoKey(t.db, videoKey)).toBe(false);
    expect(await t.media.get(videoKey)).toBeNull();
    expect(await t.media.get(posterKey)).toBeNull();
  });
  it('แก้คำบรรยาย · ลบแล้วหายจากเว็บและ R2 (รวมรูปย่อ) · กดลบซ้ำไม่ error', async () => {
    const row = (await listGalleryAdmin(t.db)).find((x) => x.category === 'hive_delivery')!;
    await updateGalleryCaption(t.db, t.owner, row.id, 'ส่งมอบรังที่ระยอง');
    expect((await getGallery(t.db)).find((p) => p.key === row.r2Key)!.caption).toBe('ส่งมอบรังที่ระยอง');
    expect((await deleteGalleryPhoto(t.db, t.media, t.owner, row.id)).ok).toBe(true);
    expect(await isPublicMediaKey(t.db, row.r2Key)).toBe(false);
    expect(await t.media.get(row.r2Key)).toBeNull();
    expect(await t.media.get(`thumb/${row.r2Key}`)).toBeNull();
    expect(await t.media.get(`med/${row.r2Key}`)).toBeNull();
    expect((await deleteGalleryPhoto(t.db, t.media, t.owner, row.id)).ok).toBe(true);
  });
});

describe('เรียงลำดับรูป', () => {
  const order = async (cat: string) => (await listGalleryAdmin(t.db)).filter((x) => x.category === cat && x.caption).map((x) => x.caption);
  const idOf = async (cat: string, cap: string) => (await listGalleryAdmin(t.db)).find((x) => x.category === cat && x.caption === cap)!.id;
  const addAll = async (cat: 'woodshop', caps: string[]) => {
    for (const c of caps) await uploadGalleryPhotos(t.db, t.media, t.owner, cat, [photo()], { caption: c });
  };

  it('รูปใหม่ขึ้นบนสุด · เลื่อนขึ้น/ลง/ไปบนสุดได้ · หน้าสาธารณะเรียงตามเดียวกัน', async () => {
    await addAll('woodshop', ['A', 'B', 'C', 'D']);
    expect(await order('woodshop')).toEqual(['D', 'C', 'B', 'A']);
    expect((await moveGalleryPhoto(t.db, t.owner, await idOf('woodshop', 'B'), 'up')).ok).toBe(true);
    expect(await order('woodshop')).toEqual(['D', 'B', 'C', 'A']);
    await moveGalleryPhoto(t.db, t.owner, await idOf('woodshop', 'D'), 'down');
    expect(await order('woodshop')).toEqual(['B', 'D', 'C', 'A']);
    await moveGalleryPhoto(t.db, t.owner, await idOf('woodshop', 'A'), 'top');
    expect(await order('woodshop')).toEqual(['A', 'B', 'D', 'C']);
    expect((await getGallery(t.db)).filter((x) => x.category === 'woodshop' && x.caption).map((x) => x.caption)).toEqual(['A', 'B', 'D', 'C']);
    // อัปโหลดใหม่หลังจัดลำดับ ก็ยังขึ้นบนสุด
    await addAll('woodshop', ['E']);
    expect((await order('woodshop'))[0]).toBe('E');
  });

  it('ปลายทางแล้วกดซ้ำ = ไม่เปลี่ยน ไม่ error · ไม่ข้ามหมวด · ไม่มีรูป = error', async () => {
    const top = (await listGalleryAdmin(t.db)).filter((x) => x.category === 'woodshop')[0]!;
    const before = await order('woodshop');
    expect((await moveGalleryPhoto(t.db, t.owner, top.id, 'up')).ok).toBe(true);
    expect((await moveGalleryPhoto(t.db, t.owner, top.id, 'top')).ok).toBe(true);
    expect(await order('woodshop')).toEqual(before);
    expect(await moveGalleryPhoto(t.db, t.owner, 999999, 'up')).toMatchObject({ ok: false });
  });

  it('เลื่อนพร้อมกัน 2 เครื่อง → ได้ลำดับที่สมบูรณ์เสมอ (ไม่มีเลขซ้ำ/หาย)', async () => {
    const rows = (await listGalleryAdmin(t.db)).filter((x) => x.category === 'woodshop');
    await Promise.all([moveGalleryPhoto(t.db, t.owner, rows[3]!.id, 'top'), moveGalleryPhoto(t.db, t.owner, rows[4]!.id, 'top')]);
    const after = (await listGalleryAdmin(t.db)).filter((x) => x.category === 'woodshop');
    expect(new Set(after.map((x) => x.id)).size).toBe(rows.length);
    expect(after.length).toBe(rows.length);
  });
});

describe('ลากวางเรียงทั้งหมวด (reorderGalleryPhotos)', () => {
  const cat = 'honey_delivery' as const;
  const capOrder = async () => (await listGalleryAdmin(t.db)).filter((x) => x.category === cat).map((x) => x.caption);
  const idOf = async (cap: string) => (await listGalleryAdmin(t.db)).find((x) => x.category === cat && x.caption === cap)!.id;
  const add = async (c: string) => {
    await uploadGalleryPhotos(t.db, t.media, t.owner, cat, [photo()], { caption: c });
  };

  it('ลำดับใหม่ที่ส่งมาถูกใช้ทั้งหมวด · หน้าสาธารณะเรียงตามเดียวกัน', async () => {
    for (const c of ['P', 'Q', 'R', 'S']) await add(c); // บนสุด: S R Q P
    expect(await capOrder()).toEqual(['S', 'R', 'Q', 'P']);
    const ids = [await idOf('P'), await idOf('R'), await idOf('S'), await idOf('Q')];
    expect((await reorderGalleryPhotos(t.db, t.owner, cat, ids)).ok).toBe(true);
    expect(await capOrder()).toEqual(['P', 'R', 'S', 'Q']);
    expect((await getGallery(t.db)).filter((x) => x.category === cat).map((x) => x.caption)).toEqual(['P', 'R', 'S', 'Q']);
  });

  it('รูปที่ไม่อยู่ในรายการ (อัปโหลดเข้ามาระหว่างจัด) ขึ้นบนสุด · id หมวดอื่น/ที่ไม่มีอยู่ถูกข้าม', async () => {
    const ids = (await listGalleryAdmin(t.db))
      .filter((x) => x.category === cat)
      .map((x) => x.id)
      .reverse(); // ลำดับกลับด้าน: Q S R P
    const foreign = (await listGalleryAdmin(t.db)).find((x) => x.category !== cat)!.id;
    await add('NEW'); // เข้ามาหลังจากหน้าเว็บโหลดรายการไปแล้ว
    expect((await reorderGalleryPhotos(t.db, t.owner, cat, [foreign, 999999, ...ids])).ok).toBe(true);
    expect(await capOrder()).toEqual(['NEW', 'Q', 'S', 'R', 'P']);
    // หมวดอื่นไม่ถูกแตะ
    expect((await listGalleryAdmin(t.db)).find((x) => x.id === foreign)!.category).not.toBe(cat);
  });

  it('รายการว่าง/ไม่มีรูปในหมวดเลย = error · ส่งซ้ำลำดับเดิม = สำเร็จโดยไม่เขียนอะไร', async () => {
    expect(await reorderGalleryPhotos(t.db, t.owner, cat, [])).toMatchObject({ ok: false });
    expect(await reorderGalleryPhotos(t.db, t.owner, cat, [999999])).toMatchObject({ ok: false });
    const same = (await listGalleryAdmin(t.db)).filter((x) => x.category === cat).map((x) => x.id);
    const audits = async () => (await t.d1.prepare(`SELECT count(*) n FROM audit_logs WHERE action = 'gallery.reorder'`).first<{ n: number }>())!.n;
    const before = await audits();
    expect((await reorderGalleryPhotos(t.db, t.owner, cat, same)).ok).toBe(true);
    expect(await audits()).toBe(before);
  });

  it('จัดลำดับพร้อมกัน 2 เครื่อง → ได้ลำดับสมบูรณ์ ไม่มีเลขซ้ำ', async () => {
    const ids = (await listGalleryAdmin(t.db)).filter((x) => x.category === cat).map((x) => x.id);
    await Promise.all([
      reorderGalleryPhotos(t.db, t.owner, cat, [...ids].reverse()),
      reorderGalleryPhotos(
        t.db,
        t.owner,
        cat,
        [...ids].sort(() => 0.5 - Math.random()),
      ),
    ]);
    const rows = (await listGalleryAdmin(t.db)).filter((x) => x.category === cat);
    expect(new Set(rows.map((x) => x.sortOrder)).size).toBe(rows.length);
    expect(rows.map((x) => x.sortOrder).sort((a, b) => b - a)).toEqual(rows.map((_, i) => rows.length - i));
  });
});
