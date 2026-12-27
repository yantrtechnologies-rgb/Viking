import { and, asc, desc, eq, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { schema, withScope, type Tx } from '@viking/db';
import { serviceDue, tyreLife, tyrePositionLabel, type Permission } from '@viking/domain';
import type { AppEnv, Principal } from '../context.js';
import { todayIst } from '../ledger.js';
import { scopeOf } from '../middleware.js';

/**
 * The approvals inbox: everything waiting on the signed-in person, across modules. Each group is
 * shown only to those who may act on it, and nobody is asked to approve their own entries
 * (the same rule the approving routes enforce).
 */
export const inboxRoutes = new Hono<AppEnv>();

export interface InboxItem {
  id: string;
  title: string;
  detail: string;
  amount: number | null;
  at: string | null;
  href: string;
}
export interface InboxGroup {
  key: string;
  title: string;
  /** What acting on the group means, in one line. */
  action: string;
  count: number;
  amount: number | null;
  href: string;
  items: InboxItem[];
}

const SHOWN = 8;
const words = (code: string) => code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ');
const iso = (d: Date | string | null) => (d == null ? null : typeof d === 'string' ? d : d.toISOString());
const sum = (xs: Array<{ amount: number | null }>) => Math.round(xs.reduce((s, x) => s + (x.amount ?? 0), 0) * 100) / 100;

type Builder = { needs: Permission; build: (tx: Tx, p: Principal) => Promise<InboxGroup | null> };

function group(key: string, title: string, action: string, href: string, items: InboxItem[], withAmount = true): InboxGroup | null {
  if (!items.length) return null;
  return { key, title, action, href, count: items.length, amount: withAmount ? sum(items) : null, items: items.slice(0, SHOWN) };
}

const regOf = async (tx: Tx, ids: Array<string | null>) => {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return new Map<string, string>();
  const rows = await tx.select({ id: schema.vehicle.id, reg: schema.vehicle.registrationNo }).from(schema.vehicle).where(inArray(schema.vehicle.id, want));
  return new Map(rows.map((r) => [r.id, r.reg]));
};
const tripNoOf = async (tx: Tx, ids: Array<string | null>) => {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return new Map<string, string>();
  const rows = await tx.select({ id: schema.trip.id, no: schema.trip.tripNo }).from(schema.trip).where(inArray(schema.trip.id, want));
  return new Map(rows.map((r) => [r.id, r.no]));
};
const customerOf = async (tx: Tx, ids: Array<string | null>) => {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return new Map<string, string>();
  const rows = await tx.select({ id: schema.customer.id, name: schema.customer.name }).from(schema.customer).where(inArray(schema.customer.id, want));
  return new Map(rows.map((r) => [r.id, r.name]));
};

const BUILDERS: Builder[] = [
  {
    needs: 'expense:approve',
    build: async (tx, p) => {
      const fuel = await tx
        .select()
        .from(schema.fuelEntry)
        .where(and(eq(schema.fuelEntry.status, 'PENDING'), or(isNull(schema.fuelEntry.recordedBy), ne(schema.fuelEntry.recordedBy, p.userId!))))
        .orderBy(asc(schema.fuelEntry.filledAt));
      const exp = await tx
        .select()
        .from(schema.expense)
        .where(and(eq(schema.expense.status, 'PENDING'), or(isNull(schema.expense.recordedBy), ne(schema.expense.recordedBy, p.userId!))))
        .orderBy(asc(schema.expense.incurredAt));
      const reg = await regOf(tx, [...fuel.map((f) => f.vehicleId), ...exp.map((e) => e.vehicleId)]);
      const trips = await tripNoOf(tx, [...fuel.map((f) => f.tripId), ...exp.map((e) => e.tripId)]);
      const items: Array<InboxItem & { sort: string }> = [
        ...fuel.map((f) => ({
          id: f.id,
          title: `Fuel, ${reg.get(f.vehicleId) ?? 'truck'}`,
          detail: [`${f.litres} litres${f.stationName ? ` at ${f.stationName}` : ''}`, f.tripId ? trips.get(f.tripId) : null, (f.anomalies as unknown[] | null)?.length ? 'flagged for a check' : null].filter(Boolean).join(', '),
          amount: f.amount,
          at: iso(f.filledAt),
          href: '/costs',
          sort: iso(f.filledAt) ?? '',
        })),
        ...exp.map((e) => ({
          id: e.id,
          title: `${words(e.category)}${e.vehicleId ? `, ${reg.get(e.vehicleId) ?? 'truck'}` : ''}`,
          detail: [e.description, e.tripId ? trips.get(e.tripId) : null].filter(Boolean).join(', '),
          amount: e.amount,
          at: iso(e.incurredAt),
          href: '/costs',
          sort: iso(e.incurredAt) ?? '',
        })),
      ].sort((a, b) => a.sort.localeCompare(b.sort));
      return group('costs', 'Fuel and expenses to approve', 'Approve or reject each entry; nobody approves their own.', '/costs', items.map(({ sort: _s, ...i }) => i));
    },
  },
  {
    needs: 'pod:verify',
    build: async (tx) => {
      const trips = await tx
        .select({ id: schema.trip.id, tripNo: schema.trip.tripNo, customerId: schema.trip.customerId, vehicleId: schema.trip.vehicleId, updatedAt: schema.trip.updatedAt, freight: schema.trip.freightAmount })
        .from(schema.trip)
        .where(eq(schema.trip.status, 'UNLOADED'))
        .orderBy(asc(schema.trip.updatedAt));
      const cust = await customerOf(tx, trips.map((t) => t.customerId));
      const reg = await regOf(tx, trips.map((t) => t.vehicleId));
      return group(
        'pod',
        'Deliveries to verify',
        'Check the proof of delivery so the trip can be invoiced.',
        '/trips',
        trips.map((t) => ({ id: t.id, title: t.tripNo, detail: [cust.get(t.customerId ?? ''), reg.get(t.vehicleId ?? '')].filter(Boolean).join(', '), amount: t.freight, at: iso(t.updatedAt), href: `/trips/${t.id}` })),
      );
    },
  },
  {
    needs: 'pod:verify',
    build: async (tx) => {
      const cases = await tx
        .select({ c: schema.discrepancyCase, desc: schema.tripItem.description, uom: schema.tripItem.uom })
        .from(schema.discrepancyCase)
        .innerJoin(schema.tripItem, and(eq(schema.tripItem.id, schema.discrepancyCase.tripItemId), eq(schema.tripItem.tenantId, schema.discrepancyCase.tenantId)))
        .where(inArray(schema.discrepancyCase.status, ['OPEN', 'INVESTIGATING']))
        .orderBy(asc(schema.discrepancyCase.createdAt));
      const trips = await tripNoOf(tx, cases.map((r) => r.c.tripId));
      return group(
        'discrepancies',
        'Goods discrepancies to settle',
        'Investigate shortages, damage and excess, then resolve or write off.',
        '/discrepancies',
        cases.map(({ c, desc, uom }) => ({ id: c.id, title: `${words(c.kind)}: ${c.quantity} ${uom.toLowerCase()} of ${desc}`, detail: [trips.get(c.tripId), c.status === 'INVESTIGATING' ? 'being investigated' : null].filter(Boolean).join(', '), amount: c.valueEstimate, at: iso(c.createdAt), href: '/discrepancies' })),
      );
    },
  },
  {
    needs: 'invoice:write',
    build: async (tx) => {
      const trips = await tx
        .select({ id: schema.trip.id, tripNo: schema.trip.tripNo, customerId: schema.trip.customerId, freight: schema.trip.freightAmount, updatedAt: schema.trip.updatedAt })
        .from(schema.trip)
        .where(and(eq(schema.trip.status, 'POD_VERIFIED'), sql`not exists (select 1 from invoice_trip it join invoice i on i.id = it.invoice_id and i.tenant_id = it.tenant_id where it.active and it.trip_id = ${schema.trip.id} and it.tenant_id = ${schema.trip.tenantId} and i.status = 'DRAFT')`))
        .orderBy(asc(schema.trip.updatedAt));
      const cust = await customerOf(tx, trips.map((t) => t.customerId));
      return group(
        'to-invoice',
        'Delivered trips not yet invoiced',
        'Prepare an invoice for these verified deliveries.',
        '/invoices',
        trips.map((t) => ({ id: t.id, title: t.tripNo, detail: cust.get(t.customerId ?? '') ?? 'No customer', amount: t.freight, at: iso(t.updatedAt), href: `/trips/${t.id}` })),
      );
    },
  },
  {
    needs: 'invoice:issue',
    build: async (tx) => {
      const drafts = await tx.select().from(schema.invoice).where(eq(schema.invoice.status, 'DRAFT')).orderBy(asc(schema.invoice.createdAt));
      const cust = await customerOf(tx, drafts.map((d) => d.customerId));
      return group(
        'invoices',
        'Draft invoices to issue',
        'Check and issue; issuing gives the invoice its number and freezes it.',
        '/invoices',
        drafts.map((d) => ({ id: d.id, title: `Draft for ${cust.get(d.customerId) ?? 'customer'}`, detail: `Dated ${d.invoiceDate}`, amount: d.total, at: iso(d.createdAt), href: `/invoices/${d.id}` })),
      );
    },
  },
  {
    needs: 'settlement:approve',
    build: async (tx, p) => {
      const rows = await tx
        .select({ s: schema.settlement, owner: schema.fleetOwner.name })
        .from(schema.settlement)
        .innerJoin(schema.fleetOwner, and(eq(schema.fleetOwner.id, schema.settlement.ownerId), eq(schema.fleetOwner.tenantId, schema.settlement.tenantId)))
        .where(
          or(
            and(eq(schema.settlement.status, 'DRAFT'), or(isNull(schema.settlement.preparedBy), ne(schema.settlement.preparedBy, p.userId!))),
            eq(schema.settlement.status, 'APPROVED'),
          ),
        )
        .orderBy(asc(schema.settlement.createdAt));
      return group(
        'settlements',
        'Fleet-owner settlements',
        'Approve drafts someone else prepared, and record payment of approved ones.',
        '/settlements',
        rows.map(({ s, owner }) => ({
          id: s.id,
          title: `${owner}, ${s.periodFrom} to ${s.periodTo}`,
          detail: s.status === 'DRAFT' ? 'Waiting for approval' : `${s.settlementNo ?? 'Approved'}: approved, not yet paid`,
          amount: s.net,
          at: iso(s.createdAt),
          href: `/settlements/${s.id}`,
        })),
      );
    },
  },
  {
    needs: 'savings:verify',
    build: async (tx, p) => {
      const baselines = await tx
        .select()
        .from(schema.savingsBaseline)
        .where(and(eq(schema.savingsBaseline.status, 'DRAFT'), or(isNull(schema.savingsBaseline.createdBy), ne(schema.savingsBaseline.createdBy, p.userId!))));
      const entries = await tx
        .select()
        .from(schema.savingsEntry)
        .where(and(eq(schema.savingsEntry.status, 'VALIDATED'), or(isNull(schema.savingsEntry.validatedBy), ne(schema.savingsEntry.validatedBy, p.userId!))))
        .orderBy(asc(schema.savingsEntry.occurredOn));
      return group('savings', 'Savings to verify', 'Approve the baseline and verify savings someone else validated.', '/savings', [
        ...baselines.map((b) => ({ id: b.id, title: `Baseline ${b.versionNo}`, detail: `From ${b.effectiveFrom}`, amount: null, at: iso(b.createdAt), href: '/savings' })),
        ...entries.map((e) => ({ id: e.id, title: words(e.category), detail: e.basis, amount: e.amount, at: e.occurredOn, href: '/savings' })),
      ]);
    },
  },
  {
    needs: 'alert:write',
    build: async (tx) => {
      const open = await tx
        .select({ id: schema.alert.id, kind: schema.alert.kind, vehicleId: schema.alert.vehicleId, at: schema.alert.occurredAt })
        .from(schema.alert)
        .where(eq(schema.alert.status, 'OPEN'))
        .orderBy(desc(schema.alert.occurredAt))
        .limit(200);
      const reg = await regOf(tx, open.map((a) => a.vehicleId));
      const LABEL: Record<string, string> = { GEOFENCE_ENTER: 'Arrived at a geofence', GEOFENCE_EXIT: 'Left a geofence', OVERSPEED: 'Speeding', STOPPAGE: 'Long stop', IDLING: 'Engine idling', DELAYED: 'Late delivery', FUEL_DROP: 'Sudden fuel drop', POWER_CUT: 'Tracker lost power', UNPLANNED_MOVEMENT: 'Driven without a trip', NO_SIGNAL: 'No signal', ROUTE_DEVIATION: 'Off the planned route', SOS: 'SOS', BREAKDOWN: 'Breakdown' };
      return group('alerts', 'Alerts to acknowledge', 'Look into each alert and acknowledge it with a note.', '/alerts', open.map((a) => ({ id: a.id, title: `${LABEL[a.kind] ?? words(a.kind)}, ${reg.get(a.vehicleId) ?? 'truck'}`, detail: '', amount: null, at: iso(a.at), href: '/alerts' })), false);
    },
  },
  {
    needs: 'maintenance:write',
    build: async (tx) => {
      const fitted = await tx
        .select({ tyre: schema.tyre, registrationNo: schema.vehicle.registrationNo, odometerKm: schema.vehicle.odometerKm })
        .from(schema.tyre)
        .innerJoin(schema.vehicle, and(eq(schema.vehicle.id, schema.tyre.vehicleId), eq(schema.vehicle.tenantId, schema.tyre.tenantId)))
        .where(eq(schema.tyre.status, 'FITTED'));
      const WHY = { LOW_TREAD: 'Low tread', WORN_OUT: 'Past its expected life', WEARING_OUT: 'Wearing out' } as const;
      const RANK = { LOW_TREAD: 0, WORN_OUT: 1, WEARING_OUT: 2 } as const;
      const worn = fitted
        .map((r) => ({ ...r, life: tyreLife(r.tyre, r.odometerKm) }))
        .filter((r): r is typeof r & { life: { wear: keyof typeof WHY } } => r.life.wear !== 'OK')
        .sort((a, b) => RANK[a.life.wear] - RANK[b.life.wear] || a.life.kmLeft - b.life.kmLeft);
      return group(
        'tyres',
        'Tyres to change',
        'Check each tyre and take it off for retreading or scrap.',
        '/tyres',
        worn.map((r) => ({
          id: r.tyre.id,
          title: `${WHY[r.life.wear]}, ${r.registrationNo} ${tyrePositionLabel(r.tyre.position ?? 'SPARE').toLowerCase()}`,
          detail: `Tyre ${r.tyre.serialNo}: ${r.life.wear === 'LOW_TREAD' ? `tread ${r.tyre.treadMm} mm` : `${r.life.lifeKm} km run of ${r.tyre.expectedLifeKm} km expected`}`,
          amount: null,
          at: r.tyre.fittedOn,
          href: '/tyres',
        })),
        false,
      );
    },
  },
  {
    needs: 'leakage:write',
    build: async (tx) => {
      const found = await tx
        .select({ f: schema.leakageFinding, tripNo: schema.trip.tripNo })
        .from(schema.leakageFinding)
        .leftJoin(schema.trip, and(eq(schema.trip.id, schema.leakageFinding.tripId), eq(schema.trip.tenantId, schema.leakageFinding.tenantId)))
        .where(eq(schema.leakageFinding.status, 'IDENTIFIED'))
        .orderBy(desc(schema.leakageFinding.amount));
      const LABEL: Record<string, string> = { UNBILLED_TRIP: 'Delivered, not invoiced', CLOSED_WITHOUT_INVOICE: 'Closed without an invoice', NO_FREIGHT: 'No freight amount', CHARGE_NOT_BILLED: 'Charge left off the invoice', DETENTION_NOT_BILLED: 'Detention not billed' };
      return group('leakage', 'Unbilled money to check', 'Confirm each case, then bill it or dismiss it with a reason.', '/revenue-protection', found.map((x) => ({ id: x.f.id, title: `${LABEL[x.f.kind] ?? words(x.f.kind)}${x.tripNo ? `, trip ${x.tripNo}` : ''}`, detail: x.f.detail, amount: x.f.amount, at: x.f.detectedOn, href: '/revenue-protection' })));
    },
  },
  {
    needs: 'attendance:write',
    build: async (tx, p) => {
      const waiting = await tx
        .select({ leave: schema.leaveRequest, fullName: schema.appUser.fullName })
        .from(schema.leaveRequest)
        .innerJoin(schema.appUser, and(eq(schema.appUser.id, schema.leaveRequest.userId), eq(schema.appUser.tenantId, schema.leaveRequest.tenantId)))
        .where(and(eq(schema.leaveRequest.status, 'PENDING'), ne(schema.leaveRequest.userId, p.userId!)))
        .orderBy(asc(schema.leaveRequest.fromDay));
      return group(
        'leave',
        'Leave to decide',
        'Approve or turn down leave your staff have asked for.',
        '/attendance',
        waiting.map((w) => ({ id: w.leave.id, title: `${w.fullName}, ${words(w.leave.kind)} leave`, detail: `${w.leave.fromDay} to ${w.leave.toDay} (${w.leave.days} ${w.leave.days === 1 ? 'day' : 'days'}): ${w.leave.reason}`, amount: null, at: iso(w.leave.createdAt), href: '/attendance' })),
        false,
      );
    },
  },
  {
    needs: 'vehicle:write',
    build: async (tx) => {
      const today = todayIst();
      const soon = new Date(Date.parse(`${today}T00:00:00Z`) + 15 * 86_400_000).toISOString().slice(0, 10);
      const docs = await tx
        .select({ id: schema.vehicleDocument.id, vehicleId: schema.vehicleDocument.vehicleId, docType: schema.vehicleDocument.docType, validTo: schema.vehicleDocument.validTo })
        .from(schema.vehicleDocument)
        .innerJoin(schema.vehicle, and(eq(schema.vehicle.id, schema.vehicleDocument.vehicleId), eq(schema.vehicle.tenantId, schema.vehicleDocument.tenantId)))
        .where(and(lte(schema.vehicleDocument.validTo, soon), ne(schema.vehicle.status, 'INACTIVE'), sql`not exists (select 1 from vehicle_document n where n.vehicle_id = ${schema.vehicleDocument.vehicleId} and n.tenant_id = ${schema.vehicleDocument.tenantId} and n.doc_type = ${schema.vehicleDocument.docType} and n.valid_to > ${schema.vehicleDocument.validTo})`))
        .orderBy(asc(schema.vehicleDocument.validTo));
      const vehicles = await tx.select({ id: schema.vehicle.id, reg: schema.vehicle.registrationNo, odo: schema.vehicle.odometerKm }).from(schema.vehicle).where(ne(schema.vehicle.status, 'INACTIVE'));
      const reg = new Map(vehicles.map((v) => [v.id, v.reg]));
      const odo = new Map(vehicles.map((v) => [v.id, v.odo]));
      const services = (await tx.select().from(schema.maintenanceSchedule)).filter((s) => odo.has(s.vehicleId) && serviceDue(s, odo.get(s.vehicleId)!, today).state === 'OVERDUE');
      const docName = (t: string) => ({ PUC: 'PUC certificate', REGISTRATION_CERTIFICATE: 'Registration certificate', ROAD_TAX: 'Road tax' })[t] ?? words(t);
      return group(
        'fleet',
        'Truck papers and services',
        'Renew papers before they run out and send overdue trucks for service.',
        '/maintenance',
        [
          ...docs.map((d) => ({ id: d.id, title: `${docName(d.docType)}, ${reg.get(d.vehicleId) ?? 'truck'}`, detail: String(d.validTo) < today ? `Expired ${d.validTo}` : `Runs out ${d.validTo}`, amount: null, at: String(d.validTo), href: `/vehicles/${d.vehicleId}` })),
          ...services.map((s) => ({ id: s.id, title: `${words(s.kind)} overdue, ${reg.get(s.vehicleId) ?? 'truck'}`, detail: 'Service interval passed', amount: null, at: s.lastDoneOn, href: `/vehicles/${s.vehicleId}` })),
        ],
        false,
      );
    },
  },
];

inboxRoutes.get('/inbox', async (c) => {
  const p = c.get('principal');
  // Vendors and the platform admin have nothing to approve here.
  if (!p.tenantId || p.fleetOwnerId || !p.userId) return c.json({ total: 0, groups: [] });
  const mine = BUILDERS.filter((b) => p.permissions.has(b.needs));
  const groups = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const out: InboxGroup[] = [];
    for (const b of mine) {
      const g = await b.build(tx, p);
      if (g) out.push(g);
    }
    return out;
  });
  return c.json({ total: groups.reduce((s, g) => s + g.count, 0), groups });
});
