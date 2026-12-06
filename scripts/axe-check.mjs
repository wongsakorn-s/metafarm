// ตรวจ accessibility อัตโนมัติด้วย axe-core (WCAG 2.2 AA) กับหน้าสาธารณะ + หน้าล็อกอิน บนจอมือถือและคอม
//   bun run build && bunx astro preview --port 4500   (ตรวจกับตัว build จริง)
//   BASE_URL=http://localhost:4500 bun run check:a11y
// ล้มเมื่อพบปัญหาระดับ serious/critical · moderate/minor แสดงเป็นคำเตือน (ไม่ล้ม) · ตั้ง AXE_STRICT=1 ให้ล้มทุกระดับ
// ตัวตรวจจับได้ราว 30–40% ของปัญหาทั้งหมด — ไม่แทนการลองใช้คีย์บอร์ด/screen reader จริง
// หลังบ้าน: ล็อกอินแล้วตรวจหน้าที่ต้องล็อกอินด้วย แยกเป็นเจ้าของและพนักงาน (หน้าต่างแยกกัน)
//   AXE_ONLY=public|owner|admin|staff ตรวจเฉพาะส่วนนั้น (CI ใช้แยก job ขนานรายบทบาท)
//   เจ้าของ: ADMIN_EMAIL + ADMIN_PASSWORD หรือ private/dev-owner.txt · แอดมิน (บทบาท admin): ADMIN_ROLE_EMAIL + ADMIN_ROLE_PASSWORD หรือ private/dev-admin.txt · พนักงาน: STAFF_EMAIL + STAFF_PASSWORD หรือ private/dev-staff.txt (ไม่มี = ข้ามบทบาทนั้น)
//   ใน CI: METAFARM_PASSWORD=… bun run user:create -- --email ci-owner@metafarm.local [--role staff] ก่อนรัน (ฐานข้อมูลในเครื่อง ไม่ใช่ production)
//   ห้ามชี้ BASE_URL ไปที่ production เพื่อล็อกอิน (สคริปต์แค่เปิดดูหน้า ไม่กดบันทึก แต่รหัสผ่านจริงไม่ควรอยู่ในเครื่องมือตรวจอัตโนมัติ)
// ไม่ต้องใช้ข้อมูลจริงหรือ secret: หน้าที่ฐานข้อมูลว่างจะแสดงข้อความ "ยังไม่มี…" ซึ่งก็ตรวจได้
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { AxeBuilder } from '@axe-core/playwright';

const BASE = process.env.BASE_URL ?? 'http://localhost:4500';
const strict = process.env.AXE_STRICT === '1';
const PAGES = (
  process.env.PAGES ??
  '/,/gallery,/products,/stingless-bee,/honey,/passport,/training,/training/hive-splitting,/farmstay,/contact,/privacy,/admin/login,/no-such-page'
).split(',');
// หน้าหลังบ้านที่ไม่ต้องมีข้อมูลก่อน (หน้ารายละเอียดของรังหาจากรายการรังเอง) · "path|403" = คาดว่าได้หน้า "ไม่มีสิทธิ์"
const OWNER_PAGES = (
  process.env.ADMIN_PAGES ??
  '/admin,/admin/quick,/admin/hives,/admin/hives?incomplete=1,/admin/hives/new,/admin/photos,/admin/todo,/admin/lots,/admin/lots/new,/admin/production,/admin/orders,/admin/orders/new,/admin/customers,/admin/products,/admin/reports,/admin/settings,/admin/settings/home,/admin/gallery,/admin/readiness,/admin/users,/admin/outbox,/admin/more,/admin/account'
).split(',');
// แอดมิน (บทบาท admin): เห็นเหมือนเจ้าของ ยกเว้น /admin/users (เจ้าของเท่านั้น) ที่ได้หน้า "ไม่มีสิทธิ์" 403 แทน
const ADMIN_ROLE_PAGES = OWNER_PAGES.map((p) => (p === '/admin/users' ? '/admin/users|403' : p));
// พนักงาน (staff): เมนูและหน้าที่เห็นต่างจากเจ้าของ + หน้า "ไม่มีสิทธิ์" ของส่วนที่ถูกซ่อน (ดู src/lib/permissions.ts)
const STAFF_PAGES = (
  process.env.STAFF_PAGES ??
  '/admin,/admin/quick,/admin/hives,/admin/hives?incomplete=1,/admin/hives/new,/admin/photos,/admin/todo,/admin/lots,/admin/lots/new,/admin/production,/admin/outbox,/admin/more,/admin/account,/admin/orders|403,/admin/settings|403,/admin/users|403'
).split(',');

