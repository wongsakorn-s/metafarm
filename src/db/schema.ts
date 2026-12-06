import { sql } from 'drizzle-orm';
import { type AnySQLiteColumn, check, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

// วันที่เก็บเป็น ISO 'YYYY-MM-DD' (text), เวลาเก็บเป็น ISO datetime UTC (text)
const timestamps = {
  createdAt: text('created_at')
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  updatedAt: text('updated_at')
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
};

export const HIVE_ORIGINS = ['purchased', 'queen_bred', 'split', 'natural', 'unknown'] as const;
export const HIVE_STATUSES = ['active', 'sold', 'collapsed', 'unknown'] as const;
export const BOX_TYPES = ['metafarm', 'teak_2room', 'log', 'other', 'unknown'] as const;
export const DATE_PRECISIONS = ['day', 'month', 'year'] as const;
export const EVENT_TYPES = ['honey_harvest', 'queen_cell_taken', 'brood_split', 'note', 'status_change'] as const;
export const MEDIA_KINDS = ['passport', 'sale', 'video'] as const;
export const GALLERY_MEDIA_TYPES = ['photo', 'video'] as const;
/** หมวดรูปในหน้า Gallery (เจ้าของฟาร์ม 2026-10-10) — ชื่อหมวดภาษาไทยอยู่ที่ src/lib/gallery.ts */
export const GALLERY_CATEGORIES = ['farm', 'hive_delivery', 'honey_delivery', 'woodshop'] as const;
export const USER_ROLES = ['owner', 'admin', 'staff'] as const;

export const species = sqliteTable('species', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  nameTh: text('name_th').notNull(),
  nameSci: text('name_sci'),
  ...timestamps,
});

/** 🔒 คู่ค้า — หลังบ้านเท่านั้น */
export const suppliers = sqliteTable('suppliers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  phone: text('phone'),
  area: text('area'),
  notes: text('notes'),
  ...timestamps,
});

/** 🔒 ลูกค้า — หลังบ้านเท่านั้น */
export const customers = sqliteTable('customers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  phone: text('phone'),
  lineName: text('line_name'),
  address: text('address'),
  notes: text('notes'),
  ...timestamps,
});

export const hives = sqliteTable(
  'hives',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    code: text('code').notNull(),
    speciesId: integer('species_id')
      .notNull()
      .references(() => species.id),
    origin: text('origin', { enum: HIVE_ORIGINS }).notNull().default('unknown'),
    originPlace: text('origin_place'),
    acquiredOn: text('acquired_on'),
    acquiredOnPrecision: text('acquired_on_precision', { enum: DATE_PRECISIONS }),
    queenBornOn: text('queen_born_on'),
    queenSourceHiveId: integer('queen_source_hive_id').references((): AnySQLiteColumn => hives.id),
    broodSourceHiveId: integer('brood_source_hive_id').references((): AnySQLiteColumn => hives.id),
    boxType: text('box_type', { enum: BOX_TYPES }).notNull().default('unknown'),
    status: text('status', { enum: HIVE_STATUSES }).notNull().default('active'),
    statusChangedOn: text('status_changed_on'),
    collapseReason: text('collapse_reason'),
    publicNote: text('public_note'),
    // 🔒 ฟิลด์หลังบ้าน
    purchasePrice: integer('purchase_price'),
    supplierId: integer('supplier_id').references(() => suppliers.id),
    forSale: integer('for_sale', { mode: 'boolean' }).notNull().default(false),
    salePrice: integer('sale_price'),
    soldPrice: integer('sold_price'),
    soldOn: text('sold_on'),
    customerId: integer('customer_id').references(() => customers.id),
    notes: text('notes'),
    /** คีย์กันสร้างรังซ้ำจากฟอร์ม "เพิ่มรัง" (กดสองครั้ง/ส่งซ้ำตอนเน็ตช้า) — ว่างได้ */
    createKey: text('create_key'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('hives_code_uq').on(t.code),
    uniqueIndex('hives_create_key_uq').on(t.createKey),
    index('hives_status_idx').on(t.status),
    index('hives_for_sale_idx').on(t.forSale),
    // หารังลูก (สมุดพก/หน้ารัง): WHERE queen_source_hive_id = ? OR brood_source_hive_id = ?
    index('hives_queen_src_idx').on(t.queenSourceHiveId),
    index('hives_brood_src_idx').on(t.broodSourceHiveId),
    index('hives_supplier_idx').on(t.supplierId),
    index('hives_customer_idx').on(t.customerId),
  ],
);

