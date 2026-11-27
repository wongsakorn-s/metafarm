import { describe, expect, it } from 'vitest';
import { orderPayload, placeNear, restoreOrder, sameOrder, stepOrder } from './gallery-sort-core.ts';

const A = ['a', 'b', 'c', 'd'];

describe('placeNear (ลากรูปไปชิดรูปอื่น)', () => {
  it('target อยู่หลัง → แทรกหลัง target', () => {
    expect(placeNear(A, 'a', 'c')).toEqual(['b', 'c', 'a', 'd']);
  });
  it('target อยู่ก่อน → แทรกก่อน target', () => {
    expect(placeNear(A, 'd', 'b')).toEqual(['a', 'd', 'b', 'c']);
  });
  it('ลากมาปลายทางพอดี', () => {
    expect(placeNear(A, 'a', 'd')).toEqual(['b', 'c', 'd', 'a']);
    expect(placeNear(A, 'd', 'a')).toEqual(['d', 'a', 'b', 'c']);
  });
  it('target = รูปเดิม หรือไม่รู้จัก → ลำดับเดิม', () => {
    expect(placeNear(A, 'b', 'b')).toEqual(A);
    expect(placeNear(A, 'b', 'zzz')).toEqual(A);
    expect(placeNear(A, 'zzz', 'b')).toEqual(A);
  });
  it('ไม่แก้ array เดิม', () => {
    const src = [...A];
    placeNear(src, 'a', 'd');
    expect(src).toEqual(A);
  });
});

describe('stepOrder (คีย์บอร์ดเลื่อนทีละตำแหน่ง)', () => {
  it('ขึ้น/ลงสลับกับเพื่อนบ้าน', () => {
    expect(stepOrder(A, 'c', -1)).toEqual(['a', 'c', 'b', 'd']);
    expect(stepOrder(A, 'b', 1)).toEqual(['a', 'c', 'b', 'd']);
  });
  it('สุดทาง → null (ให้ผู้ใช้รู้ว่าเลื่อนต่อไม่ได้)', () => {
    expect(stepOrder(A, 'a', -1)).toBeNull();
    expect(stepOrder(A, 'd', 1)).toBeNull();
  });
  it('ไม่รู้จัก id → null', () => {
    expect(stepOrder(A, 'zzz', 1)).toBeNull();
  });
});

describe('restoreOrder (คืนลำดับเดิมหลังบันทึกไม่สำเร็จ)', () => {
  it('คืนลำดับเดิมเมื่อไม่มีอะไรเปลี่ยนจากตอนเริ่มลาก', () => {
    expect(restoreOrder(['c', 'a', 'd', 'b'], A)).toEqual(A);
  });
  it('รูปที่เพิ่งอัปโหลดระหว่างนั้นขึ้นไปข้างหน้า และรูปที่ถูกลบไปแล้วหายไป', () => {
    expect(restoreOrder(['x', 'b', 'a', 'd'], A)).toEqual(['x', 'a', 'b', 'd']);
  });
  it('ทำซ้ำได้ (ไม่มี id ซ้ำ)', () => {
    const once = restoreOrder(['d', 'c', 'b', 'a', 'x'], A);
    expect(restoreOrder(once, A)).toEqual(once);
    expect(new Set(once).size).toBe(once.length);
  });
});

describe('sameOrder / orderPayload', () => {
  it('เทียบลำดับทุกตำแหน่ง', () => {
    expect(sameOrder(A, [...A])).toBe(true);
    expect(sameOrder(A, ['b', 'a', 'c', 'd'])).toBe(false);
    expect(sameOrder(A, ['a', 'b', 'c'])).toBe(false);
  });
  it('ส่งเป็น id คั่นด้วยคอมมา', () => {
    expect(orderPayload(['3', '1', '2'])).toBe('3,1,2');
  });
});