function credsFrom(envEmail, envPassword, file) {
  if (process.env[envEmail] && process.env[envPassword]) return { email: process.env[envEmail], password: process.env[envPassword] };
  if (!existsSync(file)) return null;
  const [e, p] = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.split(/:\s*/)[1]?.trim());
  return e && p ? { email: e, password: p } : null;
}
const skipAdmin = process.env.AXE_ADMIN === '0';
// AXE_ONLY=public|owner|admin|staff (คั่นด้วย , ได้): ตรวจเฉพาะส่วนนั้น — CI แยกเป็น job ขนานรายบทบาท · ไม่ตั้ง = ตรวจทั้งหมด
const only = process.env.AXE_ONLY ? process.env.AXE_ONLY.split(',') : null;
const wants = (name) => !only || only.includes(name);
const ROLES = [
  {
    role: 'owner',
    pages: OWNER_PAGES,
    creds: skipAdmin ? null : credsFrom('ADMIN_EMAIL', 'ADMIN_PASSWORD', 'private/dev-owner.txt'),
    hint: 'ADMIN_EMAIL/ADMIN_PASSWORD หรือ private/dev-owner.txt',
  },
  {
    role: 'admin',
    pages: ADMIN_ROLE_PAGES,
    creds: skipAdmin ? null : credsFrom('ADMIN_ROLE_EMAIL', 'ADMIN_ROLE_PASSWORD', 'private/dev-admin.txt'),
    hint: 'ADMIN_ROLE_EMAIL/ADMIN_ROLE_PASSWORD หรือ private/dev-admin.txt',
  },
  {
    role: 'staff',
    pages: STAFF_PAGES,
    creds: skipAdmin ? null : credsFrom('STAFF_EMAIL', 'STAFF_PASSWORD', 'private/dev-staff.txt'),
    hint: 'STAFF_EMAIL/STAFF_PASSWORD หรือ private/dev-staff.txt (check:forms สร้างให้)',
  },
];
for (const r of ROLES) if (wants(r.role) && !r.creds) console.log(`ข้ามหน้าหลังบ้านของ ${r.role} (ไม่มีรหัสเข้าระบบ — ตั้ง ${r.hint})`);

const VIEWPORTS = { mobile: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } };
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// เปิดมา: ใน CI ใช้ Chrome ที่มากับเครื่อง (BROWSER=chrome) · ในเครื่องใช้ Edge
const browser = await chromium.launch({ channel: process.env.BROWSER ?? 'msedge', headless: true });
let failed = 0;
let warned = 0;

