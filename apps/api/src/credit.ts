import { and, eq, inArray, notInArray } from 'drizzle-orm';
import { schema, type Tx } from '@viking/db';
import { creditPosition, type CreditPosition } from '@viking/domain';
import { assertFound } from './http.js';
import { invoiceBalances } from './ledger.js';

/** What a customer owes and has in hand against their credit limit. */
export async function customerCredit(tx: Tx, customerId: string): Promise<CreditPosition & { customerName: string }> {
  const [found] = await tx.select().from(schema.customer).where(eq(schema.customer.id, customerId));
  const customer = assertFound(found, 'Customer');
  const invoices = await tx.select({ id: schema.invoice.id }).from(schema.invoice).where(and(eq(schema.invoice.customerId, customerId), eq(schema.invoice.status, 'ISSUED')));
  const balances = await invoiceBalances(tx, invoices.map((i) => i.id));
  const outstanding = invoices.reduce((s, i) => s + Math.max(balances.get(i.id)?.balance ?? 0, 0), 0);
  const trips = await tx
    .select({ id: schema.trip.id, freightAmount: schema.trip.freightAmount })
    .from(schema.trip)
    .where(and(eq(schema.trip.customerId, customerId), notInArray(schema.trip.status, ['INVOICED', 'PAID', 'CLOSED', 'CANCELLED'])));
  // A trip already on a draft invoice is still unbilled money; one on an issued invoice is counted above.
  const issued = trips.length
    ? await tx
        .select({ tripId: schema.invoiceTrip.tripId })
        .from(schema.invoiceTrip)
        .innerJoin(schema.invoice, and(eq(schema.invoice.id, schema.invoiceTrip.invoiceId), eq(schema.invoice.tenantId, schema.invoiceTrip.tenantId)))
        .where(and(inArray(schema.invoiceTrip.tripId, trips.map((t) => t.id)), eq(schema.invoiceTrip.active, true), eq(schema.invoice.status, 'ISSUED')))
    : [];
  const billed = new Set(issued.map((r) => r.tripId));
  const unbilled = trips.filter((t) => !billed.has(t.id)).reduce((s, t) => s + (t.freightAmount ?? 0), 0);
  return { customerName: customer.name, ...creditPosition(customer.creditLimit, outstanding, unbilled) };
}
