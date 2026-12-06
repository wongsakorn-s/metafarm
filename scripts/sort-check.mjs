// ตรวจการเรียงรูปแกลเลอรีด้วยคีย์บอร์ดในเบราว์เซอร์จริง (Edge/Chrome ที่ติดตั้งในเครื่อง)
//   bun run check:sort        ต้องรัน `bun run dev` ไว้ก่อน และมี private/dev-owner.txt · เขียนรูปทดสอบ 2 รูปลงฐานข้อมูลในเครื่อง
// ตรวจ: หยิบ-เลื่อน-วาง บันทึกลำดับจริง (รีโหลดแล้วลำดับยังอยู่) · กด Esc ยกเลิกไม่บันทึก · เลื่อนเกินขอบแล้วไม่ขยับ
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import sharp from 'sharp';

const BASE = process.env.BASE_URL ?? 'http://localhost:4321';
const CATEGORY = 'farm';

const creds = process.env.ADMIN_EMAIL ? [] : readFileSync('private/dev-owner.txt', 'utf8').split('\n');
const email = process.env.ADMIN_EMAIL ?? creds[0].split(/:\s*/)[1].trim();
const password = process.env.ADMIN_PASSWORD ?? creds[1].split(/:\s*/)[1].trim();

// JPEG จริง 64×48 (sharp) — เดิมใช้ไบต์ขั้นต่ำที่แค่ผ่านการตรวจ magic bytes ของเซิร์ฟเวอร์ แล้วรูปทดสอบที่ค้างในฐานข้อมูลในเครื่อง
// ถูก check:browser รายงานเป็น "รูปเสีย" · ภาพ 1×1 ก็ยังโดน: <img srcset sizes> ย่อ naturalWidth ตามความหนาแน่น (1 px → 0)
// จึงต้องกว้างพอให้ naturalWidth > 0 หลังย่อ (2026-12-06)
const JPEG = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#e0a800' } })
  .jpeg()
  .toBuffer();

// เนื้อ multipart สร้างเองเป็น Buffer (ตัวช่วย multipart ของ playwright ล้มบน Node รุ่นนี้)
function multipartBody(boundary, fields, files) {
  const CRLF = '\r\n';
  const parts = Object.entries(fields).map(([name, value]) =>
    Buffer.from(`--${boundary}${CRLF}Content-Disposition: form-data; name="${name}"${CRLF}${CRLF}${value}${CRLF}`),
  );
  for (const name of files) {
    parts.push(Buffer.from(`--${boundary}${CRLF}Content-Disposition: form-data; name="file"; filename="${name}"${CRLF}Content-Type: image/jpeg${CRLF}${CRLF}`));
    parts.push(JPEG, Buffer.from(CRLF));
  }
  parts.push(Buffer.from(`--${boundary}--${CRLF}`));
  return Buffer.concat(parts);
}

const browser = await chromium.launch({ channel: process.env.BROWSER ?? 'msedge', headless: true });
const context = await browser.newContext();
const page = await context.newPage();
const results = [];
const check = (cond, good, bad) => {
  results.push(cond);
  console.log(`${cond ? 'PASS' : 'FAIL'} ${cond ? good : bad}`);
};

try {
  await page.goto(BASE + '/admin/login');
  await page.fill('#email', email);
  await page.fill('#password', password);
  await Promise.all([page.waitForURL('**/admin'), page.press('#password', 'Enter')]);

  // ต้องมีอย่างน้อยสองรูปในหมวดทดสอบ: อัปโหลดสองรูปถ้ายังไม่มี
  await page.goto(BASE + '/admin/gallery');
  const countPhotos = () => page.locator(`ul[data-sortable][data-category="${CATEGORY}"] > li[data-photo-id]`).count();
  if ((await countPhotos()) < 2) {
    const boundary = `----mfsort${crypto.randomUUID()}`;
    const r = await context.request.post(BASE + '/admin/gallery', {
      headers: { Origin: BASE, Accept: 'application/json', 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      data: multipartBody(boundary, { intent: 'upload', category: CATEGORY, caption: 'ทดสอบเรียง', batch: crypto.randomUUID() }, ['a.jpg', 'b.jpg']),
    });
    console.log(`   อัปโหลดรูปทดสอบ: สถานะ ${r.status()}`);
    await page.goto(BASE + '/admin/gallery');
  }
  check((await countPhotos()) >= 2, 'มีรูปอย่างน้อยสองรูปในหมวดทดสอบ', 'ไม่มีรูปพอให้ทดสอบ (ดูสถานะอัปโหลดด้านบน)');
  if (results.at(-1) === false) throw new Error('ข้ามการทดสอบ');

  const list = page.locator(`ul[data-sortable][data-category="${CATEGORY}"]`);
  const order = () => list.locator(':scope > li[data-photo-id]').evaluateAll((els) => els.map((e) => e.dataset.photoId));
  const handleOf = (i) => list.locator(':scope > li[data-photo-id]').nth(i).locator('[data-drag-handle]');

  const start = await order();
  // 1) หยิบรูปที่ 1 ลงมาหนึ่งช่อง แล้ววาง → ลำดับเปลี่ยนและบันทึกจริง
  await handleOf(0).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/admin/gallery'));
  await page.keyboard.press('Space');
  await saved;
  const expected = [start[1], start[0], ...start.slice(2)];
  const afterDrop = await order();
  check(afterDrop.join() === expected.join(), 'วางแล้วลำดับบนจอเปลี่ยนตามที่ควร', `ลำดับบนจอ ${afterDrop} คาดว่า ${expected}`);

  // 2) รีโหลด: ลำดับต้องยังอยู่ (พิสูจน์ว่าบันทึกลงฐานข้อมูลแล้ว ไม่ใช่แค่ใน DOM)
  await page.reload();
  const reloaded = await order();
  check(reloaded.join() === expected.join(), 'รีโหลดแล้วลำดับยังคงอยู่ (บันทึกจริง)', `หลังรีโหลด ${reloaded} คาดว่า ${expected}`);

  // 3) Esc ระหว่างหยิบ → ยกเลิก ลำดับไม่เปลี่ยน ไม่บันทึก
  const before = await order();
  await handleOf(0).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const afterEsc = await order();
  check(afterEsc.join() === before.join(), 'กด Esc แล้วลำดับเดิมและไม่บันทึก', `หลัง Esc ${afterEsc} คาดว่า ${before}`);

  // 4) เลื่อนขึ้นเกินขอบบนสุด → ไม่เปลี่ยน
  await handleOf(0).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  check((await order()).join() === before.join(), 'เลื่อนเกินขอบบนสุดแล้วลำดับไม่เปลี่ยน', 'ลำดับเปลี่ยนทั้งที่เลื่อนเกินขอบ');
} catch (e) {
  results.push(false);
  console.log(`FAIL ${e.message}`);
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r).length;
console.log(failed ? `\n❌ ไม่ผ่าน ${failed} รายการ` : '\n✅ ผ่านทั้งหมด');
process.exit(failed ? 1 : 0);
