import { describe, expect, it } from 'vitest';
import { alertSeverity, insideFence, lateDeliveries, pointInPolygon, shapeCentre, distanceMetres, evaluateTruck, freshMemory, type AlertSettings, type Fence, type TrackPoint } from '../src/alerts.js';

// Cuttack depot and a point ~2 km east.
const depot: Fence = { id: 'g-depot', name: 'Cuttack depot', purpose: 'DEPOT', lat: 20.4625, lng: 85.883, radiusMetres: 300, alertOnEnter: true, alertOnExit: true };
const nogo: Fence = { id: 'g-nogo', name: 'Mine road', purpose: 'NO_GO', lat: 20.5, lng: 85.9, radiusMetres: 500, alertOnEnter: false, alertOnExit: false };
const settings: AlertSettings = { overspeedKmph: 80, stoppageMinutes: 30, noSignalMinutes: 60 };
const at = (min: number) => new Date(Date.UTC(2026, 11, 22, 4, 0) + min * 60_000).toISOString();
const pt = (min: number, lat: number, lng: number, speed: number | null = 40, accuracy = 10): TrackPoint => ({ ts: at(min), lat, lng, speed, accuracy });
const run = (points: TrackPoint[], memory = freshMemory(), opts: Partial<{ fences: Fence[]; now: string; onTrip: boolean; settings: AlertSettings }> = {}) =>
  evaluateTruck({ vehicleId: 'v1', memory, points, fences: opts.fences ?? [depot, nogo], settings: opts.settings ?? settings, now: opts.now ?? points.at(-1)?.ts ?? at(0), onTrip: opts.onTrip ?? true });

describe('geofence alerts', () => {
  it('measures distance correctly', () => {
    expect(distanceMetres(20.4625, 85.883, 20.4625, 85.883)).toBe(0);
    expect(distanceMetres(20.4625, 85.883, 20.4715, 85.883)).toBeGreaterThan(990);
    expect(distanceMetres(20.4625, 85.883, 20.4715, 85.883)).toBeLessThan(1010);
  });

  it('raises one alert on arrival and one on leaving, ignoring jitter at the edge', () => {
    const r = run([
      pt(0, 20.48, 85.883), // 2 km away
      pt(1, 20.4626, 85.8831), // inside
      pt(2, 20.4655, 85.883), // ~333 m: just past the edge, within the margin
      pt(3, 20.4627, 85.883), // inside again: no second arrival
      pt(4, 20.47, 85.883), // ~834 m: left
    ]);
    expect(r.alerts.map((a) => [a.kind, a.occurredAt])).toEqual([
      ['GEOFENCE_ENTER', at(1)],
      ['GEOFENCE_EXIT', at(4)],
    ]);
    expect(r.memory.inside).toEqual([]);
  });

  it('always alerts on entering a no-go area, and ignores imprecise fixes', () => {
    const r = run([pt(0, 20.5001, 85.9001, 30, 900), pt(1, 20.5001, 85.9001)]);
    expect(r.alerts.map((a) => a.kind)).toEqual(['GEOFENCE_ENTER']);
    expect(r.alerts[0]?.details).toMatchObject({ purpose: 'NO_GO' });
  });

  it('carries memory across runs, skips points already seen, and gives repeat runs the same keys', () => {
    const first = run([pt(0, 20.48, 85.883), pt(1, 20.4626, 85.8831)]);
    const again = run([pt(1, 20.4626, 85.8831), pt(2, 20.4626, 85.8831)], first.memory);
    expect(again.alerts).toEqual([]);
    const replay = run([pt(0, 20.48, 85.883), pt(1, 20.4626, 85.8831)]);
    expect(replay.alerts[0]?.dedupKey).toBe(first.alerts[0]?.dedupKey);
  });
});

