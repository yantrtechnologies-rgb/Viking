/**
 * Demo data: one transport company in Odisha with a week of real-looking work, made through
 * the API exactly as people would (so every rule and record is the real one). Used by the
 * local server (scripts/local.ts) and, once, by the live demo loader (scripts/demoLoader.ts).
 */
import type { Claims, TrailPoint } from '../src/context.js';

type Call = (method: string, path: string, claims: Claims | null, body?: unknown) => Promise<{ status: number; body: any }>;
type Sql = <T>(q: string, params?: unknown[]) => Promise<T[]>;
type WritePoint = (tenantId: string, vehicleId: string, ownerId: string | null, deviceId: string, source: 'DEVICE' | 'PHONE', p: Omit<TrailPoint, 'source'>) => boolean | Promise<boolean>;

export interface DemoPerson {
  label: string;
  role: string;
  claims: Claims;
}
export interface DemoResult {
  tenantId: string;
  people: DemoPerson[];
  drivers: Array<{ name: string; companyCode: string; employeeCode: string; pin: string }>;
  /** Trucks on the road, for the traffic simulator. */
  moving: Array<{ vehicleId: string; ownerId: string | null; from: [number, number]; to: [number, number]; startedAt: number; hours: number; speedy?: boolean }>;
}

const PLACES: Record<string, [number, number]> = {
  Bhubaneswar: [20.2961, 85.8245],
  Cuttack: [20.4625, 85.883],
  Paradip: [20.3164, 86.6085],
  Jharsuguda: [21.8554, 84.0062],
  Sambalpur: [21.4669, 83.9812],
  Rourkela: [22.2604, 84.8536],
  Angul: [20.8444, 85.1511],
  Talcher: [20.95, 85.2333],
  Kolkata: [22.5726, 88.3639],
  Visakhapatnam: [17.6868, 83.2185],
  Raipur: [21.2514, 81.6296],
  Haldia: [22.0667, 88.0698],
  Balasore: [21.4942, 86.9317],
};

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const istDate = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);

/** Where the four office people's invitations go. On this computer nobody reads them. */
export interface DemoEmails {
  owner: string;
  ops: string;
  accounts: string;
  vendor: string;
}
const LOCAL_EMAILS: DemoEmails = { owner: 'owner@mahanadi.demo', ops: 'ops@mahanadi.demo', accounts: 'accounts@mahanadi.demo', vendor: 'dash@dashtransport.demo' };

