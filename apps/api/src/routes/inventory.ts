/** Stock: stores, items, movements (receive, issue, move) and stock counts. */
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { schema, withScope, writeAudit, type Tx } from '@viking/db';
import {
  AppError,
  averageCostAfterReceipt,
  isLowStock,
  productSchema,
  roundQty,
  stockCountDecisionSchema,
  stockCountSchema,
  stockIssueSchema,
  stockReceiveSchema,
  stockTransferSchema,
  stockValue,
  warehouseSchema,
  type StockMoveKind,
  type StockOwnership,
} from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

export const inventoryRoutes = new Hono<AppEnv>();

const noVendors = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('principal').fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  await next();
});
for (const path of ['/warehouses', '/warehouses/*', '/products', '/products/*', '/stock', '/stock/*']) inventoryRoutes.use(path, noVendors);

const isUniqueViolation = (err: unknown) => (err as { code?: string }).code === '23505' || (err as { cause?: { code?: string } }).cause?.code === '23505';

// ------------------------------------------------------------------ stores
inventoryRoutes.get('/warehouses', requirePermission('inventory:read'), async (c) => {
  const items = await withScope(c.get('deps').db, scopeOf(c.get('principal')), (tx) =>
    tx
      .select({ w: schema.warehouse, branchName: schema.branch.name })
      .from(schema.warehouse)
      .innerJoin(schema.branch, eq(schema.branch.id, schema.warehouse.branchId))
      .orderBy(schema.warehouse.name),
  );
  return c.json({ items: items.map((r) => ({ ...r.w, branchName: r.branchName })) });
});

inventoryRoutes.post('/warehouses', requirePermission('inventory:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, warehouseSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [branch] = await tx.select({ id: schema.branch.id }).from(schema.branch).where(eq(schema.branch.id, input.branchId));
    assertFound(branch, 'Branch');
    const [same] = await tx.select({ id: schema.warehouse.id }).from(schema.warehouse).where(sql`lower(${schema.warehouse.name}) = lower(${input.name})`);
    if (same) throw new AppError('CONFLICT', 'You already have a store with this name');
    const [made] = await tx.insert(schema.warehouse).values({ tenantId, ...input, createdBy: p.userId }).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'warehouse.created', entity: 'warehouse', entityId: made!.id, after: input });
    return made;
  });
  return c.json(row, 201);
});

inventoryRoutes.put('/warehouses/:id', requirePermission('inventory:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, warehouseSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [before] = await tx.select().from(schema.warehouse).where(eq(schema.warehouse.id, id));
    assertFound(before, 'Store');
    const [branch] = await tx.select({ id: schema.branch.id }).from(schema.branch).where(eq(schema.branch.id, input.branchId));
    assertFound(branch, 'Branch');
    const [same] = await tx.select({ id: schema.warehouse.id }).from(schema.warehouse).where(sql`lower(${schema.warehouse.name}) = lower(${input.name}) and ${schema.warehouse.id} <> ${id}`);
    if (same) throw new AppError('CONFLICT', 'You already have a store with this name');
    const [saved] = await tx.update(schema.warehouse).set({ ...input, updatedAt: new Date() }).where(eq(schema.warehouse.id, id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'warehouse.updated', entity: 'warehouse', entityId: id, before, after: input });
    return saved;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ items
inventoryRoutes.get('/products', requirePermission('inventory:read'), async (c) => {
  const items = await withScope(c.get('deps').db, scopeOf(c.get('principal')), (tx) => tx.select().from(schema.product).orderBy(schema.product.name));
  return c.json({ items });
});

inventoryRoutes.post('/products', requirePermission('inventory:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, productSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [same] = await tx.select({ id: schema.product.id }).from(schema.product).where(eq(schema.product.sku, input.sku));
    if (same) throw new AppError('CONFLICT', 'You already have an item with this code');
    const [made] = await tx.insert(schema.product).values({ tenantId, ...input, createdBy: p.userId }).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'product.created', entity: 'product', entityId: made!.id, after: input });
    return made;
  });
  return c.json(row, 201);
});

