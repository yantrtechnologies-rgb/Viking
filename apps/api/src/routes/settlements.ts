import { and, asc, desc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { enqueueEvent, schema, withScope, writeAudit, type Tx } from '@viking/db';
import {
  AppError,
  computeSettlement,
  financialYear,
  leaseTermsSchema,
  ownerAdvanceSchema,
  settlementCancelSchema,
  settlementDraftSchema,
  settlementPaySchema,
  tdsRate,
  type LeaseBasis,
} from '@viking/domain';
import type { AppEnv, Principal } from '../context.js';
import { assertFound, idParam, parseBody, onceOnly } from '../http.js';
import { nextDocumentNumber, todayIst } from '../ledger.js';
import { scopeOf, tenantOf } from '../middleware.js';

export const settlementRoutes = new Hono<AppEnv>();

type Perm = 'settlement:read' | 'settlement:write' | 'settlement:approve';
function need(p: Principal, perm: Perm) {
  if (!p.tenantId || !p.permissions.has(perm)) throw new AppError('FORBIDDEN', `Missing permission ${perm}`);
  if (p.fleetOwnerId && perm !== 'settlement:read') throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
}

const istDate = (col: unknown) => sql<string>`((${col}) at time zone 'Asia/Kolkata')::date`;
const SETTLED_STATUSES = ['POD_VERIFIED', 'INVOICED', 'PAID', 'CLOSED'];

// ------------------------------------------------------------------ lease terms
settlementRoutes.get('/fleet-owners/:id/lease-terms', async (c) => {
  const p = c.get('principal');
  need(p, 'settlement:read');
  const id = idParam(c);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [owner] = await tx.select().from(schema.fleetOwner).where(eq(schema.fleetOwner.id, id));
    assertFound(owner, 'Fleet owner');
    const [terms] = await tx.select().from(schema.leaseTerms).where(eq(schema.leaseTerms.ownerId, id));
    return { terms: terms ?? null, tdsRate: terms ? tdsRate(owner!, terms.tdsDeclaration) : tdsRate(owner!, false), owner: { ownerType: owner!.ownerType, pan: owner!.pan } };
  });
  return c.json(row);
});

settlementRoutes.put('/fleet-owners/:id/lease-terms', async (c) => {
  const p = c.get('principal');
  need(p, 'settlement:write');
  const tenantId = tenantOf(p);
  const ownerId = idParam(c);
  const input = await parseBody(c, leaseTermsSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [owner] = await tx.select().from(schema.fleetOwner).where(eq(schema.fleetOwner.id, ownerId));
    assertFound(owner, 'Fleet owner');
    const [current] = await tx.select().from(schema.leaseTerms).where(eq(schema.leaseTerms.ownerId, ownerId)).for('update');
    const { version, ...v } = input;
    const values = {
      basis: v.basis,
      sharePct: v.basis === 'REVENUE_SHARE' ? v.sharePct! : null,
      perTripAmount: v.basis === 'PER_TRIP' ? v.perTripAmount! : null,
      monthlyRent: v.basis === 'FIXED_MONTHLY' ? v.monthlyRent! : null,
      deductFuel: v.deductFuel,
      deductCategories: v.deductCategories,
      tdsDeclaration: v.tdsDeclaration,
      effectiveFrom: v.effectiveFrom,
      notes: v.notes ?? null,
    };
    let saved;
    if (!current) {
      [saved] = await tx.insert(schema.leaseTerms).values({ tenantId, ownerId, ...values }).returning();
    } else {
      if (current.version !== version) throw new AppError('CONFLICT', 'The lease terms were changed by someone else; reload and try again');
      [saved] = await tx.update(schema.leaseTerms).set({ ...values, updatedAt: new Date(), version: current.version + 1 }).where(eq(schema.leaseTerms.ownerId, ownerId)).returning();
    }
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'lease_terms.saved', entity: 'fleet_owner', entityId: ownerId, before: current ?? null, after: values });
    return saved!;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ advances
settlementRoutes.get('/fleet-owners/:id/advances', async (c) => {
  const p = c.get('principal');
  need(p, 'settlement:read');
  const ownerId = idParam(c);
  const items = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [owner] = await tx.select({ id: schema.fleetOwner.id }).from(schema.fleetOwner).where(eq(schema.fleetOwner.id, ownerId));
    assertFound(owner, 'Fleet owner');
    const rows = await tx.select().from(schema.fleetOwnerAdvance).where(eq(schema.fleetOwnerAdvance.ownerId, ownerId)).orderBy(desc(schema.fleetOwnerAdvance.paidOn));
    const settled = rows.length
      ? await tx
          .select({ advanceId: schema.settlementLine.advanceId, settlementNo: schema.settlement.settlementNo, status: schema.settlement.status })
          .from(schema.settlementLine)
          .innerJoin(schema.settlement, and(eq(schema.settlement.id, schema.settlementLine.settlementId), eq(schema.settlement.tenantId, schema.settlementLine.tenantId)))
          .where(and(inArray(schema.settlementLine.advanceId, rows.map((r) => r.id)), eq(schema.settlementLine.active, true)))
      : [];
    return rows.map((r) => {
      const s = settled.find((x) => x.advanceId === r.id);
      return { ...r, settledIn: s && s.status !== 'DRAFT' ? s.settlementNo : null };
    });
  });
  return c.json({ items });
});

