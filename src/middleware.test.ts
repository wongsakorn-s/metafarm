import { createContext } from 'astro/middleware';
import { describe, expect, it, vi } from 'vitest';
import { onRequest } from './middleware.ts';

vi.mock('astro:middleware', () => import('astro/middleware'));
vi.mock('./server/db.ts', () => ({ getDb: () => ({}) }));

async function visit(path: string) {
  const request = new Request(new URL(path, 'https://farm.test'));
  const ctx = createContext({ request, defaultLocale: 'th' });
  return onRequest(ctx, async () => new Response('ok'));
}

describe('ผู้ใช้ที่ยังไม่เข้าสู่ระบบ', () => {
  it.each(['/admin', '/admin/hives?q=A1'])('เปิด %s ต้องล็อกอินและจำปลายทาง', async (path) => {
    const res = await visit(path);
    expect(res?.status).toBe(302);
    expect(res?.headers.get('location')).toBe(`/admin/login?next=${encodeURIComponent(path)}`);
  });

  it('หน้าเข้าสู่ระบบเปิดได้และไม่ถูกแคช', async () => {
    const res = await visit('/admin/login');
    expect(res?.status).toBe(200);
    expect(res?.headers.get('cache-control')).toBe('private, no-store');
    expect(res?.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('รูปส่วนตัวตอบ 401 โดยไม่ส่งต่อไปหน้าล็อกอิน', async () => {
    const res = await visit('/media/hives/A1/photo.jpg');
    expect(res?.status).toBe(401);
    expect(res?.headers.has('location')).toBe(false);
  });
});
