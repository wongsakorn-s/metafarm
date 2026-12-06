// ตรวจ accessibility อัตโนมัติด้วย axe-core (WCAG 2.2 AA) กับหน้าสาธารณะ + หน้าล็อกอิน บนจอมือถือและคอม
//   bun run build && bunx astro preview --port 4500   (ตรวจกับตัว build จริง)
//   BASE_URL=http://localhost:4500 bun run check:a11y
// ล้มเมื่อพบปัญหาระดับ serious/critical · moderate/minor แสดงเป็นคำเตือน (ไม่ล้ม) · ตั้ง AXE_STRICT=1 ให้ล้มทุกระดับ
// ตัวตรวจจับได้ราว 30–40% ของปัญหาทั้งหมด — ไม่แทนการลองใช้คีย์บอร์ด/screen reader จริง
// หลังบ้าน: ล็อกอินเป็นเจ้าของแล้วตรวจหน้าที่ต้องล็อกอินด้วย — ใช้ ADMIN_EMAIL + ADMIN_PASSWORD หรืออ่าน private/dev-owner.txt (ไม่มีทั้งสองอย่าง = ข้าม)
//   ใน CI: METAFARM_PASSWORD=… bun run user:create -- --email owner@metafarm.local   ก่อนรัน (ฐานข้อมูลในเครื่อง ไม่ใช่ production)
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
// หน้าหลังบ้านที่ไม่ต้องมีข้อมูลก่อน (หน้ารายละเอียดของรังหาจากรายการรังเอง)
const ADMIN_PAGES = (
  process.env.ADMIN_PAGES ??
  '/admin,/admin/quick,/admin/hives,/admin/hives?incomplete=1,/admin/hives/new,/admin/photos,/admin/todo,/admin/lots,/admin/lots/new,/admin/production,/admin/orders,/admin/orders/new,/admin/customers,/admin/products,/admin/reports,/admin/settings,/admin/settings/home,/admin/gallery,/admin/readiness,/admin/users,/admin/outbox,/admin/more,/admin/account'
).split(',');
function adminCreds() {
  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) return { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD };
  if (!existsSync('private/dev-owner.txt')) return null;
  const [e, p] = readFileSync('private/dev-owner.txt', 'utf8')
    .split(/\r?\n/)
    .map((l) => l.split(/:\s*/)[1]?.trim());
  return e && p ? { email: e, password: p } : null;
}
const creds = process.env.AXE_ADMIN === '0' ? null : adminCreds();
if (!creds) console.log('ข้ามหน้าหลังบ้าน (ไม่มีรหัสเข้าระบบ — ตั้ง ADMIN_EMAIL/ADMIN_PASSWORD หรือสร้าง private/dev-owner.txt)');

const VIEWPORTS = { mobile: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } };
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// เปิดมา: ใน CI ใช้ Chrome ที่มากับเครื่อง (BROWSER=chrome) · ในเครื่องใช้ Edge
const browser = await chromium.launch({ channel: process.env.BROWSER ?? 'msedge', headless: true });
let failed = 0;
let warned = 0;

for (const [vpName, viewport] of Object.entries(VIEWPORTS)) {
  const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  // หน้าสาธารณะก่อน (ยังไม่ล็อกอิน เพราะ /admin/login จะเด้งออกถ้าล็อกอินแล้ว) แล้วค่อยล็อกอินต่อด้วยหน้าหลังบ้าน
  for (const path of PAGES) await audit(page, vpName, path);
  if (creds) {
    await page.goto(BASE + '/admin/login', { waitUntil: 'networkidle' });
    await page.fill('#email', creds.email);
    await page.fill('#password', creds.password);
    await Promise.all([page.waitForURL('**/admin'), page.click('button[type=submit]')]);
    const pages = [...ADMIN_PAGES];
    // รังแรกในรายการ: ตรวจหน้ารายละเอียด/แก้ไข/รูปด้วย (ถ้าฐานข้อมูลมีรัง)
    await page.goto(BASE + '/admin/hives', { waitUntil: 'networkidle' });
    const hive = await page.evaluate(() => document.querySelector('a[href^="/admin/hives/"]:not([href*="new"]):not([href*="?"])')?.getAttribute('href'));
    if (hive) pages.push(hive, `${hive}/edit`, `${hive}/media`);
    for (const path of pages) await audit(page, vpName, path);
  }
  await ctx.close();
}
await browser.close();

async function audit(page, vpName, path) {
  const res = await page.goto(BASE + path, { waitUntil: 'networkidle' });
  const expect = path === '/no-such-page' ? 404 : 200;
  if (res?.status() !== expect) {
    console.log(`FAIL ${vpName.padEnd(7)} ${path} สถานะ ${res?.status()} (คาดว่า ${expect})`);
    failed++;
    return;
  }
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const bad = violations.filter((v) => strict || v.impact === 'serious' || v.impact === 'critical');
  const soft = violations.filter((v) => !bad.includes(v));
  console.log(`${bad.length ? 'FAIL' : 'PASS'} ${vpName.padEnd(7)} ${path}${soft.length ? `  (+${soft.length} คำเตือน)` : ''}`);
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
