import { describe, expect, it } from 'vitest';
import { describeUploadError, newBatchId } from './upload.ts';
import { batchIdOf } from '../lib/media.ts';

describe('describeUploadError', () => {
  it.each(['AbortError', 'TimeoutError'])('หมดเวลา (%s) แจ้งว่าส่งซ้ำได้', (name) => {
    const message = describeUploadError(new DOMException('aborted', name));
    expect(message).toContain('นานเกินไป');
    expect(message).toContain('ไม่บันทึกรูปซ้ำ');
  });
  it('เครือข่ายล้มเหลวทุกเบราว์เซอร์ (Chrome/Safari/Firefox) ได้ข้อความเดียวกัน', () => {
    const net = describeUploadError(new TypeError('Failed to fetch'));
    expect(net).toContain('สัญญาณอินเทอร์เน็ต');
    expect(describeUploadError(new TypeError('Load failed'))).toBe(net);
    expect(describeUploadError(new Error('NetworkError when attempting to fetch resource.'))).toBe(net);
  });
  it('ไม่ทราบสาเหตุ → ข้อความกลาง ๆ ไม่ใช่ข้อความดิบของเครื่อง', () => {
    expect(describeUploadError(new Error('boom'))).toBe('ส่งรูปไม่สำเร็จ ไม่ทราบสาเหตุ — ลองใหม่อีกครั้ง');
    expect(describeUploadError('x')).toContain('ไม่ทราบสาเหตุ');
  });
});

it('การอัปโหลดคนละชุดได้รหัสต่างกันที่เซิร์ฟเวอร์ยอมรับ', () => {
  const id = newBatchId();
  expect(batchIdOf(id)).toBe(id);
  expect(newBatchId()).not.toBe(id);
});