describe('driving alerts', () => {
  const road = (min: number, speed: number | null) => pt(min, 20.6, 86.0 + min * 0.001, speed);

  it('one alert per burst of speeding', () => {
    const r = run([road(0, 60), road(1, 92), road(2, 95), road(3, 78), road(4, 88), road(5, 70), road(6, 85)]);
    // 78 is not 5 below the limit, so 92-95-78-88 is one burst; 70 ends it; 85 is a new one.
    expect(r.alerts.filter((a) => a.kind === 'OVERSPEED').map((a) => [a.occurredAt, a.details.speedKmph])).toEqual([
      [at(1), 92],
      [at(6), 85],
    ]);
  });

  it('flags a long stop away from known places, once, from when it began', () => {
    const r = run([road(0, 40), road(1, 0), road(10, 1), road(25, 0), road(31, 0), road(40, 0)]);
    const stops = r.alerts.filter((a) => a.kind === 'STOPPAGE');
    expect(stops).toHaveLength(1);
    expect(stops[0]?.occurredAt).toBe(at(1));
    expect(stops[0]?.details).toEqual({ minutes: 30 });
    const moving = run([road(41, 30), road(42, 0), road(80, 0)], r.memory);
    expect(moving.alerts.filter((a) => a.kind === 'STOPPAGE')).toHaveLength(1);
  });

  it('does not flag a stop inside a depot or customer site', () => {
    const r = run([pt(0, 20.4626, 85.8831, 0), pt(45, 20.4626, 85.8831, 0)]);
    expect(r.alerts.map((a) => a.kind)).toEqual(['GEOFENCE_ENTER']);
  });

  it('flags silence during a trip once, and clears when the truck reports again', () => {
    const first = run([road(0, 40)], freshMemory(), { now: at(30) });
    expect(first.alerts).toEqual([]);
    const silent = run([], first.memory, { now: at(65) });
    expect(silent.alerts.map((a) => [a.kind, a.details.silentMinutes])).toEqual([['NO_SIGNAL', 65]]);
    expect(run([], silent.memory, { now: at(120) }).alerts).toEqual([]);
    const back = run([road(121, 40)], silent.memory, { now: at(122) });
    expect(back.memory.noSignalAlerted).toBe(false);
    expect(run([], freshMemory(), { now: at(500) }).alerts).toEqual([]); // never reported: nothing to compare
    expect(run([], first.memory, { now: at(65), onTrip: false }).alerts).toEqual([]);
  });

  it('respects switched-off rules', () => {
    const off: AlertSettings = { overspeedKmph: null, stoppageMinutes: null, noSignalMinutes: null };
    const r = run([road(0, 120), road(1, 0), road(60, 0)], freshMemory(), { settings: off, now: at(500), fences: [] });
    expect(r.alerts).toEqual([]);
  });
});

describe('visits to marked places', () => {
  it('records arriving and leaving for every place, whether or not it alerts', () => {
    const quiet: Fence = { ...depot, id: 'g-quiet', alertOnEnter: false, alertOnExit: false };
    const r = run([pt(0, 20.48, 85.883), pt(1, 20.4626, 85.8831), pt(30, 20.4626, 85.8831, 0), pt(31, 20.48, 85.883)], freshMemory(), { fences: [quiet] });
    expect(r.alerts).toEqual([]);
    expect(r.visits).toEqual([
      { type: 'ENTER', geofenceId: 'g-quiet', at: at(1) },
      { type: 'EXIT', geofenceId: 'g-quiet', at: at(31), enteredAt: at(1) },
    ]);
    expect(r.memory.insideSince).toEqual({});
  });

  it('remembers the arrival between runs, and copes with memories from before visits were kept', () => {
    const a = run([pt(1, 20.4626, 85.8831)]);
    expect(a.memory.insideSince).toEqual({ 'g-depot': at(1) });
    const b = run([pt(9, 20.48, 85.883)], a.memory);
    expect(b.visits).toEqual([{ type: 'EXIT', geofenceId: 'g-depot', at: at(9), enteredAt: at(1) }]);
    const old = run([pt(9, 20.48, 85.883)], { ...freshMemory(), lastTs: at(1), inside: ['g-depot'] });
    expect(old.visits).toEqual([{ type: 'EXIT', geofenceId: 'g-depot', at: at(9), enteredAt: null }]);
  });
});