settlementRoutes.post('/fleet-owners/:id/advances', async (c) => {
  const p = c.get('principal');
  need(p, 'settlement:write');
  const tenantId = tenantOf(p);
  const ownerId = idParam(c);
  const input = await parseBody(c, ownerAdvanceSchema);
  if (input.paidOn > todayIst()) throw new AppError('VALIDATION', 'The date paid cannot be in the future');
  const result = await onceOnly(() => withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [dup] = await tx.select().from(schema.fleetOwnerAdvance).where(eq(schema.fleetOwnerAdvance.idempotencyKey, input.idempotencyKey));
    if (dup) return { row: dup, replay: true };
    const [owner] = await tx.select().from(schema.fleetOwner).where(eq(schema.fleetOwner.id, ownerId));
    assertFound(owner, 'Fleet owner');
    const [row] = await tx.insert(schema.fleetOwnerAdvance).values({ tenantId, ownerId, ...input, createdBy: p.userId }).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'owner_advance.paid', entity: 'fleet_owner_advance', entityId: row!.id, after: { ownerId, ...input } });
    return { row: row!, replay: false };
  }));
  return c.json(result.row, result.replay ? 200 : 201);
});

// ------------------------------------------------------------------ calculation
/** Works out (or re-works) a draft's lines and totals from what is unsettled up to the period end. */
async function calculate(tx: Tx, tenantId: string, settlementId: string, ownerId: string, periodFrom: string, periodTo: string) {
  const [owner] = await tx.select().from(schema.fleetOwner).where(eq(schema.fleetOwner.id, ownerId));
  const [terms] = await tx.select().from(schema.leaseTerms).where(eq(schema.leaseTerms.ownerId, ownerId));
  if (!terms) throw new AppError('VALIDATION', `Set the lease terms for ${owner?.name ?? 'this fleet owner'} first`);
  if (periodTo < terms.effectiveFrom) throw new AppError('VALIDATION', `The lease terms start on ${terms.effectiveFrom}`);
  const since = terms.effectiveFrom;

  // Trips on the owner's trucks whose delivery is verified, ended by the period end, never settled.
  const trips = terms.basis === 'FIXED_MONTHLY' ? [] : await tx
    .select({ id: schema.trip.id, tripNo: schema.trip.tripNo, freight: schema.trip.freightAmount, registrationNo: schema.vehicle.registrationNo, endedOn: istDate(schema.trip.actualEnd) })
    .from(schema.trip)
    .leftJoin(schema.vehicle, and(eq(schema.vehicle.id, schema.trip.vehicleId), eq(schema.vehicle.tenantId, schema.trip.tenantId)))
    .where(
      and(
        eq(schema.trip.ownerId, ownerId),
        inArray(schema.trip.status, SETTLED_STATUSES),
        sql`${istDate(schema.trip.actualEnd)} between ${since} and ${periodTo}`,
        sql`not exists (select 1 from settlement_line l where l.trip_id = ${schema.trip.id} and l.kind = 'EARNING' and l.active and l.settlement_id <> ${settlementId})`,
      ),
    )
    .orderBy(asc(schema.trip.actualEnd));
  const vehicles = terms.basis === 'FIXED_MONTHLY'
    ? await tx.select({ id: schema.vehicle.id, registrationNo: schema.vehicle.registrationNo }).from(schema.vehicle).where(and(eq(schema.vehicle.ownerId, ownerId), ne(schema.vehicle.status, 'INACTIVE'))).orderBy(asc(schema.vehicle.registrationNo))
    : [];
  const fuel = !terms.deductFuel ? [] : await tx
    .select({ id: schema.fuelEntry.id, filledOn: istDate(schema.fuelEntry.filledAt), amount: schema.fuelEntry.amount, litres: schema.fuelEntry.litres, registrationNo: schema.vehicle.registrationNo })
    .from(schema.fuelEntry)
    .innerJoin(schema.vehicle, and(eq(schema.vehicle.id, schema.fuelEntry.vehicleId), eq(schema.vehicle.tenantId, schema.fuelEntry.tenantId)))
    .where(
      and(
        eq(schema.fuelEntry.ownerId, ownerId),
        eq(schema.fuelEntry.status, 'APPROVED'),
        sql`${istDate(schema.fuelEntry.filledAt)} between ${since} and ${periodTo}`,
        sql`not exists (select 1 from settlement_line l where l.fuel_entry_id = ${schema.fuelEntry.id} and l.active and l.settlement_id <> ${settlementId})`,
      ),
    )
    .orderBy(asc(schema.fuelEntry.filledAt));
  const expenses = !terms.deductCategories.length ? [] : await tx
    .select({ id: schema.expense.id, category: schema.expense.category, amount: schema.expense.amount, incurredOn: istDate(schema.expense.incurredAt), description: schema.expense.description, tripNo: schema.trip.tripNo, registrationNo: schema.vehicle.registrationNo })
    .from(schema.expense)
    .leftJoin(schema.trip, and(eq(schema.trip.id, schema.expense.tripId), eq(schema.trip.tenantId, schema.expense.tenantId)))
    .leftJoin(schema.vehicle, and(eq(schema.vehicle.id, schema.expense.vehicleId), eq(schema.vehicle.tenantId, schema.expense.tenantId)))
    .where(
      and(
        eq(schema.expense.ownerId, ownerId),
        eq(schema.expense.status, 'APPROVED'),
        eq(schema.expense.recoverable, false),
        ne(schema.expense.paidBy, 'FLEET_OWNER'),
        inArray(schema.expense.category, terms.deductCategories),
        sql`${istDate(schema.expense.incurredAt)} between ${since} and ${periodTo}`,
        sql`not exists (select 1 from settlement_line l where l.expense_id = ${schema.expense.id} and l.active and l.settlement_id <> ${settlementId})`,
      ),
    )
    .orderBy(asc(schema.expense.incurredAt));
  const advances = await tx
    .select()
    .from(schema.fleetOwnerAdvance)
    .where(
      and(
        eq(schema.fleetOwnerAdvance.ownerId, ownerId),
        lte(schema.fleetOwnerAdvance.paidOn, periodTo),
        sql`not exists (select 1 from settlement_line l where l.advance_id = ${schema.fleetOwnerAdvance.id} and l.active and l.settlement_id <> ${settlementId})`,
      ),
    )
    .orderBy(asc(schema.fleetOwnerAdvance.paidOn));
  const fy = financialYear(periodTo);
  const earlier = await tx
    .select({ gross: schema.settlement.gross, tds: schema.settlement.tds, periodTo: schema.settlement.periodTo })
    .from(schema.settlement)
    .where(and(eq(schema.settlement.ownerId, ownerId), inArray(schema.settlement.status, ['APPROVED', 'PAID']), ne(schema.settlement.id, settlementId)));
  const earnedEarlierThisYear = earlier.filter((s) => financialYear(s.periodTo) === fy).reduce((s, x) => s + x.gross, 0);
  const tdsEarlierThisYear = earlier.filter((s) => financialYear(s.periodTo) === fy).reduce((s, x) => s + x.tds, 0);

  const label = (cat: string) => cat.charAt(0) + cat.slice(1).toLowerCase().replace(/_/g, ' ');
  const result = computeSettlement({
    terms: { basis: terms.basis as LeaseBasis, sharePct: terms.sharePct, perTripAmount: terms.perTripAmount, monthlyRent: terms.monthlyRent },
    periodFrom,
    periodTo,
    trips: trips.map((t) => ({ ...t, endedOn: String(t.endedOn) })),
    vehicles,
    fuel: fuel.map((f) => ({ ...f, filledOn: String(f.filledOn) })),
    expenses: expenses.map((e) => ({
      id: e.id,
      category: e.category,
      amount: e.amount,
      incurredOn: String(e.incurredOn),
      label: [label(e.category), e.tripNo ? `trip ${e.tripNo}` : e.registrationNo, e.description].filter(Boolean).join(', '),
    })),
    advances: advances.map((a) => ({ id: a.id, kind: a.kind as 'ADVANCE' | 'CARRY_FORWARD', paidOn: a.paidOn, amount: a.amount, reference: a.reference })),
    tdsRatePct: tdsRate(owner!, terms.tdsDeclaration),
    earnedEarlierThisYear,
    tdsEarlierThisYear,
  });

  await tx.delete(schema.settlementLine).where(eq(schema.settlementLine.settlementId, settlementId));
  if (result.lines.length) {
    await tx.insert(schema.settlementLine).values(
      result.lines.map((l, i) => ({
        tenantId,
        settlementId,
        ownerId,
        seq: i + 1,
        kind: l.kind,
        tripId: l.ref.tripId ?? null,
        vehicleId: l.ref.vehicleId ?? null,
        fuelEntryId: l.ref.fuelEntryId ?? null,
        expenseId: l.ref.expenseId ?? null,
        advanceId: l.ref.advanceId ?? null,
        description: l.description,
        amount: l.amount,
      })),
    );
  }
  const [row] = await tx
    .update(schema.settlement)
    .set({
      basis: terms.basis,
      terms: { basis: terms.basis, sharePct: terms.sharePct, perTripAmount: terms.perTripAmount, monthlyRent: terms.monthlyRent, deductFuel: terms.deductFuel, deductCategories: terms.deductCategories, tdsDeclaration: terms.tdsDeclaration } as never,
      gross: result.gross,
      fuel: result.fuel,
      expenses: result.expenses,
      advances: result.advances,
      tdsRate: result.tdsRate,
      tds: result.tds,
      net: result.net,
      skippedTrips: result.skippedTrips,
      updatedAt: new Date(),
    })
    .where(eq(schema.settlement.id, settlementId))
    .returning();
  return row!;
}

