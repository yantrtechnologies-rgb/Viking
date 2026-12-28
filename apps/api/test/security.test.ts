/**
 * Phase 6 security suite (acceptance criteria §10).
 *
 * 1. Cross-tenant: every route in the API, called by another company's administrator with this
 *    company's record ids, must fail, must not leak any of this company's data, and must leave
 *    this company's data exactly as it was.
 * 2. Role matrix: the permission each route needs is probed and kept in a reviewed snapshot
 *    (docs/security/rbac-matrix.md); each default role is then checked against it.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ROLES, type Permission } from '@viking/domain';
import { createApp } from '../src/app.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenantA: string;
let tenantB: string;
let customerId: string;
let ownerId: string;
let truck: string;
let driverId: string;
const adminA = () => user('s-admin-a', 'owner@konark.test', tenantA);
const managerA = () => user('s-manager-a', 'ops@konark.test', tenantA);
const driverA = () => user('s-driver-a', 'driver@konark.test', tenantA);
const accountantA = () => user('s-accounts-a', 'accounts@konark.test', tenantA);
const adminB = () => user('s-admin-b', 'owner@intruder.test', tenantB);

const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
// Leave cannot be asked for a Sunday alone (the weekly off), so on a Sunday use the day before.
const leaveDay = new Date(`${today}T00:00:00Z`).getUTCDay() === 0 ? new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) : today;
const monthStart = `${today.slice(0, 8)}01`;
let k = 0;
const key = () => `sec-${++k}-${Date.now()}`;

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

/** Every route the API serves, as "METHOD /path". */
function allRoutes(): Array<{ method: string; path: string }> {
  const app = createApp({} as never);
  const seen = new Map<string, { method: string; path: string }>();
  for (const r of app.routes) if (r.method !== 'ALL') seen.set(`${r.method} ${r.path}`, { method: r.method, path: r.path });
  return [...seen.values()].sort((a, b) => (a.path === b.path ? a.method.localeCompare(b.method) : a.path.localeCompare(b.path)));
}

/** The table behind each kind of :id, by the path segment before it. */
const ID_TABLE: Array<[RegExp, string]> = [
  [/\/savings\/baselines\/:id/, 'savings_baseline'],
  [/\/savings\/:id/, 'savings_entry'],
  [/\/roi\/scenarios\/:id/, 'roi_scenario'],
  [/\/tally\/exports\/:id/, 'tally_export'],
  [/\/tracking\/vehicles\/:id/, 'vehicle'],
  [/\/maintenance\/vehicles\/:id/, 'vehicle'],
  [/\/maintenance\/schedules\/:id/, 'maintenance_schedule'],
  [/\/maintenance\/jobs\/:id/, 'maintenance_job'],
  [/\/tracking-links\/:id/, 'tracking_link'],
  [/\/planned-routes\/:id/, 'planned_route'],
  [/\/tyres\/:id/, 'tyre'],
  [/\/leave\/:id/, 'leave_request'],
  [/\/leakage\/:id/, 'leakage_finding'],
  [/\/quotations\/:id/, 'quotation'],
  [/\/notification-rules\/:id/, 'notification_rule'],
  [/\/booking-templates\/:id/, 'booking_template'],
  [/\/portal-links\/:id/, 'customer_portal_link'],
  [/\/customers\/:id\/portal-links/, 'customer'],
  [/\/warehouses\/:id/, 'warehouse'],
  [/\/products\/:id/, 'product'],
  [/\/stock\/counts\/:id/, 'stock_count'],
  [/\/platform\/tenants\/:id/, 'tenant'],
  // Plans belong to the platform, not to a company; any real id will do for the probe.
  [/\/platform\/plans\/:id/, 'tenant'],
  [/\/platform\/discounts\/:id/, 'tenant'],
  [/\/branches\/:id/, 'branch'],
  [/\/customers\/:id/, 'customer'],
  [/\/discrepancies\/:id/, 'discrepancy_case'],
  [/\/evidence\/:id/, 'evidence_file'],
  [/\/fleet-owners\/:id/, 'fleet_owner'],
  [/\/integrations\/:id/, 'gps_integration'],
  [/\/invoices\/:id/, 'invoice'],
  [/\/payments\/:id/, 'payment'],
  [/\/credit-notes\/:id/, 'credit_note'],
  [/\/rate-cards\/:id/, 'rate_card'],
  [/\/rate-lanes\/:id/, 'rate_lane'],
  [/\/settlements\/:id/, 'settlement'],
  [/\/drivers\/:id/, 'app_user'],
  [/\/trips\/:id/, 'trip'],
  [/\/vehicles\/:id/, 'vehicle'],
  [/\/devices\/:id/, 'gps_device'],
  [/\/pods\/:id/, 'proof_of_delivery'],
  [/\/expenses\/:id/, 'expense'],
  [/\/fuel\/:id/, 'fuel_entry'],
  [/\/users\/:id/, 'app_user'],
  [/\/roles\/:id/, 'role'],
  [/\/geofences\/:id/, 'geofence'],
];

