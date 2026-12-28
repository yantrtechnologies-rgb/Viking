import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { enqueueEvent, schema, withScope, writeAudit, type Tx } from '@viking/db';
import {
  amountInWords,
  AppError,
  hasFeature,
  billingSettingsSchema,
  computeInvoice,
  financialYear,
  gstinState,
  invoiceCancelSchema,
  invoiceDraftSchema,
  invoiceIssueSchema,
  invoiceNumber,
  invoiceUpdateSchema,
  type GstRegime,
  type InvoiceLineInput,
  detentionLineText,
} from '@viking/domain';
import { detentionOf, tripsDetention, type TripDetention } from '../detention.js';
import type { AppEnv, Principal } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { invoiceBalances, paymentState } from '../ledger.js';
import { scopeOf, tenantOf } from '../middleware.js';
import { invoiceMoney } from './payments.js';

export const invoiceRoutes = new Hono<AppEnv>();

type Perm = 'invoice:read' | 'invoice:write' | 'invoice:issue';
function need(p: Principal, perm: Perm) {
  if (!p.tenantId || p.fleetOwnerId || !p.permissions.has(perm)) throw new AppError('FORBIDDEN', `Missing permission ${perm}`);
}

/** Today's date in India. */
const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const addDays = (isoDate: string, n: number) => new Date(Date.parse(`${isoDate}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function settingsOf(tx: Tx) {
  const [s] = await tx.select().from(schema.billingSettings);
  if (!s) throw new AppError('VALIDATION', 'Set up billing (legal name, GST option, invoice prefix) before preparing invoices');
  return s;
}

async function branchFor(tx: Tx, branchId: string | undefined) {
  const rows = await tx.select().from(schema.branch).orderBy(asc(schema.branch.createdAt));
  const b = branchId ? rows.find((r) => r.id === branchId) : (rows.find((r) => r.gstin) ?? rows[0]);
  return assertFound(b, 'Branch');
}

interface Prepared {
  lines: Array<InvoiceLineInput & { expenseId: string | null }>;
  tripIds: string[];
}

/**
 * Builds invoice lines from trips: one freight line per trip, plus the approved charges the
 * company marked as billable to the customer. Every trip must belong to the customer, have
 * its proof of delivery verified and carry a freight amount.
 */
async function prepare(tx: Tx, sacCode: string, customerId: string, tripIds: string[], includeCharges: boolean): Promise<Prepared> {
  const ids = [...new Set(tripIds)];
  const trips = await tx
    .select({ trip: schema.trip, registrationNo: schema.vehicle.registrationNo })
    .from(schema.trip)
    .leftJoin(schema.vehicle, and(eq(schema.vehicle.id, schema.trip.vehicleId), eq(schema.vehicle.tenantId, schema.trip.tenantId)))
    .where(inArray(schema.trip.id, ids))
    .orderBy(asc(schema.trip.tripNo));
  if (trips.length !== ids.length) throw new AppError('NOT_FOUND', 'One or more trips were not found');
  for (const { trip } of trips) {
    if (trip.customerId !== customerId) throw new AppError('VALIDATION', `Trip ${trip.tripNo} belongs to another customer`);
    if (trip.status !== 'POD_VERIFIED') throw new AppError('CONFLICT', `Trip ${trip.tripNo} is ${trip.status.toLowerCase().replace(/_/g, ' ')}; only trips with verified proof of delivery can be invoiced`);
    if (trip.freightAmount == null) throw new AppError('VALIDATION', `Trip ${trip.tripNo} has no freight amount`);
  }
  const stops = await tx.select().from(schema.tripStop).where(inArray(schema.tripStop.tripId, ids)).orderBy(asc(schema.tripStop.seq));
  const charges = includeCharges
    ? await tx
        .select()
        .from(schema.expense)
        .where(and(inArray(schema.expense.tripId, ids), eq(schema.expense.status, 'APPROVED'), eq(schema.expense.recoverable, true)))
        .orderBy(asc(schema.expense.incurredAt))
    : [];
  // Detention is charged only where the company's plan includes it.
  const [co] = ids.length
    ? await tx.select({ features: schema.tenant.features }).from(schema.tenant).innerJoin(schema.trip, eq(schema.trip.tenantId, schema.tenant.id)).where(eq(schema.trip.id, ids[0]!))
    : [];
  const detention = includeCharges && hasFeature(co?.features, 'DETENTION') ? await tripsDetention(tx, ids) : new Map<string, TripDetention>();
  const lines: Prepared['lines'] = [];
  for (const { trip, registrationNo } of trips) {
    const route = stops.filter((s) => s.tripId === trip.id);
    const from = route[0]?.name;
    const to = route[route.length - 1]?.name;
    lines.push({
      tripId: trip.id,
      expenseId: null,
      kind: 'FREIGHT',
      description: [`Freight, trip ${trip.tripNo}`, from && to ? `${from} to ${to}` : null, registrationNo ? `vehicle ${registrationNo}` : null].filter(Boolean).join(', '),
      sacCode,
      taxableValue: trip.freightAmount!,
    });
    for (const c of charges.filter((x) => x.tripId === trip.id)) {
      const label = c.category.charAt(0) + c.category.slice(1).toLowerCase().replace(/_/g, ' ');
      lines.push({ tripId: trip.id, expenseId: c.id, kind: 'CHARGE', description: `${label}, trip ${trip.tripNo}${c.description ? ` (${c.description})` : ''}`, sacCode, taxableValue: c.amount });
    }
    const d = detention.get(trip.id);
    if (d?.terms && d.billable > 0) {
      for (const place of d.places.filter((x) => x.amount > 0)) {
        lines.push({ tripId: trip.id, expenseId: null, kind: 'DETENTION', description: detentionLineText(place, d.terms, trip.tripNo), sacCode, taxableValue: place.amount });
      }
    }
  }
  return { lines, tripIds: ids };
}

/** (Re)writes a draft's lines, trips and totals from the current trips, charges and settings. */
async function writeDraft(
  tx: Tx,
  tenantId: string,
  invoiceId: string,
  opts: { customerId: string; branchId: string; tripIds: string[]; includeCharges: boolean; invoiceDate: string },
) {
  const settings = await settingsOf(tx);
  const [c] = await tx.select().from(schema.customer).where(eq(schema.customer.id, opts.customerId));
  const customer = assertFound(c, 'Customer');
  const branch = await branchFor(tx, opts.branchId);
  const prepared = await prepare(tx, settings.sacCode, customer.id, opts.tripIds, opts.includeCharges);
  const supplierState = gstinState(branch.gstin);
  // Place of supply for road freight to a registered customer is the customer's state;
  // otherwise this falls back to the supplier's state (goods handed over there).
  const placeOfSupply = gstinState(customer.gstin) ?? supplierState;
  const totals = computeInvoice(prepared.lines, { regime: settings.gstRegime as GstRegime, rate: settings.gstRate, supplierState, placeOfSupplyState: placeOfSupply });

  await tx.delete(schema.invoiceLine).where(eq(schema.invoiceLine.invoiceId, invoiceId));
  await tx.delete(schema.invoiceTrip).where(eq(schema.invoiceTrip.invoiceId, invoiceId));
  await tx.insert(schema.invoiceTrip).values(prepared.tripIds.map((tripId) => ({ tenantId, invoiceId, tripId })));
  await tx.insert(schema.invoiceLine).values(
    totals.lines.map((l, i) => ({
      tenantId,
      invoiceId,
      seq: i + 1,
      tripId: l.tripId,
      expenseId: prepared.lines[i]!.expenseId,
      kind: l.kind,
      description: l.description,
      sacCode: l.sacCode,
      taxableValue: l.taxableValue,
      gstRate: l.gstRate,
      cgst: l.cgst,
      sgst: l.sgst,
      igst: l.igst,
    })),
  );
  const [row] = await tx
    .update(schema.invoice)
    .set({
      customerId: customer.id,
      branchId: branch.id,
      invoiceDate: opts.invoiceDate,
      dueDate: addDays(opts.invoiceDate, customer.paymentTermsDays),
      includeCharges: opts.includeCharges,
      gstRegime: settings.gstRegime,
      gstRate: settings.gstRate,
      reverseCharge: totals.reverseCharge,
      interState: totals.interState,
      supplierState,
      placeOfSupply,
      taxableValue: totals.taxableValue,
      cgst: totals.cgst,
      sgst: totals.sgst,
      igst: totals.igst,
      taxOnReverseCharge: totals.taxOnReverseCharge,
      roundOff: totals.roundOff,
      total: totals.total,
      amountInWords: amountInWords(totals.total),
      updatedAt: new Date(),
    })
    .where(eq(schema.invoice.id, invoiceId))
    .returning();
  return { invoice: row!, settings, customer, branch };
}

async function loadInvoice(tx: Tx, id: string, lock = false) {
  const q = tx.select().from(schema.invoice).where(eq(schema.invoice.id, id));
  const [row] = lock ? await q.for('update') : await q;
  return assertFound(row, 'Invoice');
}

function checkDate(d: string) {
  if (d > todayIst()) throw new AppError('VALIDATION', 'The invoice date cannot be in the future');
}

// ------------------------------------------------------------------ settings
invoiceRoutes.get('/billing-settings', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:read');
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => (await tx.select().from(schema.billingSettings))[0] ?? null);
  return c.json(row);
});

invoiceRoutes.put('/billing-settings', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:issue');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, billingSettingsSchema.extend({ version: z.number().int().positive().optional() }));
  const { version, ...values } = input;
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [current] = await tx.select().from(schema.billingSettings).for('update');
    const clean = { pan: null, bankName: null, bankAccountNo: null, bankIfsc: null, terms: null, ...values };
    let saved;
    if (!current) {
      [saved] = await tx.insert(schema.billingSettings).values({ tenantId, ...clean }).returning();
    } else {
      if (current.version !== version) throw new AppError('CONFLICT', 'Billing settings were changed by someone else; reload and try again');
      [saved] = await tx.update(schema.billingSettings).set({ ...clean, updatedAt: new Date(), version: current.version + 1 }).where(eq(schema.billingSettings.tenantId, tenantId)).returning();
    }
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'billing.settings_saved', entity: 'billing_settings', entityId: tenantId, before: current ?? null, after: clean });
    return saved!;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ billable trips
invoiceRoutes.get('/invoices/billable', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:write');
  const customerId = z.uuid().optional().catch(undefined).parse(c.req.query('customerId'));
  const items = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const trips = await tx
      .select({ trip: schema.trip, customerName: schema.customer.name, registrationNo: schema.vehicle.registrationNo })
      .from(schema.trip)
      .innerJoin(schema.customer, and(eq(schema.customer.id, schema.trip.customerId), eq(schema.customer.tenantId, schema.trip.tenantId)))
      .leftJoin(schema.vehicle, and(eq(schema.vehicle.id, schema.trip.vehicleId), eq(schema.vehicle.tenantId, schema.trip.tenantId)))
      .where(
        and(
          eq(schema.trip.status, 'POD_VERIFIED'),
          customerId ? eq(schema.trip.customerId, customerId) : undefined,
          sql`not exists (select 1 from invoice_trip it where it.trip_id = ${schema.trip.id} and it.active)`,
        ),
      )
      .orderBy(asc(schema.trip.tripNo))
      .limit(500);
    const ids = trips.map((t) => t.trip.id);
    const charges = ids.length
      ? await tx.select().from(schema.expense).where(and(inArray(schema.expense.tripId, ids), eq(schema.expense.recoverable, true)))
      : [];
    const stops = ids.length ? await tx.select().from(schema.tripStop).where(inArray(schema.tripStop.tripId, ids)).orderBy(asc(schema.tripStop.seq)) : [];
    const detention = await detentionOf(tx, trips.map((t) => t.trip));
    const rows = trips.map(({ trip, customerName, registrationNo }) => {
      const mine = charges.filter((x) => x.tripId === trip.id);
      const route = stops.filter((s) => s.tripId === trip.id);
      return {
        id: trip.id,
        tripNo: trip.tripNo,
        customerId: trip.customerId,
        customerName,
        registrationNo,
        from: route[0]?.name ?? null,
        to: route[route.length - 1]?.name ?? null,
        freightAmount: trip.freightAmount,
        actualEnd: trip.actualEnd,
        billableCharges: mine.filter((x) => x.status === 'APPROVED').reduce((s, x) => s + x.amount, 0),
        chargesAwaitingApproval: mine.filter((x) => x.status === 'PENDING').length,
        detention: detention.get(trip.id)?.billable ?? 0,
      };
    });
    // What the customer already owes, to warn before going past the credit limit.
    let credit: { limit: number | null; outstanding: number } | null = null;
    if (customerId) {
      const [cu] = await tx.select().from(schema.customer).where(eq(schema.customer.id, customerId));
      const issued = await tx.select({ id: schema.invoice.id }).from(schema.invoice).where(and(eq(schema.invoice.customerId, customerId), eq(schema.invoice.status, 'ISSUED')));
      const balances = await invoiceBalances(tx, issued.map((i) => i.id));
      const outstanding = Math.round([...balances.values()].reduce((s, x) => s + Math.max(0, x.balance) * 100, 0)) / 100;
      credit = { limit: cu?.creditLimit ?? null, outstanding };
    }
    return { items: rows, credit };
  });
  return c.json(items);
});

// ------------------------------------------------------------------ drafts
invoiceRoutes.post('/invoices', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:write');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, invoiceDraftSchema);
  const invoiceDate = input.invoiceDate ?? todayIst();
  checkDate(invoiceDate);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const settings = await settingsOf(tx);
    const branch = await branchFor(tx, input.branchId);
    const [draft] = await tx
      .insert(schema.invoice)
      .values({
        tenantId,
        customerId: input.customerId,
        branchId: branch.id,
        invoiceDate,
        dueDate: invoiceDate,
        includeCharges: input.includeCharges,
        gstRegime: settings.gstRegime,
        gstRate: settings.gstRate,
        reverseCharge: settings.gstRegime === 'RCM',
        interState: false,
        notes: input.notes,
        createdBy: p.userId,
      })
      .returning();
    const { invoice } = await writeDraft(tx, tenantId, draft!.id, { customerId: input.customerId, branchId: branch.id, tripIds: input.tripIds, includeCharges: input.includeCharges, invoiceDate });
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'invoice.drafted', entity: 'invoice', entityId: invoice.id, after: { tripIds: input.tripIds, total: invoice.total } });
    return invoice;
  });
  return c.json(row, 201);
});

invoiceRoutes.patch('/invoices/:id', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:write');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, invoiceUpdateSchema);
  if (input.invoiceDate) checkDate(input.invoiceDate);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const current = await loadInvoice(tx, id, true);
    if (current.status !== 'DRAFT') throw new AppError('CONFLICT', 'Only a draft can be changed; cancel an issued invoice instead');
    if (current.version !== input.version) throw new AppError('CONFLICT', 'This invoice was changed by someone else; reload and try again');
    const tripIds = input.tripIds ?? (await tx.select().from(schema.invoiceTrip).where(eq(schema.invoiceTrip.invoiceId, id))).map((t) => t.tripId);
    const { invoice } = await writeDraft(tx, tenantId, id, {
      customerId: current.customerId,
      branchId: current.branchId,
      tripIds,
      includeCharges: input.includeCharges ?? current.includeCharges,
      invoiceDate: input.invoiceDate ?? current.invoiceDate,
    });
    const [saved] = await tx
      .update(schema.invoice)
      .set({ notes: input.notes ?? invoice.notes, version: current.version + 1 })
      .where(eq(schema.invoice.id, id))
      .returning();
    return saved!;
  });
  return c.json(row);
});

invoiceRoutes.delete('/invoices/:id', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:write');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const current = await loadInvoice(tx, id, true);
    if (current.status !== 'DRAFT') throw new AppError('CONFLICT', 'Issued invoices cannot be deleted; cancel them instead');
    await tx.delete(schema.invoice).where(eq(schema.invoice.id, id));
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'invoice.draft_discarded', entity: 'invoice', entityId: id, before: { total: current.total } });
  });
  return c.body(null, 204);
});

// ------------------------------------------------------------------ issue and cancel
invoiceRoutes.post('/invoices/:id/issue', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:issue');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, invoiceIssueSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const current = await loadInvoice(tx, id, true);
    if (current.status !== 'DRAFT') throw new AppError('CONFLICT', 'This invoice has already been issued');
    if (current.version !== input.version) throw new AppError('CONFLICT', 'This invoice was changed by someone else; reload and try again');
    checkDate(current.invoiceDate);
    const tripIds = (await tx.select().from(schema.invoiceTrip).where(eq(schema.invoiceTrip.invoiceId, id))).map((t) => t.tripId);
    // Recalculate from current data so the issued invoice reflects today's trips, charges and settings.
    const { invoice, settings, customer, branch } = await writeDraft(tx, tenantId, id, {
      customerId: current.customerId,
      branchId: current.branchId,
      tripIds,
      includeCharges: current.includeCharges,
      invoiceDate: current.invoiceDate,
    });
    if (!branch.gstin) throw new AppError('VALIDATION', `Add the GSTIN of branch ${branch.name} before issuing a tax invoice`);
    if (invoice.total <= 0) throw new AppError('VALIDATION', 'The invoice total must be more than zero');

    const fy = financialYear(current.invoiceDate);
    // Numbers in a series must follow the order of invoice dates.
    const [later] = await tx
      .select({ invoiceNo: schema.invoice.invoiceNo, invoiceDate: schema.invoice.invoiceDate })
      .from(schema.invoice)
      .where(and(sql`${schema.invoice.status} <> 'DRAFT'`, sql`${schema.invoice.invoiceNo} like ${`${settings.invoicePrefix}/${fy}/%`}`, sql`${schema.invoice.invoiceDate} > ${current.invoiceDate}`))
      .limit(1);
    if (later) throw new AppError('VALIDATION', `Invoice ${later.invoiceNo} is already dated ${later.invoiceDate}; date this one on or after it`);

    await tx.insert(schema.invoiceSeries).values({ tenantId, prefix: settings.invoicePrefix, fy, lastNo: 0 }).onConflictDoNothing();
    const [series] = await tx
      .update(schema.invoiceSeries)
      .set({ lastNo: sql`${schema.invoiceSeries.lastNo} + 1` })
      .where(and(eq(schema.invoiceSeries.prefix, settings.invoicePrefix), eq(schema.invoiceSeries.fy, fy)))
      .returning();
    const invoiceNo = invoiceNumber(settings.invoicePrefix, fy, series!.lastNo);

    const [issued] = await tx
      .update(schema.invoice)
      .set({
        invoiceNo,
        status: 'ISSUED',
        supplier: {
          legalName: settings.legalName,
          gstin: branch.gstin,
          branch: branch.name,
          address: branch.address,
          pan: settings.pan,
          bankName: settings.bankName,
          bankAccountNo: settings.bankAccountNo,
          bankIfsc: settings.bankIfsc,
          terms: settings.terms,
        } as never,
        buyer: { name: customer.name, gstin: customer.gstin, billingAddress: customer.billingAddress } as never,
        issuedBy: p.userId,
        issuedAt: new Date(),
        version: current.version + 1,
      })
      .where(eq(schema.invoice.id, id))
      .returning();

    const trips = await tx.select({ id: schema.trip.id, status: schema.trip.status, version: schema.trip.version }).from(schema.trip).where(inArray(schema.trip.id, tripIds)).for('update');
    for (const t of trips) {
      await tx.update(schema.trip).set({ status: 'INVOICED', version: t.version + 1, updatedAt: new Date() }).where(eq(schema.trip.id, t.id));
      await tx.insert(schema.tripStatusHistory).values({ tenantId, tripId: t.id, fromStatus: t.status, toStatus: 'INVOICED', actorUserId: p.userId, note: `Invoice ${invoiceNo}` });
    }
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'invoice.issued', entity: 'invoice', entityId: id, after: { invoiceNo, total: issued!.total, tripIds } });
    await enqueueEvent(tx, tenantId, 'invoice.issued', { invoiceId: id, invoiceNo, total: issued!.total });
    return issued!;
  });
  return c.json(row);
});

invoiceRoutes.post('/invoices/:id/cancel', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:issue');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, invoiceCancelSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const current = await loadInvoice(tx, id, true);
    if (current.status !== 'ISSUED') throw new AppError('CONFLICT', current.status === 'DRAFT' ? 'Discard a draft instead of cancelling it' : 'This invoice is already cancelled');
    if (current.version !== input.version) throw new AppError('CONFLICT', 'This invoice was changed by someone else; reload and try again');
    const money = await invoiceMoney(tx, id);
    if (money.allocations.length || money.creditNotes.length) {
      throw new AppError('CONFLICT', 'This invoice has payments or credit notes against it; reverse the payments, or raise a credit note instead of cancelling');
    }
    const links = await tx.select().from(schema.invoiceTrip).where(and(eq(schema.invoiceTrip.invoiceId, id), eq(schema.invoiceTrip.active, true)));
    const trips = links.length ? await tx.select().from(schema.trip).where(inArray(schema.trip.id, links.map((l) => l.tripId))).for('update') : [];
    const blocked = trips.find((t) => t.status !== 'INVOICED');
    if (blocked) throw new AppError('CONFLICT', `Trip ${blocked.tripNo} is already ${blocked.status.toLowerCase()}; record a credit note instead`);
    const [cancelled] = await tx
      .update(schema.invoice)
      .set({ status: 'CANCELLED', cancelReason: input.reason, cancelledBy: p.userId, cancelledAt: new Date(), version: current.version + 1 })
      .where(eq(schema.invoice.id, id))
      .returning();
    await tx.update(schema.invoiceTrip).set({ active: false }).where(eq(schema.invoiceTrip.invoiceId, id));
    for (const t of trips) {
      await tx.update(schema.trip).set({ status: 'POD_VERIFIED', version: t.version + 1, updatedAt: new Date() }).where(eq(schema.trip.id, t.id));
      await tx.insert(schema.tripStatusHistory).values({ tenantId, tripId: t.id, fromStatus: 'INVOICED', toStatus: 'POD_VERIFIED', actorUserId: p.userId, note: `Invoice ${current.invoiceNo} cancelled: ${input.reason}` });
    }
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'invoice.cancelled', entity: 'invoice', entityId: id, before: { invoiceNo: current.invoiceNo, total: current.total }, after: { reason: input.reason } });
    await enqueueEvent(tx, tenantId, 'invoice.cancelled', { invoiceId: id, invoiceNo: current.invoiceNo });
    return cancelled!;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ read
invoiceRoutes.get('/invoices', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:read');
  const status = z.enum(['DRAFT', 'ISSUED', 'CANCELLED']).optional().catch(undefined).parse(c.req.query('status'));
  const customerId = z.uuid().optional().catch(undefined).parse(c.req.query('customerId'));
  const items = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const rows = await tx
      .select({ invoice: schema.invoice, customerName: schema.customer.name })
      .from(schema.invoice)
      .innerJoin(schema.customer, and(eq(schema.customer.id, schema.invoice.customerId), eq(schema.customer.tenantId, schema.invoice.tenantId)))
      .where(and(status ? eq(schema.invoice.status, status) : undefined, customerId ? eq(schema.invoice.customerId, customerId) : undefined))
      .orderBy(desc(schema.invoice.invoiceDate), desc(schema.invoice.createdAt))
      .limit(300);
    const balances = await invoiceBalances(tx, rows.map((r) => r.invoice.id));
    return rows.map((r) => {
      const b = balances.get(r.invoice.id);
      return { ...r.invoice, customerName: r.customerName, balance: b?.balance ?? 0, paymentState: paymentState(b, r.invoice.status) };
    });
  });
  return c.json({ items });
});

invoiceRoutes.get('/invoices/:id', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:read');
  const id = idParam(c);
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const invoice = await loadInvoice(tx, id);
    const lines = await tx.select().from(schema.invoiceLine).where(eq(schema.invoiceLine.invoiceId, id)).orderBy(asc(schema.invoiceLine.seq));
    const trips = await tx
      .select({ id: schema.trip.id, tripNo: schema.trip.tripNo, status: schema.trip.status })
      .from(schema.invoiceTrip)
      .innerJoin(schema.trip, and(eq(schema.trip.id, schema.invoiceTrip.tripId), eq(schema.trip.tenantId, schema.invoiceTrip.tenantId)))
      .where(eq(schema.invoiceTrip.invoiceId, id));
    // Drafts show live details; issued invoices show what was frozen at issue.
    let supplier = invoice.supplier as Record<string, unknown> | null;
    let buyer = invoice.buyer as Record<string, unknown> | null;
    if (invoice.status === 'DRAFT') {
      const [s] = await tx.select().from(schema.billingSettings);
      const [b] = await tx.select().from(schema.branch).where(eq(schema.branch.id, invoice.branchId));
      const [cu] = await tx.select().from(schema.customer).where(eq(schema.customer.id, invoice.customerId));
      supplier = { legalName: s?.legalName, gstin: b?.gstin, branch: b?.name, address: b?.address, pan: s?.pan, bankName: s?.bankName, bankAccountNo: s?.bankAccountNo, bankIfsc: s?.bankIfsc, terms: s?.terms };
      buyer = { name: cu?.name, gstin: cu?.gstin, billingAddress: cu?.billingAddress };
    }
    const b = (await invoiceBalances(tx, [id])).get(id);
    const money = await invoiceMoney(tx, id);
    return { ...invoice, supplier, buyer, lines, trips, ...money, received: b?.received ?? 0, credited: b?.credited ?? 0, balance: b?.balance ?? 0, paymentState: paymentState(b, invoice.status) };
  });
  return c.json(result);
});
