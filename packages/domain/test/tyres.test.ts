import { describe, expect, it } from 'vitest';
import { compareWear, tyreLife, tyrePositionLabel, tyreSchema } from '../src/index.js';

const base = { status: 'FITTED', lifeKm: 10_000, totalKm: 60_000, fittedKm: 200_000, expectedLifeKm: 50_000, totalCost: 30_000, treadMm: null as number | null };

describe('tyre life', () => {
  it('adds what the truck has run since the tyre was fitted', () => {
    const l = tyreLife(base, 215_000);
    expect(l).toMatchObject({ lifeKm: 25_000, totalKm: 75_000, kmLeft: 25_000, wear: 'OK', costPerKm: 0.4 });
  });
  it('counts nothing extra for a tyre in stock, and has no cost per km before it runs', () => {
    expect(tyreLife({ ...base, status: 'IN_STOCK', fittedKm: null }, null)).toMatchObject({ lifeKm: 10_000, totalKm: 60_000 });
    expect(tyreLife({ ...base, status: 'IN_STOCK', fittedKm: null, lifeKm: 0, totalKm: 0 }, null).costPerKm).toBeNull();
  });
  it('flags wearing out at 90% of expected life, worn out past it, and low tread first of all', () => {
    expect(tyreLife(base, 235_000).wear).toBe('WEARING_OUT');
    expect(tyreLife(base, 240_000).wear).toBe('WORN_OUT');
    expect(tyreLife({ ...base, treadMm: 3 }, 201_000).wear).toBe('LOW_TREAD');
    expect(tyreLife({ ...base, treadMm: 3.1 }, 201_000).wear).toBe('OK');
  });
  it('never runs backwards when the fitting reading is ahead of the truck', () => {
    expect(tyreLife(base, 199_000).lifeKm).toBe(10_000);
  });
  it('sorts the most urgent first', () => {
    const worn = tyreLife(base, 240_000);
    const ok = tyreLife(base, 201_000);
    const low = tyreLife({ ...base, treadMm: 2 }, 201_000);
    expect([ok, worn, low].sort(compareWear)).toEqual([low, worn, ok]);
  });
});

describe('tyre input', () => {
  it('tidies the serial number and names wheel positions plainly', () => {
    const t = tyreSchema.parse({ serialNo: ' mrf 2291 x ', brand: 'MRF', size: '10.00R20', purchasedOn: '2026-01-10', cost: 24000, expectedLifeKm: 60000 });
    expect(t.serialNo).toBe('MRF2291X');
    expect(t.retreaded).toBe(false);
    expect(tyrePositionLabel('1L')).toBe('Front left');
    expect(tyrePositionLabel('3RI')).toBe('Axle 3 right inner');
    expect(tyrePositionLabel('SPARE')).toBe('Spare');
  });
});