let alertA = '';

async function tenantTables(): Promise<string[]> {
  const r = await h.asSuperuser(() =>
    h.pg.query<{ t: string }>(
      `select c.table_name as t from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
       where c.table_schema = 'public' and c.column_name = 'tenant_id' and t.table_type = 'BASE TABLE' order by 1`,
    ),
  );
  return r.rows.map((x) => x.t);
}

/** A digest of everything a company holds, to prove nothing of it changed. */
async function fingerprint(tenantId: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const t of await tenantTables()) {
    if (t === 'audit_log' || t === 'outbox_event') continue; // the intruder's own audit trail is allowed to grow
    const r = await h.asSuperuser(() => h.pg.query<{ d: string | null; n: number }>(`select md5(string_agg(x::text, '|' order by x::text)) as d, count(*)::int as n from ${t} x where tenant_id = $1`, [tenantId]));
    out[t] = `${r.rows[0]!.n}:${r.rows[0]!.d ?? ''}`;
  }
  return out;
}

async function idsOf(tenantId: string): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const [, table] of ID_TABLE) {
    if (ids.has(table)) continue;
    const col = table === 'tenant' ? 'id' : 'tenant_id';
    const r = await h.asSuperuser(() => h.pg.query<{ id: string }>(`select id::text as id from ${table} where ${col} = $1 limit 1`, [tenantId]));
    if (r.rows[0]) ids.set(table, r.rows[0].id);
  }
  return ids;
}

