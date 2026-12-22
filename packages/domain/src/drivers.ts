import { z } from 'zod';

/**
 * Driver and helper accounts: Employee ID + 6-digit PIN on one registered phone (answer to
 * Q7). No email and no SMS. Behind the scenes each is a Cognito user whose username is a
 * made-up address on a domain that receives no mail, and the PIN is checked by Cognito's
 * custom sign-in challenge.
 */
export const DRIVER_LOGIN_DOMAIN = 'drivers.viking.xolnet.in';
export const CREW_ROLES = ['DRIVER', 'HELPER'] as const;
export const PIN_LENGTH = 6;
/** Wrong PINs in a row before the account is locked for a while. */
export const MAX_PIN_FAILURES = 5;
export const PIN_LOCK_MINUTES = 30;
/** A truck's own tracker wins: phone positions are not used while it reported this recently. */
export const TRACKER_PRIORITY_MINUTES = 10;
/** How often the driver app sends the positions it collected. */
export const PHONE_GPS_SEND_SECONDS = 30;

export const employeeCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,18}[A-Za-z0-9]$/, '2 to 20 letters, digits or hyphens');

export const companyCodeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'the company code your office gave you');

export const driverAccountSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  employeeCode: employeeCodeSchema,
  phone: z
    .string()
    .trim()
    .regex(/^[6-9][0-9]{9}$/, '10-digit mobile number')
    .optional(),
  crewRole: z.enum(CREW_ROLES).default('DRIVER'),
  branchId: z.uuid().optional(),
});
export type DriverAccountInput = z.infer<typeof driverAccountSchema>;

/** The hidden Cognito username (an email address that never receives mail). */
export function driverLoginEmail(companyCode: string, employeeCode: string): string {
  return `${employeeCode.trim().toLowerCase()}.${companyCode.trim().toLowerCase()}@${DRIVER_LOGIN_DOMAIN}`;
}

export function isDriverLogin(email: string): boolean {
  return email.toLowerCase().endsWith(`@${DRIVER_LOGIN_DOMAIN}`);
}

/** PINs a person could guess: one digit repeated, a run up or down, or a repeated pair or triple. */
export function isWeakPin(pin: string): boolean {
  if (!/^[0-9]{6}$/.test(pin)) return true;
  const d = [...pin].map(Number);
  const step = d[1]! - d[0]!;
  if ((step === 0 || step === 1 || step === -1) && d.every((v, i) => i === 0 || v - d[i - 1]! === step)) return true;
  if (pin.slice(0, 2).repeat(3) === pin || pin.slice(0, 3).repeat(2) === pin) return true;
  return false;
}

/** A random PIN that is not easy to guess. `randomInt` is crypto.randomInt in Node. */
export function generatePin(randomInt: (max: number) => number): string {
  for (;;) {
    const pin = String(randomInt(1_000_000)).padStart(PIN_LENGTH, '0');
    if (!isWeakPin(pin)) return pin;
  }
}

/** What is stored per driver login (DynamoDB), next to the Cognito account. */
export interface PinRecord {
  pinHash: string;
  /** The phone this login is tied to; set by the first successful sign-in. */
  deviceId: string | null;
  failures: number;
  lockedUntil: string | null;
}

export type PinOutcome = 'OK' | 'WRONG_PIN' | 'LOCKED' | 'OTHER_PHONE';

/**
 * Decides one sign-in attempt. The caller has already compared the PIN (pinMatches);
 * this applies the lockout and the one-phone rule and says what to store next.
 */
export function decidePinAttempt(input: { record: PinRecord; pinMatches: boolean; deviceId: string | null; now: Date }): { outcome: PinOutcome; next: PinRecord } {
  const { record, pinMatches, deviceId, now } = input;
  if (record.lockedUntil && new Date(record.lockedUntil) > now) return { outcome: 'LOCKED', next: record };
  const unlocked = record.lockedUntil ? { ...record, lockedUntil: null, failures: 0 } : record;
  if (!pinMatches) {
    const failures = unlocked.failures + 1;
    return failures >= MAX_PIN_FAILURES
      ? { outcome: 'WRONG_PIN', next: { ...unlocked, failures: 0, lockedUntil: new Date(now.getTime() + PIN_LOCK_MINUTES * 60_000).toISOString() } }
      : { outcome: 'WRONG_PIN', next: { ...unlocked, failures } };
  }
  // A correct PIN from a different phone is refused without counting as a guess.
  if (!deviceId) return { outcome: 'OTHER_PHONE', next: unlocked };
  if (unlocked.deviceId && unlocked.deviceId !== deviceId) return { outcome: 'OTHER_PHONE', next: unlocked };
  return { outcome: 'OK', next: { ...unlocked, failures: 0, deviceId: unlocked.deviceId ?? deviceId } };
}
