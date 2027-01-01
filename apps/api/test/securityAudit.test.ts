/**
 * Tests for the fixes that followed the security audit of 30 December 2026: who may claim an
 * invitation, who may hand out permissions, what counts as two-step sign-in, simultaneous PIN
 * attempts, and reading a provider's answer with a size limit.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { VerifyAuthChallengeResponseTriggerEvent } from 'aws-lambda';
import type { PinRecord } from '@viking/domain';
import type { FullDriverPinStore } from '../src/aws/driverPinStore.js';
import { verify } from '../src/aws/driverSignIn.js';
import { decideMfaClaim, type MfaMarks } from '../src/aws/preTokenGeneration.js';
import { hashPin } from '../src/pin.js';
import { readLimited } from '../src/telematics/adapters.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let roles: Array<{ id: string; name: string }>;
const admin = () => user('sa-admin', 'owner@mahanadi.test', tenant);
const roleId = (name: string) => roles.find((r) => r.name === name)!.id;

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Mahanadi Carriers', slug: 'mahanadi', admin: { email: 'owner@mahanadi.test', fullName: 'Owner' } }), 201)).tenant.id;
  await ok(h.call('GET', '/v1/me', admin()));
  roles = (await ok(h.call('GET', '/v1/roles', admin()))).items;
});

describe('claiming an invitation', () => {
  it('needs an address the sign-in service has confirmed', async () => {
    await ok(h.call('POST', '/v1/users', admin(), { email: 'finance@mahanadi.test', fullName: 'Finance Head', roleIds: [roleId('COMPANY_ADMIN')] }), 201);
    // Someone who put that address on their own account, unconfirmed, gets nothing.
    const thief = { ...user('sa-thief', 'finance@mahanadi.test', tenant), emailVerified: false };
    expect((await h.call('GET', '/v1/me', thief)).status).toBe(403);
    // The invited person, whose address is confirmed, is linked.
    await ok(h.call('GET', '/v1/me', user('sa-finance', 'finance@mahanadi.test', tenant)));
    // And from then on the invitation cannot be claimed by anyone else.
    expect((await h.call('GET', '/v1/me', user('sa-late', 'finance@mahanadi.test', tenant))).status).toBe(403);
  });

  it('is written to the audit record, with the identity that claimed it', async () => {
    const audit = await ok(h.call('GET', '/v1/audit', admin()));
    const linked = audit.items.filter((a: any) => a.action === 'user.first_sign_in');
    expect(linked.some((a: any) => a.after?.signInIdentity === 'sa-finance')).toBe(true);
    expect(audit.chainIntact).toBe(true);
  });

  it('a driver sign-in address cannot claim a staff invitation, and cannot be given to a fleet owner login', async () => {
    const driverAddress = 'd-1.mahanadi@drivers.viking.xolnet.in';
    // A staff record cannot have such an address at all.
    expect((await h.call('POST', '/v1/users', admin(), { email: driverAddress, fullName: 'Not A Driver', roleIds: [roleId('MANAGER')] })).status).toBe(400);
    const owner = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Sahoo Carriers', phone: '9000000071' }), 201)).id;
    const vendorLogin = await h.call('POST', `/v1/fleet-owners/${owner}/users`, admin(), { email: driverAddress, fullName: 'Not A Driver' });
    expect(vendorLogin.status).toBe(400);
    expect(vendorLogin.body.message).toContain('reserved for driver sign-in');
  });
});

describe('handing out permissions', () => {
  const clerk = () => user('sa-clerk', 'clerk@mahanadi.test', tenant);
  let clerkRole: string;

  beforeAll(async () => {
    // A role that manages roles and users, but holds nothing to do with money.
    clerkRole = (await ok(h.call('POST', '/v1/roles', admin(), { name: 'ACCESS_CLERK', description: 'Looks after logins', permissions: ['role:read', 'role:write', 'user:read', 'user:write'] }), 201)).id;
    await ok(h.call('POST', '/v1/users', admin(), { email: 'clerk@mahanadi.test', fullName: 'Access Clerk', roleIds: [clerkRole] }), 201);
    await ok(h.call('GET', '/v1/me', clerk()));
  });

  it('nobody can add to a role a permission they do not hold', async () => {
    const more = await h.call('PUT', `/v1/roles/${clerkRole}/permissions`, clerk(), { permissions: ['role:read', 'role:write', 'user:read', 'user:write', 'payment:write'] });
    expect(more.status).toBe(403);
    expect(more.body.message).toContain('payment:write');
    expect((await h.call('POST', '/v1/roles', clerk(), { name: 'SHADOW', description: 'x', permissions: ['settlement:approve'] })).status).toBe(403);
    // Within what they hold, they can still do the job.
    await ok(h.call('POST', '/v1/roles', clerk(), { name: 'LOGIN_HELPER', description: 'Reads the user list', permissions: ['user:read'] }), 201);
  });

  it('nobody can give a person a role that holds more than they do, by invitation or by change', async () => {
    const invite = await h.call('POST', '/v1/users', clerk(), { email: 'second@mahanadi.test', fullName: 'Second Login', roleIds: [roleId('COMPANY_ADMIN')] });
    expect(invite.status).toBe(403);
    const someone = (await ok(h.call('POST', '/v1/users', admin(), { email: 'helper@mahanadi.test', fullName: 'Helper', roleIds: [clerkRole] }), 201)).id;
    expect((await h.call('PUT', `/v1/users/${someone}/roles`, clerk(), { roleIds: [roleId('COMPANY_ADMIN')] })).status).toBe(403);
    expect((await h.call('PUT', `/v1/users/${someone}/roles`, clerk(), { roleIds: [clerkRole] })).status).toBe(204);
  });

  it('nobody can switch off a login that holds more than they do', async () => {
    const adminId = (await ok(h.call('GET', '/v1/users', admin()))).items.find((u: any) => u.email === 'owner@mahanadi.test').id;
    expect((await h.call('PATCH', `/v1/users/${adminId}/status`, clerk(), { status: 'DISABLED' })).status).toBe(403);
    // The administrator is still in.
    await ok(h.call('GET', '/v1/me', admin()));
  });
});

describe('what counts as two-step sign-in', () => {
  function marks(): MfaMarks & { keys: Set<string> } {
    const keys = new Set<string>();
    return { keys, has: async (k) => keys.has(k), set: async (k) => void keys.add(k), clear: async (k) => void keys.delete(k) };
  }
  const staff = { hasAuthenticator: true, email: 'owner@mahanadi.test' };

  it('a session from before the authenticator was set up never becomes two-step', async () => {
    const m = marks();
    let ended = 0;
    const end = async () => void ended++;
    // The old session renews its token first: it is refused, and every earlier session is ended.
    expect(await decideMfaClaim({ account: staff, key: 'k', freshSignIn: false, marks: m, endEarlierSessions: end })).toBe(false);
    expect(ended).toBe(1);
    // A new sign-in, which was asked for the code, counts; so do its renewals.
    expect(await decideMfaClaim({ account: staff, key: 'k', freshSignIn: true, marks: m, endEarlierSessions: end })).toBe(true);
    expect(await decideMfaClaim({ account: staff, key: 'k', freshSignIn: false, marks: m, endEarlierSessions: end })).toBe(true);
    expect(ended).toBe(1);
  });

  it('the first new sign-in after set-up ends the earlier sessions too', async () => {
    const m = marks();
    let ended = 0;
    expect(await decideMfaClaim({ account: staff, key: 'k', freshSignIn: true, marks: m, endEarlierSessions: async () => void ended++ })).toBe(true);
    expect(ended).toBe(1);
  });

  it('no authenticator means no claim, and removing it starts over', async () => {
    const m = marks();
    m.keys.add('k');
    expect(await decideMfaClaim({ account: { ...staff, hasAuthenticator: false }, key: 'k', freshSignIn: true, marks: m, endEarlierSessions: async () => undefined })).toBe(false);
    expect(m.keys.has('k')).toBe(false);
  });

  it('a PIN login never counts as two-step, whatever it sets up', async () => {
    const m = marks();
    m.keys.add('k');
    const pinLogin = { hasAuthenticator: true, email: 'd-1.mahanadi@drivers.viking.xolnet.in' };
    expect(await decideMfaClaim({ account: pinLogin, key: 'k', freshSignIn: true, marks: m, endEarlierSessions: async () => undefined })).toBe(false);
  });

  it('a failure while ending the earlier sessions gives no claim', async () => {
    const m = marks();
    await expect(decideMfaClaim({ account: staff, key: 'k', freshSignIn: true, marks: m, endEarlierSessions: async () => Promise.reject(new Error('down')) })).rejects.toThrow('down');
    expect(m.keys.has('k')).toBe(false);
  });
});

describe('PIN attempts made at the same moment', () => {
  const LOGIN = 'd-9.mahanadi@drivers.viking.xolnet.in';
  function store(initial: PinRecord) {
    let record = initial;
    let rev = 0;
    const s: FullDriverPinStore = {
      setPin: async (_l, pinHash) => {
        record = { pinHash, deviceId: null, failures: 0, lockedUntil: null };
        rev++;
      },
      get: async () => ({ record, rev: String(rev) }),
      put: async (_l, r, readRev) => {
        if (readRev !== String(rev)) return false;
        record = r;
        rev++;
        return true;
      },
    };
    return { s, current: () => record };
  }
  const attempt = (answer: string, deviceId: string) =>
    ({
      triggerSource: 'VerifyAuthChallengeResponse_Authentication',
      request: { userAttributes: { email: LOGIN }, challengeAnswer: answer, privateChallengeParameters: {}, clientMetadata: { deviceId } },
      response: { answerCorrect: false },
    }) as unknown as VerifyAuthChallengeResponseTriggerEvent;

  it('only one of them is judged: the rest are refused whatever PIN they carried', async () => {
    const { s, current } = store({ pinHash: await hashPin('482915'), deviceId: null, failures: 0, lockedUntil: null });
    // Forty guesses at once, one of them right. All read the same record.
    const guesses = Array.from({ length: 40 }, (_, i) => (i === 17 ? '482915' : String(100000 + i)));
    const results = await Promise.all(guesses.map((g, i) => verify(attempt(g, `phone-${i}`), s)));
    const accepted = results.filter((r) => r.response.answerCorrect).length;
    // At most one attempt was stored, so at most one could be accepted, and the count of
    // wrong guesses went up by at most one: many guesses cannot share one count.
    expect(accepted).toBeLessThanOrEqual(1);
    expect(current().failures + accepted).toBe(1);
  });

  it('an attempt in flight cannot undo a new PIN from the office', async () => {
    const { s, current } = store({ pinHash: await hashPin('482915'), deviceId: 'old-phone', failures: 0, lockedUntil: null });
    const newHash = await hashPin('739104');
    // The old phone's attempt reads the record, then the office gives a new PIN, then the
    // attempt tries to store its result.
    const slow: FullDriverPinStore = {
      ...s,
      get: async (l) => {
        const read = await s.get(l);
        await s.setPin(l, newHash);
        return read;
      },
    };
    const r = await verify(attempt('482915', 'old-phone'), slow);
    expect(r.response.answerCorrect).toBe(false);
    expect(current()).toMatchObject({ pinHash: newHash, deviceId: null });
  });
});

describe('reading a provider answer', () => {
  it('stops at the limit without holding the whole answer', async () => {
    expect(await readLimited(new Response('{"ok":true}'), 100)).toBe('{"ok":true}');
    expect(await readLimited(new Response('x'.repeat(5000)), 1000)).toBeNull();
    // A declared size over the limit is refused before anything is read.
    expect(await readLimited(new Response('small', { headers: { 'content-length': '999999' } }), 1000)).toBeNull();
    // The limit is in bytes, not characters.
    expect(await readLimited(new Response('é'.repeat(600)), 1000)).toBeNull();
    // A body that never ends is cut off at the limit.
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent++;
        controller.enqueue(new Uint8Array(400));
      },
    });
    expect(await readLimited(new Response(endless), 1000)).toBeNull();
    expect(sent).toBeLessThan(10);
  });
});