beforeAll(async () => {
  h = await createHarness();
  tenantA = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Konark Roadlines', slug: 'konark', admin: { email: 'owner@konark.test', fullName: 'Owner' } }), 201)).tenant.id;
  tenantB = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Intruder Freight', slug: 'intruder', admin: { email: 'owner@intruder.test', fullName: 'Intruder' } }), 201)).tenant.id;
  await ok(h.call('GET', '/v1/me', adminB()));

  // Company A with something in every corner of the system.
  const branch = (await h.call('GET', '/v1/branches', adminA())).body.items[0];
  await ok(h.call('PATCH', `/v1/branches/${branch.id}`, adminA(), { gstin: '21AABCK1234Q1Z3', version: branch.version }));
  await ok(h.call('PUT', '/v1/billing-settings', adminA(), { legalName: 'Konark Roadlines Pvt Ltd', gstRegime: 'FCM_5', gstRate: 5, invoicePrefix: 'KR' }));
  const roles = (await h.call('GET', '/v1/roles', adminA())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  driverId = (await ok(h.call('POST', '/v1/users', adminA(), { email: 'driver@konark.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', adminA(), { email: 'ops@konark.test', fullName: 'Ops', roleIds: [role('MANAGER')] }), 201);
  await ok(h.call('POST', '/v1/users', adminA(), { email: 'accounts@konark.test', fullName: 'Accounts', roleIds: [role('ACCOUNTANT')] }), 201);
  for (const who of [driverA(), managerA(), accountantA()]) await ok(h.call('GET', '/v1/me', who));
  ownerId = (await ok(h.call('POST', '/v1/fleet-owners', adminA(), { name: 'Secret Owner Konark', ownerType: 'FIRM', pan: 'ABCFK1234E', phone: '9437777777' }), 201)).id;
  truck = (await ok(h.call('POST', '/v1/vehicles', adminA(), { branchId: branch.id, registrationNo: 'OD02K7777', vehicleType: 'Truck', ownership: 'LEASED', ownerId, expectedKmpl: 5 }), 201)).id;
  await ok(h.call('POST', `/v1/vehicles/${truck}/documents`, adminA(), { docType: 'PUC', validTo: today }), 201);
  customerId = (await ok(h.call('POST', '/v1/customers', adminA(), { name: 'Secret Customer Konark', gstin: '21AABCS1234C1Z1', billingAddress: 'Konark' }), 201)).id;
  const card = await ok(h.call('POST', '/v1/rate-cards', adminA(), { customerId, name: 'Konark contract', validFrom: monthStart }), 201);
  await ok(h.call('POST', `/v1/rate-cards/${card.id}/lanes`, adminA(), { lanes: [{ origin: 'Konark', destination: 'Puri', basis: 'PER_TRIP', rate: 9000 }] }), 201);
  await ok(h.call('PUT', `/v1/fleet-owners/${ownerId}/lease-terms`, managerA(), { basis: 'PER_TRIP', perTripAmount: 7000, effectiveFrom: monthStart }));
  await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/advances`, managerA(), { idempotencyKey: key(), paidOn: today, amount: 1000, mode: 'CASH' }), 201);

  const t = await ok(h.call('POST', '/v1/trips', adminA(), { customerId, freightAmount: 9000, stops: [{ kind: 'PICKUP', name: 'Konark' }, { kind: 'DELIVERY', name: 'Puri' }] }), 201);
  await ok(h.call('POST', `/v1/trips/${t.id}/assign`, adminA(), { vehicleId: truck, driverUserId: driverId, version: t.version }));
  const move = async (status: string, who = driverA()) => {
    const cur = (await h.call('GET', `/v1/trips/${t.id}`, adminA())).body;
    await ok(h.call('POST', `/v1/trips/${t.id}/status`, who, { status, version: cur.version }));
  };
  for (const s of ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT']) await move(s);
  const fuel = await ok(h.call('POST', '/v1/fuel', driverA(), { idempotencyKey: key(), vehicleId: truck, tripId: t.id, litres: 50, pricePerLitre: 100, amount: 5000, filledAt: new Date().toISOString() }), 201);
  await ok(h.call('POST', `/v1/fuel/${fuel.id}/decision`, managerA(), { decision: 'REJECTED', note: 'No receipt', version: fuel.version }));
  const toll = await ok(h.call('POST', '/v1/expenses', driverA(), { idempotencyKey: key(), tripId: t.id, category: 'TOLL', amount: 300, incurredAt: new Date().toISOString(), paidBy: 'FASTAG' }), 201);
  await ok(h.call('POST', `/v1/expenses/${toll.id}/decision`, managerA(), { decision: 'APPROVED', version: toll.version }));
  for (const s of ['ARRIVED', 'UNLOADING', 'UNLOADED']) await move(s);
  await move('POD_VERIFIED', adminA());
  const draft = await ok(h.call('POST', '/v1/invoices', adminA(), { customerId, tripIds: [t.id] }), 201);
  const inv = await ok(h.call('POST', `/v1/invoices/${draft.id}/issue`, adminA(), { version: draft.version }));
  await ok(h.call('POST', '/v1/payments', adminA(), { idempotencyKey: key(), customerId, receivedOn: today, mode: 'NEFT', reference: 'UTR-KONARK', amount: 4000, tdsAmount: 0 }), 201);
  await ok(h.call('POST', `/v1/invoices/${inv.id}/credit-notes`, adminA(), { reason: 'Rate correction', taxableValue: 100 }), 201).catch(() => undefined);
  await ok(h.call('POST', '/v1/settlements', managerA(), { ownerId, periodFrom: monthStart, periodTo: today }), 201);
  const tally = await ok(h.call('GET', '/v1/tally/settings', adminA()));
  await ok(h.call('PUT', '/v1/tally/settings', adminA(), { ...tally.settings, version: 0 }));
  await ok(h.call('POST', '/v1/tally/exports', adminA(), { from: monthStart, to: today }), 201);
  await ok(h.call('POST', '/v1/savings/baselines', adminA(), { effectiveFrom: monthStart, kmPerLitre: 4.5 }), 201);
  await ok(h.call('POST', '/v1/savings', adminA(), { category: 'FUEL_CLAIM_REJECTED', sourceId: fuel.id, amount: 5000, occurredOn: today, basis: 'Rejected claim' }), 201);
  await ok(h.call('POST', '/v1/roi/scenarios', adminA(), { name: 'Secret scenario Konark', inputs: { fleetSize: 1 } }), 201);
  await ok(h.call('POST', `/v1/vehicles/${truck}/devices`, adminA(), { deviceId: '358899057777777', protocol: 'TRACCAR_FORWARD', label: 'Konark unit' }), 201);
  await ok(h.call('POST', '/v1/geofences', adminA(), { name: 'Konark secret yard', purpose: 'DEPOT', lat: 19.88, lng: 86.09, radiusMetres: 400, alertOnEnter: true, alertOnExit: true }), 201);
  await ok(h.call('PUT', '/v1/alert-settings', adminA(), { overspeedKmph: 70, stoppageMinutes: 25, noSignalMinutes: 45 }));
  alertA = (
    await h.asSuperuser(() =>
      h.pg.query<{ id: string }>(`insert into alert (tenant_id, kind, vehicle_id, occurred_at, details, dedup_key) values ($1, 'OVERSPEED', $2, now(), '{"speedKmph": 99, "limitKmph": 70}', 'sec-test') returning id::text as id`, [tenantA, truck]),
    )
  ).rows[0]!.id;
  await ok(h.call('POST', '/v1/integrations', adminA(), { name: 'Konark gateway', provider: 'AIS140_VIA_GATEWAY', kind: 'PUSH_WEBHOOK', mapping: { itemsPath: 'data', identifierPath: 'imei', identifierType: 'DEVICE_ID', latPath: 'lat', lngPath: 'lng', timePath: 'ts', timeFormat: 'ISO', speedPath: 'speed', speedUnit: 'KMH', ignitionPath: 'ign' } }), 201);

  // A second trip with goods short at delivery: evidence, proof of delivery and a discrepancy case.
  const t2 = await ok(h.call('POST', '/v1/trips', adminA(), { customerId, freightAmount: 8000, stops: [{ kind: 'PICKUP', name: 'Konark' }, { kind: 'DELIVERY', name: 'Cuttack' }] }), 201);
  const stops = (await ok(h.call('GET', `/v1/trips/${t2.id}`, adminA()))).stops as Array<{ id: string; kind: string }>;
  const drop = stops.find((s) => s.kind === 'DELIVERY')!.id;
  const items = await ok(h.call('POST', `/v1/trips/${t2.id}/items`, adminA(), { items: [{ description: 'Cashew, 25 kg bags', hsnCode: '0801', uom: 'BAG', quantity: 40, declaredValue: 80000, pickupStopId: stops.find((s) => s.kind === 'PICKUP')!.id, stopId: drop }] }), 201);
  const itemId = items.items[0].id as string;
  await ok(h.call('POST', `/v1/trips/${t2.id}/assign`, adminA(), { vehicleId: truck, driverUserId: driverId, version: t2.version }));
  const move2 = async (status: string) => {
    const cur = (await h.call('GET', `/v1/trips/${t2.id}`, adminA())).body;
    await ok(h.call('POST', `/v1/trips/${t2.id}/status`, driverA(), { status, version: cur.version }));
  };
  const photo = async () => (await ok(h.call('POST', `/v1/trips/${t2.id}/evidence`, driverA(), { kind: 'PHOTO', contentType: 'image/jpeg', sizeBytes: 200_000 }), 201)).evidenceId as string;
  await move2('TRUCK_ARRIVED');
  await ok(h.call('POST', `/v1/trips/${t2.id}/loading`, driverA(), { idempotencyKey: key(), driverAcknowledged: true, evidenceIds: [await photo()], lines: [{ tripItemId: itemId, qtyGood: 40 }] }), 201);
  for (const s of ['LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED']) await move2(s);
  await ok(h.call('POST', `/v1/trips/${t2.id}/unloading`, driverA(), { idempotencyKey: key(), stopId: drop, recipientName: 'Godown keeper', evidenceIds: [await photo()], lines: [{ tripItemId: itemId, qtyGood: 38 }] }), 201);
  await ok(h.call('PUT', `/v1/maintenance/vehicles/${truck}/schedules`, adminA(), { kind: 'ENGINE_OIL', everyKm: 10000, lastDoneKm: 0 }));
  await ok(h.call('POST', '/v1/maintenance/jobs', adminA(), { vehicleId: truck, kind: 'ELECTRICAL', description: 'Konark secret yard wiring', openedOn: '2026-01-05', offRoad: false }), 201);
  await ok(h.call('POST', '/v1/me/leave', adminA(), { kind: 'UNPAID', fromDay: leaveDay, toDay: leaveDay, reason: 'Konark secret leave' }), 201);
  await h.asSuperuser(() => h.pg.query(`insert into leakage_finding (tenant_id, kind, source_kind, source_id, amount, detail, detected_on) values ($1, 'NO_FREIGHT', 'TRIP', gen_random_uuid(), 0, 'Konark secret finding', current_date)`, [tenantA]));
  await ok(h.call('POST', '/v1/quotations', adminA(), { customerId, origin: 'Konark secret yard', destination: 'Puri', amount: 12345, validUntil: today }), 201);
  await ok(h.call('POST', '/v1/notification-rules', adminA(), { name: 'Konark secret rule', kinds: ['SOS'], recipients: [{ name: 'Secret person', phone: '9861000077', level: 1 }], escalateAfterMinutes: null, active: true }), 201);
  await ok(h.call('POST', '/v1/booking-templates', adminA(), { name: 'Konark secret run', customerId, freightAmount: 54321, stops: [{ kind: 'PICKUP', name: 'Konark secret yard' }, { kind: 'DELIVERY', name: 'Puri' }], weekdays: [1], startTime: '06:00', startsOn: today, endsOn: null, active: true }), 201);
  await ok(h.call('POST', `/v1/customers/${customerId}/portal-links`, adminA(), {}), 201);
  const storeA = (await ok(h.call('POST', '/v1/warehouses', adminA(), { name: 'Konark secret store', branchId: branch.id }), 201)).id;
  const itemA = (await ok(h.call('POST', '/v1/products', adminA(), { sku: 'SECRET-1', name: 'Konark secret part', unit: 'PIECE', reorderLevel: null }), 201)).id;
  await ok(h.call('POST', '/v1/stock/counts', adminA(), { warehouseId: storeA, productId: itemA, countedQty: 3 }), 201);
  await ok(h.call('POST', '/v1/tyres', adminA(), { serialNo: 'KONARKSECRET1', brand: 'Konark secret brand', size: '10.00R20', purchasedOn: '2026-01-05', cost: 20000, expectedLifeKm: 60000 }), 201);
  await ok(h.call('POST', `/v1/trips/${t2.id}/tracking-links`, adminA(), {}), 201);
  await ok(h.call('POST', '/v1/planned-routes', adminA(), { name: 'Konark secret run', from: { name: 'Konark', position: [86.09, 19.88] }, to: { name: 'Puri', position: [85.83, 19.81] }, line: [[86.09, 19.88], [85.83, 19.81]], distanceKm: 35, durationMinutes: 50 }), 201);
});

describe('cross-tenant isolation', () => {
  it('no route lets another company read, change or even confirm this company’s records', async () => {
    const ids = await idsOf(tenantA);
    // Markers that must never appear in what company B is shown.
    const markers = [tenantA, ...ids.values(), alertA, 'Konark secret yard', 'Secret Customer Konark', 'Secret Owner Konark', 'Secret scenario Konark', 'OD02K7777', 'UTR-KONARK', '21AABCK1234Q1Z3'];
    const before = await fingerprint(tenantA);
    const failures: string[] = [];
    let withRealId = 0;
    const routes = allRoutes().filter((r) => r.path !== '/health');
    for (const r of routes) {
      const table = ID_TABLE.find(([re]) => re.test(r.path))?.[1];
      const id = table ? ids.get(table) : undefined;
      if (r.path.includes(':id')) {
        if (id) withRealId++;
        else failures.push(`${r.method} ${r.path}: no record of company A to try (add one to the setup)`);
      }
      const path = r.path.replace(':id', id ?? '00000000-0000-4000-8000-000000000000');
      const query = r.method === 'GET' && !r.path.includes(':id') ? `?from=${monthStart}&to=${today}` : '';
      const bodies = r.method === 'GET' || r.method === 'DELETE' ? [undefined] : [{}, { version: 1 }, { version: 1, customerId, ownerId, vehicleId: truck, tripIds: [ids.get('trip')], invoiceId: ids.get('invoice'), ids: [alertA] }];
      for (const body of bodies) {
        const res = await h.call(r.method, path + query, adminB(), body);
        const text = JSON.stringify(res.body ?? '');
        const leaked = markers.filter((m) => m && text.includes(m));
        if (leaked.length) failures.push(`${r.method} ${r.path} leaked ${leaked.join(', ')}`);
        if (r.path.includes(':id') && res.status < 300) failures.push(`${r.method} ${r.path} answered ${res.status} with company A's id`);
      }
    }
    expect(failures).toEqual([]);
    expect(withRealId).toBe(routes.filter((r) => r.path.includes(':id')).length);
    expect(await fingerprint(tenantA)).toEqual(before);
  });
});

