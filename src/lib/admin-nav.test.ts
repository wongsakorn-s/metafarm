import { describe, expect, it } from 'vitest';
import { ADMIN_KEYS, inGroup, mobileTabActive, type NavGroup } from './admin-nav.ts';

// แท็บล่างบนมือถือของแต่ละบทบาท (ดู tabs ใน AdminLayout.astro)
const tabsFor = (manager: boolean): NavGroup[] => ['dashboard', 'hives', 'quick', manager ? 'orders' : 'lots', 'more'];

describe('admin nav', () => {
  for (const manager of [true, false]) {
    it(`ทุกหน้าไฮไลต์แท็บล่างพอดี 1 แท็บ (${manager ? 'เจ้าของ/แอดมิน' : 'พนักงาน'})`, () => {
      for (const key of ADMIN_KEYS) {
        const on = tabsFor(manager).filter((t) => mobileTabActive(t, key, manager));
        // หน้าที่ซ่อนจากพนักงาน (ขาย ตั้งค่า) ไม่ต้องไฮไลต์อะไร
        const hiddenFromStaff = ['orders', 'customers', 'products', 'reports'].includes(key);
        if (!manager && hiddenFromStaff) expect(on).toEqual([]);
        else expect(on, key).toHaveLength(1);
      }
    });
  }

  it('หน้าที่ไม่ระบุ (active ว่าง) ไม่ไฮไลต์อะไร', () => {
    expect(inGroup('hives', undefined)).toBe(false);
    expect(mobileTabActive('more', undefined, true)).toBe(false);
  });

  it('น้ำผึ้งของเจ้าของไฮไลต์แท็บ "เมนู" ส่วนของพนักงานไฮไลต์แท็บ "น้ำผึ้ง"', () => {
    expect(mobileTabActive('more', 'lots', true)).toBe(true);
    expect(mobileTabActive('more', 'production', true)).toBe(true);
    expect(mobileTabActive('lots', 'lots', false)).toBe(true);
    expect(mobileTabActive('more', 'lots', false)).toBe(false);
  });

  it('เมนูข้าง: ตั้งค่า/แกลเลอรีอยู่ใต้ "หน้าเว็บ" · ล็อตและผลผลิตอยู่ใต้ "น้ำผึ้ง"', () => {
    for (const k of ['settings', 'settingsHome', 'gallery'] as const) expect(inGroup('settings', k)).toBe(true);
    for (const k of ['lots', 'production'] as const) expect(inGroup('lots', k)).toBe(true);
  });
});
