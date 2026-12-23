import { and, eq, gte, inArray, ne } from 'drizzle-orm';
import { schema, withScope, type Database, type Tx } from '@viking/db';
import { LEAKAGE_LOOKBACK_DAYS, UNBILLED_AFTER_DAYS, type LeakageKind } from '@viking/domain';
import { detentionOf } from './detention.js';

interface Candidate {
  kind: LeakageKind;
  sourceKind: 'TRIP' | 'EXPENSE';
  sourceId: string;
  tripId: string;
  customerId: string | null;
  amount: number;
  detail: string;
}

export interface LeakageScanResult {
  found: number;
  resolved: number;
  open: number;
}

const DAY_MS = 86_400_000;
const istDay = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
const words = (code: string) => code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ');
const BILLED = ['INVOICED', 'PAID'];

/**
 * Looks for earned money that has not been billed, for the company in scope. New cases are added
 * as identified; open cases that have since been put right are closed, with what happened. A case
 * someone dismissed is never raised again.
 */
export async function scanLeakage(tx: Tx, tenantId: string, now = new Date()): Promise<LeakageScanResult> {
  const since = new Date(now.getTime() - LEAKAGE_LOOKBACK_DAYS * DAY_MS);
  const trips = await tx
    .select()
    .from(schema.trip)
    .where(and(inArray(schema.trip.status, ['UNLOADED', 'POD_VERIFIED', 'INVOICED', 'PAID', 'CLOSED']), gte(schema.trip.updatedAt, since)));
  const ids = trips.map((t) => t.id);
  const candidates = new Map<string, Candidate>();
  const add = (c: Candidate) => candidates.set(`${c.kind}:${c.sourceId}`, c);

  const onInvoice = new Set<string>();
  const detentionBilled = new Set<string>();
  const expenseBilled = new Set<string>();
  if (ids.length) {
    for (const r of await tx.select({ tripId: schema.invoiceTrip.tripId }).from(schema.invoiceTrip).where(and(inArray(schema.invoiceTrip.tripId, ids), eq(schema.invoiceTrip.active, true)))) onInvoice.add(r.tripId);
    const lines = await tx
      .select({ tripId: schema.invoiceLine.tripId, expenseId: schema.invoiceLine.expenseId, kind: schema.invoiceLine.kind })
      .from(schema.invoiceLine)
      .innerJoin(schema.invoice, and(eq(schema.invoice.id, schema.invoiceLine.invoiceId), eq(schema.invoice.tenantId, schema.invoiceLine.tenantId)))
      .where(and(inArray(schema.invoiceLine.tripId, ids), ne(schema.invoice.status, 'CANCELLED')));
    for (const l of lines) {
      if (l.kind === 'DETENTION' && l.tripId) detentionBilled.add(l.tripId);
      if (l.expenseId) expenseBilled.add(l.expenseId);
    }
  }

  // Delivered and verified, but still not on an invoice.
  const verified = trips.filter((t) => t.status === 'POD_VERIFIED');
  const verifiedAt = new Map<string, Date>();
  if (verified.length) {
    const history = await tx
      .select({ tripId: schema.tripStatusHistory.tripId, at: schema.tripStatusHistory.createdAt })
      .from(schema.tripStatusHistory)
      .where(and(inArray(schema.tripStatusHistory.tripId, verified.map((t) => t.id)), eq(schema.tripStatusHistory.toStatus, 'POD_VERIFIED')));
    for (const h of history) if (!verifiedAt.has(h.tripId) || h.at > verifiedAt.get(h.tripId)!) verifiedAt.set(h.tripId, h.at);
  }
  for (const t of verified) {
    const at = verifiedAt.get(t.id) ?? t.updatedAt;
    const waited = Math.floor((now.getTime() - at.getTime()) / DAY_MS);
    if ((t.freightAmount ?? 0) > 0 && !onInvoice.has(t.id) && waited >= UNBILLED_AFTER_DAYS) {
      add({ kind: 'UNBILLED_TRIP', sourceKind: 'TRIP', sourceId: t.id, tripId: t.id, customerId: t.customerId, amount: t.freightAmount!, detail: `Proof of delivery was verified on ${istDay(at)}; ${waited} days later the trip is still not on an invoice.` });
    }
  }
  for (const t of trips) {
    // Delivered without a freight amount: it cannot be invoiced until someone enters one.
    if ((t.status === 'UNLOADED' || t.status === 'POD_VERIFIED') && !((t.freightAmount ?? 0) > 0)) {
      add({ kind: 'NO_FREIGHT', sourceKind: 'TRIP', sourceId: t.id, tripId: t.id, customerId: t.customerId, amount: 0, detail: 'The goods are delivered but the trip has no freight amount, so it cannot be invoiced.' });
    }
    // Closed by hand straight after delivery, skipping the invoice.
    if (t.status === 'CLOSED' && (t.freightAmount ?? 0) > 0 && !onInvoice.has(t.id)) {
      add({ kind: 'CLOSED_WITHOUT_INVOICE', sourceKind: 'TRIP', sourceId: t.id, tripId: t.id, customerId: t.customerId, amount: t.freightAmount!, detail: 'The trip was closed without ever being invoiced.' });
    }
  }

  // Already invoiced, but something billable was left off the invoice.
  const billed = trips.filter((t) => onInvoice.has(t.id) && (BILLED.includes(t.status) || t.status === 'CLOSED'));
  if (billed.length) {
    const byId = new Map(billed.map((t) => [t.id, t]));
    const charges = await tx
      .select()
      .from(schema.expense)
      .where(and(inArray(schema.expense.tripId, billed.map((t) => t.id)), eq(schema.expense.status, 'APPROVED'), eq(schema.expense.recoverable, true)));
    for (const e of charges) {
      if (expenseBilled.has(e.id) || !e.tripId) continue;
      const t = byId.get(e.tripId)!;
      add({ kind: 'CHARGE_NOT_BILLED', sourceKind: 'EXPENSE', sourceId: e.id, tripId: t.id, customerId: t.customerId, amount: e.amount, detail: `${words(e.category)} of trip ${t.tripNo} is marked billable to the customer, but it is not on the trip's invoice.` });
    }
    const detention = await detentionOf(tx, billed);
    for (const t of billed) {
      const d = detention.get(t.id);
      if (d && d.billable > 0 && !detentionBilled.has(t.id)) {
        add({ kind: 'DETENTION_NOT_BILLED', sourceKind: 'TRIP', sourceId: t.id, tripId: t.id, customerId: t.customerId, amount: d.billable, detail: `Detention is due on trip ${t.tripNo} under the rate card, but the invoice has no detention line.` });
      }
    }
  }

  const existing = await tx.select().from(schema.leakageFinding);
  const known = new Map(existing.map((f) => [`${f.kind}:${f.sourceId}`, f]));
  let found = 0;
  let resolved = 0;
  const today = istDay(now);
  for (const [key, c] of candidates) {
    const had = known.get(key);
    if (!had) {
      await tx.insert(schema.leakageFinding).values({ tenantId, ...c, detectedOn: today }).onConflictDoNothing();
      found += 1;
    } else if ((had.status === 'IDENTIFIED' || had.status === 'VALIDATED') && (had.amount !== c.amount || had.detail !== c.detail)) {
      await tx.update(schema.leakageFinding).set({ amount: c.amount, detail: c.detail }).where(eq(schema.leakageFinding.id, had.id));
    }
  }

  // Open cases that are no longer true: say how they ended.
  const stale = existing.filter((f) => (f.status === 'IDENTIFIED' || f.status === 'VALIDATED') && !candidates.has(`${f.kind}:${f.sourceId}`));
  for (const f of stale) {
    const end = await outcome(tx, f, detentionBilled, expenseBilled);
    if (!end) continue;
    await tx
      .update(schema.leakageFinding)
      .set(
        end.recovered != null
          ? { status: 'RECOVERED', recoveredAmount: end.recovered, recoveredAt: now, recoveryNote: end.note, autoResolved: true }
          : { status: 'DISMISSED', dismissedAt: now, dismissReason: end.note, autoResolved: true },
      )
      .where(eq(schema.leakageFinding.id, f.id));
    resolved += 1;
  }
  return { found, resolved, open: existing.filter((f) => f.status === 'IDENTIFIED' || f.status === 'VALIDATED').length + found - resolved };
}

