import { describe, expect, it } from 'vitest';
import { computeDetention, detentionLineText, type StageTime } from '../src/detention.js';

const t0 = Date.UTC(2026, 11, 20, 6, 0);
const at = (h: number) => new Date(t0 + h * 3_600_000);
const terms = { freeHours: 24, perDay: 1500, cardName: 'Hirakud 2026' };

describe('detention', () => {
  it('charges each part day beyond the free hours, separately at loading and unloading', () => {
    const history: StageTime[] = [
      { toStatus: 'TRUCK_ARRIVED', at: at(0) },
      { toStatus: 'LOADING', at: at(30) },
      { toStatus: 'LOADED', at: at(61.5) }, // 37.5 h beyond free time: 2 days
      { toStatus: 'IN_TRANSIT', at: at(62) },
      { toStatus: 'ARRIVED', at: at(80) },
      { toStatus: 'UNLOADING', at: at(85) },
      { toStatus: 'UNLOADED', at: at(100) }, // 20 h: free
    ];
    const r = computeDetention(history, terms);
    expect(r.places).toEqual([
      { place: 'LOADING', waitedHours: 61.5, chargeableDays: 2, amount: 3000 },
      { place: 'UNLOADING', waitedHours: 20, chargeableDays: 0, amount: 0 },
    ]);
    expect(r.amount).toBe(3000);
    expect(detentionLineText(r.places[0]!, terms, 'TRP/2627/0007')).toBe(
      'Detention at loading, trip TRP/2627/0007: 2 days beyond 24 free hours (waited 61.5 h) at ₹1,500 a day',
    );
  });

  it('charges one day for one minute beyond, nothing at exactly the free time', () => {
    const h = (end: number): StageTime[] => [
      { toStatus: 'ARRIVED', at: at(0) },
      { toStatus: 'UNLOADED', at: at(end) },
    ];
    expect(computeDetention(h(24), terms).amount).toBe(0);
    expect(computeDetention(h(24 + 1 / 60), terms).amount).toBe(1500);
    expect(computeDetention(h(49), terms).places[1]!.chargeableDays).toBe(2);
  });

  it('charges nothing without terms or while the wait has not ended', () => {
    const history: StageTime[] = [{ toStatus: 'TRUCK_ARRIVED', at: at(0) }];
    expect(computeDetention(history, terms).places[0]).toMatchObject({ waitedHours: null, amount: 0 });
    expect(computeDetention([{ toStatus: 'TRUCK_ARRIVED', at: at(0) }, { toStatus: 'LOADED', at: at(90) }], null).amount).toBe(0);
  });
});
