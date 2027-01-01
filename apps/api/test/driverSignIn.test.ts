import { describe, expect, it } from 'vitest';
import type { DefineAuthChallengeTriggerEvent, VerifyAuthChallengeResponseTriggerEvent } from 'aws-lambda';
import type { PinRecord } from '@viking/domain';
import { define, verify } from '../src/aws/driverSignIn.js';
import type { FullDriverPinStore } from '../src/aws/driverPinStore.js';
import { hashPin } from '../src/pin.js';

const LOGIN = 'd-7.utkal@drivers.viking.xolnet.in';

function memoryStore(initial: Record<string, PinRecord>): FullDriverPinStore & { data: Map<string, PinRecord> } {
  const data = new Map(Object.entries(initial));
  // Like the real table: every write gives the record a new revision, and an attempt is
  // stored only if the record still has the revision the attempt read.
  const revs = new Map<string, string>([...data.keys()].map((l) => [l, 'r0']));
  let n = 0;
  return {
    data,
    setPin: async (l, pinHash) => {
      data.set(l, { pinHash, deviceId: null, failures: 0, lockedUntil: null });
      revs.set(l, `r${++n}`);
    },
    get: async (l) => {
      const record = data.get(l);
      return record ? { record, rev: revs.get(l) ?? null } : null;
    },
    put: async (l, r, readRev) => {
      if ((revs.get(l) ?? null) !== readRev) return false;
      data.set(l, r);
      revs.set(l, `r${++n}`);
      return true;
    },
  };
}

const verifyEvent = (answer: string, deviceId: string | undefined, email = LOGIN) =>
  ({
    triggerSource: 'VerifyAuthChallengeResponse_Authentication',
    request: { userAttributes: { email }, challengeAnswer: answer, privateChallengeParameters: {}, clientMetadata: deviceId ? { deviceId } : undefined },
    response: { answerCorrect: false },
  }) as unknown as VerifyAuthChallengeResponseTriggerEvent;

const defineEvent = (session: Array<{ challengeName: string; challengeResult: boolean }>, userNotFound = false) =>
  ({ triggerSource: 'DefineAuthChallenge_Authentication', request: { session, userNotFound }, response: {} }) as unknown as DefineAuthChallengeTriggerEvent;

describe('driver sign-in challenge', () => {
  it('asks for the PIN, issues tokens after a right answer and gives up after three wrong ones', () => {
    expect(define(defineEvent([])).response).toMatchObject({ challengeName: 'CUSTOM_CHALLENGE', issueTokens: false, failAuthentication: false });
    expect(define(defineEvent([{ challengeName: 'CUSTOM_CHALLENGE', challengeResult: true }])).response).toMatchObject({ issueTokens: true, failAuthentication: false });
    const wrong = { challengeName: 'CUSTOM_CHALLENGE', challengeResult: false };
    expect(define(defineEvent([wrong])).response.challengeName).toBe('CUSTOM_CHALLENGE');
    expect(define(defineEvent([wrong, wrong, wrong])).response.failAuthentication).toBe(true);
    // Unknown logins go through the same motions and never get tokens.
    expect(define(defineEvent([{ challengeName: 'CUSTOM_CHALLENGE', challengeResult: true }], true)).response.issueTokens).toBe(false);
    // Password-based steps are never part of this flow.
    expect(define(defineEvent([{ challengeName: 'SRP_A', challengeResult: true }])).response.failAuthentication).toBe(true);
  });

  it('checks the PIN, ties the login to the first phone and refuses other phones', async () => {
    const store = memoryStore({ [LOGIN]: { pinHash: await hashPin('482915'), deviceId: null, failures: 0, lockedUntil: null } });
    expect((await verify(verifyEvent('482915', 'phone-a'), store)).response.answerCorrect).toBe(true);
    expect(store.data.get(LOGIN)?.deviceId).toBe('phone-a');
    expect((await verify(verifyEvent('482915', 'phone-b'), store)).response.answerCorrect).toBe(false);
    expect((await verify(verifyEvent('482915', undefined), store)).response.answerCorrect).toBe(false);
    expect((await verify(verifyEvent('482915', 'phone-a'), store)).response.answerCorrect).toBe(true);
  });

  it('locks the login after five wrong PINs, across sessions', async () => {
    const store = memoryStore({ [LOGIN]: { pinHash: await hashPin('482915'), deviceId: 'phone-a', failures: 0, lockedUntil: null } });
    const now = new Date('2026-12-22T10:00:00Z');
    for (let i = 0; i < 5; i++) expect((await verify(verifyEvent('111222', 'phone-a'), store, now)).response.answerCorrect).toBe(false);
    expect(store.data.get(LOGIN)?.lockedUntil).toBe('2026-12-22T10:30:00.000Z');
    expect((await verify(verifyEvent('482915', 'phone-a'), store, now)).response.answerCorrect).toBe(false);
    expect((await verify(verifyEvent('482915', 'phone-a'), store, new Date('2026-12-22T10:30:01Z'))).response.answerCorrect).toBe(true);
  });

  it('never accepts staff accounts or logins without a PIN', async () => {
    const store = memoryStore({ 'owner@utkal.test': { pinHash: await hashPin('482915'), deviceId: null, failures: 0, lockedUntil: null } });
    expect((await verify(verifyEvent('482915', 'p', 'owner@utkal.test'), store)).response.answerCorrect).toBe(false);
    expect((await verify(verifyEvent('482915', 'p'), store)).response.answerCorrect).toBe(false);
  });
});
