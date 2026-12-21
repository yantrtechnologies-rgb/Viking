import { and, eq, inArray, sql } from 'drizzle-orm';
import { schema, type Tx } from '@viking/db';
import { financialYear, invoiceNumber } from '@viking/domain';

export interface InvoiceBalance {
  total: number;
  received: number;
  credited: number;
  balance: number;
}

const paise = (x: number) => Math.round(x * 100);

/** Receivable per issued invoice: total, less money and TDS allocated, less credit notes. */
export async function invoiceBalances(tx: Tx, invoiceIds: string[]): Promise<Map<string, InvoiceBalance>> {
  const out = new Map<string, InvoiceBalance>();
  if (!invoiceIds.length) return out;
  const invoices = await tx.select({ id: schema.invoice.id, total: schema.invoice.total, status: schema.invoice.status }).from(schema.invoice).where(inArray(schema.invoice.id, invoiceIds));
  const alloc = await tx
    .select({ invoiceId: schema.paymentAllocation.invoiceId, sum: sql<string>`sum(${schema.paymentAllocation.amount})` })
    .from(schema.paymentAllocation)
    .where(and(inArray(schema.paymentAllocation.invoiceId, invoiceIds), eq(schema.paymentAllocation.active, true)))
    .groupBy(schema.paymentAllocation.invoiceId);
  const credits = await tx
    .select({ invoiceId: schema.creditNote.invoiceId, sum: sql<string>`sum(${schema.creditNote.total})` })
    .from(schema.creditNote)
    .where(inArray(schema.creditNote.invoiceId, invoiceIds))
    .groupBy(schema.creditNote.invoiceId);
  for (const inv of invoices) {
    const received = Number(alloc.find((a) => a.invoiceId === inv.id)?.sum ?? 0);
    const credited = Number(credits.find((c) => c.invoiceId === inv.id)?.sum ?? 0);
    const balance = inv.status === 'ISSUED' ? (paise(inv.total) - paise(received) - paise(credited)) / 100 : 0;
    out.set(inv.id, { total: inv.total, received, credited, balance });
  }
  return out;
}

export function paymentState(b: InvoiceBalance | undefined, status: string): 'UNPAID' | 'PART_PAID' | 'PAID' | null {
  if (status !== 'ISSUED' || !b) return null;
  if (b.balance <= 0) return 'PAID';
  return b.received + b.credited > 0 ? 'PART_PAID' : 'UNPAID';
}

/**
 * Keeps trip status in step with money: trips of a fully settled invoice become PAID;
 * trips of an invoice that is open again (payment reversed) go back to INVOICED.
 */
export async function syncTripsWithInvoices(tx: Tx, tenantId: string, actorUserId: string | null, invoiceIds: string[], note: string) {
  const balances = await invoiceBalances(tx, invoiceIds);
  for (const [invoiceId, b] of balances) {
    const links = await tx.select({ tripId: schema.invoiceTrip.tripId }).from(schema.invoiceTrip).where(and(eq(schema.invoiceTrip.invoiceId, invoiceId), eq(schema.invoiceTrip.active, true)));
    if (!links.length) continue;
    const [from, to] = b.balance <= 0 ? ['INVOICED', 'PAID'] : ['PAID', 'INVOICED'];
    const trips = await tx.select().from(schema.trip).where(and(inArray(schema.trip.id, links.map((l) => l.tripId)), eq(schema.trip.status, from))).for('update');
    for (const t of trips) {
      await tx.update(schema.trip).set({ status: to, version: t.version + 1, updatedAt: new Date() }).where(eq(schema.trip.id, t.id));
      await tx.insert(schema.tripStatusHistory).values({ tenantId, tripId: t.id, fromStatus: from, toStatus: to, actorUserId, note });
    }
  }
}

/**
 * Next number of a document series in the financial year of `date`. `seriesKey` identifies
 * the series in storage; `display` is the prefix printed on the document.
 */
export async function nextDocumentNumber(tx: Tx, tenantId: string, seriesKey: string, display: string, date: string): Promise<string> {
  const fy = financialYear(date);
  await tx.insert(schema.invoiceSeries).values({ tenantId, prefix: seriesKey, fy, lastNo: 0 }).onConflictDoNothing();
  const [series] = await tx
    .update(schema.invoiceSeries)
    .set({ lastNo: sql`${schema.invoiceSeries.lastNo} + 1` })
    .where(and(eq(schema.invoiceSeries.prefix, seriesKey), eq(schema.invoiceSeries.fy, fy)))
    .returning();
  return invoiceNumber(display, fy, series!.lastNo);
}

/** Today's date in India. */
export const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
