// ตรวจ accessibility อัตโนมัติด้วย axe-core (WCAG 2.2 AA) กับหน้าสาธารณะ + หน้าล็อกอิน บนจอมือถือและคอม
//   bun run build && bunx astro preview --port 4500   (ตรวจกับตัว build จริง)
//   BASE_URL=http://localhost:4500 bun run check:a11y
// ล้มเมื่อพบปัญหาระดับ serious/critical · moderate/minor แสดงเป็นคำเตือน (ไม่ล้ม) · ตั้ง AXE_STRICT=1 ให้ล้มทุกระดับ
// ตัวตรวจจับได้ราว 30–40% ของปัญหาทั้งหมด — ไม่แทนการลองใช้คีย์บอร์ด/screen reader จริง
// ไม่ต้องใช้ข้อมูลจริงหรือ secret: หน้าที่ฐานข้อมูลว่างจะแสดงข้อความ "ยังไม่มี…" ซึ่งก็ตรวจได้
import { chromium } from 'playwright-core';
import { AxeBuilder } from '@axe-core/playwright';

const BASE = process.env.BASE_URL ?? 'http://localhost:4500';
const strict = process.env.AXE_STRICT === '1';
const PAGES = (
  process.env.PAGES ??
  '/,/gallery,/products,/stingless-bee,/honey,/passport,/training,/training/hive-splitting,/farmstay,/contact,/privacy,/admin/login,/no-such-page'
).split(',');
const VIEWPORTS = { mobile: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } };
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// เปิดมา: ใน CI ใช้ Chrome ที่มากับเครื่อง (BROWSER=chrome) · ในเครื่องใช้ Edge
const browser = await chromium.launch({ channel: process.env.BROWSER ?? 'msedge', headless: true });
let failed = 0;
let warned = 0;

for (const [vpName, viewport] of Object.entries(VIEWPORTS)) {
  const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  for (const path of PAGES) {
    const res = await page.goto(BASE + path, { waitUntil: 'networkidle' });
    const expect = path === '/no-such-page' ? 404 : 200;
    if (res?.status() !== expect) {
      console.log(`FAIL ${vpName.padEnd(7)} ${path} สถานะ ${res?.status()} (คาดว่า ${expect})`);
      failed++;
      continue;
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
  await ctx.close();
}
await browser.close();

function report(v, mark) {
  console.log(`${mark} [${v.impact}] ${v.id}: ${v.help} — ${v.helpUrl}`);
  for (const n of v.nodes.slice(0, 3)) console.log(`      ${n.target.join(' ')}\n      ${n.failureSummary?.split('\n').slice(1, 2).join('').trim() ?? ''}`);
  if (v.nodes.length > 3) console.log(`      …และอีก ${v.nodes.length - 3} จุด`);
}

console.log(failed ? `\naxe: ${failed} หน้าไม่ผ่าน` : `\naxe: ผ่านทุกหน้า${warned ? ` (คำเตือน ${warned} รายการ)` : ''}`);
process.exit(failed ? 1 : 0);
