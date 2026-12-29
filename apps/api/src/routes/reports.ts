import { and, between, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { schema, withScope, type Tx } from '@viking/db';
import {
  AppError,
  clampScore,
  fullToFull,
  overallScore,
  ratio,
  type ScoreFactor,
  REPORT_GROUPS,
  addTo,
  emptyRow,
  previousPeriod,
  proratedMonthly,
  reportPeriodSchema,
  tripEconomics,
  type LeaseForTrip,
  type ProfitRow,
  type ReportGroup,
  type TripEconomics,
} from '@viking/domain';
import type { AppEnv } from '../context.js';
import { invoiceBalances, todayIst } from '../ledger.js';
import { requirePermission, scopeOf, tenantHas } from '../middleware.js';
import { tripsDetention } from '../detention.js';

export const reportRoutes = new Hono<AppEnv>();
reportRoutes.use('/reports/*', requirePermission('report:read'));
reportRoutes.use('/reports/*', async (c, next) => {
  if (c.get('principal').fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  return next();
});

const istDate = (col: unknown) => sql<string>`((${col}) at time zone 'Asia/Kolkata')::date`;
const DELIVERED = ['POD_VERIFIED', 'INVOICED', 'PAID', 'CLOSED'];

function period(c: { req: { query: (k: string) => string | undefined } }) {
  const today = todayIst();
  const parsed = reportPeriodSchema.safeParse({ from: c.req.query('from') ?? `${today.slice(0, 8)}01`, to: c.req.query('to') ?? today });
  if (!parsed.success) throw new AppError('VALIDATION', parsed.error.issues[0]?.message ?? 'Choose a valid period');
  return parsed.data;
}

interface TripFacts {
  id: string;
  tripNo: string;
  endedOn: string;
  customerId: string | null;
  customerName: string | null;
  vehicleId: string | null;
  registrationNo: string | null;
  ownerId: string | null;
  ownerName: string | null;
  lane: string;
  /** Distance by GPS, kept on the trip when it unloaded; null without positions. */
  gpsKm: number | null;
  economics: TripEconomics;
}

/** Delivered trips in the period with what each earned and cost. */
async function tripsWithEconomics(tx: Tx, from: string, to: string): Promise<TripFacts[]> {
  const trips = await tx
    .select({
      id: schema.trip.id,
      tripNo: schema.trip.tripNo,
      freight: schema.trip.freightAmount,
      gpsKm: schema.trip.gpsKm,
      endedOn: istDate(schema.trip.actualEnd),
      customerId: schema.trip.customerId,
      customerName: schema.customer.name,
      vehicleId: schema.trip.vehicleId,
      registrationNo: schema.vehicle.registrationNo,
      ownerId: schema.trip.ownerId,
      ownerName: schema.fleetOwner.name,
    })
    .from(schema.trip)
    .leftJoin(schema.customer, and(eq(schema.customer.id, schema.trip.customerId), eq(schema.customer.tenantId, schema.trip.tenantId)))
    .leftJoin(schema.vehicle, and(eq(schema.vehicle.id, schema.trip.vehicleId), eq(schema.vehicle.tenantId, schema.trip.tenantId)))
    .leftJoin(schema.fleetOwner, and(eq(schema.fleetOwner.id, schema.trip.ownerId), eq(schema.fleetOwner.tenantId, schema.trip.tenantId)))
    .where(and(inArray(schema.trip.status, DELIVERED), sql`${istDate(schema.trip.actualEnd)} between ${from} and ${to}`));
  if (!trips.length) return [];
  const ids = trips.map((t) => t.id);
  const [stops, fuel, expenses, leases, earnings] = await Promise.all([
    tx.select({ tripId: schema.tripStop.tripId, kind: schema.tripStop.kind, name: schema.tripStop.name, seq: schema.tripStop.seq }).from(schema.tripStop).where(inArray(schema.tripStop.tripId, ids)),
    tx.select({ tripId: schema.fuelEntry.tripId, amount: schema.fuelEntry.amount }).from(schema.fuelEntry).where(and(inArray(schema.fuelEntry.tripId, ids), eq(schema.fuelEntry.status, 'APPROVED'))),
    tx
      .select({ tripId: schema.expense.tripId, amount: schema.expense.amount, category: schema.expense.category, paidBy: schema.expense.paidBy, recoverable: schema.expense.recoverable })
      .from(schema.expense)
      .where(and(inArray(schema.expense.tripId, ids), eq(schema.expense.status, 'APPROVED'))),
    tx.select().from(schema.leaseTerms),
    tx
      .select({ tripId: schema.settlementLine.tripId, amount: schema.settlementLine.amount })
      .from(schema.settlementLine)
      .innerJoin(schema.settlement, and(eq(schema.settlement.id, schema.settlementLine.settlementId), eq(schema.settlement.tenantId, schema.settlementLine.tenantId)))
      .where(and(inArray(schema.settlementLine.tripId, ids), eq(schema.settlementLine.kind, 'EARNING'), eq(schema.settlementLine.active, true), inArray(schema.settlement.status, ['APPROVED', 'PAID']))),
  ]);
  const lease = new Map(leases.map((l) => [l.ownerId, l]));
  const detention = await tripsDetention(tx, ids);
  return trips.map((t) => {
    const s = stops.filter((x) => x.tripId === t.id).sort((a, b) => a.seq - b.seq);
    const from_ = s.find((x) => x.kind === 'PICKUP')?.name ?? '?';
    const to_ = s.filter((x) => x.kind === 'DELIVERY').at(-1)?.name ?? '?';
    const l = t.ownerId ? lease.get(t.ownerId) : undefined;
    const earned = earnings.filter((e) => e.tripId === t.id);
    return {
      id: t.id,
      gpsKm: t.gpsKm,
      tripNo: t.tripNo,
      endedOn: String(t.endedOn),
      customerId: t.customerId,
      customerName: t.customerName,
      vehicleId: t.vehicleId,
      registrationNo: t.registrationNo,
      ownerId: t.ownerId,
      ownerName: t.ownerName,
      lane: `${from_} to ${to_}`,
      economics: tripEconomics({
        freight: t.freight,
        fuel: fuel.filter((f) => f.tripId === t.id),
        expenses: expenses.filter((e) => e.tripId === t.id),
        lease: t.ownerId && l ? ({ basis: l.basis, sharePct: l.sharePct, perTripAmount: l.perTripAmount, deductFuel: l.deductFuel, deductCategories: l.deductCategories } as LeaseForTrip) : null,
        settledEarning: earned.length ? earned.reduce((a, e) => a + e.amount, 0) : null,
        detention: detention.get(t.id)?.billable ?? 0,
      }),
    };
  });
}

/** Monthly hire for leased trucks in the period, charged to each truck (not to any one trip). */
async function monthlyHire(tx: Tx, from: string, to: string) {
  const leases = (await tx.select().from(schema.leaseTerms)).filter((l) => l.basis === 'FIXED_MONTHLY' && l.monthlyRent && l.effectiveFrom <= to);
  if (!leases.length) return [];
  const vehicles = await tx
    .select({ id: schema.vehicle.id, registrationNo: schema.vehicle.registrationNo, ownerId: schema.vehicle.ownerId, ownerName: schema.fleetOwner.name })
    .from(schema.vehicle)
    .innerJoin(schema.fleetOwner, and(eq(schema.fleetOwner.id, schema.vehicle.ownerId), eq(schema.fleetOwner.tenantId, schema.vehicle.tenantId)))
    .where(and(inArray(schema.vehicle.ownerId, leases.map((l) => l.ownerId)), sql`${schema.vehicle.status} <> 'INACTIVE'`));
  return vehicles.map((v) => {
    const l = leases.find((x) => x.ownerId === v.ownerId)!;
    const start = l.effectiveFrom > from ? l.effectiveFrom : from;
    return { ...v, amount: proratedMonthly(l.monthlyRent!, start, to) };
  });
}

function group(trips: TripFacts[], hire: Awaited<ReturnType<typeof monthlyHire>>, by: ReportGroup): ProfitRow[] {
  const rows = new Map<string, ProfitRow>();
  const row = (key: string, label: string) => rows.get(key) ?? rows.set(key, emptyRow(key, label)).get(key)!;
  for (const t of trips) {
    const [key, label] =
      by === 'trip' ? [t.id, t.tripNo]
      : by === 'vehicle' ? [t.vehicleId ?? 'none', t.registrationNo ?? 'No truck']
      : by === 'customer' ? [t.customerId ?? 'none', t.customerName ?? 'No customer']
      : by === 'owner' ? [t.ownerId ?? 'own', t.ownerName ?? 'Own trucks']
      : [t.lane.toLowerCase(), t.lane];
    addTo(row(key, label), t.economics);
  }
  if (by === 'vehicle' || by === 'owner') {
    for (const h of hire) {
      const r = by === 'vehicle' ? row(h.id, h.registrationNo) : row(h.ownerId!, h.ownerName);
      addTo(r, { revenue: 0, fuel: 0, expenses: 0, ownerHire: h.amount, recoveries: 0, cost: h.amount, contribution: -h.amount }, false);
    }
  }
  return [...rows.values()].sort((a, b) => b.contribution - a.contribution);
}

function totalOf(rows: ProfitRow[]) {
  const total = emptyRow('total', 'Total');
  for (const r of rows) {
    addTo(total, { revenue: r.revenue, fuel: r.fuel, expenses: r.expenses, ownerHire: r.ownerHire, recoveries: r.recoveries, cost: r.cost, contribution: r.contribution }, false);
    total.trips += r.trips;
    total.estimated += r.estimated;
    total.missingFreight += r.missingFreight;
  }
  return total;
}

// ------------------------------------------------------------------ profitability
reportRoutes.get('/reports/profitability', async (c) => {
  const p = c.get('principal');
  const { from, to } = period(c);
  const by = z.enum(REPORT_GROUPS).catch('trip').parse(c.req.query('groupBy') ?? 'trip');
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    if (by === 'owner' && p.tenantId && !(await tenantHas(tx, p.tenantId, 'OWNER_CONTRIBUTION'))) throw new AppError('LIMIT_REACHED', 'Your plan does not include contribution by fleet owner. Ask Xolnet about a plan that does.');
    const trips = await tripsWithEconomics(tx, from, to);
    // Monthly hire belongs to trucks and owners; trip, customer and lane views leave it out, and the total says so.
    const hire = await monthlyHire(tx, from, to);
    const rows = group(trips, hire, by);
    const trip = by === 'trip' ? new Map(trips.map((t) => [t.id, t])) : null;
    return {
      from,
      to,
      groupBy: by,
      rows: rows.map((r) => {
        const t = trip?.get(r.key);
        return t ? { ...r, endedOn: t.endedOn, customer: t.customerName, registrationNo: t.registrationNo, lane: t.lane, gpsKm: t.gpsKm, revenuePerGpsKm: t.gpsKm && t.gpsKm >= 1 ? Math.round((r.revenue / t.gpsKm) * 100) / 100 : null } : r;
      }),
      total: totalOf(rows),
      monthlyHireLeftOut: by === 'vehicle' || by === 'owner' ? 0 : hire.reduce((s, h) => s + Math.round(h.amount * 100), 0) / 100,
    };
  });
  return c.json(result);
});

