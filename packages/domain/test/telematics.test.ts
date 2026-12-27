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
    // Carried when the provider sends it and the field is mapped.
    expect(suppliesField('TATA_FLEET_EDGE', 'FUEL_LEVEL')).toBe(true);
    expect(suppliesField('TATA_FLEET_EDGE', 'FAULT_CODES')).toBe(false);
    expect(suppliesField('SIMULATED', 'FUEL_LEVEL')).toBe(false);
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

import { gpsPointSchema, motionState, parseOsmAnd, parseTraccar, rejectReason } from '../src/tracking.js';

describe('what a truck is doing', () => {
  const at = (minutesAgo: number) => iso(NOW - minutesAgo * 60_000);
  it('moving, idling, parked and offline', () => {
    expect(motionState({ speed: 42, ignition: true, deviceTs: at(1) }, 60, NOW)).toBe('MOVING');
    expect(motionState({ speed: 0, ignition: true, deviceTs: at(1) }, 60, NOW)).toBe('IDLING');
    expect(motionState({ speed: 0, ignition: false, deviceTs: at(1) }, 60, NOW)).toBe('PARKED');
    expect(motionState({ speed: 55, ignition: true, deviceTs: at(60) }, 60, NOW)).toBe('OFFLINE');
  });
  it('GPS speed that wanders a little while standing is not movement', () => {
    expect(motionState({ speed: 2.5, ignition: false, deviceTs: at(1) }, 60, NOW)).toBe('PARKED');
    expect(motionState({ speed: 3.5, ignition: false, deviceTs: at(1) }, 60, NOW)).toBe('MOVING');
  });
  it('a standing truck whose source does not report ignition is parked, never guessed to be idling', () => {
    expect(motionState({ speed: 0, deviceTs: at(1) }, 60, NOW)).toBe('PARKED');
    expect(motionState({ speed: null, ignition: null, deviceTs: at(1) }, 60, NOW)).toBe('PARKED');
  });
  it('uses the company\'s own offline time', () => {
    expect(motionState({ speed: 0, ignition: false, deviceTs: at(90) }, 240, NOW)).toBe('PARKED');
    expect(motionState({ speed: 0, ignition: false, deviceTs: at(90) }, 60, NOW)).toBe('OFFLINE');
  });
});

describe('vehicle telemetry in a position', () => {
  const base = { ts: iso(NOW), lat: 20.3, lng: 85.8 };
  it('keeps what is supplied and leaves the rest out, never as zero', () => {
    const p = gpsPointSchema.parse({ ...base, odometerKm: 182400.5, fuelLevelPct: 62 });
    expect(p).toMatchObject({ odometerKm: 182400.5, fuelLevelPct: 62 });
    expect('fuelLitres' in p).toBe(false);
    expect('engineRpm' in p).toBe(false);
  });
  it('fuel as a percentage and fuel in litres are separate values', () => {
    expect(gpsPointSchema.safeParse({ ...base, fuelLevelPct: 250 }).success).toBe(false);
    expect(gpsPointSchema.parse({ ...base, fuelLitres: 250 }).fuelLitres).toBe(250);
  });
  it('refuses values that cannot be real', () => {
    for (const bad of [{ engineRpm: -1 }, { batteryVolts: 400 }, { odometerKm: -5 }, { engineTempC: 900 }]) {
      expect(gpsPointSchema.safeParse({ ...base, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });
  it('a point the tracker marks as having no valid fix is not stored', () => {
    expect(rejectReason(gpsPointSchema.parse({ ...base, valid: false }), NOW)).toMatch(/no valid GPS fix/);
    expect(rejectReason(gpsPointSchema.parse({ ...base, valid: true }), NOW)).toBeNull();
    expect(rejectReason(gpsPointSchema.parse(base), NOW)).toBeNull();
  });

  it('a provider mapping reads telemetry only from the fields that were mapped', () => {
    const mapping = { itemsPath: '', identifierPath: 'reg', identifierType: 'REGISTRATION' as const, latPath: 'lat', lngPath: 'lng', timePath: 'at', timeFormat: 'ISO' as const, speedUnit: 'KMH' as const };
    const sample = { reg: 'OD02AB1234', lat: 20.3, lng: 85.8, at: iso(NOW), odo: 182400500, fuel: 62, rpm: '', volts: 'n/a' };
    const plain = applyMapping(sample, mapping).positions[0]!.point;
    expect(plain.odometerKm).toBeUndefined();
    expect(plain.fuelLevelPct).toBeUndefined();
    const full = applyMapping(sample, { ...mapping, odometerPath: 'odo', odometerUnit: 'M', fuelLevelPath: 'fuel', rpmPath: 'rpm', batteryVoltsPath: 'volts', engineTempPath: 'missing.field' }).positions[0]!.point;
    expect(full.odometerKm).toBeCloseTo(182400.5);
    expect(full.fuelLevelPct).toBe(62);
    // Empty, unreadable and absent values stay missing.
    expect(full.engineRpm).toBeUndefined();
    expect(full.batteryVolts).toBeUndefined();
    expect(full.engineTempC).toBeUndefined();
  });

  it('reads what a Traccar server forwards, in Viking\'s units', () => {
    const { point } = parseTraccar({
      device: { uniqueId: '358899051112223' },
      position: { fixTime: iso(NOW), latitude: 20.3, longitude: 85.8, speed: 10, valid: true, attributes: { ignition: true, totalDistance: 182400500, fuel: 62, rpm: 1450, power: 27.6, hours: 7_200_000, coolantTemp: 88 } },
    });
    expect(gpsPointSchema.parse(point)).toMatchObject({ ignition: true, odometerKm: 182400.5, fuelLevelPct: 62, engineRpm: 1450, batteryVolts: 27.6, engineHours: 2, engineTempC: 88, valid: true });
    // A fuel figure that is not a percentage is left out rather than misread.
    const odd = parseTraccar({ device: { uniqueId: 'x' }, position: { fixTime: iso(NOW), latitude: 20.3, longitude: 85.8, attributes: { fuel: 310 } } });
    expect(gpsPointSchema.parse(odd.point).fuelLevelPct).toBeUndefined();
  });

  it('reads the extra values an OsmAnd-style tracker may send', () => {
    const { point } = parseOsmAnd({ id: 'abc12345', lat: '20.3', lon: '85.8', timestamp: String(Math.floor(NOW / 1000)), odometer: '182400500', ignition: 'true', valid: 'false' });
    const p = gpsPointSchema.parse(point);
    expect(p).toMatchObject({ odometerKm: 182400.5, ignition: true, valid: false });
  });
});