export const hiveEvents = sqliteTable(
  'hive_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    hiveId: integer('hive_id')
      .notNull()
      .references(() => hives.id),
    type: text('type', { enum: EVENT_TYPES }).notNull(),
    occurredOn: text('occurred_on').notNull(),
    occurredOnPrecision: text('occurred_on_precision', { enum: DATE_PRECISIONS }).notNull().default('day'),
    honeyMl: integer('honey_ml'),
    propolisG: integer('propolis_g'),
    pollenG: integer('pollen_g'),
    queenCells: integer('queen_cells'),
    targetHiveId: integer('target_hive_id').references(() => hives.id),
    fromStatus: text('from_status', { enum: HIVE_STATUSES }),
    toStatus: text('to_status', { enum: HIVE_STATUSES }),
    note: text('note'),
    isPublic: integer('is_public', { mode: 'boolean' }).notNull().default(true),
    createdBy: integer('created_by').references(() => users.id),
    /** กันบันทึกซ้ำเมื่อกดซ้ำ/เน็ตหลุด และใช้กับ import ที่รันซ้ำได้ */
    idempotencyKey: text('idempotency_key'),
    ...timestamps,
  },
  (t) => [
    index('hive_events_hive_idx').on(t.hiveId, t.occurredOn),
    // หน้าภาพรวม: กิจกรรมล่าสุด (เรียงตามวันที่) และยอดน้ำผึ้งปีนี้ (type + วันที่)
    index('hive_events_occurred_idx').on(t.occurredOn, t.id),
    index('hive_events_type_occurred_idx').on(t.type, t.occurredOn),
    index('hive_events_target_idx').on(t.targetHiveId),
    uniqueIndex('hive_events_idem_uq').on(t.idempotencyKey),
    check(
      'hive_events_amounts_nonneg',
      sql`coalesce(${t.honeyMl},0) >= 0 and coalesce(${t.propolisG},0) >= 0 and coalesce(${t.pollenG},0) >= 0 and coalesce(${t.queenCells},0) >= 0`,
    ),
  ],
);

export const hiveMedia = sqliteTable(
  'hive_media',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    hiveId: integer('hive_id')
      .notNull()
      .references(() => hives.id),
    kind: text('kind', { enum: MEDIA_KINDS }).notNull(),
    /** เลิกใช้แล้ว (migration 0018 เพิ่มไว้ เมื่อเจ้าของขอให้กลับไปใช้รูปขายแยกชุด 2026-10-14) — คอลัมน์ยังอยู่ในฐานข้อมูลจริง ห้ามลบ (migration เพิ่มอย่างเดียว) */
    showInSale: integer('show_in_sale', { mode: 'boolean' }).notNull().default(false),
    r2Key: text('r2_key'),
    youtubeId: text('youtube_id'),
    width: integer('width'),
    height: integer('height'),
    alt: text('alt'),
    sortOrder: integer('sort_order').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    index('hive_media_hive_idx').on(t.hiveId, t.kind, t.sortOrder),
    // /img/* ตรวจสิทธิ์ด้วย r2_key ทุกครั้ง และใช้กันอัปโหลดซ้ำ (ว่างได้สำหรับวิดีโอ)
    uniqueIndex('hive_media_r2_key_uq').on(t.r2Key),
  ],
);