async function loadSettlement(tx: Tx, id: string, lock = false) {
  const q = tx.select().from(schema.settlement).where(eq(schema.settlement.id, id));
  const [row] = lock ? await q.for('update') : await q;
  return assertFound(row, 'Settlement');
}

function checkVersion(row: { version: number }, version: number) {
  if (row.version !== version) throw new AppError('CONFLICT', 'This settlement was changed by someone else; reload and try again');
}

// ------------------------------------------------------------------ drafts
settlementRoutes.post('/settlements', async (c) => {
  const p = c.get('principal');
  need(p, 'settlement:write');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, settlementDraftSchema);
  if (input.periodTo > todayIst()) throw new AppError('VALIDATION', 'A settlement period cannot end in the future');
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    // The owner row lock serialises settlements for one owner, so periods cannot overlap.
    const [owner] = await tx.select().from(schema.fleetOwner).where(eq(schema.fleetOwner.id, input.ownerId)).for('update');
    assertFound(owner, 'Fleet owner');
    const [overlap] = await tx
      .select({ settlementNo: schema.settlement.settlementNo, periodFrom: schema.settlement.periodFrom, periodTo: schema.settlement.periodTo })
      .from(schema.settlement)
      .where(and(eq(schema.settlement.ownerId, input.ownerId), ne(schema.settlement.status, 'CANCELLED'), lte(schema.settlement.periodFrom, input.periodTo), gte(schema.settlement.periodTo, input.periodFrom)))
      .limit(1);
    if (overlap) throw new AppError('CONFLICT', `${overlap.settlementNo ?? 'A draft'} already covers ${overlap.periodFrom} to ${overlap.periodTo}`);
    const [draft] = await tx
      .insert(schema.settlement)
      .values({ tenantId, ownerId: input.ownerId, periodFrom: input.periodFrom, periodTo: input.periodTo, basis: 'REVENUE_SHARE', terms: {} as never, preparedBy: p.userId })
      .returning();
    const calculated = await calculate(tx, tenantId, draft!.id, input.ownerId, input.periodFrom, input.periodTo);
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'settlement.drafted', entity: 'settlement', entityId: draft!.id, after: { ...input, net: calculated.net } });
    return calculated;
  });
  return c.json(row, 201);
});

