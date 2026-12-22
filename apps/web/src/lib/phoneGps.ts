import { useEffect, useRef, useState } from 'react';
import { PHONE_GPS_SEND_SECONDS, TRACKER_PRIORITY_MINUTES } from '@viking/domain';
import { api } from './api';
import { isOffline } from './stageQueue';

/**
 * Phone location for trucks without a working tracker. A web app can only read the
 * location while it is open on screen, so the driver can keep the screen on. Points are
 * kept on the phone until they are sent; without signal they wait (up to the newest 1,000).
 */
export type GpsState = 'off' | 'starting' | 'sharing' | 'denied' | 'unavailable' | 'tracker';

interface Pending {
  tripId: string;
  ts: string;
  lat: number;
  lng: number;
  accuracy?: number;
  speed?: number;
  heading?: number;
}

const KEY = 'viking.driver.gps';
const MAX_PENDING = 1000;
/** Keep a point at least this often, or sooner when the truck has moved this far. */
const MIN_SECONDS = 20;
const MIN_METRES = 100;

const load = (): Pending[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Pending[];
  } catch {
    return [];
  }
};
const save = (p: Pending[]) => localStorage.setItem(KEY, JSON.stringify(p.slice(-MAX_PENDING)));

function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = (d: number) => (d * Math.PI) / 180;
  const x = r(b.lng - a.lng) * Math.cos(r((a.lat + b.lat) / 2));
  const y = r(b.lat - a.lat);
  return Math.sqrt(x * x + y * y) * 6_371_000;
}

export function usePhoneGps(tripId: string | null) {
  const [state, setState] = useState<GpsState>('off');
  const [lastSent, setLastSent] = useState<Date | null>(null);
  const [pending, setPending] = useState(() => load().length);
  const pausedUntil = useRef(0);

  // Collect points while there is a trip under way.
  useEffect(() => {
    if (!tripId) {
      setState('off');
      return;
    }
    if (!('geolocation' in navigator)) {
      setState('unavailable');
      return;
    }
    setState((s) => (s === 'tracker' ? s : 'starting'));
    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        if (Date.now() < pausedUntil.current) return;
        const point: Pending = {
          tripId,
          ts: new Date(pos.timestamp).toISOString(),
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
          ...(pos.coords.speed != null && pos.coords.speed >= 0 ? { speed: Math.round(pos.coords.speed * 3.6 * 10) / 10 } : {}),
          ...(pos.coords.heading != null && !Number.isNaN(pos.coords.heading) ? { heading: Math.round(pos.coords.heading) } : {}),
        };
        const all = load();
        const last = all.at(-1);
        const due = !last || (Date.parse(point.ts) - Date.parse(last.ts)) / 1000 >= MIN_SECONDS || metres(last, point) >= MIN_METRES;
        if (due) {
          save([...all, point]);
          setPending(Math.min(all.length + 1, MAX_PENDING));
        }
        setState((s) => (s === 'tracker' ? s : 'sharing'));
      },
      (err) => setState(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 60_000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [tripId]);

  // Send what was collected.
  useEffect(() => {
    let sending = false;
    const send = async () => {
      if (sending || Date.now() < pausedUntil.current) return;
      const all = load();
      if (!all.length) return;
      sending = true;
      try {
        const trip = all[0]!.tripId;
        const batch = all.filter((p) => p.tripId === trip).slice(0, 100);
        const r = await api<{ sharing: boolean; reason?: string }>(`/v1/trips/${trip}/positions`, {
          method: 'POST',
          body: { points: batch.map(({ tripId: _t, ...p }) => p) },
        });
        const sentTs = new Set(batch.map((p) => p.ts));
        let rest = load().filter((p) => !(p.tripId === trip && sentTs.has(p.ts)));
        if (!r.sharing) {
          // The truck's own tracker is reporting, or the trip is over: drop this trip's points.
          rest = rest.filter((p) => p.tripId !== trip);
          if (r.reason === 'TRACKER_ACTIVE') {
            pausedUntil.current = Date.now() + TRACKER_PRIORITY_MINUTES * 60_000;
            setState('tracker');
          }
        } else {
          setLastSent(new Date());
          setState((s) => (s === 'tracker' ? 'sharing' : s));
        }
        save(rest);
        setPending(rest.length);
      } catch (err) {
        // No signal: keep everything for later. Other errors: drop the batch's trip so one bad trip cannot block the rest.
        if (!isOffline(err)) {
          const trip = all[0]!.tripId;
          const rest = load().filter((p) => p.tripId !== trip);
          save(rest);
          setPending(rest.length);
        }
      } finally {
        sending = false;
      }
    };
    const t = setInterval(() => void send(), PHONE_GPS_SEND_SECONDS * 1000);
    window.addEventListener('online', send);
    void send();
    return () => {
      clearInterval(t);
      window.removeEventListener('online', send);
    };
  }, []);

  return { state, lastSent, pending };
}

/** Keeps the screen on (so the location keeps updating) while the driver wants it. */
export function useKeepScreenOn(on: boolean) {
  const [supported] = useState(() => 'wakeLock' in navigator);
  useEffect(() => {
    if (!on || !supported) return;
    let lock: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const take = async () => {
      try {
        const l = await (navigator as Navigator & { wakeLock: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock.request('screen');
        if (cancelled) void l.release();
        else lock = l;
      } catch {
        /* battery saver or page hidden: try again when visible */
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void take();
    };
    void take();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release();
    };
  }, [on, supported]);
  return supported;
}