inventoryRoutes.put('/products/:id', requirePermission('inventory:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, productSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [before] = await tx.select().from(schema.product).where(eq(schema.product.id, id));
    assertFound(before, 'Item');
    const [same] = await tx.select({ id: schema.product.id }).from(schema.product).where(and(eq(schema.product.sku, input.sku), sql`${schema.product.id} <> ${id}`));
    if (same) throw new AppError('CONFLICT', 'You already have an item with this code');
    const [saved] = await tx.update(schema.product).set({ ...input, updatedAt: new Date() }).where(eq(schema.product.id, id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'product.updated', entity: 'product', entityId: id, before, after: input });
    return saved;
  });
  return c.json(row);
});

/** Stock card: every movement of one item, newest first. */
inventoryRoutes.get('/products/:id/ledger', requirePermission('inventory:read'), async (c) => {
  const id = idParam(c);
  const out = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const [product] = await tx.select().from(schema.product).where(eq(schema.product.id, id));
    assertFound(product, 'Item');
    const lines = await tx
      .select({ l: schema.stockLedger, warehouseName: schema.warehouse.name, registrationNo: schema.vehicle.registrationNo, by: schema.appUser.fullName })
      .from(schema.stockLedger)
      .innerJoin(schema.warehouse, eq(schema.warehouse.id, schema.stockLedger.warehouseId))
      .leftJoin(schema.vehicle, eq(schema.vehicle.id, schema.stockLedger.vehicleId))
      .leftJoin(schema.appUser, eq(schema.appUser.id, schema.stockLedger.createdBy))
      .where(eq(schema.stockLedger.productId, id))
      .orderBy(desc(schema.stockLedger.createdAt), desc(schema.stockLedger.kind))
      .limit(300);
    return { product, items: lines.map((r) => ({ ...r.l, warehouseName: r.warehouseName, registrationNo: r.registrationNo, by: r.by })) };
  });
  return c.json(out);
});

// ------------------------------------------------------------------ movements
interface Move {
  tenantId: string;
  warehouseId: string;
  productId: string;
  ownership: StockOwnership;
  kind: StockMoveKind;
  /** Signed: positive adds to the store, negative takes from it. */
  qty: number;
  unitCost?: number | null;
  reference?: string;
  note?: string;
  vehicleId?: string;
  tripId?: string;
  transferId?: string;
  stockCountId?: string;
  idempotencyKey: string;
  userId: string | null;
}

/** Writes one ledger line and moves the balance, under a row lock so two people cannot both take the last unit. */
async function post(tx: Tx, m: Move) {
  await tx
    .insert(schema.stockBalance)
    .values({ tenantId: m.tenantId, warehouseId: m.warehouseId, productId: m.productId, ownership: m.ownership, qty: 0 })
    .onConflictDoNothing();
  const where = and(eq(schema.stockBalance.warehouseId, m.warehouseId), eq(schema.stockBalance.productId, m.productId), eq(schema.stockBalance.ownership, m.ownership));
  const [bal] = await tx.select().from(schema.stockBalance).where(where).for('update');
  const after = roundQty((bal?.qty ?? 0) + m.qty);
  if (after < 0) throw new AppError('CONFLICT', `Only ${bal?.qty ?? 0} in this store`);
  await tx.update(schema.stockBalance).set({ qty: after, updatedAt: new Date() }).where(where);
  const [line] = await tx
    .insert(schema.stockLedger)
    .values({
      tenantId: m.tenantId,
      warehouseId: m.warehouseId,
      productId: m.productId,
      ownership: m.ownership,
      kind: m.kind,
      qty: m.qty,
      balanceAfter: after,
      unitCost: m.unitCost ?? null,
      reference: m.reference ?? null,
      note: m.note ?? null,
      vehicleId: m.vehicleId ?? null,
      tripId: m.tripId ?? null,
      transferId: m.transferId ?? null,
      stockCountId: m.stockCountId ?? null,
      idempotencyKey: m.idempotencyKey,
      createdBy: m.userId,
    })
    .returning();
  return line!;
}