settlementRoutes.post('/settlements/:id/recalculate', async (c) => {
  const p = c.get('principal');
  need(p, 'settlement:write');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, z.object({ version: z.number().int().positive() }));
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const current = await loadSettlement(tx, id, true);
    if (current.status !== 'DRAFT') throw new AppError('CONFLICT', 'Only a draft can be recalculated');
    checkVersion(current, input.version);
    await calculate(tx, tenantId, id, current.ownerId, current.periodFrom, current.periodTo);
    const [saved] = await tx.update(schema.settlement).set({ version: current.version + 1, preparedBy: p.userId }).where(eq(schema.settlement.id, id)).returning();
    return saved!;
  });
  return c.json(row);
});

settlementRoutes.delete('/settlements/:id', async (c) => {
  const p = c.get('principal');
  need(p, 'settlement:write');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const current = await loadSettlement(tx, id, true);
    if (current.status !== 'DRAFT') throw new AppError('CONFLICT', 'Only a draft can be discarded; cancel an approved settlement instead');
    await tx.delete(schema.settlement).where(eq(schema.settlement.id, id));
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'settlement.draft_discarded', entity: 'settlement', entityId: id, before: { net: current.net } });
  });
  return c.body(null, 204);
});

// ------------------------------------------------------------------ approve, pay, cancel
settlementRoutes.post('/settlements/:id/approve', async (c) => {
  const p = c.get('principal');
  need(p, 'settlement:approve');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, z.object({ version: z.number().int().positive() }));
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const current = await loadSettlement(tx, id, true);
    if (current.status !== 'DRAFT') throw new AppError('CONFLICT', 'This settlement is already approved');
    checkVersion(current, input.version);
    if (current.preparedBy === p.userId) throw new AppError('FORBIDDEN', 'Someone other than the person who prepared it must approve it');
    // The approver must approve the figures they saw: anything new since then sends it back for review.
    const fresh = await calculate(tx, tenantId, id, current.ownerId, current.periodFrom, current.periodTo);
    if (Math.round(fresh.net * 100) !== Math.round(current.net * 100) || Math.round(fresh.gross * 100) !== Math.round(current.gross * 100)) {
      await tx.update(schema.settlement).set({ version: current.version + 1 }).where(eq(schema.settlement.id, id));
      return { changed: true as const };
    }
    const settlementNo = await nextDocumentNumber(tx, tenantId, 'SETTLEMENT', 'LS', current.periodTo);
    const today = todayIst();
    // Nothing to pay: close it now; if the owner ends up owing, carry that into the next settlement.
    const closeNow = fresh.net <= 0;
    const [approved] = await tx
      .update(schema.settlement)
      .set({
        settlementNo,
        status: closeNow ? 'PAID' : 'APPROVED',
        approvedBy: p.userId,
        approvedAt: new Date(),
        ...(closeNow ? { paidOn: today, payMode: fresh.net < 0 ? 'CARRIED_FORWARD' : 'NONE', paidBy: p.userId } : {}),
        version: current.version + 1,
      })
      .where(eq(schema.settlement.id, id))
      .returning();
    if (fresh.net < 0) {
      await tx.insert(schema.fleetOwnerAdvance).values({
        tenantId,
        ownerId: current.ownerId,
        idempotencyKey: `carry-${id}`,
        kind: 'CARRY_FORWARD',
        paidOn: current.periodTo,
        amount: -fresh.net,
        reference: settlementNo,
        notes: `Owed from settlement ${settlementNo}`,
        fromSettlement: id,
        createdBy: p.userId,
      });
    }
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'settlement.approved', entity: 'settlement', entityId: id, after: { settlementNo, gross: fresh.gross, tds: fresh.tds, net: fresh.net } });
    await enqueueEvent(tx, tenantId, 'settlement.approved', { settlementId: id, settlementNo, ownerId: current.ownerId, net: fresh.net, tds: fresh.tds });
    return { changed: false as const, row: approved! };
  });
  if (row.changed) throw new AppError('CONFLICT', 'New trips, fuel, expenses or advances changed the figures; review the settlement again before approving');
  return c.json(row.row);
});

