// หน้าไหนอยู่ใต้เมนูไหนในหลังบ้าน — ตารางเดียวที่ทั้งแถบล่าง (มือถือ) และเมนูข้าง (คอม) ใช้
// หน้าใหม่: เพิ่มชื่อใน ADMIN_KEYS แล้วใส่ไว้ในกลุ่มที่ควรไฮไลต์ (admin-nav.test.ts จะล้มถ้าลืม)
export const ADMIN_KEYS = [
  'dashboard',
  'production',
  'hives',
  'quick',
  'orders',
  'customers',
  'lots',
  'products',
  'reports',
  'more',
  'new',
  'readiness',
  'settings',
  'account',
  'photos',
  'todo',
  'users',
  'gallery',
  'settingsHome',
  'outbox',
] as const;
export type AdminKey = (typeof ADMIN_KEYS)[number];

export type NavGroup = 'dashboard' | 'hives' | 'quick' | 'orders' | 'lots' | 'settings' | 'more';

/** กลุ่มเมนู → หน้าที่ทำให้กลุ่มนั้นไฮไลต์ (กลุ่ม `more` = หน้ารองที่อยู่ใต้ "เมนู" บนมือถือ) */
export const NAV_GROUPS: Record<NavGroup, readonly AdminKey[]> = {
  dashboard: ['dashboard'],
  hives: ['hives', 'new', 'photos', 'todo'],
  quick: ['quick'],
  orders: ['orders', 'customers', 'products', 'reports'],
  lots: ['lots', 'production'],
  settings: ['settings', 'settingsHome', 'gallery'],
  more: ['more', 'readiness', 'outbox', 'account', 'users', 'settings', 'settingsHome', 'gallery'],
};

export const inGroup = (group: NavGroup, active: AdminKey | undefined): boolean => active !== undefined && NAV_GROUPS[group].includes(active);

/**
 * แถบล่างบนมือถือ: แท็บ "เมนู" ไฮไลต์ด้วยหน้ารองทั้งหมด และสำหรับเจ้าของ/แอดมินยังรวมน้ำผึ้ง/ผลผลิต
 * (แท็บน้ำผึ้งมีเฉพาะพนักงาน — ของเจ้าของเข้าจากเมนู)
 */
export const mobileTabActive = (tab: NavGroup, active: AdminKey | undefined, manager: boolean): boolean =>
  tab === 'more' ? inGroup('more', active) || (manager && inGroup('lots', active)) : inGroup(tab, active);