export const products = sqliteTable(
  'products',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    category: text('category', { enum: ['hive_box', 'honey', 'other'] }).notNull(),
    description: text('description'),
    published: integer('published', { mode: 'boolean' }).notNull().default(false),
    /** รูปสินค้าใน R2 (เจ้าของฟาร์มอัปโหลดจากหลังบ้าน) — ว่าง = เว็บแสดงรูปชั่วคราว */
    imageKey: text('image_key'),
    /** วิดีโอหลักของสินค้า (R2 MP4 หรือ YouTube) */
    videoKey: text('video_key'),
    videoYoutubeId: text('video_youtube_id'),
    sortOrder: integer('sort_order').notNull().default(0),
    ...timestamps,
  },
  (t) => [uniqueIndex('products_slug_uq').on(t.slug), index('products_image_key_idx').on(t.imageKey), index('products_video_key_idx').on(t.videoKey)],
);

export const productVariants = sqliteTable(
  'product_variants',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productId: integer('product_id')
      .notNull()
      .references(() => products.id),
    label: text('label').notNull(),
    sizeMl: integer('size_ml'),
    priceThb: integer('price_thb').notNull(),
    /** false = ราคาตัวอย่าง (เว็บจะแสดงป้าย "ราคาตัวอย่าง") — กลายเป็น true เมื่อเจ้าของฟาร์มบันทึกราคาในหลังบ้าน */
    priceConfirmed: integer('price_confirmed', { mode: 'boolean' }).notNull().default(false),
    stockQty: integer('stock_qty').notNull().default(0),
    /** ต้นทุนต่อชิ้น (ใช้คิดกำไร) — สินค้าที่ไม่มีล็อต เช่นรังเปล่า · น้ำผึ้งใช้ต้นทุนตอนบรรจุขวดของล็อตก่อน · ข้อมูลหลังบ้าน */
    unitCost: integer('unit_cost'),
    harvestYearBe: integer('harvest_year_be'),
    sortOrder: integer('sort_order').notNull().default(0),
    /** ซ่อนขนาดที่เลิกขาย (ไม่ลบ — ออเดอร์/การบรรจุเก่าอ้างถึง) · ไม่แสดงบนเว็บ ในฟอร์มออเดอร์ใหม่ และการบรรจุขวด */
    hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
    ...timestamps,
  },
  (t) => [index('product_variants_product_idx').on(t.productId)],
);

export const users = sqliteTable(
  'users',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    email: text('email').notNull(),
    name: text('name').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text('role', { enum: USER_ROLES }).notNull().default('staff'),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    /** รหัสผ่านชั่วคราว (เจ้าของสร้าง/รีเซ็ตให้) → ต้องเปลี่ยนก่อนใช้งานหน้าอื่น */
    mustChangePassword: integer('must_change_password', { mode: 'boolean' }).notNull().default(false),
    ...timestamps,
  },
  (t) => [uniqueIndex('users_email_uq').on(t.email)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    tokenHash: text('token_hash').notNull(),
    expiresAt: text('expires_at').notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex('sessions_token_uq').on(t.tokenHash), index('sessions_user_idx').on(t.userId), index('sessions_expires_idx').on(t.expiresAt)],
);

/** การตั้งค่าที่เจ้าของฟาร์มแก้เองจากหลังบ้าน (ช่องทางติดต่อ, หลักสูตรอบรม) — ดู src/lib/settings.ts */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at')
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});

/** บันทึกการล็อกอินผิด เพื่อจำกัดจำนวนครั้ง (เก็บเฉพาะ hash ของ email+IP) */
export const loginAttempts = sqliteTable(
  'login_attempts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    keyHash: text('key_hash').notNull(),
    at: text('at')
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  },
  (t) => [index('login_attempts_key_idx').on(t.keyHash, t.at)],
);

/**
 * กุญแจ "ทำได้ครั้งเดียว" (Phase 5.3) — ใส่เป็นคำสั่งแรกของ batch ที่ห้ามทำซ้ำ (เช่น ชำระออเดอร์ = ตัดสต็อก)
 * คำขอที่สองที่มาพร้อมกันชน PRIMARY KEY → ทั้ง batch ย้อนกลับ ไม่ตัด/คืนสต็อกซ้ำ · ดู src/server/versioned.ts
 */