settlementRoutes.post('/settlements/:id/pay', async (c) => {
  const p = c.get('principal');
  need(p, 'settlement:approve');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, settlementPaySchema);
  if (input.paidOn > todayIst()) throw new AppError('VALIDATION', 'The date paid cannot be in the future');
  if (input.mode === 'CHEQUE' && !input.reference) throw new AppError('VALIDATION', 'Enter the cheque number');
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const current = await loadSettlement(tx, id, true);
    if (current.status !== 'APPROVED') throw new AppError('CONFLICT', current.status === 'DRAFT' ? 'Approve the settlement before paying it' : 'This settlement is already closed');
    checkVersion(current, input.version);
    const [paid] = await tx
      .update(schema.settlement)
      .set({ status: 'PAID', paidOn: input.paidOn, payMode: input.mode, payReference: input.reference, paidBy: p.userId, version: current.version + 1 })
      .where(eq(schema.settlement.id, id))
      .returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'settlement.paid', entity: 'settlement', entityId: id, after: { paidOn: input.paidOn, mode: input.mode, reference: input.reference ?? null, net: current.net } });
    await enqueueEvent(tx, tenantId, 'settlement.paid', { settlementId: id, settlementNo: current.settlementNo, net: current.net });
    return paid!;
  });
  return c.json(row);
});

