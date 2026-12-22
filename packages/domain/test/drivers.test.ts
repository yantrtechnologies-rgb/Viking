import { describe, expect, it } from 'vitest';
import { decidePinAttempt, driverLoginEmail, generatePin, isWeakPin, MAX_PIN_FAILURES, type PinRecord } from '../src/drivers.js';

const now = new Date('2026-12-22T10:00:00Z');
const fresh: PinRecord = { pinHash: 'h', deviceId: null, failures: 0, lockedUntil: null };

describe('driver PINs', () => {
  it('builds the hidden login from company and employee codes', () => {
    expect(driverLoginEmail('Konark-Logistics', ' D-0042 ')).toBe('d-0042.konark-logistics@drivers.viking.xolnet.in');
  });

  it('rejects guessable PINs and never generates one', () => {
    for (const weak of ['000000', '123456', '654321', '121212', '123123', '12345', 'abcdef']) expect(isWeakPin(weak)).toBe(true);
    expect(isWeakPin('482915')).toBe(false);
    const seq = [111111, 123456, 482915];
    let i = 0;
    expect(generatePin(() => seq[i++]!)).toBe('482915');
    expect(generatePin(() => 7)).toBe('000007');
  });

  it('ties the login to the first phone and refuses others without counting a guess', () => {
    const first = decidePinAttempt({ record: fresh, pinMatches: true, deviceId: 'phone-a', now });
    expect(first.outcome).toBe('OK');
    expect(first.next.deviceId).toBe('phone-a');
    const other = decidePinAttempt({ record: first.next, pinMatches: true, deviceId: 'phone-b', now });
    expect(other.outcome).toBe('OTHER_PHONE');
    expect(other.next.failures).toBe(0);
    expect(decidePinAttempt({ record: first.next, pinMatches: true, deviceId: null, now }).outcome).toBe('OTHER_PHONE');
  });

  it('locks after repeated wrong PINs, even the right one, until the lock expires', () => {
    let r = fresh;
    for (let n = 1; n <= MAX_PIN_FAILURES; n++) r = decidePinAttempt({ record: r, pinMatches: false, deviceId: 'p', now }).next;
    expect(r.lockedUntil).toBe('2026-12-22T10:30:00.000Z');
    expect(decidePinAttempt({ record: r, pinMatches: true, deviceId: 'p', now }).outcome).toBe('LOCKED');
    const later = decidePinAttempt({ record: r, pinMatches: true, deviceId: 'p', now: new Date('2026-12-22T10:31:00Z') });
    expect(later.outcome).toBe('OK');
    expect(later.next).toMatchObject({ failures: 0, lockedUntil: null });
  });

  it('resets the count after a correct PIN', () => {
    const wrong = decidePinAttempt({ record: fresh, pinMatches: false, deviceId: 'p', now }).next;
    expect(wrong.failures).toBe(1);
    expect(decidePinAttempt({ record: wrong, pinMatches: true, deviceId: 'p', now }).next.failures).toBe(0);
  });
});
