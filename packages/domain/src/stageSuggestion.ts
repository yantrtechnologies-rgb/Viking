/**
 * Stage suggestions from GPS (spec: telematics, GPS-assisted arrival and departure).
 *
 * When a truck on a trip arrives at a marked place or leaves one, Viking can offer the next
 * stage with the time GPS saw it. A person confirms: the place may not be the pickup or the
 * delivery point, and GPS alone is never proof that goods were loaded or delivered.
 */
import type { GeofencePurpose } from './alerts.js';

export interface SuggestionVisit {
  geofenceName: string;
  purpose: GeofencePurpose;
  enteredAt: string;
  leftAt: string | null;
}

export interface StageSuggestion {
  status: 'TRUCK_ARRIVED' | 'IN_TRANSIT' | 'ARRIVED';
  /** When GPS saw it happen. */
  at: string;
  place: string;
  /** ARRIVED_AT: the truck came to the place. LEFT: it drove away from it. */
  what: 'ARRIVED_AT' | 'LEFT';
}

/** Places where goods are picked up or dropped; a fuel stop or a checkpoint is neither. */
const STOP_PURPOSES: readonly GeofencePurpose[] = ['CUSTOMER_SITE', 'DEPOT', 'OTHER'];
/** After setting off, a place reached sooner than this is taken to be the one just left. */
export const SUGGEST_ARRIVAL_AFTER_MINUTES = 15;

/**
 * `since` is when the trip entered its current stage; `visits` are the truck's visits to marked
 * places, in any order. Returns null when GPS has nothing to offer.
 */
export function suggestStage(status: string, since: string, visits: SuggestionVisit[]): StageSuggestion | null {
  const t0 = Date.parse(since);
  const stops = visits.filter((v) => STOP_PURPOSES.includes(v.purpose)).sort((a, b) => a.enteredAt.localeCompare(b.enteredAt));
  if (status === 'ASSIGNED') {
    // Already standing at the place when assigned, or driving in afterwards.
    const v = stops.find((x) => Date.parse(x.enteredAt) >= t0 || x.leftAt === null || Date.parse(x.leftAt) > t0);
    return v ? { status: 'TRUCK_ARRIVED', at: new Date(Math.max(t0, Date.parse(v.enteredAt))).toISOString(), place: v.geofenceName, what: 'ARRIVED_AT' } : null;
  }
  if (status === 'LOADED') {
    const v = stops.find((x) => Date.parse(x.enteredAt) <= t0 && x.leftAt !== null && Date.parse(x.leftAt) > t0);
    return v ? { status: 'IN_TRANSIT', at: v.leftAt!, place: v.geofenceName, what: 'LEFT' } : null;
  }
  if (status === 'IN_TRANSIT') {
    const v = stops.find((x) => Date.parse(x.enteredAt) >= t0 + SUGGEST_ARRIVAL_AFTER_MINUTES * 60_000);
    return v ? { status: 'ARRIVED', at: v.enteredAt, place: v.geofenceName, what: 'ARRIVED_AT' } : null;
  }
  return null;
}
