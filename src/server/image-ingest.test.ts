import { describe, expect, it } from 'vitest';
import { filesOfKey, formPhotoParts, ingestImages, type IngestPlan } from './media.ts';

// JPEG ขั้นต่ำที่ detectImageType รับ (เหมือนชุดทดสอบอื่น)
const txt = (s: string) => [...s].map((c) => c.charCodeAt(0));
const seg = (marker: number, payload: number[]) => [0xff, marker, ((payload.length + 2) >> 8) & 0xff, (payload.length + 2) & 0xff, ...payload];
const jpeg = new Uint8Array([
  0xff,
  0xd8,
  ...seg(0xe1, [...txt('Exif\0\0II'), 1, 2, 3]),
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
const photo = (n = 'a.jpg') => new File([jpeg], n, { type: 'image/jpeg' });

/** ที่เก็บ R2 ปลอม: เก็บ put/delete ไว้ใน Map */
function fakeBucket() {
  const objects = new Map<string, number>();
  const bucket = {
    async put(key: string) {
      objects.set(key, 1);
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) objects.delete(k);
    },
  };
  return { bucket: bucket as unknown as R2Bucket, objects };
}

function plan(over: Partial<IngestPlan> = {}): IngestPlan {
  return {
    slots: 10,
    fullReason: 'เต็ม',
    batch: null,
    thumbs: [],
    mediums: [],
    firstOrder: 0,
    step: 1,
    keyFor: (id, ext) => `t/${id}.${ext}`,
    exists: async () => false,
    save: async () => {},
    ...over,
  };
}

describe('ingestImages', () => {
  it('ลำดับเพิ่มตาม step (+1 ต่อท้าย / -1 ไปล่างสุด)', async () => {
    const { bucket } = fakeBucket();
    const orders: number[] = [];
    await ingestImages(
      bucket,
      [photo(), photo()],
      plan({
        firstOrder: 5,
        step: -1,
        save: async (_k, o) => {
          orders.push(o);
        },
      }),
    );
    expect(orders).toEqual([5, 4]);
  });

  it('ช่องเต็ม → ข้ามพร้อมข้อความ ไม่เก็บไฟล์ใน R2', async () => {
    const { bucket, objects } = fakeBucket();
    const r = await ingestImages(bucket, [photo('x.jpg')], plan({ slots: 0, fullReason: 'เต็มแล้ว' }));
    expect(r).toEqual({ added: 0, skipped: [{ name: 'x.jpg', reason: 'เต็มแล้ว' }] });
    expect(objects.size).toBe(0);
  });

  it('บันทึกแถวไม่สำเร็จ → ลบไฟล์ทั้งหมดใน R2 แล้วโยนข้อผิดพลาดต่อ', async () => {
    const { bucket, objects } = fakeBucket();
    await expect(
      ingestImages(
        bucket,
        [photo()],
        plan({
          save: async () => {
            throw new Error('D1 down');
          },
        }),
      ),
    ).rejects.toThrow('D1 down');
    expect(objects.size).toBe(0);
  });

  it('บันทึกไม่สำเร็จแต่คำขอชุดเดิมบันทึกคีย์นี้ไปแล้ว → นับว่าสำเร็จ และไม่ลบไฟล์', async () => {
    const { bucket, objects } = fakeBucket();
    let saved = false;
    const r = await ingestImages(
      bucket,
      [photo()],
      plan({
        batch: '0b1a2c3d-0000-4000-8000-000000000001',
        keyFor: (id, ext) => `t/${id}.${ext}`,
        exists: async () => saved, // หลังล้มเหลว คำขอซ้ำพบว่าแถวมีอยู่แล้ว
        save: async () => {
          saved = true;
          throw new Error('unique violation');
        },
      }),
    );
    expect(r.added).toBe(1);
    expect(objects.size).toBe(1); // ไฟล์ยังอยู่ — เป็นของแถวที่บันทึกไว้
  });

  it('ส่งชุดเดิมซ้ำและพบคีย์แล้ว → นับว่าสำเร็จโดยไม่บันทึกซ้ำ', async () => {
    const { bucket } = fakeBucket();
    let calls = 0;
    const r = await ingestImages(
      bucket,
      [photo()],
      plan({
        batch: '0b1a2c3d-0000-4000-8000-000000000002',
        exists: async () => true,
        save: async () => {
          calls++;
        },
      }),
    );
    expect(r.added).toBe(1);
    expect(calls).toBe(0);
  });

  it('ไฟล์ว่างและไม่ใช่รูปถูกข้ามพร้อมเหตุผล', async () => {
    const { bucket } = fakeBucket();
    const empty = new File([], 'empty.jpg');
    const text = new File(['hello'], 'note.txt');
    const r = await ingestImages(bucket, [empty, text], plan());
    expect(r.skipped.map((s) => s.reason)).toEqual(['ไฟล์ว่าง', 'ไม่ใช่รูป JPEG/PNG/WebP']);
    expect(r.added).toBe(0);
  });
});

describe('filesOfKey', () => {
  it('รูปมีรูปย่อ/รูปกลาง ไม่มีภาพปกเพิ่ม', () => {
    expect(filesOfKey('hives/A1/a.jpg')).toEqual(['hives/A1/a.jpg', 'thumb/hives/A1/a.jpg', 'med/hives/A1/a.jpg']);
  });
  it('วิดีโอ (.mp4) มีภาพปก .jpg ด้วย', () => {
    expect(filesOfKey('hives/A1/v.mp4')).toContain('hives/A1/v.jpg');
  });
});

describe('formPhotoParts', () => {
  it('แยกไฟล์ว่างออก และเติมรูปย่อ/รูปกลางที่ไม่ได้ส่งด้วยไฟล์เปล่า', () => {
    const fd = new FormData();
    fd.append('file', photo('a.jpg'));
    fd.append('file', new File([], 'empty.jpg'));
    fd.append('thumb', photo('t.jpg'));
    fd.append('batch', 'abc');
    const p = formPhotoParts(fd);
    expect(p.files.map((f) => f.name)).toEqual(['a.jpg']);
    expect(p.thumbs).toHaveLength(1);
    expect(p.mediums).toHaveLength(0);
    expect(p.batch).toBe('abc');
  });
  it('ไม่มีชุดรหัส → สตริงว่าง', () => {
    expect(formPhotoParts(new FormData()).batch).toBe('');
  });
});
