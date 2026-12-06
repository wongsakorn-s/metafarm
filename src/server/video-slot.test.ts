import { describe, expect, it } from 'vitest';
import { commitVideoSlot, deleteVideoFiles, videoFilesOf } from './video.ts';

/** ที่เก็บ R2 ปลอม: เก็บคีย์ไว้ใน Set และลบได้ */
function fakeBucket(initial: string[]) {
  const objects = new Set(initial);
  const bucket = {
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) objects.delete(k);
    },
  };
  return { bucket: bucket as unknown as R2Bucket, objects };
}

describe('videoFilesOf / deleteVideoFiles', () => {
  it('วิดีโอมีภาพปก .jpg คู่กัน', () => {
    expect(videoFilesOf('videos/A1/x.mp4')).toEqual(['videos/A1/x.mp4', 'videos/A1/x.jpg']);
  });
  it('ข้ามค่าว่างและลบคีย์ซ้ำครั้งเดียว', async () => {
    const { bucket, objects } = fakeBucket(['videos/a.mp4', 'videos/a.jpg', 'videos/b.mp4']);
    await deleteVideoFiles(bucket, [null, undefined, 'videos/a.mp4', 'videos/a.mp4']);
    expect([...objects]).toEqual(['videos/b.mp4']);
  });
});

describe('commitVideoSlot (ช่องวิดีโอ)', () => {
  it('สำเร็จ → ลบไฟล์เดิมพร้อมภาพปก และไม่แตะไฟล์ใหม่', async () => {
    const { bucket, objects } = fakeBucket(['videos/old.mp4', 'videos/old.jpg', 'videos/new.mp4']);
    await commitVideoSlot(bucket, { old: ['videos/old.mp4'], newKey: 'videos/new.mp4', write: async () => {} });
    expect([...objects].sort()).toEqual(['videos/new.mp4']);
  });

  it('ไฟล์เดิมเป็นคีย์เดียวกับไฟล์ใหม่ → ไม่ลบ', async () => {
    const { bucket, objects } = fakeBucket(['videos/same.mp4']);
    await commitVideoSlot(bucket, { old: ['videos/same.mp4'], newKey: 'videos/same.mp4', write: async () => {} });
    expect([...objects]).toEqual(['videos/same.mp4']);
  });

  it('เขียนฐานข้อมูลล้ม → ลบไฟล์ใหม่ เก็บไฟล์เดิมไว้ และโยน error ต่อ', async () => {
    const { bucket, objects } = fakeBucket(['videos/old.mp4', 'videos/new.mp4']);
    await expect(
      commitVideoSlot(bucket, {
        old: ['videos/old.mp4'],
        newKey: 'videos/new.mp4',
        write: async () => {
          throw new Error('D1 down');
        },
      }),
    ).rejects.toThrow('D1 down');
    expect([...objects]).toEqual(['videos/old.mp4']);
  });

  it('ไม่มีไฟล์ใหม่ (YouTube/เอาออก) และเขียนล้ม → ไฟล์เดิมยังอยู่', async () => {
    const { bucket, objects } = fakeBucket(['videos/old.mp4']);
    await expect(
      commitVideoSlot(bucket, {
        old: ['videos/old.mp4'],
        newKey: null,
        write: async () => {
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow('boom');
    expect([...objects]).toEqual(['videos/old.mp4']);
  });
});
