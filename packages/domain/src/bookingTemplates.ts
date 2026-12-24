/**
 * Regular bookings: a trip a customer needs again and again (say, coal to the same plant every
 * Monday, Wednesday and Friday). Viking books each day's trip by itself, early that morning,
 * so the office only has to give it a truck.
 */
import { z } from 'zod';

/** 0 = Sunday … 6 = Saturday. */
export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
/** A manual booking can be made this many days ahead at most. */
export const BOOK_AHEAD_DAYS = 14;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date');

export const bookingTemplateSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    customerId: z.uuid(),
    goodsSummary: z.string().trim().max(500).optional(),
    freightAmount: z.number().min(0).max(1e10),
    stops: z
      .array(z.object({ kind: z.enum(['PICKUP', 'DELIVERY', 'WAYPOINT']), name: z.string().trim().min(2).max(160) }))
      .min(2)
      .max(10),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    /** When the truck should start, India time, as HH:MM. */
    startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 06:30'),
    startsOn: day,
    endsOn: day.nullable(),
    active: z.boolean(),
  })
  .refine((t) => t.stops.some((s) => s.kind === 'PICKUP') && t.stops.some((s) => s.kind === 'DELIVERY'), { message: 'Add at least one pickup and one delivery', path: ['stops'] })
  .refine((t) => new Set(t.weekdays).size === t.weekdays.length, { message: 'A day is listed twice', path: ['weekdays'] })
  .refine((t) => !t.endsOn || t.endsOn >= t.startsOn, { message: 'The last day must be on or after the first day', path: ['endsOn'] });
export type BookingTemplateInput = z.infer<typeof bookingTemplateSchema>;

export const bookNowSchema = z.object({ date: day });

/** Day of the week of a calendar date (YYYY-MM-DD), 0 = Sunday. */
export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

export interface TemplateSchedule {
  weekdays: readonly number[];
  startsOn: string;
  endsOn: string | null;
  active: boolean;
}

/** Whether the schedule calls for a trip on this date. */
export function runsOn(t: TemplateSchedule, date: string): boolean {
  return t.active && date >= t.startsOn && (!t.endsOn || date <= t.endsOn) && t.weekdays.includes(weekdayOf(date));
}

/** The next date on or after `from` that the schedule calls for, looking up to a year ahead. */
export function nextRun(t: TemplateSchedule, from: string): string | null {
  const start = from > t.startsOn ? from : t.startsOn;
  const base = Date.parse(`${start}T00:00:00Z`);
  for (let i = 0; i < 366; i++) {
    const d = new Date(base + i * 86_400_000).toISOString().slice(0, 10);
    if (t.endsOn && d > t.endsOn) return null;
    if (runsOn(t, d)) return d;
  }
  return null;
}

/** The instant a truck should start: the date and time are India time. */
export const plannedStartOf = (date: string, startTime: string) => new Date(`${date}T${startTime}:00+05:30`);

/** Plain words for the days, e.g. "Every day" or "Monday, Wednesday, Friday". */
export function describeWeekdays(weekdays: readonly number[]): string {
  const sorted = [...weekdays].sort((a, b) => a - b);
  if (sorted.length === 7) return 'Every day';
  if (sorted.join() === '1,2,3,4,5,6') return 'Monday to Saturday';
  return sorted.map((d) => WEEKDAY_NAMES[d]).join(', ');
}