/** The store and the item must exist and be in use. */
async function assertUsable(tx: Tx, warehouseIds: string[], productId: string) {
  const stores = await tx.select({ id: schema.warehouse.id, active: schema.warehouse.active }).from(schema.warehouse).where(inArray(schema.warehouse.id, warehouseIds));
  if (stores.length !== new Set(warehouseIds).size) assertFound(undefined, 'Store');
  if (stores.some((s) => !s.active)) throw new AppError('VALIDATION', 'This store is closed');
  // Locking the item keeps its average cost right when two receipts arrive together.
  const [product] = await tx.select().from(schema.product).where(eq(schema.product.id, productId)).for('update');
  const item = assertFound(product, 'Item');
  if (!item.active) throw new AppError('VALIDATION', 'This item is no longer in use');
  return item;
}

/** A repeat of a movement already recorded (the same key) returns the first one. */
async function alreadyDone(tx: Tx, key: string) {
  const [line] = await tx.select().from(schema.stockLedger).where(eq(schema.stockLedger.idempotencyKey, key));
  return line;
}

async function once<T>(run: () => Promise<{ line: T; repeat: boolean }>, again: () => Promise<T | undefined>) {
  try {
    return await run();
  } catch (err) {
    // Two identical requests at the same moment: the second finds the first's line.
    if (!isUniqueViolation(err)) throw err;
    const line = await again();
    if (!line) throw err;
    return { line, repeat: true };
  }
}

inventoryRoutes.post('/stock/receive', requirePermission('inventory:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, stockReceiveSchema);
  const db = c.get('deps').db;
  const out = await once(
    () =>
      withScope(db, scopeOf(p), async (tx) => {
        const done = await alreadyDone(tx, input.idempotencyKey);
        if (done) return { line: done, repeat: true };
        const item = await assertUsable(tx, [input.warehouseId], input.productId);
        if (input.ownership === 'COMPANY') {
          const [held] = await tx
            .select({ qty: sql<string>`coalesce(sum(${schema.stockBalance.qty}), 0)` })
            .from(schema.stockBalance)
            .where(and(eq(schema.stockBalance.productId, input.productId), eq(schema.stockBalance.ownership, 'COMPANY')));
          const averageCost = averageCostAfterReceipt(Number(held?.qty ?? 0), item.averageCost, input.qty, input.unitCost!);
          await tx.update(schema.product).set({ averageCost, updatedAt: new Date() }).where(eq(schema.product.id, input.productId));
        }
        const line = await post(tx, { tenantId, ...input, kind: 'RECEIPT', unitCost: input.unitCost, userId: p.userId });
        await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'stock.received', entity: 'stock_ledger', entityId: line.id, after: input });
        return { line, repeat: false };
      }),
    () => withScope(db, scopeOf(p), (tx) => alreadyDone(tx, input.idempotencyKey)),
  );
  return c.json(out.line, out.repeat ? 200 : 201);
});

inventoryRoutes.post('/stock/issue', requirePermission('inventory:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, stockIssueSchema);
  const db = c.get('deps').db;
  const out = await once(
    () =>
      withScope(db, scopeOf(p), async (tx) => {
        const done = await alreadyDone(tx, input.idempotencyKey);
        if (done) return { line: done, repeat: true };
        await assertUsable(tx, [input.warehouseId], input.productId);
        if (input.vehicleId) assertFound((await tx.select({ id: schema.vehicle.id }).from(schema.vehicle).where(eq(schema.vehicle.id, input.vehicleId)))[0], 'Vehicle');
        if (input.tripId) assertFound((await tx.select({ id: schema.trip.id }).from(schema.trip).where(eq(schema.trip.id, input.tripId)))[0], 'Trip');
        const line = await post(tx, { tenantId, ...input, qty: -input.qty, kind: 'ISSUE', userId: p.userId });
        await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'stock.issued', entity: 'stock_ledger', entityId: line.id, after: input });
        return { line, repeat: false };
      }),
    () => withScope(db, scopeOf(p), (tx) => alreadyDone(tx, input.idempotencyKey)),
  );
  return c.json(out.line, out.repeat ? 200 : 201);
});

