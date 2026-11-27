import { describe, expect, it } from 'vitest';
import { movedOrder, reorderedIds } from './photo-order.ts';

describe('movedOrder (เลื่อนรูปทีละตำแหน่ง/ขึ้นบนสุด)', () => {
  const ids = [10, 20, 30, 40];

  it('ขึ้น/ลง/ขึ้นบนสุด', () => {
    expect(movedOrder(ids, 2, 'up')).toEqual({ order: [10, 30, 20, 40], to: 1 });
    expect(movedOrder(ids, 1, 'down')).toEqual({ order: [10, 30, 20, 40], to: 2 });
    expect(movedOrder(ids, 3, 'top')).toEqual({ order: [40, 10, 20, 30], to: 0 });
  });

  it('อยู่ปลายทางแล้ว → null (ไม่ต้องเขียน)', () => {
    expect(movedOrder(ids, 0, 'up')).toBeNull();
    expect(movedOrder(ids, 0, 'top')).toBeNull();
    expect(movedOrder(ids, 3, 'down')).toBeNull();
  });

  it('from < 0 (รูปหายไประหว่างอ่านข้อมูล 2 ครั้ง) → null ไม่สลับรูปอื่นขึ้นบนสุด', () => {
    // ก่อนแก้: from = -1 + dir 'down' → to = 0 แล้ว splice(-1,1) ดึงรูปสุดท้ายขึ้นบนสุด
    expect(movedOrder(ids, -1, 'down')).toBeNull();
    expect(movedOrder(ids, -1, 'top')).toBeNull();
    expect(movedOrder(ids, -1, 'up')).toBeNull();
  });

  it('from เกินรายการ → null', () => {
    expect(movedOrder(ids, 4, 'up')).toBeNull();
  });

  it('ไม่แก้ array เดิม', () => {
    const src = [1, 2, 3];
    movedOrder(src, 2, 'top');
    expect(src).toEqual([1, 2, 3]);
  });
});

describe('reorderedIds (ลากวางทั้งชุด)', () => {
  const current = [1, 2, 3, 4];

  it('restFirst = true: รูปที่ไม่อยู่ในรายการขึ้นบนสุด (แกลเลอรี/สินค้า)', () => {
    expect(reorderedIds(current, [3, 1], true)).toEqual({ order: [2, 4, 3, 1], picked: 2 });
  });

  it('restFirst = false: รูปที่ไม่อยู่ในรายการต่อท้าย (รูปรัง)', () => {
    expect(reorderedIds(current, [3, 1], false)).toEqual({ order: [3, 1, 2, 4], picked: 2 });
  });

  it('id ของอื่น/ที่ลบแล้วถูกข้าม, id ซ้ำนับครั้งเดียว', () => {
    expect(reorderedIds(current, [999, 4, 4, 2], false)).toEqual({ order: [4, 2, 1, 3], picked: 2 });
  });

  it('ไม่มี id ตรงเลย → null', () => {
    expect(reorderedIds(current, [], true)).toBeNull();
    expect(reorderedIds(current, [999], true)).toBeNull();
  });
});
