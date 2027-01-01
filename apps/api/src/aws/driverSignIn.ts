/**
 * Cognito custom sign-in for the driver app (Employee ID + PIN). One function serves the
 * three triggers of the custom challenge: define (what happens next), create (ask for the
 * PIN) and verify (check it). Runs outside the VPC and reads only the driver PIN table.
 *
 * Staff accounts cannot use this flow: they have no PIN record, so every answer is wrong.
 */
import type {
  CreateAuthChallengeTriggerEvent,
  DefineAuthChallengeTriggerEvent,
  VerifyAuthChallengeResponseTriggerEvent,
} from 'aws-lambda';
import { decidePinAttempt, isDriverLogin, type PinOutcome } from '@viking/domain';
import { verifyPin } from '../pin.js';
import { dynamoDriverPinStore, type FullDriverPinStore } from './driverPinStore.js';

/** Tries within one sign-in session before Cognito ends it (the lockout counts across sessions). */
const TRIES_PER_SESSION = 3;

type Event = DefineAuthChallengeTriggerEvent | CreateAuthChallengeTriggerEvent | VerifyAuthChallengeResponseTriggerEvent;

let store: FullDriverPinStore | undefined;
const pins = () => (store ??= dynamoDriverPinStore(process.env.DRIVER_PIN_TABLE as string));

export function define(event: DefineAuthChallengeTriggerEvent): DefineAuthChallengeTriggerEvent {
  const s = event.request.session;
  const last = s.at(-1);
  if (!event.request.userNotFound && last?.challengeName === 'CUSTOM_CHALLENGE' && last.challengeResult) {
    event.response.issueTokens = true;
    event.response.failAuthentication = false;
  } else if (s.length >= TRIES_PER_SESSION || s.some((x) => x.challengeName !== 'CUSTOM_CHALLENGE')) {
    event.response.issueTokens = false;
    event.response.failAuthentication = true;
  } else {
    event.response.issueTokens = false;
    event.response.failAuthentication = false;
    event.response.challengeName = 'CUSTOM_CHALLENGE';
  }
  return event;
}

export function create(event: CreateAuthChallengeTriggerEvent): CreateAuthChallengeTriggerEvent {
  event.response.publicChallengeParameters = { method: 'PIN' };
  event.response.privateChallengeParameters = { method: 'PIN' };
  event.response.challengeMetadata = 'PIN';
  return event;
}

export async function verify(event: VerifyAuthChallengeResponseTriggerEvent, store: FullDriverPinStore, now = new Date()): Promise<VerifyAuthChallengeResponseTriggerEvent> {
  event.response.answerCorrect = false;
  const login = String(event.request.userAttributes?.email ?? '').toLowerCase();
  if (!login || !isDriverLogin(login)) return event;
  const read = await store.get(login);
  if (!read) return event;
  const { record, rev } = read;
  const pin = String(event.request.challengeAnswer ?? '');
  const deviceId = event.request.clientMetadata?.deviceId?.slice(0, 80) || null;
  const pinMatches = await verifyPin(pin, record.pinHash);
  const decided = decidePinAttempt({ record, pinMatches, deviceId, now });
  const { next } = decided;
  let outcome: PinOutcome | 'BUSY' = decided.outcome;
  // Every attempt is written against the copy it read. If another attempt or a PIN reset
  // changed the record meanwhile, this one is refused whatever the PIN was, so attempts made
  // at the same moment cannot share one count, bind two phones, or undo a reset.
  if (outcome !== 'LOCKED' && !(await store.put(login, next, rev))) outcome = 'BUSY';
  // Never log the PIN; the outcome is enough to answer "why can't I sign in?".
  console.log(JSON.stringify({ level: outcome === 'OK' ? 'info' : 'warn', msg: 'driver sign-in', outcome, login, failures: next.failures, locked: Boolean(next.lockedUntil) }));
  event.response.answerCorrect = outcome === 'OK';
  return event;
}

export async function handler(event: Event): Promise<Event> {
  switch (event.triggerSource) {
    case 'DefineAuthChallenge_Authentication':
      return define(event as DefineAuthChallengeTriggerEvent);
    case 'CreateAuthChallenge_Authentication':
      return create(event as CreateAuthChallengeTriggerEvent);
    case 'VerifyAuthChallengeResponse_Authentication':
      return verify(event as VerifyAuthChallengeResponseTriggerEvent, pins());
    default:
      return event;
  }
}
