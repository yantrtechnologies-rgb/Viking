import { describe, expect, it } from 'vitest';
import { analyseFuel, matchFills, type FuelReadingPoint } from '../src/fuelSensor.js';

const at = (min: number) => new Date(Date.UTC(2026, 11, 22, 4, 0) + min * 60_000).toISOString();
/** A reading: minute, litres, kilometres north of the start, speed. */
const rd = (min: number, litres: number, km = 0, speed = km ? 45 : 0): FuelReadingPoint => ({ ts: at(min), lat: 20 + km / 111, lng: 85, speed, fuelLitres: litres });

describe('fuel from the tracker', () => {
  it('says so when the source sends no fuel readings', () => {
    const r = analyseFuel([{ ts: at(0), lat: 20, lng: 85 }, { ts: at(5), lat: 20, lng: 85 }], 300);
    expect(r).toMatchObject({ hasData: false, readings: 0, usedLitres: null, kmPerLitre: null, fills: [], drops: [] });
  });

  it('works out fuel used and mileage over a drive, from GPS distance', () => {
    // 100 km on 25 litres.
    const pts = Array.from({ length: 21 }, (_, i) => rd(i * 6, 200 - i * 1.25, i * 5));
    const r = analyseFuel(pts, 300, 100);
    expect(r).toMatchObject({ hasData: true, unit: 'LITRES', startLevel: 200, endLevel: 175, usedLitres: 25, distanceKm: 100, distanceFrom: 'GPS', kmPerLitre: 4 });
    expect(r.fills).toEqual([]);
    expect(r.drops).toEqual([]);
  });

  it('prefers the odometer for distance when the tracker sends it', () => {
    const pts = [rd(0, 200, 0), rd(30, 190, 20), rd(60, 180, 40)].map((p, i) => ({ ...p, odometerKm: 50_000 + i * 21 }));
    expect(analyseFuel(pts, 300, 40)).toMatchObject({ distanceKm: 42, distanceFrom: 'ODOMETER', kmPerLitre: 2.1 });
  });

  it('sees a fill, and does not count it as fuel that was never used', () => {
    const pts = [rd(0, 120, 0), rd(20, 115, 15), rd(40, 110, 30), rd(42, 110, 30, 0), rd(46, 190, 30, 0), rd(50, 250, 30, 0), rd(52, 250, 30, 0), rd(70, 245, 45), rd(90, 240, 60)];
    const r = analyseFuel(pts, 300, 60);
    expect(r.fills).toHaveLength(1);
    expect(r.fills[0]).toMatchObject({ from: 110, to: 250, amount: 140 });
    expect(r.drops).toEqual([]);
    expect(r.usedLitres).toBe(20); // 120 + 140 - 240
  });

  it('flags a fall while the truck stands still, and keeps it out of the mileage', () => {
    const pts = [rd(0, 200, 0), rd(30, 190, 25), rd(60, 180, 50), rd(65, 180, 50, 0), rd(70, 160, 50, 0), rd(75, 140, 50, 0), rd(80, 140, 50, 0), rd(110, 130, 75), rd(140, 120, 100)];
    const r = analyseFuel(pts, 300, 100);
    expect(r.drops).toHaveLength(1);
    expect(r.drops[0]).toMatchObject({ from: 180, to: 140, amount: 40 });
    expect(r.usedLitres).toBe(40); // 200 - 40 taken - 120 left
    expect(r.kmPerLitre).toBe(2.5);
  });

  it('does not flag fuel burnt on the road, however steep the fall', () => {
    const pts = [rd(0, 200, 0), rd(10, 190, 10), rd(20, 180, 20), rd(30, 170, 30)];
    expect(analyseFuel(pts, 300, 30).drops).toEqual([]);
  });

  it('ignores one wild reading and small wobbles', () => {
    const pts = [rd(0, 200), rd(5, 199), rd(10, 120), rd(15, 199), rd(20, 205), rd(25, 198), rd(30, 198)];
    const r = analyseFuel(pts, 300, 0);
    expect(r.fills).toEqual([]);
    expect(r.drops).toEqual([]);
  });

  it('turns percentages into litres when the tank size is known, and stays in percent when it is not', () => {
    const pct = (min: number, p: number, km: number): FuelReadingPoint => ({ ts: at(min), lat: 20 + km / 111, lng: 85, speed: 45, fuelLevelPct: p });
    const pts = [pct(0, 80, 0), pct(30, 75, 25), pct(60, 70, 50)];
    expect(analyseFuel(pts, 400, 50)).toMatchObject({ unit: 'LITRES', startLevel: 320, endLevel: 280, usedLitres: 40, kmPerLitre: 1.25 });
    expect(analyseFuel(pts, null, 50)).toMatchObject({ unit: 'PERCENT', startLevel: 80, endLevel: 70, usedLitres: null, kmPerLitre: null });
  });

  it('does not claim a mileage from too little fuel or distance', () => {
    expect(analyseFuel([rd(0, 200, 0), rd(10, 198, 5)], 300, 5).kmPerLitre).toBeNull();
  });
});

describe('fills against recorded fuel entries', () => {
  const fill = (min: number, amount: number) => ({ at: at(min), until: at(min + 5), from: 100, to: 100 + amount, amount, lat: 20, lng: 85 });
  it('pairs each fill with the nearest entry and says how far apart they are', () => {
    const out = matchFills([fill(0, 140), fill(600, 80)], [
      { id: 'e1', filledAt: at(20), litres: 145 },
      { id: 'e2', filledAt: at(590), litres: 120 },
      { id: 'e3', filledAt: at(2000), litres: 50 },
    ]);
    expect(out.fills[0]!.entry).toMatchObject({ id: 'e1', differenceLitres: 5, withinTolerance: true });
    expect(out.fills[1]!.entry).toMatchObject({ id: 'e2', differenceLitres: 40, withinTolerance: false });
    expect(out.unmatchedEntries.map((e) => e.id)).toEqual(['e3']);
  });
  it('leaves a fill with no entry near it unmatched', () => {
    expect(matchFills([fill(0, 100)], [{ id: 'e1', filledAt: at(300), litres: 100 }]).fills[0]!.entry).toBeNull();
  });
});