settlementRoutes.post('/settlements/:id/cancel', async (c) => {
  const p = c.get('principal');
  need(p, 'settlement:approve');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, settlementCancelSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const current = await loadSettlement(tx, id, true);
    if (current.status !== 'APPROVED') throw new AppError('CONFLICT', current.status === 'PAID' ? 'A paid settlement cannot be cancelled; settle the difference in the next one' : 'Discard a draft instead of cancelling it');
    checkVersion(current, input.version);
    const [cancelled] = await tx
      .update(schema.settlement)
      .set({ status: 'CANCELLED', cancelReason: input.reason, cancelledBy: p.userId, cancelledAt: new Date(), version: current.version + 1 })
      .where(eq(schema.settlement.id, id))
      .returning();
    await tx.update(schema.settlementLine).set({ active: false }).where(eq(schema.settlementLine.settlementId, id));
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'settlement.cancelled', entity: 'settlement', entityId: id, after: { reason: input.reason } });
    return cancelled!;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ read
settlementRoutes.get('/settlements', async (c) => {
  const p = c.get('principal');
  need(p, 'settlement:read');
  const ownerId = z.uuid().optional().catch(undefined).parse(c.req.query('ownerId'));
  const status = z.enum(['DRAFT', 'APPROVED', 'PAID', 'CANCELLED']).optional().catch(undefined).parse(c.req.query('status'));
  const items = await withScope(c.get('deps').db, scopeOf(p), (tx) =>
    tx
      .select({ settlement: schema.settlement, ownerName: schema.fleetOwner.name })
      .from(schema.settlement)
      .innerJoin(schema.fleetOwner, and(eq(schema.fleetOwner.id, schema.settlement.ownerId), eq(schema.fleetOwner.tenantId, schema.settlement.tenantId)))
      .where(and(ownerId ? eq(schema.settlement.ownerId, ownerId) : undefined, status ? eq(schema.settlement.status, status) : undefined))
      .orderBy(desc(schema.settlement.periodTo), desc(schema.settlement.createdAt))
      .limit(300),
  );
  return c.json({ items: items.map((r) => ({ ...r.settlement, ownerName: r.ownerName })) });
});

settlementRoutes.get('/settlements/:id', async (c) => {
  const p = c.get('principal');
  need(p, 'settlement:read');
  const id = idParam(c);
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const s = await loadSettlement(tx, id);
    const [owner] = await tx.select({ name: schema.fleetOwner.name, pan: schema.fleetOwner.pan, ownerType: schema.fleetOwner.ownerType, address: schema.fleetOwner.address }).from(schema.fleetOwner).where(eq(schema.fleetOwner.id, s.ownerId));
    const lines = await tx.select().from(schema.settlementLine).where(eq(schema.settlementLine.settlementId, id)).orderBy(asc(schema.settlementLine.seq));
    const [billing] = await tx.select({ legalName: schema.billingSettings.legalName }).from(schema.billingSettings);
    return { ...s, owner, lines, company: billing?.legalName ?? null };
  });
  return c.json(result);
});