describe('engine idling', () => {
  const idle: AlertSettings = { ...settings, stoppageMinutes: null, idlingMinutes: 10 };
  const ig = (min: number, speed: number, ignition: boolean | null): TrackPoint => ({ ...pt(min, 21, 86, speed), ignition });

  it('alerts once per spell, measured from the first still fix with the engine on', () => {
    const r = run([ig(0, 40, true), ig(1, 0, true), ig(8, 0, true), ig(12, 0, true), ig(30, 0, true)], freshMemory(), { settings: idle, fences: [] });
    expect(r.alerts.map((a) => [a.kind, a.occurredAt, a.details.minutes])).toEqual([['IDLING', at(1), 11]]);
  });

  it('ends when the engine is switched off or the truck moves', () => {
    const off = run([ig(0, 0, true), ig(8, 0, false), ig(9, 0, true), ig(15, 0, true)], freshMemory(), { settings: idle, fences: [] });
    expect(off.alerts).toEqual([]);
    const moved = run([ig(0, 0, true), ig(8, 20, true), ig(9, 0, true), ig(15, 0, true)], freshMemory(), { settings: idle, fences: [] });
    expect(moved.alerts).toEqual([]);
  });

  it('says nothing when the source does not report ignition, or when switched off', () => {
    expect(run([ig(0, 0, null), ig(60, 0, null)], freshMemory(), { settings: idle, fences: [] }).alerts).toEqual([]);
    expect(run([ig(0, 0, true), ig(60, 0, true)], freshMemory(), { settings: { ...idle, idlingMinutes: null }, fences: [] }).alerts).toEqual([]);
    expect(run([ig(0, 0, true), ig(60, 0, true)], freshMemory(), { settings: { ...settings, stoppageMinutes: null }, fences: [] }).alerts).toEqual([]);
  });
});

describe('how urgent an alert is', () => {
  it('puts emergencies and no-go areas first, and arrivals last', () => {
    expect(alertSeverity('SOS')).toBe('CRITICAL');
    expect(alertSeverity('BREAKDOWN')).toBe('CRITICAL');
    expect(alertSeverity('GEOFENCE_ENTER', { purpose: 'NO_GO' })).toBe('CRITICAL');
    expect(alertSeverity('GEOFENCE_ENTER', { purpose: 'DEPOT' })).toBe('INFO');
    expect(alertSeverity('OVERSPEED')).toBe('WARNING');
    expect(alertSeverity('ROUTE_DEVIATION')).toBe('WARNING');
    expect(alertSeverity('IDLING')).toBe('INFO');
  });
});

describe('driven without a trip', () => {
  const on: AlertSettings = { ...settings, stoppageMinutes: null, unplannedMovement: true };
  const drive = (points: TrackPoint[], engaged: boolean | undefined, memory = freshMemory(), s = on) =>
    evaluateTruck({ vehicleId: 'v1', memory, points, fences: [], settings: s, now: points.at(-1)!.ts, onTrip: false, engaged });

  it('alerts after five minutes of steady driving, once', () => {
    const r = drive([pt(0, 21, 86, 0), pt(1, 21, 86, 25), pt(4, 21.01, 86, 30), pt(6, 21.02, 86, 35), pt(20, 21.1, 86, 40)], false);
    expect(r.alerts.map((a) => [a.kind, a.occurredAt])).toEqual([['UNPLANNED_MOVEMENT', at(1)]]);
  });

  it('ignores a shunt in the yard, a truck on a trip, and a company that has not asked for it', () => {
    expect(drive([pt(0, 21, 86, 15), pt(2, 21, 86, 12), pt(3, 21, 86, 0), pt(9, 21, 86, 0)], false).alerts).toEqual([]);
    expect(drive([pt(0, 21, 86, 30), pt(10, 21.05, 86, 30)], true).alerts).toEqual([]);
    expect(drive([pt(0, 21, 86, 30), pt(10, 21.05, 86, 30)], undefined).alerts).toEqual([]);
    expect(drive([pt(0, 21, 86, 30), pt(10, 21.05, 86, 30)], false, freshMemory(), { ...on, unplannedMovement: false }).alerts).toEqual([]);
  });

  it('can alert again only after the truck has rested for half an hour', () => {
    const a = drive([pt(0, 21, 86, 30), pt(6, 21.03, 86, 30)], false);
    expect(a.alerts).toHaveLength(1);
    const soon = drive([pt(7, 21.03, 86, 0), pt(15, 21.03, 86, 0), pt(16, 21.03, 86, 30), pt(25, 21.08, 86, 30)], false, a.memory);
    expect(soon.alerts).toEqual([]);
    const later = drive([pt(26, 21.08, 86, 0), pt(60, 21.08, 86, 0), pt(61, 21.08, 86, 30), pt(70, 21.12, 86, 30)], false, soon.memory);
    expect(later.alerts.map((x) => x.kind)).toEqual(['UNPLANNED_MOVEMENT']);
  });
});