export async function loadDemoData({
  call,
  sql,
  writePoint,
  emails = LOCAL_EMAILS,
  live = false,
}: {
  call: Call;
  sql: Sql;
  writePoint: WritePoint;
  emails?: DemoEmails;
  /** On the live site: nothing that would make Viking contact an address or server that is not real. */
  live?: boolean;
}): Promise<DemoResult> {
  const now = Date.now();
  const ago = (h: number) => now - h * HOUR;
  const must = async (who: Claims | null, method: string, path: string, body?: unknown) => {
    const r = await call(method, path, who, body);
    if (r.status >= 300) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };

  // ---------------------------------------------------------------- company and people
  const platform: Claims = { sub: 'demo-platform', email: 'platform@viking.local', groups: ['platform-admin'], mfa: true };
  const onboarded = await must(platform, 'POST', '/v1/platform/tenants', {
    name: 'Mahanadi Roadlines (Demo)',
    slug: 'mahanadi',
    admin: { email: emails.owner, fullName: 'Sanjay Mohanty' },
  });
  const tenantId: string = onboarded.tenant.id;
  const person = (sub: string, email: string, mfa = true): Claims => ({ sub, email, tenantId, groups: [], mfa });
  const owner = person('demo-owner', emails.owner);
  const ops = person('demo-ops', emails.ops);
  const accounts = person('demo-accounts', emails.accounts);
  const vendor = person('demo-vendor', emails.vendor, false);
  await must(owner, 'GET', '/v1/me');

  const branches = (await must(owner, 'GET', '/v1/branches')).items;
  const hq = branches[0];
  await must(owner, 'PATCH', `/v1/branches/${hq.id}`, { gstin: '21AAKCM4321R1Z7', address: 'Plot 42, Rasulgarh Industrial Estate, Bhubaneswar 751010', version: hq.version });
  const jsg = await must(owner, 'POST', '/v1/branches', { code: 'JSG', name: 'Jharsuguda', address: 'Near Vedanta Gate, Jharsuguda 768201' });

  const roles = (await must(owner, 'GET', '/v1/roles')).items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  await must(owner, 'POST', '/v1/users', { email: emails.ops, fullName: 'Priya Das', roleIds: [role('MANAGER')] });
  await must(owner, 'POST', '/v1/users', { email: emails.accounts, fullName: 'Amit Panda', roleIds: [role('ACCOUNTANT')] });
  for (const who of [ops, accounts]) await must(who, 'GET', '/v1/me');

  const drivers: DemoResult['drivers'] = [];
  const driverClaims: Claims[] = [];
  const driverIds: string[] = [];
  for (const [name, code, crewRole] of [
    ['Ramesh Sahu', 'D-101', 'DRIVER'],
    ['Bikash Nayak', 'D-102', 'DRIVER'],
    ['Suresh Behera', 'D-103', 'DRIVER'],
    ['Manoj Pradhan', 'D-104', 'DRIVER'],
    ['Kalia Majhi', 'H-201', 'HELPER'],
  ] as const) {
    const d = await must(owner, 'POST', '/v1/drivers', { fullName: name, employeeCode: code, phone: `94370${String(10000 + drivers.length * 1111)}`, crewRole });
    drivers.push({ name, companyCode: d.companyCode, employeeCode: d.employeeCode, pin: d.pin });
    const login = `${code.toLowerCase()}.${d.companyCode.toLowerCase()}@drivers.viking.xolnet.in`;
    const c = { sub: `driver-${d.id}`, email: login, tenantId, groups: [] };
    await must(c, 'GET', '/v1/me');
    driverClaims.push(c);
    driverIds.push(d.id);
  }
  const [ramesh, bikash] = driverClaims as [Claims, Claims];

  // ---------------------------------------------------------------- fleet owner (leased trucks)
  const dash = await must(owner, 'POST', '/v1/fleet-owners', { name: 'Dash Transport', ownerType: 'FIRM', phone: '9437333444', pan: 'AAPFD1234K', address: 'Angul, Odisha' });
  await must(owner, 'POST', `/v1/fleet-owners/${dash.id}/users`, { email: emails.vendor, fullName: 'Pradeep Dash' });
  await must(vendor, 'GET', '/v1/me');
  const monthStart = istDate(now).slice(0, 8) + '01';
  const leaseFrom = istDate(ago(24 * 40));
  await must(owner, 'PUT', `/v1/fleet-owners/${dash.id}/lease-terms`, { basis: 'REVENUE_SHARE', sharePct: 82, deductFuel: true, deductCategories: ['TOLL'], effectiveFrom: leaseFrom });

  // ---------------------------------------------------------------- trucks
  const truck = async (registrationNo: string, vehicleType: string, extra: Record<string, unknown> = {}) =>
    (await must(owner, 'POST', '/v1/vehicles', { branchId: hq.id, registrationNo, vehicleType, make: 'Tata', expectedKmpl: 4, fuelTankLitres: 400, ...extra })).id as string;
  const v1 = await truck('OD02AB1234', '14 Wheeler', { model: 'Signa 4825.TK', capacityKg: 35000, odometerKm: 182400 });
  const v2 = await truck('OD02AC5678', '12 Wheeler', { model: 'Signa 3525.T', capacityKg: 25000, odometerKm: 96500 });
  const v3 = await truck('OD05AD9012', '10 Wheeler', { model: 'LPT 2818', capacityKg: 18000, make: 'Tata', odometerKm: 240100 });
  const v4 = await truck('OD15AE3456', 'Trailer', { model: 'Ashok Leyland 4220', make: 'Ashok Leyland', capacityKg: 40000, branchId: jsg.id, odometerKm: 58000 });
  const v5 = await truck('OD19AF7890', '6 Wheeler', { model: 'Eicher Pro 3015', make: 'Eicher', capacityKg: 10000, odometerKm: 31000 });
  const l1 = await truck('OD35G4411', '12 Wheeler', { ownership: 'LEASED', ownerId: dash.id, model: 'BharatBenz 2823', make: 'BharatBenz', capacityKg: 25000 });
  const l2 = await truck('OD35G4412', '10 Wheeler', { ownership: 'LEASED', ownerId: dash.id, model: 'LPT 2518', capacityKg: 16000 });
  // Paperwork: one insurance about to run out, one pollution certificate already expired.
  await must(owner, 'POST', `/v1/vehicles/${v1}/documents`, { docType: 'INSURANCE', docNumber: 'NIC/2026/883412', validFrom: istDate(ago(24 * 350)), validTo: istDate(now + 24 * 12 * HOUR) }).catch(() => undefined);
  await must(owner, 'POST', `/v1/vehicles/${v2}/documents`, { docType: 'FITNESS', validTo: istDate(now + 24 * 200 * HOUR) }).catch(() => undefined);
  // GPS: two trucks have a tracker, a Tata telematics connection is set up.
  await must(owner, 'POST', `/v1/vehicles/${v1}/devices`, { deviceId: '358899051234567', protocol: 'TRACCAR_FORWARD', label: 'Cab unit' });
  await must(owner, 'POST', `/v1/vehicles/${v2}/devices`, { deviceId: '358899057654321', protocol: 'TRACCAR_FORWARD', label: 'Cab unit' });
  // Not on the live site: the poller would keep calling a server that does not exist.
  if (!live) await must(owner, 'POST', '/v1/integrations', {
    name: 'Tata Fleet Edge',
    provider: 'TATA_FLEET_EDGE',
    kind: 'PULL_API',
    mapping: { itemsPath: 'data.vehicles', identifierPath: 'vehicleNumber', identifierType: 'REGISTRATION', latPath: 'location.latitude', lngPath: 'location.longitude', timePath: 'gpsTime', timeFormat: 'ISO', speedPath: 'speedKmph', speedUnit: 'KMH', ignitionPath: 'ignition' },
    pull: { url: 'https://api.example-telematics.com/v1/locations', authHeader: 'x-api-key' },
    secret: 'demo-key-not-real',
  }).catch(() => undefined);

  // ---------------------------------------------------------------- customers and rates
  const cust = async (name: string, gstin: string, billingAddress: string, extra: Record<string, unknown> = {}) =>
    (await must(owner, 'POST', '/v1/customers', { name, gstin, billingAddress, paymentTermsDays: 30, ...extra })).id as string;
  const paradipPort = await cust('Paradip Fertilisers Ltd', '21AABCP1234F1Z2', 'Musadia, Paradip, Odisha 754142', { creditLimit: 1500000, ...(live ? {} : { email: 'logistics@paradipfert.demo' }) });
  const vedanta = await cust('Jharsuguda Aluminium Works', '21AACCJ5678A1Z9', 'Bhurkamunda, Jharsuguda, Odisha 768202', { paymentTermsDays: 45 });
  const angulSteel = await cust('Angul Steel & Power', '21AADCA9012S1Z4', 'Banarpal, Angul, Odisha 759128', { paymentTermsDays: 15 });
  const kolkataTraders = await cust('Howrah Cement Traders', '19AAEFH3456C1Z1', 'G.T. Road, Howrah, West Bengal 711101', { creditLimit: 400000 });
  await cust('Konark Agro Foods', '21AAGFK7890K1Z6', 'Industrial Area, Khurda, Odisha 752055');

  const standard = await must(ops, 'POST', '/v1/rate-cards', { name: 'Standard rates 2026–27', validFrom: '2026-04-01', detentionFreeHours: 24, detentionPerDay: 1500 });
  await must(ops, 'POST', `/v1/rate-cards/${standard.id}/lanes`, {
    lanes: [
      { origin: 'Paradip', destination: 'Kolkata', basis: 'PER_TRIP', rate: 48000, extraStopCharge: 2000 },
      { origin: 'Angul', destination: 'Haldia', basis: 'PER_TONNE', rate: 1650, minCharge: 30000 },
      { origin: 'Cuttack', destination: 'Rourkela', basis: 'PER_KM', rate: 62, distanceKm: 330, extraStopCharge: 1500 },
      { origin: 'Talcher', destination: 'Raipur', basis: 'PER_TRIP', rate: 52000 },
      { origin: 'Bhubaneswar', destination: 'Kolkata', basis: 'PER_TRIP', rate: 44000 },
    ],
  });
  const vedantaCard = await must(ops, 'POST', '/v1/rate-cards', { customerId: vedanta, name: 'Jharsuguda Aluminium contract', validFrom: '2026-04-01', validTo: '2027-03-31', detentionFreeHours: 36, detentionPerDay: 2000, notes: 'Signed 28 March 2026' });
  await must(ops, 'POST', `/v1/rate-cards/${vedantaCard.id}/lanes`, {
    lanes: [
      { origin: 'Jharsuguda', destination: 'Visakhapatnam', basis: 'PER_TONNE', rate: 1450, minCharge: 35000 },
      { origin: 'Paradip', destination: 'Jharsuguda', basis: 'PER_TRIP', rate: 41000 },
    ],
  });

  // ---------------------------------------------------------------- settings
  await must(owner, 'PUT', '/v1/billing-settings', {
    legalName: 'Mahanadi Roadlines Private Limited',
    gstRegime: 'RCM',
    gstRate: 5,
    invoicePrefix: 'MR',
    pan: 'AAKCM4321R',
    bankName: 'State Bank of India, Rasulgarh',
    bankAccountNo: '39011223344',
    bankIfsc: 'SBIN0010234',
  });
  await must(owner, 'PUT', '/v1/alert-settings', { overspeedKmph: 70, stoppageMinutes: 45, noSignalMinutes: 60 });
  for (const [name, purpose, place, radius, customerId] of [
    ['Bhubaneswar yard', 'DEPOT', 'Bhubaneswar', 400, null],
    ['Paradip port gate', 'CUSTOMER_SITE', 'Paradip', 800, paradipPort],
    ['Jharsuguda smelter', 'CUSTOMER_SITE', 'Jharsuguda', 1000, vedanta],
    ['Angul plant', 'CUSTOMER_SITE', 'Angul', 900, angulSteel],
  ] as const) {
    const [lat, lng] = PLACES[place]!;
    await must(ops, 'POST', '/v1/geofences', { name, purpose, customerId, lat, lng, radiusMetres: radius, alertOnEnter: true, alertOnExit: true });
  }

  // ---------------------------------------------------------------- trips
  const backdate = async (tripId: string, at: number) => {
    await sql(`update trip set created_at = $1 where id = $2`, [iso(at), tripId]);
    await sql(`update trip_status_history set created_at = $1 where trip_id = $2 and to_status in ('BOOKED', 'ASSIGNED')`, [iso(at), tripId]);
  };
  const move = async (who: Claims, tripId: string, status: string, at: number, where?: [number, number]) => {
    const t = await must(ops, 'GET', `/v1/trips/${tripId}`);
    return must(who, 'POST', `/v1/trips/${tripId}/status`, { status, version: t.version, happenedAt: iso(at), ...(where ? { lat: where[0], lng: where[1] } : {}) });
  };
  const photo = async (who: Claims, tripId: string, where: [number, number]) =>
    (await must(who, 'POST', `/v1/trips/${tripId}/evidence`, { kind: 'PHOTO', contentType: 'image/jpeg', sizeBytes: 180_000, lat: where[0], lng: where[1] })).evidenceId as string;

  interface Plan {
    customerId: string | null;
    route: string[];
    vehicleId: string;
    driver: number;
    helper?: boolean;
    goods: Array<{ description: string; hsnCode: string; uom: string; quantity: number; weightKg: number; declaredValue: number }>;
    bookedHoursAgo: number;
    /** Hours after booking at which each stage happened; the trip stops at the last one listed. */
    stages: Array<[string, number]>;
    priceFromCard?: boolean;
    freight?: number;
    damaged?: number;
    tripType?: 'DELIVERY' | 'EMPTY_MOVEMENT';
  }
  const made: Record<string, string> = {};
  async function trip(key: string, p: Plan) {
    const stops = p.route.map((name, i) => ({ kind: i === 0 ? 'PICKUP' : 'DELIVERY', name, lat: PLACES[name]![0], lng: PLACES[name]![1] }));
    const t = await must(ops, 'POST', '/v1/trips', {
      ...(p.customerId ? { customerId: p.customerId } : {}),
      tripType: p.tripType ?? 'DELIVERY',
      goodsSummary: p.goods.map((g) => g.description).join(', '),
      ...(p.freight !== undefined && !p.priceFromCard ? { freightAmount: p.freight } : {}),
      plannedStart: iso(ago(p.bookedHoursAgo) + 6 * HOUR),
      stops,
    });
    made[key] = t.id;
    const booked = ago(p.bookedHoursAgo);
    if (!p.stages.length) {
      await backdate(t.id, booked);
      return t.id as string;
    }
    const full = await must(ops, 'GET', `/v1/trips/${t.id}`);
    await must(ops, 'POST', `/v1/trips/${t.id}/assign`, {
      vehicleId: p.vehicleId,
      driverUserId: driverIds[p.driver],
      ...(p.helper ? { helperUserId: driverIds[4] } : {}),
      version: full.version,
    });
    await backdate(t.id, booked);
    const driver = driverClaims[p.driver]!;
    const detail = await must(ops, 'GET', `/v1/trips/${t.id}`);
    const pickup = detail.stops[0];
    const drops = detail.stops.slice(1);
    let items: string[] = [];
    if (p.goods.length && p.customerId) {
      const res = await must(ops, 'POST', `/v1/trips/${t.id}/items`, {
        items: p.goods.map((g, i) => ({ ...g, pickupStopId: pickup.id, stopId: drops[Math.min(i, drops.length - 1)].id })),
      });
      items = res.items.map((i: { id: string }) => i.id);
    }
    if (p.priceFromCard) {
      const tt = await must(ops, 'GET', `/v1/trips/${t.id}`);
      const priced = await call('POST', `/v1/trips/${t.id}/price`, ops, { version: tt.version });
      if (priced.status >= 300) console.warn(`price ${p.route.join('-')}: ${JSON.stringify(priced.body)}`);
    }
    const from = PLACES[p.route[0]!]!;
    const to = PLACES[p.route.at(-1)!]!;
    for (const [status, h] of p.stages) {
      const at = booked + h * HOUR;
      if (status === 'CANCELLED') {
        const tt = await must(ops, 'GET', `/v1/trips/${t.id}`);
        await must(ops, 'POST', `/v1/trips/${t.id}/status`, { status, version: tt.version, note: 'Customer postponed the order' });
        continue;
      }
      const where = ['TRUCK_ARRIVED', 'LOADING', 'LOADED'].includes(status) ? from : ['ARRIVED', 'UNLOADING', 'UNLOADED'].includes(status) ? to : undefined;
      if (status === 'LOADED' && items.length) {
        await must(driver, 'POST', `/v1/trips/${t.id}/loading`, {
          idempotencyKey: `demo-load-${t.id}`,
          driverAcknowledged: true,
          lat: from[0],
          lng: from[1],
          evidenceIds: [await photo(driver, t.id, from)],
          lines: items.map((id, i) => ({ tripItemId: id, qtyGood: p.goods[i]!.quantity })),
        });
      }
      if (status === 'UNLOADED' && items.length) {
        for (const [di, drop] of drops.entries()) {
          const mine = items.filter((_, i) => Math.min(i, drops.length - 1) === di);
          if (!mine.length) continue;
          await must(driver, 'POST', `/v1/trips/${t.id}/unloading`, {
            idempotencyKey: `demo-unload-${t.id}-${di}`,
            stopId: drop.id,
            recipientName: 'Stores in-charge',
            evidenceIds: [await photo(driver, t.id, to)],
            lines: mine.map((id) => {
              const g = p.goods[items.indexOf(id)]!;
              const bad = p.damaged && items.indexOf(id) === 0 ? p.damaged : 0;
              return { tripItemId: id, qtyGood: g.quantity - bad, ...(bad ? { qtyDamaged: bad, conditionNote: 'Bags torn in transit' } : {}) };
            }),
          });
        }
      }
      await move(driver, t.id, status, at, where);
    }
    return t.id as string;
  }
  async function verifyPod(tripId: string) {
    const cargo = await must(owner, 'GET', `/v1/trips/${tripId}/cargo`);
    for (const pod of cargo.pods ?? []) if (pod.status !== 'VERIFIED') await must(owner, 'POST', `/v1/pods/${pod.id}/decision`, { decision: 'VERIFIED', note: 'Signed copy and photos checked' });
  }

  const FULL = (arrive: number, load: number, transit: number, arriveDrop: number, unload: number): Array<[string, number]> => [
    ['TRUCK_ARRIVED', arrive],
    ['LOADING', arrive + 1],
    ['LOADED', load],
    ['IN_TRANSIT', load + 0.5],
    ['ARRIVED', arriveDrop],
    ['UNLOADING', arriveDrop + 1],
    ['UNLOADED', unload],
  ].map(([s, h], i) => [s as string, i === 3 ? (transit as number) : (h as number)]);
  const urea = (t: number) => ({ description: 'Urea, 50 kg bags', hsnCode: '3102', uom: 'BAG', quantity: t * 20, weightKg: t * 1000, declaredValue: t * 6200 });

  // Delivered, invoiced and paid.
  const t1 = await trip('t1', { customerId: paradipPort, route: ['Paradip', 'Kolkata'], vehicleId: v1, driver: 0, helper: true, goods: [urea(30)], bookedHoursAgo: 160, priceFromCard: true, stages: FULL(4, 9, 9.5, 24, 28) });
  // Long wait at the smelter: detention on the customer's contract.
  const t2 = await trip('t2', { customerId: vedanta, route: ['Jharsuguda', 'Visakhapatnam'], vehicleId: v4, driver: 1, goods: [{ description: 'Aluminium ingots', hsnCode: '7601', uom: 'TONNE', quantity: 32, weightKg: 32000, declaredValue: 7_800_000 }], bookedHoursAgo: 150, priceFromCard: true, stages: FULL(2, 56, 56.5, 76, 82) });
  // Delivered and verified, waiting to be invoiced, with a loading charge to pass on.
  const t3 = await trip('t3', { customerId: angulSteel, route: ['Angul', 'Haldia'], vehicleId: v2, driver: 2, goods: [{ description: 'TMT bars', hsnCode: '7214', uom: 'TONNE', quantity: 24, weightKg: 24000, declaredValue: 1_350_000 }], bookedHoursAgo: 120, priceFromCard: true, stages: FULL(3, 8, 8.5, 26, 29) });
  // Two drops, two bags damaged: a case is open and proof of delivery waits.
  const t4 = await trip('t4', { customerId: paradipPort, route: ['Cuttack', 'Sambalpur', 'Rourkela'], vehicleId: v3, driver: 3, goods: [urea(8), urea(10)], bookedHoursAgo: 96, priceFromCard: true, damaged: 2, stages: FULL(2, 6, 6.5, 20, 26) });
  // Leased truck, delivered and verified (for the fleet owner's settlement).
  const t5 = await trip('t5', { customerId: kolkataTraders, route: ['Bhubaneswar', 'Kolkata'], vehicleId: l1, driver: 2, goods: [{ description: 'Cement, 50 kg bags', hsnCode: '2523', uom: 'BAG', quantity: 500, weightKg: 25000, declaredValue: 210000 }], bookedHoursAgo: 110, priceFromCard: true, stages: FULL(2, 5, 5.5, 18, 21) });
  // On the road now.
  const t6 = await trip('t6', { customerId: angulSteel, route: ['Talcher', 'Raipur'], vehicleId: l2, driver: 1, goods: [{ description: 'Coal, washed', hsnCode: '2701', uom: 'TONNE', quantity: 16, weightKg: 16000, declaredValue: 160000 }], bookedHoursAgo: 14, priceFromCard: true, stages: [['TRUCK_ARRIVED', 1], ['LOADING', 2], ['LOADED', 6], ['IN_TRANSIT', 6.5]] });
  const t7 = await trip('t7', { customerId: paradipPort, route: ['Paradip', 'Kolkata'], vehicleId: v2 === v2 ? v5 : v5, driver: 0, goods: [urea(9)], bookedHoursAgo: 10, priceFromCard: true, stages: [['TRUCK_ARRIVED', 1], ['LOADING', 1.5], ['LOADED', 4], ['IN_TRANSIT', 4.5]] });
  // Kept waiting at loading for more than a day already.
  const t8 = await trip('t8', { customerId: vedanta, route: ['Paradip', 'Jharsuguda'], vehicleId: v1, driver: 3, goods: [{ description: 'Calcined petroleum coke', hsnCode: '2713', uom: 'TONNE', quantity: 30, weightKg: 30000, declaredValue: 900000 }], bookedHoursAgo: 34, priceFromCard: true, stages: [['TRUCK_ARRIVED', 2], ['LOADING', 20]] });
  // Planned for tomorrow, and a booking without a truck yet.
  await trip('t9', { customerId: angulSteel, route: ['Angul', 'Haldia'], vehicleId: v3, driver: 2, goods: [], bookedHoursAgo: 3, freight: 0, priceFromCard: true, stages: [] });
  await trip('t10', { customerId: kolkataTraders, route: ['Bhubaneswar', 'Kolkata'], vehicleId: v3, driver: 2, goods: [], bookedHoursAgo: 2, freight: 44000, stages: [] });
  // Cancelled.
  await trip('t11', { customerId: paradipPort, route: ['Paradip', 'Kolkata'], vehicleId: v3, driver: 2, goods: [], bookedHoursAgo: 70, freight: 48000, stages: [['CANCELLED', 3]] });

  for (const id of [t1, t2, t3, t5]) await verifyPod(id);
  // The damage case on t4 is being looked into.
  const cases = (await must(owner, 'GET', '/v1/discrepancies')).items as Array<{ id: string; version: number; tripId: string }>;
  const c4 = cases.find((c) => c.tripId === t4);
  if (c4) await must(owner, 'PATCH', `/v1/discrepancies/${c4.id}`, { status: 'INVESTIGATING', note: 'Checking loading photos with the customer', version: c4.version });

  // ---------------------------------------------------------------- fuel and expenses
  let n = 0;
  const key = () => `demo-${++n}-${tenantId.slice(0, 8)}`;
  const fuel = async (who: Claims, vehicleId: string, tripId: string | undefined, litres: number, hoursAgo: number, odo: number, station: string) =>
    must(who, 'POST', '/v1/fuel', { idempotencyKey: key(), vehicleId, ...(tripId ? { tripId } : {}), litres, pricePerLitre: 90.6, amount: Math.round(litres * 90.6 * 100) / 100, odometerKm: odo, stationName: station, filledAt: iso(ago(hoursAgo)) });
  const expense = async (who: Claims, tripId: string, category: string, amount: number, hoursAgo: number, extra: Record<string, unknown> = {}) =>
    must(who, 'POST', '/v1/expenses', { idempotencyKey: key(), tripId, category, amount, incurredAt: iso(ago(hoursAgo)), ...extra });
  const decide = async (kind: 'fuel' | 'expenses', id: string, version: number, decision: 'APPROVED' | 'REJECTED', reason?: string) =>
    must(owner, 'POST', `/v1/${kind}/${id}/decision`, { decision, version, ...(reason ? { note: reason } : {}) });

  const f1 = await fuel(ops, v1, t1, 320, 150, 182700, 'IOCL Jagatpur');
  await decide('fuel', f1.id, f1.version, 'APPROVED');
  const f2 = await fuel(ops, v4, t2, 380, 92, 58300, 'HPCL Jharsuguda');
  await decide('fuel', f2.id, f2.version, 'APPROVED');
  const f3 = await fuel(ops, v2, t3, 260, 95, 96800, 'BPCL Angul');
  await decide('fuel', f3.id, f3.version, 'APPROVED');
  const f4 = await fuel(ops, l1, t5, 210, 104, 12000, 'IOCL Balasore');
  await decide('fuel', f4.id, f4.version, 'APPROVED');
  await fuel(bikash, l2, t6, 180, 6, 22000, 'IOCL Talcher'); // waiting for approval
  const f6 = await fuel(ops, v3, t4, 150, 80, 240300, 'Private pump, Sambalpur');
  await decide('fuel', f6.id, f6.version, 'REJECTED', 'Bill does not match the pump’s records');

  const e1 = await expense(ops, t1, 'TOLL', 3850, 140, { paidBy: 'FASTAG' });
  await decide('expenses', e1.id, e1.version, 'APPROVED');
  const e2 = await expense(ops, t3, 'LOADING_CHARGES', 2400, 112, { recoverable: true, description: 'Crane at Angul plant' });
  await decide('expenses', e2.id, e2.version, 'APPROVED');
  const e3 = await expense(ops, t5, 'TOLL', 2950, 100, { paidBy: 'FASTAG' });
  await decide('expenses', e3.id, e3.version, 'APPROVED');
  await expense(bikash, t6, 'DRIVER_ALLOWANCE', 600, 4); // waiting
  await expense(ramesh, t7, 'PARKING', 300, 3); // waiting
  const e6 = await expense(ops, t4, 'REPAIR', 7800, 70, { description: 'Tyre puncture and tube' });
  await decide('expenses', e6.id, e6.version, 'REJECTED', 'No bill attached');

  // ---------------------------------------------------------------- invoices and payments
  const inv1 = await must(accounts, 'POST', '/v1/invoices', { customerId: paradipPort, tripIds: [t1], invoiceDate: istDate(ago(120)) });
  await must(owner, 'POST', `/v1/invoices/${inv1.id}/issue`, { version: inv1.version });
  const inv3 = await must(accounts, 'POST', '/v1/invoices', { customerId: kolkataTraders, tripIds: [t5], invoiceDate: istDate(ago(80)) });
  await must(owner, 'POST', `/v1/invoices/${inv3.id}/issue`, { version: inv3.version });
  const inv2 = await must(accounts, 'POST', '/v1/invoices', { customerId: vedanta, tripIds: [t2], invoiceDate: istDate(ago(60)) });
  await must(owner, 'POST', `/v1/invoices/${inv2.id}/issue`, { version: inv2.version });
  const full1 = await must(owner, 'GET', `/v1/invoices/${inv1.id}`);
  await must(owner, 'POST', '/v1/payments', { idempotencyKey: key(), customerId: paradipPort, receivedOn: istDate(ago(24)), mode: 'NEFT', reference: 'SBIN226115508811', amount: Math.round((full1.total - full1.total * 0.02) * 100) / 100, tdsAmount: Math.round(full1.total * 0.02 * 100) / 100 });
  await must(owner, 'POST', '/v1/payments', { idempotencyKey: key(), customerId: vedanta, receivedOn: istDate(ago(20)), mode: 'RTGS', reference: 'HDFCR52026122012', amount: 40000 });
  const full3 = await must(owner, 'GET', `/v1/invoices/${inv3.id}`);
  await must(owner, 'POST', `/v1/invoices/${inv3.id}/credit-notes`, { taxableValue: 1500, reason: 'Late delivery discount agreed with the customer' });
  void full3;

  // ---------------------------------------------------------------- fleet owner money
  await must(ops, 'POST', `/v1/fleet-owners/${dash.id}/advances`, { idempotencyKey: key(), paidOn: istDate(ago(100)), amount: 15000, mode: 'UPI', reference: 'Diesel advance' });
  await must(ops, 'POST', '/v1/settlements', { ownerId: dash.id, periodFrom: istDate(ago(24 * 10)), periodTo: istDate(now) }).catch((e) => console.warn('settlement', String(e)));

  // ---------------------------------------------------------------- savings and ROI
  const baseline = await must(ops, 'POST', '/v1/savings/baselines', { effectiveFrom: istDate(ago(24 * 60)), kmPerLitre: 3.6, monthlyFuelSpend: 1_150_000, notes: 'Average of the six months before Viking' });
  await must(owner, 'POST', `/v1/savings/baselines/${baseline.id}/approve`, { version: baseline.version });
  await must(ops, 'POST', '/v1/savings', { category: 'FUEL_CLAIM_REJECTED', sourceId: f6.id, amount: Math.round(150 * 90.6 * 100) / 100, occurredOn: istDate(ago(80)), basis: 'Fuel bill rejected after checking the pump’s records' }).catch((e) => console.warn('saving', String(e)));
  await must(ops, 'POST', '/v1/roi/scenarios', { name: 'Fleet of 7, first year', inputs: { fleetSize: 7, monthlyFuelSpend: 1_150_000, monthlyCostPerTruck: 600 } }).catch((e) => console.warn('roi', String(e)));

  // A pollution certificate ran out after the last trip: the truck cannot be dispatched until renewed.
  await must(owner, 'POST', `/v1/vehicles/${v3}/documents`, { docType: 'PUC', validTo: istDate(ago(24 * 3)) });

  // ---------------------------------------------------------------- maintenance
  const warn = (what: string) => (e: unknown) => console.warn(what, String(e));
  const service = (vehicleId: string, body: Record<string, unknown>) => must(ops, 'PUT', `/v1/maintenance/vehicles/${vehicleId}/schedules`, body).catch(warn('schedule'));
  await service(v1, { kind: 'GENERAL_SERVICE', everyKm: 20000, everyDays: 180, lastDoneOn: istDate(ago(24 * 150)), lastDoneKm: 163500 });
  await service(v1, { kind: 'ENGINE_OIL', everyKm: 10000, lastDoneKm: 171900 });
  await service(v2, { kind: 'GENERAL_SERVICE', everyKm: 20000, everyDays: 180, lastDoneOn: istDate(ago(24 * 40)), lastDoneKm: 88000 });
  await service(v2, { kind: 'TYRES', everyKm: 60000, lastDoneKm: 60000 });
  await service(v3, { kind: 'GENERAL_SERVICE', everyKm: 20000, everyDays: 180, lastDoneOn: istDate(ago(24 * 90)), lastDoneKm: 228000 });
  await service(v3, { kind: 'BATTERY', everyDays: 540 });
  await service(v4, { kind: 'GENERAL_SERVICE', everyKm: 25000, everyDays: 180, lastDoneOn: istDate(ago(24 * 60)), lastDoneKm: 50000 });
  // A brake job last month, and the clutch being done now (the truck is kept off trips).
  const brakes = await must(ops, 'POST', '/v1/maintenance/jobs', { vehicleId: v3, kind: 'BRAKES', description: 'Rear brake shoes and drum skimming', workshop: 'Sai Motors, Cuttack', openedOn: istDate(ago(24 * 34)), odometerKm: 236200 }).catch(warn('job'));
  if (brakes) await must(ops, 'POST', `/v1/maintenance/jobs/${brakes.id}/close`, { closedOn: istDate(ago(24 * 32)), partsCost: 14800, labourCost: 3500, billNo: 'SM/2611/0412', odometerKm: 236210 }).catch(warn('job close'));
  await must(ops, 'POST', '/v1/maintenance/jobs', { vehicleId: v3, kind: 'CLUTCH', description: 'Clutch slipping on climbs: plate and pressure plate', workshop: 'Tata Motors authorised service, Bhubaneswar', openedOn: istDate(ago(24)), odometerKm: 240100 }).catch(warn('job'));

  // ---------------------------------------------------------------- GPS
  const moving: DemoResult['moving'] = [
    { vehicleId: l2, ownerId: dash.id, from: PLACES.Talcher!, to: PLACES.Raipur!, startedAt: ago(14 - 6.5), hours: 14 },
    { vehicleId: v5, ownerId: null, from: PLACES.Paradip!, to: PLACES.Kolkata!, startedAt: ago(10 - 4.5), hours: 11, speedy: true },
  ];
  // Trails for the trucks on the road, one point every 5 minutes, plus parked trucks.
  for (const m of moving) {
    for (let t = m.startedAt; t <= now; t += 5 * 60_000) {
      const f = Math.min(1, (t - m.startedAt) / (m.hours * HOUR));
      await writePoint(tenantId, m.vehicleId, m.ownerId, m.ownerId ? 'tata:OD35G4412' : 'phone:demo', m.ownerId ? 'DEVICE' : 'PHONE', {
        ts: iso(t),
        lat: m.from[0] + (m.to[0] - m.from[0]) * f + Math.sin(t / 9e5) * 0.01,
        lng: m.from[1] + (m.to[1] - m.from[1]) * f,
        speed: m.speedy && t > now - 20 * 60_000 ? 84 : 46 + (t % 17),
        accuracy: 8,
      });
    }
  }
  const parked: Array<[string, string]> = [[v1, 'Paradip'], [v2, 'Bhubaneswar'], [v3, 'Bhubaneswar'], [v4, 'Jharsuguda'], [l1, 'Kolkata']];
  for (const [vid, place] of parked) {
    const [lat, lng] = PLACES[place]!;
    const own = vid === l1 ? dash.id : null;
    const old = vid === v3 ? ago(3) : ago(0.1); // one tracker has gone quiet
    await writePoint(tenantId, vid, own, `dev-${vid.slice(0, 6)}`, 'DEVICE', { ts: iso(old - HOUR), lat: lat + 0.004, lng: lng + 0.003, speed: 0, accuracy: 6 });
    await writePoint(tenantId, vid, own, `dev-${vid.slice(0, 6)}`, 'DEVICE', { ts: iso(old), lat: lat + 0.004, lng: lng + 0.003, speed: 0, accuracy: 6 });
  }

  return {
    tenantId,
    moving,
    drivers,
    people: [
      { label: 'Sanjay Mohanty', role: 'Owner (company admin)', claims: owner },
      { label: 'Priya Das', role: 'Operations manager', claims: ops },
      { label: 'Amit Panda', role: 'Accountant', claims: accounts },
      { label: 'Pradeep Dash', role: 'Fleet owner (vendor portal)', claims: vendor },
      { label: 'Viking platform admin', role: 'Platform admin', claims: platform },
    ],
  };
}

/** Moves the trucks on the road a little further along their routes. */
export async function simulateTraffic(demo: DemoResult, { writePoint }: { sql: Sql; writePoint: WritePoint }) {
  const now = Date.now();
  for (const m of demo.moving) {
    const f = Math.min(1, (now - m.startedAt) / (m.hours * HOUR));
    await writePoint(demo.tenantId, m.vehicleId, m.ownerId, m.ownerId ? 'tata:OD35G4412' : 'phone:demo', m.ownerId ? 'DEVICE' : 'PHONE', {
      ts: iso(now),
      lat: m.from[0] + (m.to[0] - m.from[0]) * f + Math.sin(now / 9e5) * 0.01,
      lng: m.from[1] + (m.to[1] - m.from[1]) * f,
      speed: m.speedy ? 78 + (now % 11) : 44 + (now % 13),
      accuracy: 8,
    });
  }
}
