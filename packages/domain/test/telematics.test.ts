import { describe, expect, it } from 'vitest';
import {
  AUTH_FAILED_RETRY_SECONDS,
  backoffSeconds,
  BUILT_IN_SOURCES,
  classifyHttpFailure,
  planAfterFailure,
  pollDue,
  PROVIDER_CATALOGUE,
  retryAfterSeconds,
  simulatedPosition,
  suppliesField,
} from '../src/telematics.js';
import { applyMapping } from '../src/integrations.js';
import { SIMULATED_MAPPING } from '../src/telematics.js';
import { distanceMetres } from '../src/alerts.js';

const NOW = Date.UTC(2026, 11, 27, 6, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString();

describe('what a provider answer means', () => {
  it('a refused key, a rate limit and any other failure are told apart', () => {
    expect(classifyHttpFailure(401)).toBe('AUTH_FAILED');
    expect(classifyHttpFailure(403)).toBe('AUTH_FAILED');
    expect(classifyHttpFailure(429)).toBe('RATE_LIMITED');
    expect(classifyHttpFailure(500)).toBe('FAILING');
    expect(classifyHttpFailure(404)).toBe('FAILING');
  });

  it('reads Retry-After as seconds or as a date, and ignores nonsense', () => {
    expect(retryAfterSeconds('120', NOW)).toBe(120);
    expect(retryAfterSeconds(new Date(NOW + 90_000).toUTCString(), NOW)).toBe(90);
    expect(retryAfterSeconds('99999', NOW)).toBe(3600);
    expect(retryAfterSeconds('soon', NOW)).toBeUndefined();
    expect(retryAfterSeconds(null, NOW)).toBeUndefined();
  });
});

describe('retrying a failing provider', () => {
  it('waits 1, 2, 4 ... minutes and never more than an hour', () => {
    expect([1, 2, 3, 4, 5].map(backoffSeconds)).toEqual([60, 120, 240, 480, 960]);
    expect(backoffSeconds(20)).toBe(3600);
    expect(backoffSeconds(0)).toBe(0);
  });

  it('counts failures in a row and says when to try again', () => {
    const first = planAfterFailure('FAILING', 0, { nowMs: NOW });
    expect(first).toEqual({ state: 'FAILING', failures: 1, nextAttemptAt: iso(NOW + 60_000) });
    expect(planAfterFailure('FAILING', 2, { nowMs: NOW }).nextAttemptAt).toBe(iso(NOW + 240_000));
  });

  it('checks a refused key rarely, and obeys a provider that says how long to wait', () => {
    expect(planAfterFailure('AUTH_FAILED', 0, { nowMs: NOW }).nextAttemptAt).toBe(iso(NOW + AUTH_FAILED_RETRY_SECONDS * 1000));
    expect(planAfterFailure('RATE_LIMITED', 0, { nowMs: NOW, retryAfter: 600 }).nextAttemptAt).toBe(iso(NOW + 600_000));
    // A short Retry-After never makes Viking ask sooner than its own backoff.
    expect(planAfterFailure('RATE_LIMITED', 3, { nowMs: NOW, retryAfter: 5 }).nextAttemptAt).toBe(iso(NOW + 480_000));
  });
});

describe('which connections are fetched on a round', () => {
  it('a new connection is fetched at once', () => {
    expect(pollDue({}, NOW)).toBe(true);
  });
  it('respects the interval the company chose', () => {
    expect(pollDue({ everySeconds: 300, lastRunAt: iso(NOW - 120_000) }, NOW)).toBe(false);
    expect(pollDue({ everySeconds: 300, lastRunAt: iso(NOW - 300_000) }, NOW)).toBe(true);
    // A minute-by-minute schedule that fires a few seconds early is not skipped.
    expect(pollDue({ everySeconds: 60, lastRunAt: iso(NOW - 57_000) }, NOW)).toBe(true);
  });
  it('leaves a failing connection alone until its next attempt is due', () => {
    expect(pollDue({ lastRunAt: iso(NOW - 600_000), nextAttemptAt: iso(NOW + 60_000) }, NOW)).toBe(false);
    expect(pollDue({ lastRunAt: iso(NOW - 600_000), nextAttemptAt: iso(NOW - 1) }, NOW)).toBe(true);
  });
  it('"Test now" goes through once, whatever the wait', () => {
    const waiting = { lastRunAt: iso(NOW - 10_000), nextAttemptAt: iso(NOW + 900_000) };
    expect(pollDue({ ...waiting, testRequestedAt: iso(NOW - 5_000) }, NOW)).toBe(true);
    expect(pollDue({ ...waiting, testRequestedAt: iso(NOW - 5_000), testedAt: iso(NOW - 1_000) }, NOW)).toBe(false);
  });
});

describe('the provider catalogue', () => {
  it('every provider has an adapter, a way in and something it supplies', () => {
    for (const [key, p] of Object.entries({ ...PROVIDER_CATALOGUE, ...BUILT_IN_SOURCES })) {
      expect(p.label.length, key).toBeGreaterThan(3);
      expect(p.supplies, key).toContain('POSITION');
      expect(p.help.length, key).toBeGreaterThan(20);
    }
  });
  it('providers whose own API is not documented to Viking are marked, not faked', () => {
    for (const key of ['TATA_FLEET_EDGE', 'ASHOK_LEYLAND_IALERT', 'BHARATBENZ', 'EICHER', 'FLEETX', 'WHEELSEYE']) {
      expect(PROVIDER_CATALOGUE[key]!.access, key).toBe('NEEDS_PROVIDER_ACCESS');
      expect(PROVIDER_CATALOGUE[key]!.adapter, key).toBe('GENERIC_API');
    }
  });
  it('says a field is unavailable rather than guessing', () => {
    expect(suppliesField('TATA_FLEET_EDGE', 'POSITION')).toBe(true);
    expect(suppliesField('TATA_FLEET_EDGE', 'FUEL_LEVEL')).toBe(false);
    expect(suppliesField('MOBILE_GPS', 'IGNITION')).toBe(false);
    expect(suppliesField('NO_SUCH_PROVIDER', 'POSITION')).toBe(false);
  });
});

describe('the simulated provider', () => {
  it('gives the same answer for the same truck and time', () => {
    expect(simulatedPosition('OD02AB1234', NOW)).toEqual(simulatedPosition('OD02AB1234', NOW));
  });
  it('keeps a truck within a few kilometres of its town, and moves it', () => {
    const a = simulatedPosition('OD02AB1234', NOW);
    let moved = 0;
    for (let m = 0; m < 60; m += 5) {
      const b = simulatedPosition('OD02AB1234', NOW + m * 60_000);
      const d = distanceMetres(a.lat, a.lng, b.lat, b.lng);
      expect(d).toBeLessThan(9000);
      moved = Math.max(moved, d);
      expect(b.heading).toBeGreaterThanOrEqual(0);
      expect(b.heading).toBeLessThan(360);
    }
    expect(moved).toBeGreaterThan(1000);
  });
  it('parks with the ignition off for part of every hour, and holds its place while parked', () => {
    const states = Array.from({ length: 60 }, (_, m) => simulatedPosition('OD02AB1234', NOW + m * 60_000));
    const parked = states.filter((s) => !s.ignition);
    expect(parked).toHaveLength(15);
    expect(parked.every((s) => s.speedKmph === 0)).toBe(true);
    expect(new Set(parked.map((s) => `${s.lat},${s.lng}`)).size).toBe(1);
    expect(states.filter((s) => s.ignition).every((s) => s.speedKmph > 0)).toBe(true);
  });
  it('answers in a shape its own mapping reads', () => {
    const vehicles = ['OD02AB1234', 'OD05AD9012'].map((r) => simulatedPosition(r, NOW));
    const { positions, errors } = applyMapping({ vehicles }, { ...SIMULATED_MAPPING });
    expect(errors).toEqual([]);
    expect(positions.map((p) => p.identifier)).toEqual(['OD02AB1234', 'OD05AD9012']);
    expect(positions[0]!.point.ignition).toBe(vehicles[0]!.ignition);
  });
});