for (const [vpName, viewport] of Object.entries(VIEWPORTS)) {
  // หน้าสาธารณะก่อน (ยังไม่ล็อกอิน เพราะ /admin/login จะเด้งออกถ้าล็อกอินแล้ว)
  if (wants('public')) {
    const pub = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const pubPage = await pub.newPage();
    const publicList = [...PAGES];
    // หน้ารายละเอียดที่มีข้อมูลจริง (ถ้ามี): สมุดพกรังแรก และรังที่เปิดขายรังแรก — CI ใส่รังตัวอย่างไว้ให้ (scripts/ci-seed.sql)
    for (const [list, prefix] of [
      ['/passport?view=all', '/passport/'],
      ['/products/hives', '/products/hives/'],
    ]) {
      await pubPage.goto(BASE + list, { waitUntil: 'networkidle' });
      const href = await pubPage.evaluate((p) => document.querySelector(`a[href^="${p}"]`)?.getAttribute('href'), prefix);
      if (href) publicList.push(href);
    }
    for (const path of publicList) await audit(pubPage, `${vpName}/public`, path);
    await pub.close();
  }
  // แต่ละบทบาทใช้หน้าต่างใหม่ของตัวเอง (ไม่ปนเซสชัน)
  for (const { role, pages, creds } of ROLES) {
    if (!creds || !wants(role)) continue;
    const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto(BASE + '/admin/login', { waitUntil: 'networkidle' });
    await page.fill('#email', creds.email);
    await page.fill('#password', creds.password);
    const loggedIn = await Promise.all([page.waitForURL('**/admin', { timeout: 15000 }), page.click('button[type=submit]')]).then(
      () => true,
      () => false,
    );
    if (!loggedIn) {
      // รหัสเก่า/ผู้ใช้ไม่มี: รายงานเป็นความล้มเหลวของบทบาทนี้ แล้วตรวจบทบาทถัดไปต่อ
      console.log(`FAIL ${vpName}/${role} ล็อกอินไม่สำเร็จ (${(await page.locator('.error').allInnerTexts()).join(' ').trim() || page.url()})`);
      failed++;
      await ctx.close();
      continue;
    }
    const list = [...pages];
    // รัง 2 รังแรกในรายการ (CI ใส่ไว้ให้: Z901 เปิดขาย · Z902 รังแยก): ตรวจหน้ารายละเอียด/แก้ไข/รูปด้วย ถ้าฐานข้อมูลมีรัง
    await page.goto(BASE + '/admin/hives', { waitUntil: 'networkidle' });
    const hives = await page.evaluate(() =>
      [...new Set([...document.querySelectorAll('a[href^="/admin/hives/"]:not([href*="new"]):not([href*="?"])')].map((a) => a.getAttribute('href')))].slice(
        0,
        2,
      ),
    );
    for (const hive of hives) list.push(hive, `${hive}/edit`, `${hive}/media`);
    for (const path of list) await audit(page, `${vpName}/${role}`, path);
    await ctx.close();
  }
}
await browser.close();

async function audit(page, who, spec) {
  const [path, status] = spec.split('|');
  const expect = Number(status ?? (path === '/no-such-page' ? 404 : 200));
  const res = await page.goto(BASE + path, { waitUntil: 'networkidle' });
  if (res?.status() !== expect) {
    console.log(`FAIL ${who.padEnd(15)} ${path} สถานะ ${res?.status()} (คาดว่า ${expect})`);
    failed++;
    return;
  }
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const bad = violations.filter((v) => strict || v.impact === 'serious' || v.impact === 'critical');
  const soft = violations.filter((v) => !bad.includes(v));
  console.log(
    `${bad.length ? 'FAIL' : 'PASS'} ${who.padEnd(15)} ${path}${expect === 200 ? '' : ` (${expect})`}${soft.length ? `  (+${soft.length} คำเตือน)` : ''}`,
  );
  for (const v of bad) report(v, '  ✗');
  for (const v of soft) report(v, '  !');
  if (bad.length) failed++;
  warned += soft.length;
}

function report(v, mark) {
  console.log(`${mark} [${v.impact}] ${v.id}: ${v.help} — ${v.helpUrl}`);
  for (const n of v.nodes.slice(0, 3)) console.log(`      ${n.target.join(' ')}\n      ${n.failureSummary?.split('\n').slice(1, 2).join('').trim() ?? ''}`);
  if (v.nodes.length > 3) console.log(`      …และอีก ${v.nodes.length - 3} จุด`);
}

console.log(failed ? `\naxe: ${failed} หน้าไม่ผ่าน` : `\naxe: ผ่านทุกหน้า${warned ? ` (คำเตือน ${warned} รายการ)` : ''}`);
process.exit(failed ? 1 : 0);