// ------------------------------------------------------------------ role matrix
/** What each route answers a signed-in user who holds no permissions at all. */
async function probe(): Promise<Array<{ route: string; needs: string }>> {
  const roles = (await h.call('GET', '/v1/roles', adminA())).body.items as Array<{ id: string; name: string }>;
  const email = 'nobody@konark.test';
  await ok(h.call('POST', '/v1/users', adminA(), { email, fullName: 'Nobody', roleIds: [roles.find((r) => r.name === 'CUSTOMER')!.id] }), 201);
  const nobody = user('s-nobody', email, tenantA);
  await ok(h.call('GET', '/v1/me', nobody));
  const ids = await idsOf(tenantA);
  const out: Array<{ route: string; needs: string }> = [];
  for (const r of allRoutes().filter((x) => x.path !== '/health')) {
    const table = ID_TABLE.find(([re]) => re.test(r.path))?.[1];
    const res = await h.call(r.method, r.path.replace(':id', (table && ids.get(table)) ?? '00000000-0000-4000-8000-000000000000'), nobody, r.method === 'GET' || r.method === 'DELETE' ? undefined : {});
    const msg = String(res.body?.message ?? '');
    const needs =
      r.path.startsWith('/v1/platform') ? 'platform administrator'
      : r.path.startsWith('/public/') ? 'no account; only the link\'s own token, which expires and can be withdrawn'
      // Open to everyone signed in, but a user without permissions sees an empty list.
      : r.path === '/v1/inbox' && res.status === 200 && res.body?.total === 0 ? 'any signed-in user; lists only what their own permissions let them act on'
      : /^Missing permission /.test(msg) ? msg.replace('Missing permission ', '')
      : res.status === 403 ? `refused: ${msg}`
      : res.status === 404 ? 'staff permission, or crew of that trip (checked on the record)'
      : res.status < 300 ? 'any signed-in user'
      : `answered ${res.status} before any permission check`;
    out.push({ route: `${r.method} ${r.path}`, needs });
  }
  return out;
}