// ------------------------------------------------------------------ executive overview
/**
 * Delivered trips and their revenue over the period, for the overview chart: one point a day,
 * or one a month when the period is longer than two months. Days with nothing are kept as zero
 * so the chart shows the gaps.
 */
function tripSeries(trips: TripFacts[], from: string, to: string) {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  const unit: 'day' | 'month' = days > 62 ? 'month' : 'day';
  const keyOf = (date: string) => (unit === 'day' ? date : date.slice(0, 7));
  const points = new Map<string, { key: string; trips: number; revenue: number }>();
  for (let t = Date.parse(from); t <= Date.parse(to) && points.size < 400; t += 86_400_000) {
    const key = keyOf(new Date(t).toISOString().slice(0, 10));
    if (!points.has(key)) points.set(key, { key, trips: 0, revenue: 0 });
  }
  for (const trip of trips) {
    const p = points.get(keyOf(trip.endedOn));
    if (!p) continue;
    p.trips += 1;
    p.revenue = Math.round((p.revenue + trip.economics.revenue) * 100) / 100;
  }
  return { unit, points: [...points.values()] };
}

async function periodFigures(tx: Tx, from: string, to: string) {
  const trips = await tripsWithEconomics(tx, from, to);
  const hire = await monthlyHire(tx, from, to);
  const total = totalOf(group(trips, hire, 'owner'));
  const [inv] = await tx
    .select({ n: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${schema.invoice.total}), 0)` })
    .from(schema.invoice)
    .where(and(eq(schema.invoice.status, 'ISSUED'), between(schema.invoice.invoiceDate, from, to)));
  const [rec] = await tx
    .select({ amount: sql<string>`coalesce(sum(${schema.payment.amount}), 0)`, tds: sql<string>`coalesce(sum(${schema.payment.tdsAmount}), 0)` })
    .from(schema.payment)
    .where(and(eq(schema.payment.status, 'RECEIVED'), between(schema.payment.receivedOn, from, to)));
  const [fuel] = await tx
    .select({ litres: sql<string>`coalesce(sum(${schema.fuelEntry.litres}), 0)`, amount: sql<string>`coalesce(sum(${schema.fuelEntry.amount}), 0)` })
    .from(schema.fuelEntry)
    .where(and(eq(schema.fuelEntry.status, 'APPROVED'), sql`${istDate(schema.fuelEntry.filledAt)} between ${from} and ${to}`));
  return {
    series: tripSeries(trips, from, to),
    tripsDelivered: trips.length,
    revenue: total.revenue,
    cost: total.cost,
    contribution: total.contribution,
    margin: total.margin,
    invoiced: Number(inv?.total ?? 0),
    invoices: inv?.n ?? 0,
    collected: Number(rec?.amount ?? 0),
    tdsDeducted: Number(rec?.tds ?? 0),
    fuelLitres: Number(fuel?.litres ?? 0),
    fuelSpend: Number(fuel?.amount ?? 0),
    estimated: total.estimated,
    missingFreight: total.missingFreight,
    topCustomers: group(trips, [], 'customer').slice(0, 5).map((r) => ({ key: r.key, label: r.label, revenue: r.revenue, contribution: r.contribution, margin: r.margin, trips: r.trips })),
    lossTrips: trips
      .filter((t) => t.economics.contribution < 0)
      .sort((a, b) => a.economics.contribution - b.economics.contribution)
      .slice(0, 5)
      .map((t) => ({ id: t.id, tripNo: t.tripNo, lane: t.lane, contribution: t.economics.contribution })),
  };
}

reportRoutes.get('/reports/overview', async (c) => {
  const p = c.get('principal');
  const { from, to } = period(c);
  const prev = previousPeriod(from, to);
  const today = todayIst();
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const current = await periodFigures(tx, from, to);
    const previous = await periodFigures(tx, prev.from, prev.to);
    // Right now, whatever the period.
    const issued = await tx.select({ id: schema.invoice.id, dueDate: schema.invoice.dueDate }).from(schema.invoice).where(eq(schema.invoice.status, 'ISSUED'));
    const balances = await invoiceBalances(tx, issued.map((i) => i.id));
    const open = issued.map((i) => ({ dueDate: i.dueDate, balance: balances.get(i.id)?.balance ?? 0 })).filter((b) => b.balance > 0);
    const [fleet] = await tx
      .select({
        total: sql<number>`count(*) filter (where ${schema.vehicle.status} <> 'INACTIVE')::int`,
        onTrip: sql<number>`count(*) filter (where ${schema.vehicle.status} in ('ASSIGNED','LOADING','IN_TRANSIT','UNLOADING'))::int`,
        idle: sql<number>`count(*) filter (where ${schema.vehicle.status} = 'AVAILABLE')::int`,
        offRoad: sql<number>`count(*) filter (where ${schema.vehicle.status} in ('UNDER_MAINTENANCE','BREAKDOWN'))::int`,
      })
      .from(schema.vehicle);
    const [docs] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.vehicleDocument)
      .where(lte(schema.vehicleDocument.validTo, sql`(current_date + 30)`));
    const [pendingFuel] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.fuelEntry).where(eq(schema.fuelEntry.status, 'PENDING'));
    const [pendingExp] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.expense).where(eq(schema.expense.status, 'PENDING'));
    const [disc] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.discrepancyCase).where(inArray(schema.discrepancyCase.status, ['OPEN', 'INVESTIGATING']));
    const [drafts] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.settlement).where(eq(schema.settlement.status, 'DRAFT'));
    const [toPay] = await tx.select({ n: sql<number>`count(*)::int`, amount: sql<string>`coalesce(sum(${schema.settlement.net}), 0)` }).from(schema.settlement).where(eq(schema.settlement.status, 'APPROVED'));
    const [unbilled] = await tx.select({ n: sql<number>`count(*)::int`, amount: sql<string>`coalesce(sum(${schema.trip.freightAmount}), 0)` }).from(schema.trip).where(eq(schema.trip.status, 'POD_VERIFIED'));
    return {
      from,
      to,
      previous: { ...prev, ...pick(previous) },
      current,
      now: {
        outstanding: open.reduce((s, b) => s + Math.round(b.balance * 100), 0) / 100,
        overdue: open.filter((b) => b.dueDate < today).reduce((s, b) => s + Math.round(b.balance * 100), 0) / 100,
        fleet: fleet ?? { total: 0, onTrip: 0, idle: 0, offRoad: 0 },
        attention: {
          documentsExpiring: docs?.n ?? 0,
          fuelToApprove: pendingFuel?.n ?? 0,
          expensesToApprove: pendingExp?.n ?? 0,
          openDiscrepancies: disc?.n ?? 0,
          settlementDrafts: drafts?.n ?? 0,
          settlementsToPay: toPay?.n ?? 0,
          settlementsToPayAmount: Number(toPay?.amount ?? 0),
          tripsToInvoice: unbilled?.n ?? 0,
          tripsToInvoiceAmount: Number(unbilled?.amount ?? 0),
        },
      },
    };
  });
  return c.json(result);
});

function pick(f: Awaited<ReturnType<typeof periodFigures>>) {
  return { tripsDelivered: f.tripsDelivered, revenue: f.revenue, contribution: f.contribution, margin: f.margin, invoiced: f.invoiced, collected: f.collected, fuelSpend: f.fuelSpend };
}

// ------------------------------------------------------------------ scorecards
/**
 * Explainable scorecards: each factor shows its measurement, its 0–100 score and the rule. A
 * factor with no data is left out and the others are reweighted, so nobody is marked down for
 * something Viking did not see.
 */
reportRoutes.get('/reports/scorecards', async (c) => {
  const p = c.get('principal');
  const { from, to } = period(c);
  const kind = z.enum(['driver', 'vehicle']).catch('driver').parse(c.req.query('kind') ?? 'driver');
  const start = new Date(`${from}T00:00:00+05:30`);
  const end = new Date(`${to}T23:59:59.999+05:30`);
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const delivered = await tx
      .select({ id: schema.trip.id, vehicleId: schema.trip.vehicleId, plannedEnd: schema.trip.plannedEnd, actualEnd: schema.trip.actualEnd })
      .from(schema.trip)
      .where(and(inArray(schema.trip.status, DELIVERED), sql`${istDate(schema.trip.actualEnd)} between ${from} and ${to}`));
    const ids = delivered.map((t) => t.id);
    const disputed = new Set(
      ids.length ? (await tx.selectDistinct({ tripId: schema.discrepancyCase.tripId }).from(schema.discrepancyCase).where(inArray(schema.discrepancyCase.tripId, ids))).map((d) => d.tripId) : [],
    );
    const GRACE = 2 * 3600_000;
    const onTime = (ts: typeof delivered) => {
      const planned = ts.filter((t) => t.plannedEnd && t.actualEnd);
      const ok = planned.filter((t) => t.actualEnd!.getTime() <= t.plannedEnd!.getTime() + GRACE).length;
      return { ok, of: planned.length };
    };
    const cargoFactor = (ts: typeof delivered, weight: number): ScoreFactor => {
      const clean = ts.filter((t) => !disputed.has(t.id)).length;
      return { key: 'cargo', label: 'Goods delivered without a discrepancy', value: `${clean} of ${ts.length} trips`, score: ratio(clean, ts.length), weight, rule: 'Share of delivered trips with no shortage, excess or damage reported' };
    };

    if (kind === 'driver') {
      const crew = ids.length
        ? await tx.select({ tripId: schema.tripCrew.tripId, userId: schema.tripCrew.userId }).from(schema.tripCrew).where(and(inArray(schema.tripCrew.tripId, ids), eq(schema.tripCrew.crewRole, 'DRIVER')))
        : [];
      const fuel = await tx
        .select({ by: schema.fuelEntry.recordedBy, status: schema.fuelEntry.status, anomalies: schema.fuelEntry.anomalies })
        .from(schema.fuelEntry)
        .where(and(gte(schema.fuelEntry.filledAt, start), lte(schema.fuelEntry.filledAt, end)));
      const exp = await tx
        .select({ by: schema.expense.recordedBy, status: schema.expense.status })
        .from(schema.expense)
        .where(and(gte(schema.expense.incurredAt, start), lte(schema.expense.incurredAt, end)));
      const people = new Set([...crew.map((x) => x.userId)]);
      const driverRole = await tx
        .select({ userId: schema.userRole.userId })
        .from(schema.userRole)
        .innerJoin(schema.role, and(eq(schema.role.id, schema.userRole.roleId), eq(schema.role.tenantId, schema.userRole.tenantId)))
        .where(eq(schema.role.name, 'DRIVER'));
      for (const d of driverRole) people.add(d.userId);
      if (!people.size) return { from, to, kind, items: [] };
      const users = await tx.select({ id: schema.appUser.id, name: schema.appUser.fullName, email: schema.appUser.email }).from(schema.appUser).where(inArray(schema.appUser.id, [...people]));
      const items = users.map((u) => {
        const mine = delivered.filter((t) => crew.some((x) => x.userId === u.id && x.tripId === t.id));
        const t = onTime(mine);
        const decided = [...fuel, ...exp].filter((x) => x.by === u.id && x.status !== 'PENDING');
        const approved = decided.filter((x) => x.status === 'APPROVED').length;
        const fills = fuel.filter((x) => x.by === u.id);
        const cleanFills = fills.filter((x) => !(Array.isArray(x.anomalies) && x.anomalies.length)).length;
        const factors: ScoreFactor[] = [
          { key: 'onTime', label: 'On-time delivery', value: `${t.ok} of ${t.of} trips with a planned time`, score: ratio(t.ok, t.of), weight: 30, rule: 'Delivered within 2 hours of the planned time' },
          { key: 'claims', label: 'Fuel and expense claims accepted', value: `${approved} of ${decided.length} decided`, score: ratio(approved, decided.length), weight: 25, rule: 'Share of their claims approved rather than rejected' },
          cargoFactor(mine, 25),
          { key: 'fuel', label: 'Fuel fills without warnings', value: `${cleanFills} of ${fills.length} fills`, score: ratio(cleanFills, fills.length), weight: 20, rule: 'Fills not flagged for low mileage, overfilling, odometer or location problems' },
        ];
        return { id: u.id, name: u.name ?? u.email, trips: mine.length, score: overallScore(factors), factors };
      });
      return { from, to, kind, items: items.filter((i) => i.trips || i.factors.some((f) => f.score !== null)).sort((a, b) => (b.score ?? -1) - (a.score ?? -1)) };
    }

    // Trucks
    const vehicles = await tx
      .select({ id: schema.vehicle.id, reg: schema.vehicle.registrationNo, expectedKmpl: schema.vehicle.expectedKmpl })
      .from(schema.vehicle)
      .where(sql`${schema.vehicle.status} <> 'INACTIVE'`);
    const running = await tx
      .select({ vehicleId: schema.trip.vehicleId, s: schema.trip.actualStart, e: schema.trip.actualEnd })
      .from(schema.trip)
      .where(and(sql`${schema.trip.actualStart} is not null`, lte(schema.trip.actualStart, end), sql`coalesce(${schema.trip.actualEnd}, now()) >= ${start}`));
    const fills = await tx
      .select({ vehicleId: schema.fuelEntry.vehicleId, litres: schema.fuelEntry.litres, amount: schema.fuelEntry.amount, odometerKm: schema.fuelEntry.odometerKm, fullTank: schema.fuelEntry.fullTank })
      .from(schema.fuelEntry)
      .where(and(eq(schema.fuelEntry.status, 'APPROVED'), gte(schema.fuelEntry.filledAt, start), lte(schema.fuelEntry.filledAt, end)))
      .orderBy(schema.fuelEntry.filledAt);
    const money = group(await tripsWithEconomics(tx, from, to), await monthlyHire(tx, from, to), 'vehicle');
    const nowMs = Date.now();
    const periodMs = Math.max(1, Math.min(end.getTime(), nowMs) - start.getTime());
    const items = vehicles.map((v) => {
      // Time on trips, merged so overlapping trips are not counted twice.
      const spans = running
        .filter((r) => r.vehicleId === v.id)
        .map((r) => [Math.max(r.s!.getTime(), start.getTime()), Math.min((r.e ?? new Date(nowMs)).getTime(), end.getTime(), nowMs)] as const)
        .filter(([a, b]) => b > a)
        .sort((a, b) => a[0] - b[0]);
      let busy = 0;
      let reach = -Infinity;
      for (const [a, b] of spans) {
        const from_ = Math.max(a, reach);
        if (b > from_) busy += b - from_;
        reach = Math.max(reach, b);
      }
      const util = Math.round((busy / periodMs) * 1000) / 10;
      const m = fullToFull(fills.filter((f) => f.vehicleId === v.id));
      const row = money.find((r) => r.key === v.id);
      const mine = delivered.filter((t) => t.vehicleId === v.id);
      const factors: ScoreFactor[] = [
        { key: 'utilisation', label: 'Time on trips', value: `${util}% of the period`, score: clampScore((util / 80) * 100), weight: 30, rule: '80% of the time on trips or more scores full marks' },
        {
          key: 'mileage',
          label: 'Mileage',
          value: m ? `${m.kmpl} km/l${v.expectedKmpl ? ` against ${v.expectedKmpl} expected` : ''}` : 'Not enough full-tank fills',
          score: m && v.expectedKmpl ? clampScore((m.kmpl / v.expectedKmpl) * 100) : null,
          weight: 25,
          rule: 'Mileage from full-tank fills as a share of the truck’s expected mileage',
        },
        {
          key: 'margin',
          label: 'Contribution margin',
          value: row?.margin !== null && row?.margin !== undefined ? `${row.margin}% on ₹${row.revenue}` : 'No revenue',
          score: row?.margin !== null && row?.margin !== undefined ? clampScore((row.margin / 20) * 100) : null,
          weight: 30,
          rule: 'A 20% margin or more scores full marks; a loss scores nothing',
        },
        cargoFactor(mine, 15),
      ];
      return { id: v.id, name: v.reg, trips: mine.length, score: overallScore(factors), factors };
    });
    return { from, to, kind, items: items.sort((a, b) => (b.score ?? -1) - (a.score ?? -1)) };
  });
  return c.json(result);
});
