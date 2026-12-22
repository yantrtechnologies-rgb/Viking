import { describe, expect, it } from 'vitest';
import { parseLaneImport, splitDelimited } from '../src/rates.js';

describe('lane import', () => {
  it('reads a CSV saved from Excel, with rupee signs, commas in amounts and loose column names', () => {
    const csv = '\uFEFFFrom,To,Truck,Charged by,Rate,Min charge,Distance km,Extra stop\r\nParadip,Raipur,,per tonne,"₹1,850",40000,,\r\nAngul,Haldia,,Per KM,62,,410,\r\nJharsuguda,Vizag,14 Wheeler,,"46,000/-",,,1500\r\n\r\n';
    const { rows, error } = parseLaneImport(csv);
    expect(error).toBeUndefined();
    expect(rows.map((r) => r.lane)).toEqual([
      { origin: 'Paradip', destination: 'Raipur', basis: 'PER_TONNE', rate: 1850, minCharge: 40000 },
      { origin: 'Angul', destination: 'Haldia', basis: 'PER_KM', rate: 62, distanceKm: 410 },
      { origin: 'Jharsuguda', destination: 'Vizag', vehicleType: '14 Wheeler', basis: 'PER_TRIP', rate: 46000, extraStopCharge: 1500 },
    ]);
  });

  it('reads cells pasted from a spreadsheet (tab separated)', () => {
    expect(splitDelimited('From\tTo\tRate\nA\tB\t10')).toEqual([['From', 'To', 'Rate'], ['A', 'B', '10']]);
    expect(parseLaneImport('From\tTo\tRate\nCuttack\tPuri\t9000').rows[0]!.lane).toMatchObject({ origin: 'Cuttack', destination: 'Puri', rate: 9000 });
  });

  it('says what is wrong on each line, and catches the same lane twice', () => {
    const { rows } = parseLaneImport('From,To,Charged,Rate,Distance\nA place,Other place,per day,10,\nKolkata,Kolkata.,,500,\nAngul,Haldia,per km,62,\nPuri,Cuttack,,abc,\nPuri,Cuttack,,0,\npuri,CUTTACK,,700,\nPuri,Cuttack,,800,');
    expect(rows.map((r) => [r.line, r.error ?? 'ok'])).toEqual([
      [2, '“per day” is not a way of charging: use per trip, per tonne or per km'],
      [3, 'The lane must go somewhere'],
      [4, 'Enter the lane distance for a per-kilometre rate'],
      [5, '“abc” is not a number'],
      [6, 'Rate: must be more than zero'],
      [7, 'ok'],
      [8, 'The same lane and truck type is already on line 7'],
    ]);
  });

  it('needs the column names in the first row', () => {
    expect(parseLaneImport('Paradip,Raipur,1850').error).toMatch(/“From” is missing/);
    expect(parseLaneImport('   ').error).toBe('The file is empty');
  });
});