describe('late deliveries', () => {
  const due = { tripId: 't1', stopId: 's1', stopName: 'Sambalpur', vehicleId: 'v1', plannedAt: at(0) };
  it('counts from the expected time plus the allowance', () => {
    expect(lateDeliveries([due], 60, at(59))).toEqual([]);
    const [a] = lateDeliveries([due], 60, at(61));
    expect(a).toMatchObject({ kind: 'DELAYED', occurredAt: at(60), tripId: 't1', vehicleId: 'v1', dedupKey: `DELAYED:t1:s1:${at(0)}` });
    expect(a!.details).toMatchObject({ stop: 'Sambalpur', plannedAt: at(0) });
  });
  it('is off when the company switches it off', () => {
    expect(lateDeliveries([due], null, at(600))).toEqual([]);
    expect(lateDeliveries([due], undefined, at(600))).toEqual([]);
  });
});

describe('drawn boundaries', () => {
  // An L-shaped yard: a circle round its middle would take in the corner that is not part of it.
  const yard: Fence = {
    id: 'g-yard', name: 'L yard', purpose: 'DEPOT', lat: 20.005, lng: 85.005, radiusMetres: 800, alertOnEnter: true, alertOnExit: true,
    shape: [[85.0, 20.0], [85.01, 20.0], [85.01, 20.004], [85.004, 20.004], [85.004, 20.01], [85.0, 20.01]],
  };
  it('uses the boundary, not the circle round it', () => {
    expect(insideFence(20.002, 85.008, yard)).toBe(true); // in the foot of the L
    expect(insideFence(20.008, 85.002, yard)).toBe(true); // in the upright
    expect(insideFence(20.008, 85.008, yard)).toBe(false); // the cut-out corner, though near the middle
    expect(pointInPolygon([85.02, 20.002], yard.shape!)).toBe(false);
  });
  it('raises arrival and departure at the edge, with the same allowance for GPS wobble', () => {
    const r = run(
      [pt(0, 20.008, 85.008), pt(1, 20.002, 85.008), pt(2, 20.0042, 85.008), pt(3, 20.002, 85.008), pt(4, 20.008, 85.008)],
      freshMemory(),
      { fences: [yard] },
    );
    // Minute 2 is about 20 m outside the edge: within the allowance, so still inside.
    expect(r.alerts.map((a) => [a.kind, a.occurredAt])).toEqual([['GEOFENCE_ENTER', at(1)], ['GEOFENCE_EXIT', at(4)]]);
  });
  it('keeps a middle and a reach beside the shape', () => {
    const c = shapeCentre([[85.0, 20.0], [85.01, 20.0], [85.01, 20.01], [85.0, 20.01]]);
    expect(c.lat).toBeCloseTo(20.005, 4);
    expect(c.lng).toBeCloseTo(85.005, 4);
    expect(c.radiusMetres).toBeGreaterThan(700);
    expect(c.radiusMetres).toBeLessThan(800);
  });
});

describe('tracker power feed', () => {
  const volts = (min: number, v: number | null): TrackPoint => ({ ...pt(min, 21, 86, 0), batteryVolts: v });
  const quiet: AlertSettings = { ...settings, stoppageMinutes: null };
  it('alerts once when the feed is cut and again only after it has come back', () => {
    const r = run([volts(0, 25.6), volts(1, 0.4), volts(2, 0.3), volts(3, 6), volts(4, 24.8), volts(5, 1.2)], freshMemory(), { settings: quiet, fences: [] });
    expect(r.alerts.map((a) => [a.kind, a.occurredAt, a.details.volts])).toEqual([['POWER_CUT', at(1), 0.4], ['POWER_CUT', at(5), 1.2]]);
  });
  it('says nothing for a tracker that does not report voltage, a weak battery, or when switched off', () => {
    expect(run([volts(0, null), volts(1, null)], freshMemory(), { settings: quiet, fences: [] }).alerts).toEqual([]);
    expect(run([volts(0, 11.2), volts(1, 9.8)], freshMemory(), { settings: quiet, fences: [] }).alerts).toEqual([]);
    expect(run([volts(0, 25), volts(1, 0)], freshMemory(), { settings: { ...quiet, powerCutAlert: false }, fences: [] }).alerts).toEqual([]);
  });
});
