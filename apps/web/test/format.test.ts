import { describe, expect, it } from 'vitest';
import { splitRegistration } from '../src/components/ui';
import { humanize } from '../src/lib/format';

describe('number plates', () => {
  it('groups standard registrations as state, district, series, number', () => {
    expect(splitRegistration('OD02AB1234')).toEqual(['OD', '02', 'AB', '1234']);
    expect(splitRegistration('MH12DE1433')).toEqual(['MH', '12', 'DE', '1433']);
    expect(splitRegistration('DL1C1234')).toEqual(['DL', '1', 'C', '1234']);
  });

  it('handles Bharat series plates', () => {
    expect(splitRegistration('22BH1234AA')).toEqual(['22', 'BH', '1234', 'AA']);
  });

  it('leaves anything unrecognised untouched', () => {
    expect(splitRegistration('TEMP123')).toEqual(['TEMP123']);
  });
});

describe('readable labels', () => {
  it('turns codes into sentence case', () => {
    expect(humanize('IN_TRANSIT')).toBe('In transit');
    expect(humanize('AVAILABLE')).toBe('Available');
    expect(humanize('COMPANY_ADMIN')).toBe('Company admin');
  });
});