export const onceKeys = sqliteTable('once_keys', {
  key: text('key').primaryKey(),
  at: text('at')
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').references(() => users.id),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: integer('entity_id'),
    diff: text('diff', { mode: 'json' }),
    at: text('at')
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  },
  (t) => [index('audit_logs_user_idx').on(t.userId), index('audit_logs_entity_idx').on(t.entity, t.entityId), index('audit_logs_at_idx').on(t.at)],
);

/**
 * สภาพอากาศรายวันที่ฟาร์ม (จาก NASA POWER — ข้อมูลย้อนหลัง ฟรีทุกการใช้งาน)
 * ใช้เทียบกับผลผลิตในหน้า "ผลผลิต + อากาศ" · ดึงเฉพาะวันที่ยังไม่มี (ดู src/server/weather.ts)
 * ค่าที่แหล่งข้อมูลยังไม่มี (เช่นช่วงไม่กี่วันล่าสุด) เป็น null แล้วจะดึงใหม่ภายหลัง
 */
export const weatherDaily = sqliteTable('weather_daily', {
  date: text('date').primaryKey(), // YYYY-MM-DD
  tMax: real('t_max'),
  tMin: real('t_min'),
  rainMm: real('rain_mm'),
  humidity: real('humidity'),
  source: text('source').notNull().default('nasa-power'),
  fetchedAt: text('fetched_at')
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});

// ---------- ขาย (Phase 4.2) — ข้อมูลหลังบ้านทั้งหมด ห้ามแสดงบนเว็บสาธารณะ ----------
export const ORDER_STATUSES = ['awaiting_payment', 'paid', 'fulfilled', 'cancelled'] as const;
// phone เพิ่มใน Phase 5.4 (text enum ใน SQLite ไม่มี CHECK จึงไม่ต้อง migrate)
export const ORDER_CHANNELS = ['line', 'facebook', 'phone', 'farm', 'other'] as const;
export const PAY_METHODS = ['transfer', 'promptpay', 'cash', 'other'] as const;
export const SHIP_METHODS = ['pickup', 'farm_delivery', 'thaipost', 'courier', 'other'] as const;

/** ออเดอร์ · สถานะ: รอชำระ → ชำระแล้ว → ส่งแล้ว (หรือยกเลิก) · ตัดสต็อก/ขายรังตอน "ชำระแล้ว" */
export const orders = sqliteTable(
  'orders',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** S2569-001 (พ.ศ. + ลำดับในปี) */
    code: text('code').notNull(),
    customerId: integer('customer_id').references(() => customers.id),
    channel: text('channel', { enum: ORDER_CHANNELS }).notNull().default('line'),
    orderedOn: text('ordered_on').notNull(),
    status: text('status', { enum: ORDER_STATUSES }).notNull().default('awaiting_payment'),
    paidOn: text('paid_on'),
    payMethod: text('pay_method', { enum: PAY_METHODS }),
    shipMethod: text('ship_method', { enum: SHIP_METHODS }).notNull().default('pickup'),
    shipFee: integer('ship_fee').notNull().default(0),
    trackingNo: text('tracking_no'),
    fulfilledOn: text('fulfilled_on'),
    note: text('note'),
    /** ตัดสต็อก/ขายรังไปแล้วหรือยัง (กันตัดซ้ำ และรู้ว่าต้องคืนตอนยกเลิก) */
    stockApplied: integer('stock_applied', { mode: 'boolean' }).notNull().default(false),
    /** กันสร้างออเดอร์ซ้ำจากการกดสองครั้ง */
    createKey: text('create_key'),
    createdBy: integer('created_by').references(() => users.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('orders_code_uq').on(t.code),
    uniqueIndex('orders_create_key_uq').on(t.createKey),
    index('orders_status_idx').on(t.status, t.orderedOn),
    index('orders_customer_idx').on(t.customerId),
    check('orders_ship_fee_nonneg', sql`${t.shipFee} >= 0`),
  ],
);

