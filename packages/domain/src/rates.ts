import { z } from 'zod';

/**
 * Phase 4: freight rate cards.
 *
 * A rate card holds lanes (from a place, to a place, optionally for one truck type) with a
 * charge basis: a fixed amount per trip, an amount per tonne (on the goods' weight), or an
 * amount per kilometre (on the lane's agreed distance). A lane can set a minimum charge and
 * a charge for each delivery beyond the first.
 *
 * A customer's own card wins over the standard card (one with no customer); a lane for the
 * trip's truck type wins over a lane for any truck. Cards apply between their dates.
 */
export const RATE_BASES = ['PER_TRIP', 'PER_TONNE', 'PER_KM'] as const;
export type RateBasis = (typeof RATE_BASES)[number];

const place = z.string().trim().min(2).max(120);

export const rateCardSchema = z
  .object({
    customerId: z.uuid().optional(),
    name: z.string().trim().min(2).max(120),
    validFrom: z.iso.date(),
    validTo: z.iso.date().optional(),
    notes: z.string().trim().max(1000).optional(),
    /** Detention: free waiting hours at loading and at unloading, and the charge per day (or part) beyond. */
    detentionFreeHours: z.number().int().min(0).max(720).optional(),
    detentionPerDay: z.number().positive().max(1_000_000).optional(),
  })
  .refine((c) => !c.validTo || c.validTo >= c.validFrom, { message: 'The card ends before it starts', path: ['validTo'] })
  .refine((c) => (c.detentionFreeHours === undefined) === (c.detentionPerDay === undefined), { message: 'Enter both the free hours and the charge per day, or neither', path: ['detentionPerDay'] });

export const rateCardUpdateSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    validFrom: z.iso.date().optional(),
    validTo: z.iso.date().nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
    /** null switches detention off for this card. */
    detentionFreeHours: z.number().int().min(0).max(720).nullable().optional(),
    detentionPerDay: z.number().positive().max(1_000_000).nullable().optional(),
    version: z.number().int().positive(),
  })
  .refine((c) => (c.detentionFreeHours ?? null) === null ? (c.detentionPerDay ?? null) === null : (c.detentionPerDay ?? null) !== null, {
    message: 'Enter both the free hours and the charge per day, or neither',
    path: ['detentionPerDay'],
  });

export const rateLaneSchema = z
  .object({
    origin: place,
    destination: place,
    vehicleType: z.string().trim().min(1).max(60).optional(),
    basis: z.enum(RATE_BASES),
    rate: z.number().positive().max(1e8),
    minCharge: z.number().min(0).max(1e8).optional(),
    distanceKm: z.number().positive().max(10000).optional(),
    extraStopCharge: z.number().min(0).max(1e7).optional(),
  })
  .refine((l) => l.basis !== 'PER_KM' || l.distanceKm !== undefined, { message: 'Enter the lane distance for a per-kilometre rate', path: ['distanceKm'] })
  .refine((l) => placeKey(l.origin) !== placeKey(l.destination), { message: 'The lane must go somewhere', path: ['destination'] });

export const rateQuoteSchema = z.object({
  customerId: z.uuid().optional(),
  origin: place,
  destination: place,
  vehicleType: z.string().trim().max(60).optional(),
  weightKg: z.number().positive().max(1e7).optional(),
  deliveries: z.number().int().min(1).max(30).default(1),
  date: z.iso.date().optional(),
});

/** "Kolkata ", "KOLKATA." and "kolkata" are the same place. */
export function placeKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export interface RateLane {
  id: string;
  cardId: string;
  cardName: string;
  customerId: string | null;
  validFrom: string;
  vehicleType: string | null;
  basis: RateBasis;
  rate: number;
  minCharge: number | null;
  distanceKm: number | null;
  extraStopCharge: number | null;
}

/** The best lane for a trip among lanes already matched on places and dates. */
export function pickLane<T extends Pick<RateLane, 'customerId' | 'vehicleType' | 'validFrom'>>(lanes: T[], want: { customerId?: string | null; vehicleType?: string | null }): T | null {
  const vt = want.vehicleType?.trim().toLowerCase() ?? null;
  const usable = lanes.filter((l) => (l.customerId === null || l.customerId === (want.customerId ?? null)) && (l.vehicleType === null || (vt !== null && l.vehicleType.toLowerCase() === vt)));
  const score = (l: T) => (l.customerId ? 2 : 0) + (l.vehicleType ? 1 : 0);
  usable.sort((a, b) => score(b) - score(a) || b.validFrom.localeCompare(a.validFrom));
  return usable[0] ?? null;
}

export interface FreightQuote {
  amount: number;
  lines: Array<{ label: string; amount: number }>;
}

const paise = (x: number) => Math.round(x * 100);

/** Prices a trip on a lane; null with a reason when the lane needs something the trip lacks. */
export function priceLane(lane: Pick<RateLane, 'basis' | 'rate' | 'minCharge' | 'distanceKm' | 'extraStopCharge'>, trip: { weightKg?: number | null; deliveries?: number }): FreightQuote | { missing: string } {
  const lines: FreightQuote['lines'] = [];
  let base: number;
  if (lane.basis === 'PER_TRIP') {
    base = paise(lane.rate);
    lines.push({ label: 'Freight for the trip', amount: base / 100 });
  } else if (lane.basis === 'PER_TONNE') {
    if (!trip.weightKg) return { missing: 'the weight of the goods' };
    const tonnes = trip.weightKg / 1000;
    base = Math.round(tonnes * paise(lane.rate));
    lines.push({ label: `${tonnes.toLocaleString('en-IN', { maximumFractionDigits: 3 })} t at ₹${lane.rate} a tonne`, amount: base / 100 });
  } else {
    base = Math.round((lane.distanceKm ?? 0) * paise(lane.rate));
    lines.push({ label: `${lane.distanceKm} km at ₹${lane.rate} a km`, amount: base / 100 });
  }
  if (lane.minCharge && base < paise(lane.minCharge)) {
    lines.push({ label: `Raised to the minimum charge of ₹${lane.minCharge}`, amount: (paise(lane.minCharge) - base) / 100 });
    base = paise(lane.minCharge);
  }
  const extra = Math.max(0, (trip.deliveries ?? 1) - 1);
  let total = base;
  if (extra && lane.extraStopCharge) {
    const add = extra * paise(lane.extraStopCharge);
    lines.push({ label: `${extra} extra ${extra === 1 ? 'delivery' : 'deliveries'} at ₹${lane.extraStopCharge}`, amount: add / 100 });
    total += add;
  }
  return { amount: total / 100, lines };
}
