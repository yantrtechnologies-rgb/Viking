/**
 * Tyres: each tyre is tracked by its serial number from purchase to scrap — which truck and
 * wheel it is on, how far it has run, what it has cost, and when it is wearing out.
 */
import { z } from 'zod';

export const TYRE_STATUSES = ['IN_STOCK', 'FITTED', 'AT_RETREAD', 'SCRAPPED'] as const;
export type TyreStatus = (typeof TYRE_STATUSES)[number];

export const TYRE_EVENT_KINDS = ['PURCHASED', 'FITTED', 'REMOVED', 'INSPECTED', 'SENT_FOR_RETREAD', 'RETREADED', 'SCRAPPED'] as const;
export type TyreEventKind = (typeof TYRE_EVENT_KINDS)[number];

export const TYRE_REMOVAL_REASONS = ['ROTATION', 'PUNCTURE', 'WORN', 'DAMAGE', 'OTHER'] as const;
export type TyreRemovalReason = (typeof TYRE_REMOVAL_REASONS)[number];

/** Where a removed tyre goes next. */
export const TYRE_DESTINATIONS = ['STOCK', 'RETREAD', 'SCRAP'] as const;

/**
 * Wheel positions. Axle 1 is the front (steering) axle with one tyre a side; axles 2 to 5
 * carry two a side (outer and inner). A truck with single rear tyres uses the outer ones.
 */
export const TYRE_POSITIONS = [
  '1L', '1R',
  '2LO', '2LI', '2RI', '2RO',
  '3LO', '3LI', '3RI', '3RO',
  '4LO', '4LI', '4RI', '4RO',
  '5LO', '5LI', '5RI', '5RO',
  'SPARE',
] as const;
export type TyrePosition = (typeof TYRE_POSITIONS)[number];

export function tyrePositionLabel(p: string): string {
  if (p === 'SPARE') return 'Spare';
  if (p === '1L') return 'Front left';
  if (p === '1R') return 'Front right';
  const side = p[1] === 'L' ? 'left' : 'right';
  const which = p[2] === 'O' ? 'outer' : 'inner';
  return `Axle ${p[0]} ${side} ${which}`;
}

const day = z.iso.date();
const money = z.number().min(0).max(1_000_000);
const km = z.number().int().min(0).max(5_000_000);
const text = (max: number) => z.string().trim().max(max);

export const tyreSchema = z.object({
  serialNo: z.string().trim().min(3).max(40).transform((s) => s.toUpperCase().replace(/\s+/g, '')),
  brand: text(60).min(2),
  model: text(60).optional(),
  size: text(30).min(3),
  /** A tyre bought already retreaded. */
  retreaded: z.boolean().default(false),
  purchasedOn: day,
  cost: money,
  supplier: text(120).optional(),
  /** How far the company expects this tyre to run before it needs replacing or retreading. */
  expectedLifeKm: z.number().int().min(5_000).max(500_000),
});
export type TyreInput = z.infer<typeof tyreSchema>;

export const tyreFitSchema = z.object({
  vehicleId: z.uuid(),
  position: z.enum(TYRE_POSITIONS),
  on: day,
  /** The truck's odometer when fitted; left out, the truck's current reading is used. */
  odometerKm: km.optional(),
});

export const tyreRemoveSchema = z.object({
  on: day,
  odometerKm: km.optional(),
  reason: z.enum(TYRE_REMOVAL_REASONS),
  to: z.enum(TYRE_DESTINATIONS),
  note: text(500).optional(),
});

export const tyreInspectSchema = z.object({
  on: day,
  treadMm: z.number().min(0).max(30),
  pressurePsi: z.number().min(0).max(200).optional(),
  note: text(500).optional(),
});

export const tyreRetreadDoneSchema = z.object({
  on: day,
  cost: money,
  expectedLifeKm: z.number().int().min(5_000).max(500_000),
  note: text(500).optional(),
});

export const tyreSendForRetreadSchema = z.object({ on: day, retreader: text(120).optional(), note: text(500).optional() });

export const tyreScrapSchema = z.object({ on: day, reason: z.string().trim().min(3).max(500) });

/** Tread at or below this depth is unsafe and should come off (the legal minimum is 1.6 mm). */
export const LOW_TREAD_MM = 3;
/** A tyre is shown as wearing out once it has run this share of its expected life. */
export const WEARING_OUT_SHARE = 0.9;

export type TyreWear = 'WORN_OUT' | 'WEARING_OUT' | 'LOW_TREAD' | 'OK';

export interface TyreLife {
  /** Distance run in the current life (since new, or since the last retread). */
  lifeKm: number;
  /** Distance run since the tyre was first bought. */
  totalKm: number;
  kmLeft: number;
  wear: TyreWear;
  /** Everything spent on the tyre divided by everything it has run; null until it has run. */
  costPerKm: number | null;
}

/**
 * How far a tyre has run and what state it is in. A fitted tyre keeps running with its truck:
 * the truck's odometer now, less the reading when it was fitted, is added to what it ran before.
 */
export function tyreLife(
  t: {
    status: string;
    lifeKm: number;
    totalKm: number;
    fittedKm: number | null;
    expectedLifeKm: number;
    totalCost: number;
    treadMm: number | null;
  },
  vehicleOdometerKm: number | null,
): TyreLife {
  const running = t.status === 'FITTED' && t.fittedKm != null && vehicleOdometerKm != null ? Math.max(0, vehicleOdometerKm - t.fittedKm) : 0;
  const lifeKm = Math.round(t.lifeKm + running);
  const totalKm = Math.round(t.totalKm + running);
  const kmLeft = Math.round(t.expectedLifeKm - lifeKm);
  const wear: TyreWear =
    t.treadMm != null && t.treadMm <= LOW_TREAD_MM
      ? 'LOW_TREAD'
      : kmLeft <= 0
        ? 'WORN_OUT'
        : lifeKm >= t.expectedLifeKm * WEARING_OUT_SHARE
          ? 'WEARING_OUT'
          : 'OK';
  return { lifeKm, totalKm, kmLeft, wear, costPerKm: totalKm > 0 ? Math.round((t.totalCost / totalKm) * 100) / 100 : null };
}

const WEAR_RANK: Record<TyreWear, number> = { LOW_TREAD: 0, WORN_OUT: 1, WEARING_OUT: 2, OK: 3 };
/** Most urgent first; ties broken by the least distance left. */
export function compareWear(a: TyreLife, b: TyreLife): number {
  return WEAR_RANK[a.wear] - WEAR_RANK[b.wear] || a.kmLeft - b.kmLeft;
}