/** รายการในออเดอร์ · ชื่อ/ราคาเก็บไว้ ณ ตอนขาย (แก้ชื่อหรือราคาสินค้าทีหลัง ออเดอร์เก่าไม่เปลี่ยน) */
export const orderItems = sqliteTable(
  'order_items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id),
    kind: text('kind', { enum: ['variant', 'hive'] }).notNull(),
    variantId: integer('variant_id').references(() => productVariants.id),
    hiveId: integer('hive_id').references(() => hives.id),
    label: text('label').notNull(),
    qty: integer('qty').notNull().default(1),
    unitPrice: integer('unit_price').notNull(),
    /** รังที่ตั้งขายอยู่ก่อนถูกจอง — คืนค่านี้เมื่อยกเลิก */
    prevForSale: integer('prev_for_sale', { mode: 'boolean' }),
    /** จำนวนที่ตัดสต็อกจริงตอนชำระ (สินค้าทำตามสั่งที่สต็อก 0 ตัดได้ 0) — ยกเลิกแล้วคืนเท่านี้ ไม่สร้างสต็อกเกินจริง */
    stockTaken: integer('stock_taken').notNull().default(0),
    /** เลิกใช้แล้ว (0014): บรรทัดเดียวอาจได้ขวดจากหลายล็อต → ดู order_item_lots · คงคอลัมน์ไว้ (migration เพิ่มอย่างเดียว) */
    lotId: integer('lot_id').references((): AnySQLiteColumn => honeyLots.id),
  },
  (t) => [
    index('order_items_order_idx').on(t.orderId),
    index('order_items_hive_idx').on(t.hiveId),
    index('order_items_variant_idx').on(t.variantId),
    check('order_items_qty_pos', sql`${t.qty} > 0 and ${t.unitPrice} >= 0`),
  ],
);

/**
 * รังที่ผูกกับออเดอร์ (จองไว้ หรือขายตามออเดอร์แล้ว) — หนึ่งรังผูกได้ออเดอร์เดียว (primary key)
 * สร้างพร้อมออเดอร์ใน batch เดียว: สร้างออเดอร์พร้อมกันสองเครื่องด้วยรังเดียวกัน → อีกเครื่องติด UNIQUE ทั้ง batch ย้อนกลับ
 * ลบเมื่อยกเลิกออเดอร์ · ใช้กันการเปลี่ยนสถานะรัง/ตั้งขายด้วยมือระหว่างที่รังผูกกับออเดอร์
 */
export const hiveHolds = sqliteTable(
  'hive_holds',
  {
    hiveId: integer('hive_id')
      .primaryKey()
      .references(() => hives.id),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id),
    at: text('at')
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  },
  (t) => [index('hive_holds_order_idx').on(t.orderId)],
);

// ---------- ล็อตน้ำผึ้ง (Phase 4.3) ----------

/** ล็อต = น้ำผึ้งจากการเก็บหลายครั้งที่รวมกันกรอง/บรรจุ · รหัส H2569-10-1 (พ.ศ.-เดือนที่เก็บ-ลำดับ) ติดบนฉลาก */
export const honeyLots = sqliteTable(
  'honey_lots',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    code: text('code').notNull(),
    harvestedFrom: text('harvested_from').notNull(),
    harvestedTo: text('harvested_to').notNull(),
    totalMl: integer('total_ml').notNull(),
    note: text('note'),
    createKey: text('create_key'),
    createdBy: integer('created_by').references(() => users.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('honey_lots_code_uq').on(t.code),
    uniqueIndex('honey_lots_create_key_uq').on(t.createKey),
    check('honey_lots_ml_pos', sql`${t.totalMl} > 0`),
  ],
);

/** การเก็บน้ำหวานที่รวมอยู่ในล็อต — การเก็บหนึ่งครั้งอยู่ได้ล็อตเดียว */
export const lotSources = sqliteTable(
  'lot_sources',
  {
    lotId: integer('lot_id')
      .notNull()
      .references(() => honeyLots.id),
    eventId: integer('event_id')
      .notNull()
      .references(() => hiveEvents.id),
  },
  (t) => [uniqueIndex('lot_sources_event_uq').on(t.eventId), index('lot_sources_lot_idx').on(t.lotId)],
);

