// ออเดอร์และลูกค้า (Phase 4.2) — ข้อมูลหลังบ้านทั้งหมด
// กติกา: ตัดสต็อก/เปลี่ยนรังเป็น "ขายแล้ว" ตอน "ชำระแล้ว" · รังที่อยู่ในออเดอร์ค้างถูกเอาออกจากหน้าขาย · ยกเลิก = คืนทุกอย่าง
// ทุกการเปลี่ยนแปลงของออเดอร์หนึ่งครั้งอยู่ใน db.batch เดียว (สำเร็จพร้อมกันหรือไม่บันทึกเลย)
import { and, asc, desc, eq, inArray, like, or, sql, type SQL } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import type { z } from 'zod';
import { auditLogs, customers, hiveHolds, hives, honeyLots, orderItemLots, orderItems, orders, productVariants, products } from '../db/schema.ts';
import {
  canMove,
  dateOrderError,
  nextSeq,
  orderCode,
  orderStatusLabel,
  type OrderStatus,
  type customerSchema,
  type fulfillOrderSchema,
  type newOrderSchema,
  type payOrderSchema,
} from '../lib/orders.ts';
import type { SessionUser } from './auth.ts';
import { auditIfChanged, isGuardAbort, isOnceConflict, once, type Saved } from './versioned.ts';
import { CONFLICT_ERROR } from '../lib/concurrency.ts';
import type { Db } from './db.ts';
import { byCode, STATUS_RACE, statusStatements } from './hives.ts';
import { statusLabel } from '../lib/labels.ts';
import { allocateLots } from './lots.ts';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
type Order = typeof orders.$inferSelect;
type Item = typeof orderItems.$inferSelect;
const touch = { updatedAt: sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))` };
const audit = (db: Db, user: SessionUser, action: string, entity: string, entityId: number | null, diff?: unknown) =>
  db.insert(auditLogs).values({ userId: user.id, action, entity, entityId, diff: diff ?? null });
const run = (db: Db, stmts: BatchItem<'sqlite'>[]) => db.batch(stmts as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
/** ออเดอร์ที่ยังไม่จบ (จองรังไว้) */
const OPEN: OrderStatus[] = ['awaiting_payment', 'paid'];
const totalSql = sql<number>`(coalesce((select sum(i.qty * i.unit_price) from order_items i where i.order_id = orders.id), 0) + ${orders.shipFee})`;

// ---------- อ่าน ----------

export interface OrderFilter {
  status?: OrderStatus | 'open';
  q?: string;
  customerId?: number;
}

export async function listOrders(db: Db, f: OrderFilter = {}) {
  const q = f.q?.replace(/[%_\\]/g, '').trim();
  const where = and(
    f.status === 'open' ? inArray(orders.status, OPEN) : f.status ? eq(orders.status, f.status) : undefined,
    f.customerId ? eq(orders.customerId, f.customerId) : undefined,
    q ? or(like(orders.code, `%${q}%`), like(customers.name, `%${q}%`), like(customers.phone, `%${q}%`)) : undefined,
  );
  return db
    .select({
      code: orders.code,
      status: orders.status,
      orderedOn: orders.orderedOn,
      channel: orders.channel,
      shipMethod: orders.shipMethod,
      customerName: customers.name,
      customerId: orders.customerId,
      total: totalSql,
      items: sql<string>`(select group_concat(i.label || case when i.qty > 1 then ' ×' || i.qty else '' end, ', ') from order_items i where i.order_id = orders.id)`,
    })
    .from(orders)
    .leftJoin(customers, eq(customers.id, orders.customerId))
    .where(where)
    .orderBy(desc(orders.orderedOn), desc(orders.id))
    .limit(200);
}

export async function orderCounts(db: Db) {
  const rows = await db
    .select({ status: orders.status, n: sql<number>`count(*)`, total: sql<number>`sum(${totalSql})` })
    .from(orders)
    .groupBy(orders.status);
  const by = Object.fromEntries(rows.map((r) => [r.status, r])) as Partial<Record<OrderStatus, { n: number; total: number }>>;
  return {
    awaiting: by.awaiting_payment?.n ?? 0,
    awaitingTotal: by.awaiting_payment?.total ?? 0,
    toShip: by.paid?.n ?? 0,
    all: rows.reduce((s, r) => s + r.n, 0),
  };
}

export async function getOrder(db: Db, code: string) {
  const o = await db.query.orders.findFirst({ where: eq(orders.code, code) });
  if (!o) return null;
  const [items, lots, customer] = await Promise.all([
    db
      .select({ item: orderItems, hiveCode: hives.code })
      .from(orderItems)
      .leftJoin(hives, eq(hives.id, orderItems.hiveId))
      .where(eq(orderItems.orderId, o.id))
      .orderBy(asc(orderItems.id)),
    // ขวดของแต่ละบรรทัดมาจากล็อตไหนกี่ขวด (เก่าก่อน)
    db
      .select({ itemId: orderItemLots.orderItemId, code: honeyLots.code, qty: orderItemLots.qty })
      .from(orderItemLots)
      .innerJoin(orderItems, eq(orderItems.id, orderItemLots.orderItemId))
      .innerJoin(honeyLots, eq(honeyLots.id, orderItemLots.lotId))
      .where(eq(orderItems.orderId, o.id))
      .orderBy(asc(honeyLots.harvestedTo), asc(honeyLots.id)),
    o.customerId ? db.query.customers.findFirst({ where: eq(customers.id, o.customerId) }) : Promise.resolve(undefined),
  ]);
  const lotsOf = (id: number) => lots.filter((l) => l.itemId === id).map(({ code, qty }) => ({ code, qty }));
  return { order: o, items: items.map((r) => ({ ...r.item, hiveCode: r.hiveCode, lots: lotsOf(r.item.id) })), customer: customer ?? null };
}

/** ตัวเลือกในฟอร์มออเดอร์ใหม่: ลูกค้า (ล่าสุดก่อน), สินค้า, รังที่ขายได้ (ยังอยู่ และไม่ได้อยู่ในออเดอร์ค้าง) */
export async function orderFormOptions(db: Db) {
  const [cust, variants, sellable] = await Promise.all([
    db
      .select({ id: customers.id, name: customers.name, phone: customers.phone })
      .from(customers)
      .orderBy(desc(sql`coalesce((select max(o.ordered_on) from orders o where o.customer_id = customers.id), ${customers.createdAt})`), asc(customers.name)),
    db
      .select({
        id: productVariants.id,
        label: productVariants.label,
        sizeMl: productVariants.sizeMl,
        price: productVariants.priceThb,
        stock: productVariants.stockQty,
        product: products.name,
      })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(eq(productVariants.hidden, false)) // ขนาดที่ซ่อนขายไม่ได้แล้ว
      .orderBy(asc(products.sortOrder), asc(productVariants.sortOrder), asc(productVariants.id)),
    db
      .select({ id: hives.id, code: hives.code, forSale: hives.forSale, salePrice: hives.salePrice })
      .from(hives)
      .where(and(eq(hives.status, 'active'), sql`not exists (select 1 from hive_holds hh where hh.hive_id = hives.id)`))
      .orderBy(desc(hives.forSale), ...byCode()),
  ]);
  return { customers: cust, variants, hives: sellable };
}

// ---------- สร้าง ----------

/** ป้ายสินค้า ณ ตอนขาย: "น้ำผึ้งชันโรงขนเงิน ปี 2569 · Size เล็ก (50 มล.)" */
const variantLabel = (v: { product: string; label: string; sizeMl: number | null }, only: boolean) =>
  only ? v.product : `${v.product} · ${v.label}${v.sizeMl && !v.label.includes(String(v.sizeMl)) ? ` (${v.sizeMl} มล.)` : ''}`;

export async function createOrder(db: Db, user: SessionUser, d: z.output<typeof newOrderSchema>): Promise<Result<{ code: string }>> {
  const createKey = d.idem ? `ui:${user.id}:${d.idem}` : null;
  const existing = async () =>
    createKey ? await db.query.orders.findFirst({ where: eq(orders.createKey, createKey), columns: { code: true, status: true } }) : undefined;
  const prev = await existing();
  if (prev) {
    // ส่งฟอร์มเดิมซ้ำ (เช่นครั้งก่อนบันทึกออเดอร์แล้วแต่ขั้น "ชำระแล้ว" ล้ม) → ทำขั้นที่ค้างให้ครบ
    if (d.paidNow && prev.status === 'awaiting_payment') {
      const r = await payOrder(db, user, prev.code, { paidOn: d.orderedOn!, payMethod: d.payMethod! });
      if (!r.ok) return r;
    }
    return { ok: true, code: prev.code };
  }

  // ตรวจรายการ: สินค้ามีจริง · รังยังอยู่และไม่ได้อยู่ในออเดอร์ค้าง
  const variantIds = d.items.filter((i) => i.kind === 'variant').map((i) => i.id);
  const hiveIds = d.items.filter((i) => i.kind === 'hive').map((i) => i.id);
  const opts = await orderFormOptions(db);
  const vmap = new Map(opts.variants.map((v) => [v.id, v]));
  const hmap = new Map(opts.hives.map((h) => [h.id, h]));
  for (const id of variantIds) if (!vmap.has(id)) return { ok: false, error: 'มีสินค้าที่ไม่พบในระบบ — โหลดหน้าใหม่แล้วลองอีกครั้ง' };
  for (const id of hiveIds)
    if (!hmap.has(id)) {
      const h = await db.query.hives.findFirst({ where: eq(hives.id, id), columns: { code: true } });
      return { ok: false, error: `รัง ${h?.code ?? id} ขายไม่ได้ (ขายไปแล้ว ไม่ได้อยู่ในสถานะ "ยังอยู่" หรืออยู่ในออเดอร์อื่น)` };
    }
  if (new Set(hiveIds).size !== hiveIds.length) return { ok: false, error: 'เลือกรังเดียวกันซ้ำ' };

  // ลูกค้า: เดิม หรือสร้างใหม่ใน batch เดียวกับออเดอร์ (เดิมสร้างก่อนแยกต่างหาก — ออเดอร์ล้มแล้วกดใหม่ ได้ลูกค้าซ้ำ)
  if (d.customerMode === 'existing' && !opts.customers.some((c) => c.id === d.customerId)) return { ok: false, error: 'ไม่พบลูกค้านี้' };
  const c = d.customerMode === 'new' ? d.customer! : null;

  for (let attempt = 0; attempt < 3; attempt++) {
    const prefix = orderCode(d.orderedOn!, 0).slice(0, 6); // "S2569-"
    const codes = (
      await db
        .select({ code: orders.code })
        .from(orders)
        .where(like(orders.code, `${prefix}%`))
    ).map((r) => r.code);
    const code = orderCode(d.orderedOn!, nextSeq(codes));
    const orderId = sql`(select id from orders where code = ${code})`;
    // ลูกค้าใหม่ = แถวที่เพิ่ง insert เป็นคำสั่งก่อนหน้าใน batch นี้ (last_insert_rowid) · ล้มทั้ง batch = ไม่มีลูกค้าค้าง
    const customerId = c ? (sql`last_insert_rowid()` as unknown as number) : d.customerId!;
    const stmts: BatchItem<'sqlite'>[] = [
      ...(c
        ? [
            db
              .insert(customers)
              .values({ name: c.name!, phone: c.phone ?? null, lineName: c.lineName ?? null, address: c.address ?? null, notes: c.notes ?? null }),
          ]
        : []),
      db.insert(orders).values({
        // สร้างเป็น "รอชำระ" เสมอ แล้วชำระด้วยขั้นปกติ — ถ้าขั้นชำระล้ม ออเดอร์ยังกดชำระต่อได้
        // (เดิมบันทึกเป็น "ชำระแล้ว" ตั้งแต่แรก ถ้าตัดสต็อกล้ม ออเดอร์ค้างแบบชำระแล้วแต่ไม่ตัดสต็อก และไม่มีปุ่มให้แก้)
        code,
        customerId,
        channel: d.channel,
        orderedOn: d.orderedOn!,
        status: 'awaiting_payment',
        shipMethod: d.shipMethod,
        shipFee: d.shipFee,
        note: d.note ?? null,
        createKey,
        createdBy: user.id,
      }),
      ...d.items.map((i) => {
        const h = i.kind === 'hive' ? hmap.get(i.id)! : null;
        return db.insert(orderItems).values({
          orderId: orderId as unknown as number,
          kind: i.kind,
          variantId: i.kind === 'variant' ? i.id : null,
          hiveId: h ? h.id : null,
          label: h ? `รังชันโรงขนเงิน ${h.code}` : variantLabel(vmap.get(i.id)!, opts.variants.filter((x) => x.product === vmap.get(i.id)!.product).length === 1),
          qty: i.qty,
          unitPrice: i.unitPrice,
          prevForSale: h ? h.forSale : null,
        });
      }),
      // รังในออเดอร์: ผูกกับออเดอร์นี้ (รังเดียวผูกได้ออเดอร์เดียว — สร้างพร้อมกันสองเครื่อง อีกเครื่องติด UNIQUE) และเอาออกจากหน้าขายทันที
      ...hiveIds.map((hiveId) => db.insert(hiveHolds).values({ hiveId, orderId: orderId as unknown as number })),
      ...(hiveIds.length
        ? [
            db
              .update(hives)
              .set({ forSale: false, ...touch })
              .where(inArray(hives.id, hiveIds)),
          ]
        : []),
      audit(db, user, 'order.create', 'order', null, { code, items: d.items.length, paid: d.paidNow }),
      ...(c
        ? [
            db.insert(auditLogs).values({
              userId: user.id,
              action: 'customer.create',
              entity: 'customer',
              entityId: sql`(select customer_id from orders where code = ${code})` as unknown as number,
            }),
          ]
        : []),
    ];
    try {
      await run(db, stmts);
    } catch (e) {
      const dup = await existing();
      if (dup) return { ok: true, code: dup.code };
      if (/hive_holds/i.test(String(e))) return { ok: false, error: 'รังในออเดอร์นี้เพิ่งถูกใส่ในออเดอร์อื่น (อาจสร้างจากอีกเครื่องพร้อมกัน) — โหลดหน้าใหม่แล้วเลือกใหม่' };
      if (/UNIQUE/i.test(String(e))) continue; // ชนรหัสกับออเดอร์ที่สร้างพร้อมกัน → ลองรหัสถัดไป
      throw e;
    }
    if (d.paidNow) {
      const r = await payOrder(db, user, code, { paidOn: d.orderedOn!, payMethod: d.payMethod! });
      if (!r.ok) return r;
    }
    return { ok: true, code };
  }
  return { ok: false, error: 'สร้างออเดอร์ไม่สำเร็จ ลองอีกครั้ง' };
}

// ---------- เปลี่ยนสถานะ ----------

/**
 * กุญแจครั้งเดียวต่อ "การออกจากสถานะ" ของออเดอร์ — ทุกปุ่มที่ออกจากสถานะเดียวกันใช้กุญแจเดียวกัน
 * เช่นกด "ชำระแล้ว" กับ "ยกเลิก" พร้อมกันจากสองเครื่องบนออเดอร์รอชำระ → คำขอหลังทั้ง batch ย้อนกลับ
 * (เดิมกุญแจตามสถานะปลายทาง สองปุ่มต่างกันจึงผ่านทั้งคู่: ออเดอร์ที่ยกเลิกแล้วกลับเป็นชำระแล้ว หรือยกเลิกแล้วสต็อกไม่คืน)
 * แต่ละสถานะถูกออกได้ครั้งเดียว (ยกเลิก/ส่งแล้วเป็นสถานะสุดท้าย) · มี created_at เผื่อเลข id ถูกใช้ซ้ำหลังล้างข้อมูลในเครื่อง
 */
const onceKey = (o: { id: number; createdAt: string; status: OrderStatus }) => `order:${o.id}:${o.createdAt}:from:${o.status}`;

/** คำขอที่แพ้ (อีกคำขอเปลี่ยนสถานะไปก่อน): ได้สถานะที่ต้องการอยู่แล้ว = สำเร็จ · ไม่งั้นบอกตามจริง */
async function afterRace(db: Db, code: string, want: OrderStatus): Promise<Result> {
  const now = await db.query.orders.findFirst({ where: eq(orders.code, code), columns: { status: true } });
  if (!now || now.status === want) return { ok: true };
  return { ok: false, error: `ไม่ได้บันทึก — ออเดอร์นี้ถูกเปลี่ยนเป็น "${orderStatusLabel[now.status]}" ไปก่อนแล้ว (อาจกดจากอีกเครื่อง)` };
}

/**
 * รันชุดคำสั่งการเปลี่ยนสถานะออเดอร์หนึ่งครั้ง (สำเร็จทั้งชุดหรือไม่บันทึกเลย) แล้วแปลผลจุดเดียวกัน:
 * - กุญแจครั้งเดียวชน = อีกคำขอออกจากสถานะนี้ไปก่อน → ดูว่าได้สถานะที่ต้องการแล้วหรือยัง (afterRace)
 * - ข้อมูลที่อ่านก่อน batch เปลี่ยนไป (abortIf) → guardError
 */
async function transition(db: Db, code: string, want: OrderStatus, stmts: BatchItem<'sqlite'>[], guardError: string = STATUS_RACE): Promise<Result> {
  try {
    await run(db, stmts);
  } catch (e) {
    if (isOnceConflict(e)) return afterRace(db, code, want);
    if (isGuardAbort(e)) return { ok: false, error: guardError };
    throw e;
  }
  return { ok: true };
}

/** คำสั่งตัดสต็อกและขายรังของออเดอร์ (ใช้ตอนชำระแล้ว) */
async function stockStatements(db: Db, user: SessionUser, o: Order, items: Item[], paidOn: string): Promise<BatchItem<'sqlite'>[]> {
  const out: BatchItem<'sqlite'>[] = [];
  for (const i of items) {
    if (i.kind === 'variant' && i.variantId) {
      // จดจำนวนที่ตัดได้จริงก่อน (คำสั่งใน batch ทำตามลำดับ) แล้วค่อยตัด — สต็อกไม่ติดลบ และยกเลิกแล้วคืนเท่าที่ตัดไป
      out.push(
        db
          .update(orderItems)
          .set({ stockTaken: sql`min(${i.qty}, (select stock_qty from product_variants where id = ${i.variantId}))` })
          .where(eq(orderItems.id, i.id)),
      );
      // ล็อตน้ำผึ้ง: แบ่งขวดให้ล็อตเก่าก่อน ล็อตละไม่เกินที่เหลือ (คำนวณใน batch นี้ — ล็อตไม่พอ = สต็อกที่ใส่มือ ไม่ผูกล็อต)
      // เดิมทั้งบรรทัดได้ล็อตเดียว: ขาย 5 ขวดตอนล็อตเก่าเหลือ 2 → ล็อตเก่า "ขายเกินที่บรรจุ" และต้นทุน/ล็อตในข้อความผิด
      out.push(allocateLots(db, i.id, i.variantId, i.qty));
      out.push(
        db
          .update(productVariants)
          .set({ stockQty: sql`max(${productVariants.stockQty} - ${i.qty}, 0)`, ...touch })
          .where(eq(productVariants.id, i.variantId)),
      );
    } else if (i.kind === 'hive' && i.hiveId) {
      const hive = (await db.query.hives.findFirst({ where: eq(hives.id, i.hiveId) }))!;
      if (hive.status === 'active') {
        // สถานะรังยังต้องเป็นค่าที่อ่านมาตอนนี้ (abortIf ใน statusStatements) — อีกเครื่องเปลี่ยนไปก่อน batch ทั้งชุดย้อนกลับ
        out.push(...statusStatements(db, user, hive, { status: 'sold', occurredOn: paidOn, soldPrice: i.unitPrice, note: `ขายตามออเดอร์ ${o.code}` }, null));
        // จดว่าออเดอร์นี้ขายรังนี้จริง — ยกเลิกแล้วคืนเฉพาะรังที่ออเดอร์นี้ขาย
        out.push(db.update(orderItems).set({ stockTaken: 1 }).where(eq(orderItems.id, i.id)));
        if (o.customerId) out.push(db.update(hives).set({ customerId: o.customerId }).where(eq(hives.id, hive.id)));
      }
    }
  }
  return out;
}

/** ชำระแล้ว: ตัดสต็อก/ขายรังในออเดอร์ (ทำครั้งเดียวต่อออเดอร์ — กดซ้ำ/กดพร้อมกันไม่ตัดซ้ำ) */
export async function payOrder(db: Db, user: SessionUser, code: string, d: z.output<typeof payOrderSchema>): Promise<Result> {
  const got = await getOrder(db, code);
  if (!got) return { ok: false, error: 'ไม่พบออเดอร์' };
  const { order: o, items } = got;
  if (!canMove(o.status, 'paid')) return { ok: false, error: o.status === 'paid' ? 'ออเดอร์นี้ชำระแล้ว' : 'เปลี่ยนเป็น "ชำระแล้ว" ไม่ได้ในสถานะนี้' };
  if (o.stockApplied) return { ok: true };
  const badDate = dateOrderError('paid', d.paidOn, o.orderedOn);
  if (badDate) return { ok: false, error: badDate };
  // รังที่ล่ม/ขายไปแล้วระหว่างรอชำระ → ไม่รับชำระ (เดิมข้ามรังเงียบ ๆ แต่ยังนับรายได้)
  for (const i of items) {
    if (i.kind !== 'hive' || !i.hiveId) continue;
    const h = await db.query.hives.findFirst({ where: eq(hives.id, i.hiveId), columns: { code: true, status: true } });
    if (h && h.status !== 'active')
      return { ok: false, error: `รัง ${h.code} สถานะเป็น "${statusLabel[h.status]}" แล้ว — ขายรังนี้ไม่ได้ ยกเลิกออเดอร์นี้แล้วสร้างใหม่โดยไม่มีรังนี้` };
  }
  return transition(
    db,
    code,
    'paid',
    [
      // กุญแจครั้งเดียว: กดชำระซ้ำ หรือกดชำระกับยกเลิกพร้อมกันจากสองเครื่อง → คำขอหลังทั้ง batch ย้อนกลับ ไม่ตัดสต็อกซ้ำ
      // (เดิมมีแค่ stock_applied = 0 ในคำสั่งแรก แต่คำสั่งตัดสต็อกที่ตามมายังรันซ้ำ)
      once(db, onceKey(o)),
      db
        .update(orders)
        .set({ status: 'paid', paidOn: d.paidOn, payMethod: d.payMethod, stockApplied: true, ...touch })
        .where(and(eq(orders.id, o.id), eq(orders.stockApplied, false))),
      ...(await stockStatements(db, user, o, items, d.paidOn)),
      audit(db, user, 'order.paid', 'order', o.id, { code, payMethod: d.payMethod }),
    ],
    `${STATUS_RACE} — ถ้ารังล่มแล้ว ให้ยกเลิกออเดอร์นี้แล้วสร้างใหม่โดยไม่มีรังนั้น`,
  ); // รังในออเดอร์เปลี่ยนสถานะระหว่างตรวจกับบันทึก → ไม่รับชำระ ไม่ตัดสต็อก
}

export async function fulfillOrder(db: Db, user: SessionUser, code: string, d: z.output<typeof fulfillOrderSchema>): Promise<Result> {
  const got = await getOrder(db, code);
  if (!got) return { ok: false, error: 'ไม่พบออเดอร์' };
  if (got.order.status === 'fulfilled') return { ok: true };
  if (!canMove(got.order.status, 'fulfilled')) return { ok: false, error: 'ต้องบันทึก "ชำระแล้ว" ก่อนส่งของ' };
  const badDate = dateOrderError('fulfilled', d.fulfilledOn, got.order.paidOn);
  if (badDate) return { ok: false, error: badDate };
  return transition(db, code, 'fulfilled', [
    once(db, onceKey(got.order)),
    db
      .update(orders)
      .set({ status: 'fulfilled', fulfilledOn: d.fulfilledOn, trackingNo: d.trackingNo ?? null, ...touch })
      .where(eq(orders.id, got.order.id)),
    audit(db, user, 'order.fulfilled', 'order', got.order.id, { code }),
  ]);
}

/** ยกเลิก: คืนสต็อก/คืนรัง (ถ้าตัดไปแล้ว) และคืนสถานะตั้งขายของรัง */
export async function cancelOrder(db: Db, user: SessionUser, code: string, today: string): Promise<Result> {
  const got = await getOrder(db, code);
  if (!got) return { ok: false, error: 'ไม่พบออเดอร์' };
  const { order: o, items } = got;
  if (o.status === 'cancelled') return { ok: true };
  if (!canMove(o.status, 'cancelled')) return { ok: false, error: 'ออเดอร์ที่ส่งแล้วยกเลิกในระบบไม่ได้ — ถ้ามีการคืนสินค้า บันทึกเป็นหมายเหตุ' };
  // กุญแจครั้งเดียว: ยกเลิกซ้ำ หรือยกเลิกพร้อมกับชำระ/ส่งของจากอีกเครื่อง → ไม่คืนสต็อก/คืนรังซ้ำ
  const stmts: BatchItem<'sqlite'>[] = [
    once(db, onceKey(o)),
    db
      .update(orders)
      .set({ status: 'cancelled', stockApplied: false, ...touch })
      .where(eq(orders.id, o.id)),
    db.delete(hiveHolds).where(eq(hiveHolds.orderId, o.id)),
    // ขวดที่ผูกล็อตไว้ตอนชำระ กลับเป็นขวดคงเหลือของล็อตนั้น
    ...(items.length
      ? [
          db.delete(orderItemLots).where(
            inArray(
              orderItemLots.orderItemId,
              items.map((i) => i.id),
            ),
          ),
        ]
      : []),
  ];
  for (const i of items) {
    if (i.kind === 'variant' && i.variantId && o.stockApplied) {
      if (i.stockTaken > 0)
        stmts.push(
          db
            .update(productVariants)
            .set({ stockQty: sql`${productVariants.stockQty} + ${i.stockTaken}`, ...touch })
            .where(eq(productVariants.id, i.variantId)),
        );
      stmts.push(db.update(orderItems).set({ stockTaken: 0 }).where(eq(orderItems.id, i.id)));
    } else if (i.kind === 'hive' && i.hiveId) {
      const hive = (await db.query.hives.findFirst({ where: eq(hives.id, i.hiveId) }))!;
      // คืนเฉพาะรังที่ออเดอร์นี้ขายจริง (stock_taken) — เดิมคืนทุกรังที่สถานะ "ขายแล้ว" รวมรังที่ขายด้วยวิธีอื่น
      if (o.stockApplied && i.stockTaken > 0 && hive.status === 'sold') {
        stmts.push(
          ...statusStatements(db, user, { ...hive, forSale: !!i.prevForSale }, { status: 'active', occurredOn: today, note: `ยกเลิกออเดอร์ ${o.code}` }, null),
        );
        stmts.push(db.update(hives).set({ customerId: null }).where(eq(hives.id, hive.id)));
        stmts.push(db.update(orderItems).set({ stockTaken: 0 }).where(eq(orderItems.id, i.id)));
      } else if (hive.status === 'active') {
        stmts.push(
          db
            .update(hives)
            .set({ forSale: !!i.prevForSale, ...touch })
            .where(eq(hives.id, hive.id)),
        );
      }
    }
  }
  stmts.push(audit(db, user, 'order.cancel', 'order', o.id, { code, restocked: o.stockApplied }));
  return transition(db, code, 'cancelled', stmts);
}

/**
 * แก้หมายเหตุออเดอร์ — prevNote = หมายเหตุที่ฟอร์มเห็นตอนเปิดหน้า: อีกคนแก้หมายเหตุไปก่อน = ไม่ทับ (conflict)
 * เทียบที่ตัวหมายเหตุ ไม่ใช่ updated_at — กดชำระ/ส่งของระหว่างนั้นไม่นับว่าชนกัน
 */
export async function updateOrderNote(
  db: Db,
  user: SessionUser,
  code: string,
  note: string | undefined,
  prevNote?: string,
): Promise<Saved & { latest?: string }> {
  const o = await db.query.orders.findFirst({ where: eq(orders.code, code), columns: { id: true } });
  if (!o) return { ok: false, error: 'ไม่พบออเดอร์' };
  const seen = prevNote === undefined ? undefined : prevNote.replace(/\r\n/g, '\n').trim();
  const [updated] = await db.batch([
    db
      .update(orders)
      .set({ note: note ?? null, ...touch })
      .where(and(eq(orders.id, o.id), seen === undefined ? undefined : sql`coalesce(${orders.note}, '') = ${seen}`))
      .returning({ id: orders.id }),
    auditIfChanged(db, user.id, 'order.note', 'order', o.id),
  ]);
  if (updated.length > 0) return { ok: true };
  const now = await db.query.orders.findFirst({ where: eq(orders.id, o.id), columns: { note: true } });
  return { ok: false, error: CONFLICT_ERROR, conflict: true, latest: now?.note ?? '' };
}

// ---------- ลูกค้า ----------

/**
 * ยอดของลูกค้า นับแบบเดียวกับรายงานและ CSV: เฉพาะออเดอร์ที่ชำระแล้ว/ส่งแล้ว · ยอด = ค่าสินค้า ไม่รวมค่าส่ง
 * (เดิมนับออเดอร์ที่ยังไม่จ่ายและรวมค่าส่ง ตัวเลขจึงไม่ตรงกับหน้ารายงาน)
 * อ้างแถวลูกค้าด้านนอกด้วย "customers.id" ตรง ๆ — ดู sql-correlation.test.ts
 */
const paidCount = sql<number>`(select count(*) from orders o where o.customer_id = customers.id and o.status in ('paid', 'fulfilled'))`;
const paidSpent = sql<number>`coalesce((select sum(i.qty * i.unit_price) from order_items i join orders o on o.id = i.order_id where o.customer_id = customers.id and o.status in ('paid', 'fulfilled')), 0)`;

export async function listCustomers(db: Db, q?: string) {
  const s = q?.replace(/[%_\\]/g, '').trim();
  return db
    .select({
      id: customers.id,
      name: customers.name,
      phone: customers.phone,
      orders: paidCount,
      spent: paidSpent,
      lastOrder: sql<string | null>`(select max(o.ordered_on) from orders o where o.customer_id = customers.id and o.status != 'cancelled')`,
    })
    .from(customers)
    .where(s ? or(like(customers.name, `%${s}%`), like(customers.phone, `%${s}%`)) : (undefined as SQL | undefined))
    .orderBy(desc(paidCount), asc(customers.name));
}

export async function getCustomer(db: Db, id: number) {
  const c = await db.query.customers.findFirst({ where: eq(customers.id, id) });
  if (!c) return null;
  const [paid] = await db.select({ orders: paidCount, spent: paidSpent }).from(customers).where(eq(customers.id, id));
  return { customer: c, orders: await listOrders(db, { customerId: id }), paid: paid ?? { orders: 0, spent: 0 } };
}

/** แก้ข้อมูลลูกค้า — version = updated_at ที่ฟอร์มเห็น: อีกคนแก้ไปก่อน = ไม่ทับ (conflict) */
export async function updateCustomer(db: Db, user: SessionUser, id: number, d: z.output<typeof customerSchema>): Promise<Saved> {
  const c = await db.query.customers.findFirst({ where: eq(customers.id, id), columns: { id: true } });
  if (!c) return { ok: false, error: 'ไม่พบลูกค้า' };
  const [updated] = await db.batch([
    db
      .update(customers)
      .set({ name: d.name, phone: d.phone ?? null, lineName: d.lineName ?? null, address: d.address ?? null, notes: d.notes ?? null, ...touch })
      .where(and(eq(customers.id, id), d.version ? eq(customers.updatedAt, d.version) : undefined))
      .returning({ id: customers.id }),
    auditIfChanged(db, user.id, 'customer.update', 'customer', id),
  ]);
  if (updated.length === 0) return { ok: false, error: CONFLICT_ERROR, conflict: true };
  return { ok: true };
}
