import { describe, expect, it } from 'vitest';
import { distanceCheck, waitingCheck } from '../src/gpsReview.js';

const at = (h: number) => new Date(Date.UTC(2026, 11, 22, 4, 0) + h * 3_600_000).toISOString();
const span = { place: 'LOADING' as const, from: at(0), to: at(10) };

describe('waiting time against GPS', () => {
  it('agrees when the truck was at a marked place for about as long as the stages say', () => {
    expect(waitingCheck(span, [{ geofenceName: 'Angul plant', enteredAt: at(0.2), leftAt: at(9.8) }], at(20))).toMatchObject({ stageHours: 10, gpsHours: 9.6, verdict: 'AGREES', places: ['Angul plant'] });
  });
  it('says so when GPS shows the truck there for much less', () => {
    expect(waitingCheck(span, [{ geofenceName: 'Angul plant', enteredAt: at(6), leftAt: at(10.5) }], at(20))).toMatchObject({ gpsHours: 4, differenceHours: -6, verdict: 'GPS_SHORTER' });
  });
  it('counts only the part of a visit inside the span, adds visits up, and takes a truck still there up to now', () => {
    const r = waitingCheck(span, [{ geofenceName: 'Gate', enteredAt: at(-2), leftAt: at(3) }, { geofenceName: 'Yard', enteredAt: at(5), leftAt: null }], at(8));
    expect(r).toMatchObject({ gpsHours: 6, places: ['Gate', 'Yard'], verdict: 'GPS_SHORTER' });
  });
  it('cannot confirm anything when the truck was in no marked place', () => {
    expect(waitingCheck(span, [{ geofenceName: 'Elsewhere', enteredAt: at(11), leftAt: at(12) }], at(20))).toMatchObject({ gpsHours: null, differenceHours: null, verdict: 'NO_GPS' });
  });
});

describe('distance against GPS', () => {
  it('compares with the priced distance first, then the planned route', () => {
    expect(distanceCheck({ billedKm: 300, plannedKm: 280, gpsKm: 310, finished: true })).toMatchObject({ against: 'BILLED', differenceKm: 10, verdict: 'AGREES' });
    expect(distanceCheck({ billedKm: 300, plannedKm: 280, gpsKm: 250, finished: true })).toMatchObject({ differenceKm: -50, verdict: 'GPS_SHORTER' });
    expect(distanceCheck({ billedKm: null, plannedKm: 280, gpsKm: 330, finished: true })).toMatchObject({ against: 'PLANNED', differenceKm: 50, verdict: 'GPS_LONGER' });
  });
  it('allows a few kilometres on a short run', () => {
    expect(distanceCheck({ billedKm: null, plannedKm: 12, gpsKm: 16, finished: true }).verdict).toBe('AGREES');
  });
  it('does not compare a trip still on the road, or one with nothing to compare with', () => {
    expect(distanceCheck({ billedKm: 300, plannedKm: null, gpsKm: 120, finished: false })).toMatchObject({ verdict: 'NOTHING_TO_COMPARE', differenceKm: null });
    expect(distanceCheck({ billedKm: null, plannedKm: null, gpsKm: 120, finished: true }).verdict).toBe('NOTHING_TO_COMPARE');
    expect(distanceCheck({ billedKm: 300, plannedKm: null, gpsKm: null, finished: true }).verdict).toBe('NOTHING_TO_COMPARE');
  });
});
