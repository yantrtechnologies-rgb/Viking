/**
 * GPS figures beside what a trip is billed on (spec: telematics phase 4e).
 *
 * Detention is charged on the stage times people record, and a per-kilometre freight on the
 * distance in the rate card. This sets the GPS record beside both so that someone can check
 * before the invoice goes out. It never changes a charge: GPS can be missing or wrong, and the
 * recorded stages are what the customer was told.
 */
export const GPS_REVIEW_HOURS_TOLERANCE = 1;
export const GPS_REVIEW_KM_TOLERANCE_PCT = 10;
export const GPS_REVIEW_KM_TOLERANCE_MIN = 5;

export interface StageSpan {
  place: 'LOADING' | 'UNLOADING';
  from: string;
  to: string;
}
export interface VisitSpan {
  geofenceName: string;
  enteredAt: string;
  leftAt: string | null;
}

export type WaitingVerdict = 'AGREES' | 'GPS_SHORTER' | 'GPS_LONGER' | 'NO_GPS';
export interface WaitingCheck {
  place: 'LOADING' | 'UNLOADING';
  from: string;
  to: string;
  stageHours: number;
  /** Time the truck was inside a marked place during the span; null when it was in none. */
  gpsHours: number | null;
  places: string[];
  differenceHours: number | null;
  verdict: WaitingVerdict;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** How much of the recorded wait the truck spent inside a marked place, by GPS. */
export function waitingCheck(span: StageSpan, visits: VisitSpan[], now: string): WaitingCheck {
  const a = Date.parse(span.from);
  const b = Date.parse(span.to);
  const stageHours = round1((b - a) / 3_600_000);
  let ms = 0;
  const places = new Set<string>();
  for (const v of visits) {
    const overlap = Math.min(b, Date.parse(v.leftAt ?? now)) - Math.max(a, Date.parse(v.enteredAt));
    if (overlap > 0) {
      ms += overlap;
      places.add(v.geofenceName);
    }
  }
  if (!places.size) return { place: span.place, from: span.from, to: span.to, stageHours, gpsHours: null, places: [], differenceHours: null, verdict: 'NO_GPS' };
  const gpsHours = round1(ms / 3_600_000);
  const differenceHours = round1(gpsHours - stageHours);
  const verdict: WaitingVerdict = Math.abs(differenceHours) <= GPS_REVIEW_HOURS_TOLERANCE ? 'AGREES' : differenceHours < 0 ? 'GPS_SHORTER' : 'GPS_LONGER';
  return { place: span.place, from: span.from, to: span.to, stageHours, gpsHours, places: [...places], differenceHours, verdict };
}

export type DistanceVerdict = 'AGREES' | 'GPS_SHORTER' | 'GPS_LONGER' | 'NOTHING_TO_COMPARE';
export interface DistanceCheck {
  /** The distance the freight was priced on, for a per-kilometre rate. */
  billedKm: number | null;
  plannedKm: number | null;
  gpsKm: number | null;
  /** What GPS is compared with: the billed distance if there is one, else the planned route. */
  against: 'BILLED' | 'PLANNED' | null;
  differenceKm: number | null;
  verdict: DistanceVerdict;
}

export function distanceCheck(input: { billedKm: number | null; plannedKm: number | null; gpsKm: number | null; finished: boolean }): DistanceCheck {
  const { billedKm, plannedKm, gpsKm } = input;
  const base = billedKm ?? plannedKm;
  const against: DistanceCheck['against'] = billedKm != null ? 'BILLED' : plannedKm != null ? 'PLANNED' : null;
  // A trip still on the road has not covered its distance yet.
  if (base == null || gpsKm == null || !input.finished) return { billedKm, plannedKm, gpsKm, against, differenceKm: null, verdict: 'NOTHING_TO_COMPARE' };
  const differenceKm = round1(gpsKm - base);
  const allowed = Math.max(GPS_REVIEW_KM_TOLERANCE_MIN, (base * GPS_REVIEW_KM_TOLERANCE_PCT) / 100);
  return { billedKm, plannedKm, gpsKm, against, differenceKm, verdict: Math.abs(differenceKm) <= allowed ? 'AGREES' : differenceKm < 0 ? 'GPS_SHORTER' : 'GPS_LONGER' };
}
