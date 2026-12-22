import { z } from 'zod';

/**
 * Detention: what the customer pays when a truck is kept waiting at loading or unloading
 * beyond the free time agreed on the rate card. Charged per day or part of a day beyond
 * the free hours, separately at the pickup and at the delivery.
 *
 * Waiting is measured from the trip's own stage times (recorded by the driver app or the
 * office): at the pickup from "truck arrived" to "loading finished", at the delivery from
 * "reached the delivery point" to "unloading finished".
 */
export const detentionWaiveSchema = z.object({ reason: z.string().trim().min(5).max(500) });

export interface DetentionTerms {
  freeHours: number;
  perDay: number;
  /** The rate card the terms come from. */
  cardName: string;
}

export interface StageTime {
  toStatus: string;
  at: Date;
}

export interface DetentionPlace {
  place: 'LOADING' | 'UNLOADING';
  /** Hours from arrival to the end of loading or unloading; null while still waiting or not recorded. */
  waitedHours: number | null;
  chargeableDays: number;
  amount: number;
}

export interface DetentionResult {
  terms: DetentionTerms | null;
  places: DetentionPlace[];
  amount: number;
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/** First time the trip entered one stage and the last time it entered another. */
function span(history: StageTime[], from: string, to: string): number | null {
  const start = history.filter((h) => h.toStatus === from).map((h) => h.at.getTime()).sort((a, b) => a - b)[0];
  const end = history.filter((h) => h.toStatus === to).map((h) => h.at.getTime()).sort((a, b) => b - a)[0];
  if (start === undefined || end === undefined || end < start) return null;
  return (end - start) / 3_600_000;
}

export function computeDetention(history: StageTime[], terms: DetentionTerms | null): DetentionResult {
  const places: DetentionPlace[] = (
    [
      ['LOADING', 'TRUCK_ARRIVED', 'LOADED'],
      ['UNLOADING', 'ARRIVED', 'UNLOADED'],
    ] as const
  ).map(([place, from, to]) => {
    const waited = span(history, from, to);
    if (!terms || waited === null || waited <= terms.freeHours) return { place, waitedHours: waited === null ? null : round1(waited), chargeableDays: 0, amount: 0 };
    const days = Math.ceil((waited - terms.freeHours) / 24);
    return { place, waitedHours: round1(waited), chargeableDays: days, amount: Math.round(days * terms.perDay * 100) / 100 };
  });
  return { terms, places, amount: Math.round(places.reduce((s, p) => s + p.amount * 100, 0)) / 100 };
}

/** The invoice line text for one place, for example "Detention at loading, trip T-1: 2 days beyond 24 free hours (waited 61.5 h)". */
export function detentionLineText(p: DetentionPlace, terms: DetentionTerms, tripNo: string): string {
  return `Detention at ${p.place === 'LOADING' ? 'loading' : 'unloading'}, trip ${tripNo}: ${p.chargeableDays} day${p.chargeableDays === 1 ? '' : 's'} beyond ${terms.freeHours} free hours (waited ${p.waitedHours} h) at ₹${terms.perDay.toLocaleString('en-IN')} a day`;
}