inventoryRoutes.post('/stock/transfer', requirePermission('inventory:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, stockTransferSchema);
  const db = c.get('deps').db;
  const outKey = `${input.idempotencyKey}:out`;
  const out = await once(
    () =>
      withScope(db, scopeOf(p), async (tx) => {
        const done = await alreadyDone(tx, outKey);
        if (done) return { line: done, repeat: true };
        await assertUsable(tx, [input.fromWarehouseId, input.toWarehouseId], input.productId);
        const transferId = randomUUID();
        const common = { tenantId, productId: input.productId, ownership: input.ownership, reference: input.reference, note: input.note, transferId, userId: p.userId };
        // Both halves are in one transaction: stock never leaves one store without reaching the other.
        const line = await post(tx, { ...common, warehouseId: input.fromWarehouseId, qty: -input.qty, kind: 'TRANSFER_OUT', idempotencyKey: outKey });
        await post(tx, { ...common, warehouseId: input.toWarehouseId, qty: input.qty, kind: 'TRANSFER_IN', idempotencyKey: `${input.idempotencyKey}:in` });
        await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'stock.transferred', entity: 'stock_ledger', entityId: line.id, after: input });
        return { line, repeat: false };
      }),
    () => withScope(db, scopeOf(p), (tx) => alreadyDone(tx, outKey)),
  );
  return c.json(out.line, out.repeat ? 200 : 201);
});

// ------------------------------------------------------------------ stock in hand
inventoryRoutes.get('/stock', requirePermission('inventory:read'), async (c) => {
  const warehouseId = z.uuid().optional().safeParse(c.req.query('warehouseId'));
  if (!warehouseId.success) throw new AppError('VALIDATION', 'Check the store');
  const out = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const products = await tx.select().from(schema.product).orderBy(schema.product.name);
    const balances = await tx.select().from(schema.stockBalance);
    return { products, balances };
  });
  const companyTotal = new Map<string, number>();
  for (const b of out.balances) if (b.ownership === 'COMPANY') companyTotal.set(b.productId, roundQty((companyTotal.get(b.productId) ?? 0) + b.qty));
  const shown = out.balances.filter((b) => !warehouseId.data || b.warehouseId === warehouseId.data);
  const items = out.products
    .map((pr) => {
      const mine = shown.filter((b) => b.productId === pr.id);
      const company = roundQty(mine.filter((b) => b.ownership === 'COMPANY').reduce((s, b) => s + b.qty, 0));
      const custody = roundQty(mine.filter((b) => b.ownership === 'CUSTODY').reduce((s, b) => s + b.qty, 0));
      return {
        productId: pr.id,
        sku: pr.sku,
        name: pr.name,
        unit: pr.unit,
        active: pr.active,
        reorderLevel: pr.reorderLevel,
        averageCost: pr.averageCost,
        companyQty: company,
        custodyQty: custody,
        value: stockValue(company, pr.averageCost),
        // Low stock looks at every store together, whichever store is on screen.
        low: pr.active && isLowStock(companyTotal.get(pr.id) ?? 0, pr.reorderLevel),
        byStore: mine.filter((b) => b.qty > 0).map((b) => ({ warehouseId: b.warehouseId, ownership: b.ownership, qty: b.qty })),
      };
    })
    .filter((i) => i.active || i.companyQty > 0 || i.custodyQty > 0);
  return c.json({
    summary: { items: items.length, value: Math.round(items.reduce((s, i) => s + i.value, 0) * 100) / 100, low: items.filter((i) => i.low).length },
    items,
  });
});

// ------------------------------------------------------------------ counts
inventoryRoutes.get('/stock/counts', requirePermission('inventory:read'), async (c) => {
  const status = z.enum(['PENDING', 'APPROVED', 'REJECTED']).default('PENDING').safeParse(c.req.query('status'));
  if (!status.success) throw new AppError('VALIDATION', 'Unknown status');
  const p = c.get('principal');
  const rows = await withScope(c.get('deps').db, scopeOf(p), (tx) =>
    tx
      .select({ sc: schema.stockCount, sku: schema.product.sku, productName: schema.product.name, unit: schema.product.unit, warehouseName: schema.warehouse.name, countedByName: schema.appUser.fullName })
      .from(schema.stockCount)
      .innerJoin(schema.product, eq(schema.product.id, schema.stockCount.productId))
      .innerJoin(schema.warehouse, eq(schema.warehouse.id, schema.stockCount.warehouseId))
      .leftJoin(schema.appUser, eq(schema.appUser.id, schema.stockCount.countedBy))
      .where(eq(schema.stockCount.status, status.data))
      .orderBy(desc(schema.stockCount.createdAt))
      .limit(200),
  );
  return c.json({
    items: rows.map((r) => ({ ...r.sc, sku: r.sku, productName: r.productName, unit: r.unit, warehouseName: r.warehouseName, countedByName: r.countedByName, difference: roundQty(r.sc.countedQty - r.sc.systemQty), mine: r.sc.countedBy === p.userId })),
  });
});

