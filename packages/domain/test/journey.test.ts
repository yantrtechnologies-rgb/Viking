import { describe, expect, it } from 'vitest';
import { roughEta, summariseJourney, thinTrack, type JourneyPoint } from '../src/journey.js';

const T0 = Date.UTC(2026, 11, 27, 4, 0, 0);
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
// About 1.11 km per 0.01 degree of latitude.
const p = (minutes: number, lat: number, extra: Partial<JourneyPoint> = {}): JourneyPoint => ({ ts: at(minutes), lat, lng: 85.8, speed: null, accuracy: 10, ...extra });

describe('a journey worked out from GPS points', () => {
  it('adds up distance and driving time along the points', () => {
    // 10 minutes north at about 66.7 km/h: 0.1 degree = 11.1 km.
    const s = summariseJourney(Array.from({ length: 11 }, (_, i) => p(i, 20 + i * 0.01, { speed: 66 })));
    expect(s.distanceKm).toBeCloseTo(11.1, 0);
    expect(s.drivingMinutes).toBe(10);
    expect(s.stoppedMinutes).toBe(0);
    expect(s.averageMovingKmph).toBeGreaterThan(60);
    expect(s.maxSpeedKmph).toBe(66);
    expect(s.from).toBe(at(0));
    expect(s.to).toBe(at(10));
  });

  it('counts standing time, lists a stop of five minutes or more, and ignores GPS wander while parked', () => {
    const s = summariseJourney([
      p(0, 20.0), p(1, 20.01), p(2, 20.02),
      // Parked for 8 minutes; the position wanders a few metres.
      p(4, 20.02001), p(6, 20.02), p(8, 20.02002), p(10, 20.02),
      p(11, 20.03), p(12, 20.04),
    ]);
    expect(s.stops).toHaveLength(1);
    expect(s.stops[0]).toMatchObject({ from: at(2), to: at(10), minutes: 8 });
    expect(s.stoppedMinutes).toBe(8);
    expect(s.drivingMinutes).toBe(4);
    // Only the driven stretches count: 4 hundredths of a degree, about 4.4 km.
    expect(s.distanceKm).toBeCloseTo(4.4, 0);
  });

  it('a pause shorter than five minutes is standing time but not a listed stop', () => {
    const s = summariseJourney([p(0, 20.0), p(1, 20.01), p(2, 20.01), p(3, 20.01), p(4, 20.02)]);
    expect(s.stops).toEqual([]);
    expect(s.stoppedMinutes).toBe(2);
  });

  it('says how long the engine ran while standing only when the source reports ignition', () => {
    const still = [p(0, 20.0), p(2, 20.0), p(4, 20.0), p(6, 20.0)];
    expect(summariseJourney(still).idleMinutes).toBeNull();
    const withIgnition = [p(0, 20.0, { ignition: true }), p(2, 20.0, { ignition: true }), p(4, 20.0, { ignition: false }), p(6, 20.0, { ignition: false })];
    const s = summariseJourney(withIgnition);
    expect(s.idleMinutes).toBe(2);
    expect(s.stoppedMinutes).toBe(6);
  });

  it('leaves out rough fixes and impossible jumps instead of adding distance the truck never drove', () => {
    const s = summariseJourney([
      p(0, 20.0), p(1, 20.01),
      p(2, 20.02, { accuracy: 900 }), // rough fix
      p(3, 21.5), // 165 km in a minute
      p(4, 20.04),
    ]);
    expect(s.pointsDropped).toBe(2);
    expect(s.pointsUsed).toBe(3);
    expect(s.distanceKm).toBeCloseTo(4.4, 0);
  });

  it('where GPS was silent, counts the straight line and says so', () => {
    const s = summariseJourney([p(0, 20.0), p(1, 20.01), p(61, 20.5), p(62, 20.51)]);
    expect(s.silentMinutes).toBe(60);
    expect(s.drivingMinutes).toBe(2);
    // 0.51 degrees in all, about 56.7 km, of which 54.4 km is the gap.
    expect(s.distanceKm).toBeCloseTo(56.7, 0);
  });

  it('puts points in time order and copes with none or one', () => {
    const shuffled = summariseJourney([p(2, 20.02), p(0, 20.0), p(1, 20.01)]);
    expect(shuffled.distanceKm).toBeCloseTo(2.2, 0);
    expect(summariseJourney([])).toMatchObject({ distanceKm: 0, pointsUsed: 0, from: null, to: null, stops: [] });
    expect(summariseJourney([p(0, 20)])).toMatchObject({ distanceKm: 0, pointsUsed: 1, averageMovingKmph: null });
  });
});

describe('thinning a track for the map', () => {
  it('keeps the first and last point and never more than asked for', () => {
    const all = Array.from({ length: 10_000 }, (_, i) => i);
    const thin = thinTrack(all, 1500);
    expect(thin).toHaveLength(1500);
    expect(thin[0]).toBe(0);
    expect(thin.at(-1)).toBe(9_999);
    expect(thinTrack([1, 2, 3], 1500)).toEqual([1, 2, 3]);
  });
});

describe('a rough arrival time', () => {
  it('is the planned distance still to go at the speed the truck has been making', () => {
    const eta = roughEta({ plannedKm: 330, travelledKm: 130, averageMovingKmph: 40 }, T0);
    expect(eta).toMatchObject({ remainingKm: 200, minutes: 300 });
    expect(eta!.at).toBe(at(300));
  });
  it('keeps the speed within what a loaded truck does', () => {
    expect(roughEta({ plannedKm: 100, travelledKm: 0, averageMovingKmph: 95 }, T0)!.minutes).toBe(100);
    expect(roughEta({ plannedKm: 100, travelledKm: 0, averageMovingKmph: 5 }, T0)!.minutes).toBe(300);
  });
  it('never goes negative, and says nothing without a planned route', () => {
    expect(roughEta({ plannedKm: 100, travelledKm: 140, averageMovingKmph: 40 }, T0)).toMatchObject({ remainingKm: 0, minutes: 0 });
    expect(roughEta({ plannedKm: null, travelledKm: 10, averageMovingKmph: 40 }, T0)).toBeNull();
  });
});
