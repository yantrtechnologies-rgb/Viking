import { describe, expect, it } from 'vitest';
import { compareDue, downtimeDays, maintenanceScheduleSchema, serviceDue } from '../src/maintenance.js';

const sched = (o: Partial<{ everyKm: number | null; everyDays: number | null; lastDoneOn: string | null; lastDoneKm: number | null }>) => ({
  everyKm: null,
  everyDays: null,
  lastDoneOn: null,
  lastDoneKm: null,
  ...o,
});

describe('when a service falls due', () => {
  it('takes whichever comes first, the date or the distance', () => {
    const s = sched({ everyKm: 20000, everyDays: 90, lastDoneOn: '2026-10-01', lastDoneKm: 100000 });
    expect(serviceDue(s, 105000, '2026-11-01')).toEqual({ state: 'OK', dueOn: '2026-12-30', dueKm: 120000, daysLeft: 59, kmLeft: 15000 });
    // Distance runs out first.
    expect(serviceDue(s, 119500, '2026-11-01').state).toBe('DUE_SOON');
    expect(serviceDue(s, 120000, '2026-11-01').state).toBe('OVERDUE');
    // Date runs out first.
    expect(serviceDue(s, 101000, '2026-12-20')).toMatchObject({ state: 'DUE_SOON', daysLeft: 10 });
    expect(serviceDue(s, 101000, '2027-01-02')).toMatchObject({ state: 'OVERDUE', daysLeft: -3 });
  });

  it('warns within 1,000 km, or a tenth of a short interval', () => {
    const oil = sched({ everyKm: 5000, lastDoneKm: 10000 });
    expect(serviceDue(oil, 14400, '2026-11-01').state).toBe('OK');
    expect(serviceDue(oil, 14500, '2026-11-01').state).toBe('DUE_SOON');
  });

  it('cannot say without a record of the last service', () => {
    expect(serviceDue(sched({ everyKm: 20000 }), 50000, '2026-11-01').state).toBe('UNKNOWN');
    expect(serviceDue(sched({ everyDays: 30, lastDoneKm: 10 }), 50000, '2026-11-01').state).toBe('UNKNOWN');
  });

  it('sorts the most urgent first', () => {
    const t = '2026-11-01';
    const list = [
      serviceDue(sched({ everyDays: 90, lastDoneOn: '2026-10-01' }), 0, t),
      serviceDue(sched({ everyKm: 5000 }), 0, t),
      serviceDue(sched({ everyDays: 30, lastDoneOn: '2026-09-01' }), 0, t),
      serviceDue(sched({ everyDays: 30, lastDoneOn: '2026-10-10' }), 0, t),
      serviceDue(sched({ everyDays: 30, lastDoneOn: '2026-08-01' }), 0, t),
    ].sort(compareDue);
    expect(list.map((d) => [d.state, d.daysLeft])).toEqual([
      ['OVERDUE', -62],
      ['OVERDUE', -31],
      ['DUE_SOON', 8],
      ['UNKNOWN', null],
      ['OK', 59],
    ]);
  });

  it('counts downtime days including the day the truck went in', () => {
    expect(downtimeDays('2026-11-01', '2026-11-01')).toBe(1);
    expect(downtimeDays('2026-11-01', '2026-11-04')).toBe(4);
  });

  it('needs a distance or a number of days', () => {
    expect(maintenanceScheduleSchema.safeParse({ kind: 'ENGINE_OIL' }).success).toBe(false);
    expect(maintenanceScheduleSchema.safeParse({ kind: 'ENGINE_OIL', everyKm: 10000 }).success).toBe(true);
  });
});
