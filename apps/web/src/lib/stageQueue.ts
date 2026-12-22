import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from './api';

/**
 * Trip stage moves made without signal wait on the phone and are sent, in order, as soon
 * as the phone is back online. The server still checks each one (version and allowed
 * stages), so a move that is no longer possible is reported, never forced through.
 */
export interface QueuedMove {
  tripId: string;
  tripNo: string;
  status: string;
  version: number;
  lat?: number;
  lng?: number;
  /** When the driver pressed the button (shown in the trip's note). */
  at: string;
}

const KEY = 'viking.driver.queue';
const listeners = new Set<() => void>();

export function queued(): QueuedMove[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as QueuedMove[];
  } catch {
    return [];
  }
}

function store(items: QueuedMove[]) {
  localStorage.setItem(KEY, JSON.stringify(items));
  listeners.forEach((l) => l());
}

export function enqueueMove(m: QueuedMove) {
  store([...queued(), m]);
}

export const isOffline = (err: unknown) => !(err instanceof ApiError);

let flushing = false;

/** Sends what is waiting; returns messages for moves the server refused. */
export async function flushMoves(): Promise<string[]> {
  if (flushing) return [];
  flushing = true;
  const refused: string[] = [];
  try {
    for (;;) {
      const [next, ...rest] = queued();
      if (!next) break;
      try {
        await api(`/v1/trips/${next.tripId}/status`, {
          method: 'POST',
          body: { status: next.status, version: next.version, lat: next.lat, lng: next.lng, happenedAt: next.at, note: `Recorded on the phone at ${new Date(next.at).toLocaleString('en-IN')} without signal` },
        });
      } catch (err) {
        if (isOffline(err)) break; // still no signal: try again later
        refused.push(`${next.tripNo}: ${(err as Error).message}`);
      }
      store(rest);
      // A trip's later moves were queued against the version before this one.
      const after = queued();
      if (after.some((m) => m.tripId === next.tripId)) store(after.map((m) => (m.tripId === next.tripId ? { ...m, version: m.version + 1 } : m)));
    }
  } finally {
    flushing = false;
  }
  return refused;
}

/** Pending moves, problems, and automatic sending when the phone comes back online. */
export function useStageQueue(onSent: () => void) {
  const [items, setItems] = useState(queued);
  const [problems, setProblems] = useState<string[]>([]);
  const flush = useCallback(async () => {
    if (!queued().length) return;
    const before = queued().length;
    const refused = await flushMoves();
    if (refused.length) setProblems((p) => [...p, ...refused]);
    if (queued().length < before) onSent();
  }, [onSent]);
  useEffect(() => {
    const l = () => setItems(queued());
    listeners.add(l);
    window.addEventListener('online', flush);
    const t = setInterval(flush, 30_000);
    void flush();
    return () => {
      listeners.delete(l);
      window.removeEventListener('online', flush);
      clearInterval(t);
    };
  }, [flush]);
  return { items, problems, dismiss: () => setProblems([]), flush };
}
