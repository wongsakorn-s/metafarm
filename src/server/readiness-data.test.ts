import { afterAll, beforeAll, expect, it } from 'vitest';
import { getReadinessData } from './readiness-data.ts';
import { testDb } from './test-d1.ts';

let t: Awaited<ReturnType<typeof testDb>>;
beforeAll(async () => {
  t = await testDb();
  await t.d1.batch([
    t.d1.prepare("INSERT INTO hives (id, code, species_id, status, for_sale) VALUES (1, 'A1', 1, 'active', 1), (2, 'A2', 1, 'active', 1)"),
    t.d1.prepare(`INSERT INTO hive_media (hive_id, kind, r2_key) VALUES
      (1, 'passport', 'cover.webp'), (2, 'passport', NULL),
      (1, 'sale', 'a.webp'), (1, 'sale', 'b.webp'), (1, 'sale', 'c.webp'),
      (2, 'sale', 'd.webp'), (2, 'sale', 'e.webp'), (2, 'sale', 'f.webp'), (2, 'video', 'clip.mp4')`),
    t.d1.prepare("INSERT INTO products (id, slug, name, category, published) VALUES (1, 'honey', 'น้ำผึ้ง', 'honey', 1), (2, 'box', 'กล่อง', 'hive_box', 0)"),
    t.d1.prepare(`INSERT INTO product_variants (product_id, label, price_thb, hidden, price_confirmed) VALUES
      (1, 'A', 100, 0, 1), (1, 'B', 100, 1, 0), (1, 'C', 100, 0, 0), (2, 'D', 100, 0, 0)`),
  ]);
}, 60_000);
afterAll(() => t?.close());

it.each([
  ['', 'logo'],
  ['A1', 'photo'],
  ['A2', 'missing'],
  ['A99', 'missing'],
])('รูปหน้าแรกเมื่อเลือกรัง "%s" ได้สถานะ %s', async (code, status) => {
  expect((await getReadinessData(t.db, code)).heroStatus).toBe(status);
});

it('นับราคาที่ยังไม่ยืนยันเฉพาะตัวเลือกที่แสดงบนเว็บ และรูปสินค้าเฉพาะที่เผยแพร่', async () => {
  expect(await getReadinessData(t.db, '')).toMatchObject({ unconfirmedPrices: 1, productsWithoutImage: 1 });
});

it('ไม่นับรูปสมุดพกที่ไม่มีคีย์ และรังที่มีรูปขายครบแต่ไม่มีวิดีโอยังไม่พร้อม', async () => {
  expect(await getReadinessData(t.db, '')).toMatchObject({ activeHivesWithoutPhoto: 1, saleHivesNotReady: 1 });
});
