/**
 * Customer tracking links: a signed, expiring, read-only page for one trip that a customer can
 * open without an account. The link carries a random token; only its hash is stored.
 */
import { z } from 'zod';
import type { TripStatus } from './schemas.js';

export const trackingLinkSchema = z.object({
  expiresInDays: z.number().int().min(1).max(30).default(7),
});

/** Stages as a customer would put them; the office's finer stages stay internal. */
export type PublicStage = 'PLANNED' | 'TRUCK_ASSIGNED' | 'LOADING' | 'ON_THE_WAY' | 'AT_DELIVERY' | 'DELIVERED' | 'CANCELLED';

export function publicStage(status: TripStatus): PublicStage {
  switch (status) {
    case 'BOOKED':
      return 'PLANNED';
    case 'ASSIGNED':
      return 'TRUCK_ASSIGNED';
    case 'TRUCK_ARRIVED':
    case 'LOADING':
      return 'LOADING';
    case 'LOADED':
    case 'IN_TRANSIT':
      return 'ON_THE_WAY';
    case 'ARRIVED':
    case 'UNLOADING':
      return 'AT_DELIVERY';
    case 'CANCELLED':
      return 'CANCELLED';
    default:
      return 'DELIVERED';
  }
}

/** The truck's position is shared only while the goods are with it, and only if recent. */
export const SHARE_POSITION_STAGES: readonly PublicStage[] = ['LOADING', 'ON_THE_WAY', 'AT_DELIVERY'];
export const POSITION_MAX_AGE_MS = 6 * 3_600_000;
