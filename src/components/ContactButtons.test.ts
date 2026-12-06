// เทสต์คอมโพเนนต์ด้วย Astro Container: เรนเดอร์เป็น HTML แล้วตรวจโครงสร้าง (รันด้วย vitest.components.config.ts)
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';
import ContactButtons from './ContactButtons.astro';
import FooterLink from './FooterLink.astro';
import MediaGallery from './MediaGallery.astro';
import { actionLabel, secondaryName, shortLabel } from '../lib/contact.ts';
import { DEFAULT_CONTACT } from '../lib/settings.ts';

const doc = (html: string) => parseHTML(`<html><body>${html}</body></html>`).document;
const settings = (contact: Partial<typeof DEFAULT_CONTACT>) => ({ settings: { contact: { ...DEFAULT_CONTACT, ...contact } } }) as never;

describe('ContactButtons', () => {
  const full = {
    lineId: '@metafarm',
    phone: '0812345678',
    messengerUrl: 'https://m.me/metafarm',
    facebookUrl: 'https://www.facebook.com/metafarm',
    primary: 'line' as const,
  };

  it('ปุ่มหลักตามช่องทางหลัก · ปุ่มรองมี aria-label ที่ขึ้นต้นด้วยข้อความที่เห็น (WCAG 2.5.3)', async () => {
    const c = await AstroContainer.create();
    const d = doc(await c.renderToString(ContactButtons, { locals: settings(full) }));
    const primary = d.querySelector('a[data-channel="line"]')!;
    expect(primary.textContent!.trim()).toBe(actionLabel('line'));
    expect(primary.getAttribute('aria-label')).toBeNull();
    for (const ch of ['messenger', 'phone'] as const) {
      const a = d.querySelector(`a[data-channel="${ch}"]`)!;
      expect(a.getAttribute('aria-label')).toBe(secondaryName(ch));
      expect(a.getAttribute('aria-label')!.startsWith(a.textContent!.trim())).toBe(true);
      expect(a.textContent!.trim()).toBe(shortLabel[ch]);
    }
  });

  it('ช่องทางที่ว่างไม่แสดง · show=primary เหลือปุ่มเดียว', async () => {
    const c = await AstroContainer.create();
    const d = doc(await c.renderToString(ContactButtons, { locals: settings({ ...full, phone: '', messengerUrl: '', facebookUrl: '' }) }));
    expect(d.querySelectorAll('a[data-channel]').length).toBe(1);
    const p = doc(await c.renderToString(ContactButtons, { props: { show: 'primary' }, locals: settings(full) }));
    expect(p.querySelectorAll('a[data-channel]').length).toBe(1);
  });

  it('Messenger มี data-copy ข้อความสินค้า · phoneHint แสดงเมื่อมีปุ่มโทร', async () => {
    const c = await AstroContainer.create();
    const html = await c.renderToString(ContactButtons, { props: { message: 'สนใจรัง A25', phoneHint: 'แจ้งรหัสรัง A25' }, locals: settings(full) });
    expect(doc(html).querySelector('a[data-channel="messenger"]')!.getAttribute('data-copy')).toBe('สนใจรัง A25');
    expect(html).toContain('แจ้งรหัสรัง A25');
  });
});

describe('FooterLink', () => {
  it('ลิงก์พร้อมไอคอนตกแต่ง (aria-hidden) และข้อความจาก slot', async () => {
    const c = await AstroContainer.create();
    const html = await c.renderToString(FooterLink, { props: { href: 'tel:0812345678', icon: 'phone' }, slots: { default: 'โทร 081' } });
    const a = doc(html).querySelector('li > a')!;
    expect(a.getAttribute('href')).toBe('tel:0812345678');
    expect(a.textContent!.trim()).toBe('โทร 081');
    expect(a.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('MediaGallery', () => {
  const base = { video: null, videoPoster: '/p.jpg', label: 'A25', kind: 'รัง' as const, caption: 'รัง A25', videoTitle: 'วิดีโอ', sizes: '100vw' };
  const photos = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `hive/${i}.webp`, alt: `รูป ${i + 1}` }));

  it('หลายรูป: ปุ่มขยายแสดง "1/N" และ aria-label ขึ้นต้นด้วยตัวเลขเดียวกัน', async () => {
    const c = await AstroContainer.create();
    const d = doc(await c.renderToString(MediaGallery, { props: { ...base, photos: photos(3) } }));
    const btn = d.querySelector('[data-gallery-expand]')!;
    expect(d.querySelector('[data-gallery-counter]')!.textContent).toBe('1/3');
    expect(btn.getAttribute('aria-label')).toBe('1/3 · ดูขยาย');
    expect(d.querySelectorAll('[data-gallery-thumb]').length).toBe(3);
    expect(d.querySelector('[data-gallery-thumb][data-index="0"]')!.getAttribute('aria-current')).toBe('true');
  });

  it('รูปเดียว: ข้อความ "ขยาย" และไม่มีแถบรูปย่อ · ไม่มีรูป: แสดง slot empty', async () => {
    const c = await AstroContainer.create();
    const one = doc(await c.renderToString(MediaGallery, { props: { ...base, photos: photos(1) } }));
    expect(one.querySelector('[data-gallery-counter]')!.textContent).toBe('ขยาย');
    expect(one.querySelector('[data-gallery-thumbs]')).toBeNull();
    const none = await c.renderToString(MediaGallery, { props: { ...base, photos: [] }, slots: { empty: '<p id="e">ยังไม่มีรูป</p>' } });
    expect(none).toContain('id="e"');
    expect(none).not.toContain('data-gallery-expand');
  });
});