inventoryRoutes.post('/stock/counts', requirePermission('inventory:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, stockCountSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    await assertUsable(tx, [input.warehouseId], input.productId);
    const same = and(eq(schema.stockCount.warehouseId, input.warehouseId), eq(schema.stockCount.productId, input.productId), eq(schema.stockCount.ownership, input.ownership));
    const [open] = await tx.select({ id: schema.stockCount.id }).from(schema.stockCount).where(and(same, eq(schema.stockCount.status, 'PENDING')));
    if (open) throw new AppError('CONFLICT', 'A count of this item in this store is already waiting for approval');
    const [bal] = await tx
      .select({ qty: schema.stockBalance.qty })
      .from(schema.stockBalance)
      .where(and(eq(schema.stockBalance.warehouseId, input.warehouseId), eq(schema.stockBalance.productId, input.productId), eq(schema.stockBalance.ownership, input.ownership)));
    const systemQty = bal?.qty ?? 0;
    if (roundQty(input.countedQty - systemQty) === 0) return { matches: true as const, systemQty };
    const [made] = await tx.insert(schema.stockCount).values({ tenantId, ...input, note: input.note ?? null, systemQty, countedBy: p.userId! }).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'stock_count.recorded', entity: 'stock_count', entityId: made!.id, after: { ...input, systemQty } });
    return { matches: false as const, count: made };
  });
  // A count that agrees with the books needs no approval and changes nothing.
  return row.matches ? c.json({ matches: true, systemQty: row.systemQty }) : c.json({ matches: false, count: row.count }, 201);
});

async function decide(tx: Tx, id: string, userId: string | null) {
  const [found] = await tx.select().from(schema.stockCount).where(eq(schema.stockCount.id, id)).for('update');
  const count = assertFound(found, 'Stock count');
  if (count.status !== 'PENDING') throw new AppError('CONFLICT', 'This count has already been decided');
  if (count.countedBy === userId) throw new AppError('FORBIDDEN', 'Someone else must decide a count you made');
  return count;
}

inventoryRoutes.post('/stock/counts/:id/approve', requirePermission('inventory:approve'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { note } = await parseBody(c, stockCountDecisionSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const count = await decide(tx, id, p.userId);
    const [bal] = await tx
      .select({ qty: schema.stockBalance.qty })
      .from(schema.stockBalance)
      .where(and(eq(schema.stockBalance.warehouseId, count.warehouseId), eq(schema.stockBalance.productId, count.productId), eq(schema.stockBalance.ownership, count.ownership)));
    // Stock may have moved since the count; the books are set to what was counted.
    const diff = roundQty(count.countedQty - (bal?.qty ?? 0));
    if (diff !== 0) {
      await post(tx, { tenantId, warehouseId: count.warehouseId, productId: count.productId, ownership: count.ownership as StockOwnership, kind: 'ADJUSTMENT', qty: diff, note: count.note ?? 'Stock count', stockCountId: id, idempotencyKey: `count:${id}`, userId: p.userId });
    }
    const [saved] = await tx.update(schema.stockCount).set({ status: 'APPROVED', decidedBy: p.userId, decidedAt: new Date(), decisionNote: note ?? null }).where(eq(schema.stockCount.id, id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'stock_count.approved', entity: 'stock_count', entityId: id, after: { adjustedBy: diff, note } });
    return saved;
  });
  return c.json(row);
});

inventoryRoutes.post('/stock/counts/:id/reject', requirePermission('inventory:approve'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { note } = await parseBody(c, stockCountDecisionSchema);
  if (!note) throw new AppError('VALIDATION', 'Say why the count is rejected');
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    await decide(tx, id, p.userId);
    const [saved] = await tx.update(schema.stockCount).set({ status: 'REJECTED', decidedBy: p.userId, decidedAt: new Date(), decisionNote: note }).where(eq(schema.stockCount.id, id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'stock_count.rejected', entity: 'stock_count', entityId: id, after: { note } });
    return saved;
  });
  return c.json(row);
});