/** Routes that accept either of two permissions; the probe reports the first. */
const ALTERNATIVES: Record<string, Permission[]> = {
  'expense:read': ['expense:write'],
  // Crew see the trips they are on; the list and record are filtered to those.
  'trip:read': ['trip:progress'],
  'pod:verify': ['trip:read'],
  'trip:write': ['trip:progress'],
};

describe('role permission matrix', () => {
  let matrix: Array<{ route: string; needs: string }>;
  beforeAll(async () => {
    matrix = await probe();
  });

  it('matches the reviewed matrix (docs/security/rbac-matrix.md)', async () => {
    const md = [
      '# Viking API: permission needed by each route',
      '',
      'Generated by `apps/api/test/security.test.ts` by calling every route as a user with no permissions.',
      'A change here is a change to who can do what: review it before accepting the new snapshot (`npx vitest run -u`).',
      '',
      '| Route | Needs |',
      '|---|---|',
      ...matrix.map((m) => `| \`${m.route}\` | ${m.needs} |`),
      '',
    ].join('\n');
    await expect(md).toMatchFileSnapshot('../../../docs/security/rbac-matrix.md');
  });

  it('no route is open to a user without permissions, apart from reading their own profile', () => {
    const open = matrix.filter((m) => m.needs === 'any signed-in user').map((m) => m.route);
    expect(open).toEqual(['GET /v1/me']);
    expect(matrix.filter((m) => m.needs.startsWith('answered'))).toEqual([]);
  });

  it('each role is refused every route whose permission it lacks', async () => {
    const ids = await idsOf(tenantA);
    const problems: string[] = [];
    for (const [name, who] of [['DRIVER', driverA()], ['MANAGER', managerA()], ['ACCOUNTANT', accountantA()]] as const) {
      const has = new Set<string>(DEFAULT_ROLES.find((x) => x.name === name)!.permissions);
      for (const m of matrix) {
        if (!m.needs.includes(':') || m.needs.startsWith('refused')) continue;
        if (has.has(m.needs) || (ALTERNATIVES[m.needs] ?? []).some((a) => has.has(a))) continue;
        const [method, path] = m.route.split(' ') as [string, string];
        const table = ID_TABLE.find(([re]) => re.test(path))?.[1];
        const res = await h.call(method, path.replace(':id', (table && ids.get(table)) ?? '00000000-0000-4000-8000-000000000000'), who, method === 'GET' || method === 'DELETE' ? undefined : {});
        if (res.status !== 403) problems.push(`${name} ${m.route} answered ${res.status}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