/** การบรรจุขวด: เพิ่มสต็อกของขนาดนั้น · ต้นทุนต่อขวด (ขวด+ฉลาก) ใช้คิดกำไรในขั้น 4.4 — ข้อมูลหลังบ้าน */
export const bottlings = sqliteTable(
  'bottlings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    lotId: integer('lot_id')
      .notNull()
      .references(() => honeyLots.id),
    variantId: integer('variant_id')
      .notNull()
      .references(() => productVariants.id),
    qty: integer('qty').notNull(),
    bottledOn: text('bottled_on').notNull(),
    unitCost: integer('unit_cost'),
    createKey: text('create_key'),
    createdBy: integer('created_by').references(() => users.id),
    ...timestamps,
  },
  (t) => [
    index('bottlings_lot_idx').on(t.lotId, t.variantId),
    uniqueIndex('bottlings_create_key_uq').on(t.createKey),
    check('bottlings_qty_pos', sql`${t.qty} > 0 and coalesce(${t.unitCost}, 0) >= 0`),
  ],
);

/**
 * ขวดที่ออเดอร์ (ชำระแล้ว) ได้จากแต่ละล็อต — บรรทัดเดียวแบ่งได้หลายล็อต (ล็อตเก่าก่อน) · สร้างใน batch ชำระ ลบเมื่อยกเลิก
 * ขวดที่ไม่มีแถวในนี้ = สต็อกที่ใส่มือ ไม่ผูกล็อต
 */
export const orderItemLots = sqliteTable(
  'order_item_lots',
  {
    orderItemId: integer('order_item_id')
      .notNull()
      .references(() => orderItems.id),
    lotId: integer('lot_id')
      .notNull()
      .references(() => honeyLots.id),
    qty: integer('qty').notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderItemId, t.lotId] }), index('order_item_lots_lot_idx').on(t.lotId), check('order_item_lots_qty_pos', sql`${t.qty} > 0`)],
);

/**
 * รูปในหน้า Gallery สาธารณะ (/gallery) — เจ้าของ/แอดมินอัปโหลดที่ /admin/gallery
 * ไฟล์ใน R2: gallery/<หมวด>/<id>.<ext> (+ รูปย่อ thumb/…) · ลบ GPS/EXIF ก่อนเก็บเหมือนรูปรัง
 */
export const galleryPhotos = sqliteTable(
  'gallery_photos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    category: text('category', { enum: GALLERY_CATEGORIES }).notNull(),
    mediaType: text('media_type', { enum: GALLERY_MEDIA_TYPES }).notNull().default('photo'),
    r2Key: text('r2_key').notNull(),
    posterKey: text('poster_key'),
    caption: text('caption'),
    /** มากก่อน = แสดงก่อน (รูปใหม่ได้ค่ามากสุดของหมวด) */
    sortOrder: integer('sort_order').notNull().default(0),
    createdBy: integer('created_by').references(() => users.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('gallery_photos_key_uq').on(t.r2Key),
    index('gallery_photos_cat_idx').on(t.category, t.sortOrder),
    index('gallery_photos_media_type_idx').on(t.mediaType),
  ],
);

/** รูปสินค้า (หลายรูปต่อสินค้า) — รูปแรก (sort_order มากสุด) ซิงก์ไปที่ products.image_key เสมอ เพื่อใช้เป็นรูปปกในการ์ด/รายการ */
export const productPhotos = sqliteTable(
  'product_photos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productId: integer('product_id')
      .notNull()
      .references(() => products.id),
    r2Key: text('r2_key').notNull(),
    /** มากก่อน = แสดงก่อน (รูปใหม่ได้ค่ามากสุดของสินค้า) */
    sortOrder: integer('sort_order').notNull().default(0),
    createdBy: integer('created_by').references(() => users.id),
    ...timestamps,
  },
  (t) => [uniqueIndex('product_photos_key_uq').on(t.r2Key), index('product_photos_product_idx').on(t.productId, t.sortOrder)],
);