type Finding = typeof schema.leakageFinding.$inferSelect;

async function outcome(tx: Tx, f: Finding, detentionBilled: Set<string>, expenseBilled: Set<string>): Promise<{ recovered: number | null; note: string } | null> {
  const [trip] = f.tripId ? await tx.select().from(schema.trip).where(eq(schema.trip.id, f.tripId)) : [];
  if (!trip) return null;
  switch (f.kind) {
    case 'UNBILLED_TRIP':
      if (BILLED.includes(trip.status)) return { recovered: trip.freightAmount ?? f.amount, note: 'The trip has since been invoiced.' };
      if (trip.status === 'CANCELLED') return { recovered: null, note: 'The trip was cancelled.' };
      return null; // On a draft invoice, or waiting: leave it open until the invoice is issued.
    case 'NO_FREIGHT':
      return (trip.freightAmount ?? 0) > 0 ? { recovered: 0, note: 'A freight amount has been entered; the trip can now be invoiced.' } : null;
    case 'CHARGE_NOT_BILLED': {
      if (expenseBilled.has(f.sourceId)) return { recovered: f.amount, note: 'The charge is now on an invoice.' };
      const [e] = await tx.select().from(schema.expense).where(eq(schema.expense.id, f.sourceId));
      return !e || e.status !== 'APPROVED' || !e.recoverable ? { recovered: null, note: 'The expense is no longer approved or billable to the customer.' } : null;
    }
    case 'DETENTION_NOT_BILLED':
      if (detentionBilled.has(trip.id)) return { recovered: f.amount, note: 'Detention is now on an invoice.' };
      return { recovered: null, note: 'No detention is due on this trip any more.' };
    default:
      return null;
  }
}

/** The daily check for every active company. */
export async function runLeakageScan(db: Database, now = new Date()): Promise<{ tenants: number; found: number; resolved: number }> {
  const tenants = await withScope(db, { tenantId: null, platformAdmin: true }, (tx) => tx.select({ id: schema.tenant.id }).from(schema.tenant).where(eq(schema.tenant.status, 'ACTIVE')));
  const total = { tenants: tenants.length, found: 0, resolved: 0 };
  for (const { id } of tenants) {
    const r = await withScope(db, { tenantId: id }, (tx) => scanLeakage(tx, id, now));
    total.found += r.found;
    total.resolved += r.resolved;
  }
  return total;
}
