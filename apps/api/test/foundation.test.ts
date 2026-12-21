import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenantA: string;
let tenantB: string;
let hqA: string;
let hqB: string;
const adminA = () => user('sub-admin-a', 'owner@alpha.test', tenantA);
const adminB = () => user('sub-admin-b', 'owner@beta.test', tenantB);

async function onboard(name: string, slug: string, email: string, fleetLimit = 50) {
  const res = await h.call('POST', '/v1/platform/tenants', platformAdmin, {
    name,
    slug,
    fleetLimit,
    admin: { email, fullName: `${name} Owner` },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.tenant.id as string;
}

beforeAll(async () => {
  h = await createHarness();
  tenantA = await onboard('Alpha Logistics', 'alpha', 'owner@alpha.test');
  tenantB = await onboard('Beta Carriers', 'beta', 'owner@beta.test');
  hqA = (await h.call('GET', '/v1/branches', adminA())).body.items[0].id;
  hqB = (await h.call('GET', '/v1/branches', adminB())).body.items[0].id;
});

describe('onboarding and authentication', () => {
  it('rejects requests without a signed-in user', async () => {
    expect((await h.call('GET', '/v1/vehicles', null)).status).toBe(401);
  });

  it('only platform admins can onboard companies', async () => {
    const res = await h.call('POST', '/v1/platform/tenants', adminA(), {
      name: 'Rogue',
      slug: 'rogue',
      admin: { email: 'x@rogue.test', fullName: 'Rogue Admin' },
    });
    expect(res.status).toBe(403);
  });

  it('links the invited admin on first sign-in and gives all permissions', async () => {
    const me = await h.call('GET', '/v1/me', adminA());
    expect(me.status).toBe(200);
    expect(me.body.tenantId).toBe(tenantA);
    expect(me.body.permissions).toContain('fleet_owner:write');
    expect(me.body.fleetOwnerId).toBeNull();
  });

  it('queues a Cognito invitation for each onboarded admin', () => {
    const invites = h.published.filter((e) => e.type === 'user.invited');
    expect(invites.map((e) => e.tenantId)).toEqual(expect.arrayContaining([tenantA, tenantB]));
  });

  it('refuses a user whose token names a company they do not belong to', async () => {
    const res = await h.call('GET', '/v1/me', user('sub-admin-a', 'owner@alpha.test', tenantB));
    expect(res.status).toBe(403);
  });
});

describe('tenant isolation', () => {
  let vehicleA: string;

  beforeAll(async () => {
    const res = await h.call('POST', '/v1/vehicles', adminA(), {
      branchId: hqA,
      registrationNo: 'OD-02-AB-1234',
      vehicleType: '10-wheeler',
      capacityKg: 16000,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.registrationNo).toBe('OD02AB1234');
    vehicleA = res.body.id;
  });

  it('another company cannot list or read the vehicle', async () => {
    expect((await h.call('GET', '/v1/vehicles', adminB())).body.items).toHaveLength(0);
    expect((await h.call('GET', `/v1/vehicles/${vehicleA}`, adminB())).status).toBe(404);
  });

  it('another company cannot update it', async () => {
    const res = await h.call('PATCH', `/v1/vehicles/${vehicleA}`, adminB(), { version: 1, make: 'Hijacked' });
    expect(res.status).toBe(404);
  });

  it("a company cannot attach a vehicle to another company's branch", async () => {
    const res = await h.call('POST', '/v1/vehicles', adminB(), {
      branchId: hqA,
      registrationNo: 'MH12DE1433',
      vehicleType: 'Container',
    });
    expect(res.status).toBe(400);
  });

  it('the database itself hides other tenants and blocks cross-tenant writes', async () => {
    await h.pg.exec('begin');
    await h.pg.query(`select set_config('app.tenant_id', $1, true)`, [tenantB]);
    const seen = await h.pg.query('select id from vehicle');
    expect(seen.rows).toHaveLength(0);
    await expect(
      h.pg.query(
        `insert into vehicle (tenant_id, branch_id, registration_no, vehicle_type) values ($1, $2, 'KA01AA0001', 'Truck')`,
        [tenantA, hqA],
      ),
    ).rejects.toThrow(/row-level security/);
    await h.pg.exec('rollback');
  });

  it('with no tenant set, the database returns nothing', async () => {
    const rows = await h.pg.query('select id from vehicle');
    expect(rows.rows).toHaveLength(0);
  });
});

describe('validation and integrity', () => {
  it('rejects malformed registration numbers', async () => {
    const res = await h.call('POST', '/v1/vehicles', adminA(), {
      branchId: hqA,
      registrationNo: 'NOT-A-PLATE',
      vehicleType: 'Truck',
    });
    expect(res.status).toBe(400);
    expect(res.body.details[0].path).toBe('registrationNo');
  });

  it('rejects duplicate registration numbers within a company', async () => {
    const res = await h.call('POST', '/v1/vehicles', adminA(), {
      branchId: hqA,
      registrationNo: 'od02ab1234',
      vehicleType: 'Truck',
    });
    expect(res.status).toBe(409);
  });

  it('rejects an invalid GSTIN on a customer', async () => {
    const res = await h.call('POST', '/v1/customers', adminA(), { name: 'Bad GST Ltd', gstin: '21ABC' });
    expect(res.status).toBe(400);
  });

  it('detects concurrent edits with version numbers', async () => {
    const created = await h.call('POST', '/v1/customers', adminA(), {
      name: 'Odisha Cements',
      gstin: '21AAACO1234F1Z5',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.id;
    expect((await h.call('PATCH', `/v1/customers/${id}`, adminA(), { version: 1, paymentTermsDays: 45 })).status).toBe(200);
    const stale = await h.call('PATCH', `/v1/customers/${id}`, adminA(), { version: 1, paymentTermsDays: 60 });
    expect(stale.status).toBe(409);
  });

  it('enforces the subscription fleet limit', async () => {
    const small = await onboard('Gamma Movers', 'gamma', 'owner@gamma.test', 1);
    const admin = user('sub-admin-g', 'owner@gamma.test', small);
    const hq = (await h.call('GET', '/v1/branches', admin)).body.items[0].id;
    const ok = await h.call('POST', '/v1/vehicles', admin, { branchId: hq, registrationNo: 'OD05C1111', vehicleType: 'LCV' });
    expect(ok.status).toBe(201);
    const over = await h.call('POST', '/v1/vehicles', admin, { branchId: hq, registrationNo: 'OD05C2222', vehicleType: 'LCV' });
    expect(over.status).toBe(422);
  });

  it('lists documents that are about to expire', async () => {
    const v = (await h.call('GET', '/v1/vehicles', adminA())).body.items[0];
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const later = new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10);
    await h.call('POST', `/v1/vehicles/${v.id}/documents`, adminA(), { docType: 'PUC', validTo: soon });
    await h.call('POST', `/v1/vehicles/${v.id}/documents`, adminA(), { docType: 'INSURANCE', validTo: later });
    const res = await h.call('GET', '/v1/vehicles/documents/expiring?days=30', adminA());
    expect(res.status).toBe(200);
    expect(res.body.items.map((d: { docType: string }) => d.docType)).toEqual(['PUC']);
  });
});

describe('role-based access control', () => {
  const driver = () => user('sub-driver-a', 'ravi@alpha.test', tenantA);

  beforeAll(async () => {
    const roles = (await h.call('GET', '/v1/roles', adminA())).body.items as Array<{ id: string; name: string }>;
    const driverRole = roles.find((r) => r.name === 'DRIVER')!;
    const res = await h.call('POST', '/v1/users', adminA(), {
      email: 'ravi@alpha.test',
      fullName: 'Ravi Kumar',
      roleIds: [driverRole.id],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  });

  it('a driver can view vehicles', async () => {
    expect((await h.call('GET', '/v1/vehicles', driver())).status).toBe(200);
  });

  it('a driver cannot create vehicles, customers or users (checked on the server)', async () => {
    expect(
      (await h.call('POST', '/v1/vehicles', driver(), { branchId: hqA, registrationNo: 'OD02ZZ9999', vehicleType: 'Truck' }))
        .status,
    ).toBe(403);
    expect((await h.call('POST', '/v1/customers', driver(), { name: 'Sneaky Co' })).status).toBe(403);
    expect((await h.call('GET', '/v1/users', driver())).status).toBe(403);
  });

  it('the built-in admin role cannot be edited', async () => {
    const roles = (await h.call('GET', '/v1/roles', adminA())).body.items as Array<{ id: string; name: string }>;
    const admin = roles.find((r) => r.name === 'COMPANY_ADMIN')!;
    const res = await h.call('PUT', `/v1/roles/${admin.id}/permissions`, adminA(), { permissions: [] });
    expect(res.status).toBe(403);
  });

  it('a suspended company is locked out', async () => {
    const t = await onboard('Delta Freight', 'delta', 'owner@delta.test');
    const admin = user('sub-admin-d', 'owner@delta.test', t);
    expect((await h.call('GET', '/v1/me', admin)).status).toBe(200);
    expect((await h.call('PATCH', `/v1/platform/tenants/${t}/status`, platformAdmin, { status: 'SUSPENDED' })).status).toBe(200);
    expect((await h.call('GET', '/v1/me', admin)).status).toBe(403);
  });
});

describe('fleet owners (vendors) inside a company', () => {
  let ownerOne: string;
  let ownerTwo: string;
  let truckOne: string;
  let truckTwo: string;
  const vendor = () => user('sub-vendor-1', 'suresh@owners.test', tenantA);

  beforeAll(async () => {
    const one = await h.call('POST', '/v1/fleet-owners', adminA(), {
      name: 'Suresh Transport',
      pan: 'ABCPS1234K',
      phone: '9876543210',
    });
    expect(one.status, JSON.stringify(one.body)).toBe(201);
    ownerOne = one.body.id;
    const two = await h.call('POST', '/v1/fleet-owners', adminA(), { name: 'Mahanadi Roadways', phone: '9123456780' });
    ownerTwo = two.body.id;

    const t1 = await h.call('POST', '/v1/vehicles', adminA(), {
      branchId: hqA,
      ownerId: ownerOne,
      ownership: 'LEASED',
      registrationNo: 'OD33F4455',
      vehicleType: '12-wheeler',
    });
    expect(t1.status, JSON.stringify(t1.body)).toBe(201);
    truckOne = t1.body.id;
    const t2 = await h.call('POST', '/v1/vehicles', adminA(), {
      branchId: hqA,
      ownerId: ownerTwo,
      ownership: 'LEASED',
      registrationNo: 'OD33G6677',
      vehicleType: 'Trailer',
    });
    truckTwo = t2.body.id;

    const login = await h.call('POST', `/v1/fleet-owners/${ownerOne}/users`, adminA(), {
      email: 'suresh@owners.test',
      fullName: 'Suresh Patra',
    });
    expect(login.status, JSON.stringify(login.body)).toBe(201);
  });

  it('a leased truck must name its fleet owner', async () => {
    const res = await h.call('POST', '/v1/vehicles', adminA(), {
      branchId: hqA,
      ownership: 'LEASED',
      registrationNo: 'OD33H8899',
      vehicleType: 'Truck',
    });
    expect(res.status).toBe(400);
  });

  it('the operator sees all fleet owners with their truck counts', async () => {
    const res = await h.call('GET', '/v1/fleet-owners', adminA());
    const counts = Object.fromEntries(res.body.items.map((o: { id: string; vehicleCount: number }) => [o.id, o.vehicleCount]));
    expect(counts[ownerOne]).toBe(1);
    expect(counts[ownerTwo]).toBe(1);
  });

  it("a vendor login sees only its own trucks and record", async () => {
    const me = await h.call('GET', '/v1/me', vendor());
    expect(me.body.fleetOwnerId).toBe(ownerOne);
    const trucks = await h.call('GET', '/v1/vehicles', vendor());
    expect(trucks.body.items.map((v: { id: string }) => v.id)).toEqual([truckOne]);
    expect((await h.call('GET', `/v1/vehicles/${truckTwo}`, vendor())).status).toBe(404);
    const owners = await h.call('GET', '/v1/fleet-owners', vendor());
    expect(owners.body.items.map((o: { id: string }) => o.id)).toEqual([ownerOne]);
    expect((await h.call('GET', `/v1/fleet-owners/${ownerTwo}`, vendor())).status).toBe(404);
  });

  it("a vendor cannot reach the operator's customers, users or audit trail, or change anything", async () => {
    expect((await h.call('GET', '/v1/customers', vendor())).status).toBe(403);
    expect((await h.call('GET', '/v1/users', vendor())).status).toBe(403);
    expect((await h.call('GET', '/v1/audit', vendor())).status).toBe(403);
    expect((await h.call('PATCH', `/v1/vehicles/${truckOne}`, vendor(), { version: 1, make: 'Tata' })).status).toBe(403);
    expect((await h.call('POST', '/v1/fleet-owners', vendor(), { name: 'Fake', phone: '9000000000' })).status).toBe(403);
  });

  it('the database confines a vendor even if the application asked for more', async () => {
    await h.pg.exec('begin');
    await h.pg.query(
      `select set_config('app.tenant_id', $1, true), set_config('app.fleet_owner_id', $2, true)`,
      [tenantA, ownerOne],
    );
    expect((await h.pg.query('select id from vehicle')).rows).toHaveLength(1);
    expect((await h.pg.query('select id from customer')).rows).toHaveLength(0);
    expect((await h.pg.query('select id from fleet_owner')).rows).toHaveLength(1);
    expect((await h.pg.query('select id from audit_log')).rows).toHaveLength(0);
    await h.pg.exec('rollback');
  });

  it('fleet owner logins cannot be given operator roles', async () => {
    const users = (await h.call('GET', '/v1/users', adminA())).body.items as Array<{ id: string; email: string }>;
    const vendorUser = users.find((u) => u.email === 'suresh@owners.test')!;
    const roles = (await h.call('GET', '/v1/roles', adminA())).body.items as Array<{ id: string; name: string }>;
    const manager = roles.find((r) => r.name === 'MANAGER')!;
    const res = await h.call('PUT', `/v1/users/${vendorUser.id}/roles`, adminA(), { roleIds: [manager.id] });
    expect(res.status).toBe(403);
  });
});

describe('audit trail', () => {
  it('records changes in an intact hash chain', async () => {
    const res = await h.call('GET', '/v1/audit', adminA());
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeGreaterThan(5);
    expect(res.body.chainIntact).toBe(true);
  });

  it('the application role cannot edit or delete audit records', async () => {
    await expect(h.pg.query(`update audit_log set action = 'x'`)).rejects.toThrow(/permission denied/);
    await expect(h.pg.query('delete from audit_log')).rejects.toThrow(/permission denied/);
  });

  it('tampering by someone with database superuser access is detected', async () => {
    await h.asSuperuser(() =>
      h.pg.query(
        `update audit_log set after = '{"name":"forged"}' where id = (select min(id) from audit_log where tenant_id = $1)`,
        [tenantA],
      ),
    );
    const res = await h.call('GET', '/v1/audit', adminA());
    expect(res.body.chainIntact).toBe(false);
  });
});
