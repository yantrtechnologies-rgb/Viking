/**
 * Vehicle maintenance: service schedules (every so many kilometres and/or days), workshop
 * visits ("jobs") with their cost and downtime, and when each service falls due.
 */
import { z } from 'zod';

export const SERVICE_KINDS = [
  'GENERAL_SERVICE',
  'ENGINE_OIL',
  'BRAKES',
  'TYRES',
  'BATTERY',
  'CLUTCH',
  'SUSPENSION',
  'ELECTRICAL',
  'BODY',
  'BREAKDOWN_REPAIR',
  'OTHER',
] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];

export const MAINTENANCE_JOB_STATUSES = ['OPEN', 'CLOSED', 'CANCELLED'] as const;

const day = z.iso.date();
const money = z.number().min(0).max(10_000_000);
const km = z.number().int().min(0).max(5_000_000);

export const maintenanceScheduleSchema = z
  .object({
    kind: z.enum(SERVICE_KINDS),
    everyKm: z.number().int().min(500).max(500_000).nullish(),
    everyDays: z.number().int().min(7).max(1_095).nullish(),
    lastDoneOn: day.nullish(),
    lastDoneKm: km.nullish(),
  })
  .refine((s) => s.everyKm != null || s.everyDays != null, { message: 'Give a distance, a number of days, or both', path: ['everyKm'] });
export type MaintenanceScheduleInput = z.infer<typeof maintenanceScheduleSchema>;

export const maintenanceJobSchema = z.object({
  vehicleId: z.uuid(),
  kind: z.enum(SERVICE_KINDS),
  description: z.string().trim().min(3).max(1000),
  workshop: z.string().trim().max(200).optional(),
  openedOn: day,
  odometerKm: km.optional(),
  /** The truck cannot run while it is in the workshop; it is kept off trips until the job is closed. */
  offRoad: z.boolean().default(true),
});

export const maintenanceCloseSchema = z
  .object({
    closedOn: day,
    partsCost: money.default(0),
    labourCost: money.default(0),
    billNo: z.string().trim().max(60).optional(),
    odometerKm: km.optional(),
    note: z.string().trim().max(1000).optional(),
  });

export const maintenanceCancelSchema = z.object({ reason: z.string().trim().min(5).max(500) });

/** How close a service may come before it is shown as due soon. */
export const DUE_SOON_DAYS = 15;
export const DUE_SOON_KM = 1_000;

export type DueState = 'OVERDUE' | 'DUE_SOON' | 'OK' | 'UNKNOWN';

export interface ServiceDue {
  state: DueState;
  dueOn: string | null;
  dueKm: number | null;
  /** Negative when overdue. */
  daysLeft: number | null;
  kmLeft: number | null;
}

const DAY_MS = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/**
 * When the next service falls due, by date and by distance, whichever comes first.
 * Without a record of when it was last done the state is UNKNOWN: the office should record it.
 */
export function serviceDue(
  s: { everyKm: number | null; everyDays: number | null; lastDoneOn: string | null; lastDoneKm: number | null },
  odometerKm: number,
  today: string,
): ServiceDue {
  const dueOn = s.everyDays != null && s.lastDoneOn ? addDays(s.lastDoneOn, s.everyDays) : null;
  const dueKm = s.everyKm != null && s.lastDoneKm != null ? s.lastDoneKm + s.everyKm : null;
  const daysLeft = dueOn ? daysBetween(today, dueOn) : null;
  const kmLeft = dueKm != null ? Math.round(dueKm - odometerKm) : null;
  if (daysLeft == null && kmLeft == null) return { state: 'UNKNOWN', dueOn, dueKm, daysLeft, kmLeft };
  const over = (daysLeft != null && daysLeft <= 0) || (kmLeft != null && kmLeft <= 0);
  const soon = (daysLeft != null && daysLeft <= DUE_SOON_DAYS) || (kmLeft != null && kmLeft <= Math.min(DUE_SOON_KM, (s.everyKm ?? Infinity) / 10));
  return { state: over ? 'OVERDUE' : soon ? 'DUE_SOON' : 'OK', dueOn, dueKm, daysLeft, kmLeft };
}

const RANK: Record<DueState, number> = { OVERDUE: 0, DUE_SOON: 1, UNKNOWN: 2, OK: 3 };
/** Most urgent first; ties broken by the nearer date or distance. */
export function compareDue(a: ServiceDue, b: ServiceDue): number {
  return RANK[a.state] - RANK[b.state] || (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || (a.kmLeft ?? Infinity) - (b.kmLeft ?? Infinity);
}

/** Days a truck stood in the workshop, counting the day it went in (a same-day job is one day). */
export function downtimeDays(openedOn: string, closedOn: string): number {
  return Math.max(1, daysBetween(openedOn, closedOn) + 1);
}
