import { expect, it } from 'vitest';
import { listHives } from './hives.ts';
import { testDb } from './test-d1.ts';

it('ทะเบียนรังเรียงตามชุดตัวอักษรแล้วตามเลขรังทั้งสองทิศทาง', async () => {
  const t = await testDb();
  try {
    await t.d1.prepare("INSERT INTO hives (code, species_id, status) VALUES ('B1', 1, 'active'), ('A10', 1, 'active'), ('A2', 1, 'active')").run();
    const ascending = await listHives(t.db, { sort: 'old' });
    const descending = await listHives(t.db, { sort: 'new' });
    expect(ascending.rows.map((h) => h.code)).toEqual(['A2', 'A10', 'B1']);
    expect(descending.rows.map((h) => h.code)).toEqual(['B1', 'A10', 'A2']);
  } finally {
    await t.close();
  }
}, 60_000);
