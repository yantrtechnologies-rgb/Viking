/** Books the trips that regular bookings call for. Each booking makes one trip per day at most. */
import { and, eq, sql } from 'drizzle-orm';
import { schema, withScope, type Database, type Tx } from '@viking/db';
import { plannedStartOf, runsOn } from '@viking/domain';
import { todayIst } from './ledger.js';

type Template = typeof schema.bookingTemplate.$inferSelect;
type Stop = { kind: string; name: string };

/** Trip numbers count from 1 every month; this is the same counter the trips screen uses. */
async function nextTripNo(tx: Tx, tenantId: string): Promise<string> {
  const now = new Date();
  const period = `${String(now.getUTCFullYear()).slice(2)}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const [row] = await tx
    .insert(schema.tripCounter)
    .values({ tenantId, period, lastValue: 1 })
    .onConflictDoUpdate({ target: [schema.tripCounter.tenantId, schema.tripCounter.period], set: { lastValue: sql`${schema.tripCounter.lastValue} + 1` } })
    .returning({ n: schema.tripCounter.lastValue });
  return `TRP-${period}-${String(row!.n).padStart(4, '0')}`;
}

export type BookOutcome = { booked: true; tripId: string; tripNo: string } | { booked: false; reason: 'ALREADY_BOOKED' | 'CUSTOMER_INACTIVE'; tripId?: string; tripNo?: string };

/** Books the trip for one day. Asking twice for the same day gives the trip that already exists. */
export async function bookFromTemplate(tx: Tx, t: Template, date: string, actorUserId: string | null): Promise<BookOutcome> {
  const [existing] = await tx
    .select({ id: schema.trip.id, tripNo: schema.trip.tripNo })
    .from(schema.trip)
    .where(and(eq(schema.trip.bookingTemplateId, t.id), eq(schema.trip.bookedFor, date)));
  if (existing) return { booked: false, reason: 'ALREADY_BOOKED', tripId: existing.id, tripNo: existing.tripNo };
  const [cust] = await tx.select({ status: schema.customer.status }).from(schema.customer).where(eq(schema.customer.id, t.customerId));
  if (cust?.status !== 'ACTIVE') return { booked: false, reason: 'CUSTOMER_INACTIVE' };
  const note = `Regular booking: ${t.name}`;
  const [trip] = await tx
    .insert(schema.trip)
    .values({
      tenantId: t.tenantId,
      tripNo: await nextTripNo(tx, t.tenantId),
      tripType: 'DELIVERY',
      customerId: t.customerId,
      goodsSummary: t.goodsSummary,
      freightAmount: t.freightAmount,
      plannedStart: plannedStartOf(date, t.startTime),
      notes: note,
      bookingTemplateId: t.id,
      bookedFor: date,
      createdBy: actorUserId ?? t.createdBy,
    })
    .returning();
  await tx.insert(schema.tripStop).values((t.stops as Stop[]).map((s, i) => ({ tenantId: t.tenantId, tripId: trip!.id, seq: i + 1, kind: s.kind, name: s.name })));
  await tx.insert(schema.tripStatusHistory).values({ tenantId: t.tenantId, tripId: trip!.id, toStatus: 'BOOKED', actorUserId: actorUserId ?? t.createdBy, note });
  return { booked: true, tripId: trip!.id, tripNo: trip!.tripNo };
}

/** Today's trips for every active company. Safe to run as often as you like. */
export async function runRegularBookings(db: Database, today = todayIst()): Promise<{ tenants: number; booked: number }> {
  const tenants = await withScope(db, { tenantId: null, platformAdmin: true }, (tx) =>
    tx.select({ id: schema.tenant.id }).from(schema.tenant).where(eq(schema.tenant.status, 'ACTIVE')),
  );
  let booked = 0;
  for (const { id } of tenants) {
    booked += await withScope(db, { tenantId: id }, async (tx) => {
      const templates = await tx.select().from(schema.bookingTemplate).where(eq(schema.bookingTemplate.active, true));
      let n = 0;
      for (const t of templates) if (runsOn(t, today) && (await bookFromTemplate(tx, t, today, null)).booked) n++;
      return n;
    });
  }
  return { tenants: tenants.length, booked };
}
