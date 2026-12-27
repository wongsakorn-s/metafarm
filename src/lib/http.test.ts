import { describe, expect, it } from 'vitest';
import { etagMatches, jsonResult } from './http.ts';

describe('etagMatches', () => {
  const etag = '"abc123"';
  it.each([['"abc123"'], ['abc123'], ['W/"abc123"'], ['"x", "abc123"'], ['*'], ['  "abc123"  ']])('ตรงกัน: %s', (h) => expect(etagMatches(h, etag)).toBe(true));
  it.each([[null], [undefined], [''], ['"zzz"'], ['abc1234'], ['"abc12"']])('ไม่ตรง: %s', (h) => expect(etagMatches(h as string, etag)).toBe(false));
});

describe('jsonResult', () => {
  it.each([
    { ok: true, status: 200, message: 'เพิ่มแล้ว 1 รูป' },
    { ok: false, status: 422, message: 'ช่องรูปเต็ม' },
  ])('ส่งผลอัปโหลดเป็น JSON ภาษาไทยพร้อมสถานะ $status', async ({ ok, status, message }) => {
    const body = { ok, message, added: ok ? 1 : 0 };
    const res = jsonResult(body);
    expect(res.status).toBe(status);
    expect(res.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(await res.json()).toEqual(body);
  });
});
