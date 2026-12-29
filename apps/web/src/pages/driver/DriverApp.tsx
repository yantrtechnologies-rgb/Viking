import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, CloudOff, Fuel, LocateFixed, LocateOff, Navigation, ReceiptIndianRupee, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { createBrowserRouter, Link, Navigate, Outlet, RouterProvider, useParams } from 'react-router';
import { CREW_STAGES, TRIP_TRANSITIONS, type TripStatus } from '@viking/domain';
import { api, ApiError, setTokenProvider } from '../../lib/api';
import { driverIdToken, driverSignOut, isSignedIn, signIn, SignInError } from '../../lib/driverAuth';
import { formatDateTime, humanize } from '../../lib/format';
import { SessionProvider, useSession } from '../../lib/session';
import { enqueueMove, isOffline, useStageQueue } from '../../lib/stageQueue';
import { usePhoneGps, useKeepScreenOn, type GpsState } from '../../lib/phoneGps';
import type { Me } from '../../lib/types';
import { Button, ErrorNote, Field, Input, Loading, Plate, Status, cn } from '../../components/ui';
import { TripCargo } from '../Cargo';
import { AddExpense, RecordFuel } from '../Fuel';
import { AttendanceCard, DriverLeave } from './DriverAttendance';
import { Emergency } from './Emergency';

/**
 * The driver app (installable web app at /driver): the driver's own trips, one big button
 * for the next stage, goods and delivery with photos, and fuel and expenses. Stage moves
 * made without signal wait on the phone and are sent when it is back online.
 */

interface TripRow {
  id: string;
  tripNo: string;
  status: TripStatus;
  customerName: string | null;
  registrationNo: string | null;
  plannedStart: string | null;
}

interface TripDetail {
  id: string;
  tripNo: string;
  status: TripStatus;
  goodsSummary: string | null;
  plannedStart: string | null;
  notes: string | null;
  version: number;
  vehicle: { id: string; registrationNo: string; vehicleType: string } | null;
  customer: { id: string; name: string } | null;
  stops: Array<{ id: string; seq: number; kind: string; name: string; address: string | null }>;
  crew: Array<{ userId: string; crewRole: string; fullName: string; phone: string | null }>;
}

const ACTIVE: readonly TripStatus[] = ['ASSIGNED', 'TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING'];

/** The button the driver presses to move the trip into each stage. */
const ACTION: Partial<Record<TripStatus, string>> = {
  TRUCK_ARRIVED: 'I have reached the pickup',
  LOADING: 'Start loading',
  LOADED: 'Loading is finished',
  IN_TRANSIT: 'Start the journey',
  ARRIVED: 'I have reached the delivery point',
  UNLOADING: 'Start unloading',
  UNLOADED: 'Unloading is finished',
};

/** What the driver should do now, for each stage the trip is in. */
const NOW: Partial<Record<TripStatus, string>> = {
  ASSIGNED: 'Drive to the pickup.',
  TRUCK_ARRIVED: 'Wait for loading to start.',
  LOADING: 'Record the goods loaded, with photos, then finish loading.',
  LOADED: 'Start the journey when you leave.',
  IN_TRANSIT: 'Drive to the delivery point.',
  ARRIVED: 'Wait for unloading to start.',
  UNLOADING: 'Record the delivery with the receiver’s name and photos.',
  UNLOADED: 'Trip done. The office will check the delivery.',
};

const nextStage = (s: TripStatus) => TRIP_TRANSITIONS[s].find((n) => CREW_STAGES.includes(n));

function here(): Promise<{ lat?: number; lng?: number }> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({});
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve({}),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60_000 },
    );
  });
}

/** Last copy of each screen's data, so the app still shows the trip without signal. */
async function cached<T>(key: string, path: string): Promise<T> {
  try {
    const data = await api<T>(path);
    localStorage.setItem(`viking.driver.cache.${key}`, JSON.stringify(data));
    return data;
  } catch (err) {
    const saved = localStorage.getItem(`viking.driver.cache.${key}`);
    if (isOffline(err) && saved) return JSON.parse(saved) as T;
    throw err;
  }
}

// ------------------------------------------------------------------ sign-in
function SignIn({ onDone }: { onDone: () => void }) {
  const [company, setCompany] = useState(localStorage.getItem('viking.driver.company') ?? '');
  const [employee, setEmployee] = useState(localStorage.getItem('viking.driver.employee') ?? '');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await signIn(company, employee, pin);
      localStorage.setItem('viking.driver.company', company.trim().toLowerCase());
      localStorage.setItem('viking.driver.employee', employee.trim());
      onDone();
    } catch (err) {
      setError(err instanceof SignInError ? err.message : 'Sign-in failed. Try again.');
      setPin('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="mx-auto flex min-h-dvh max-w-[440px] flex-col justify-center gap-6 px-5 py-10">
      <div>
        <p className="text-[15px] font-semibold text-route">Viking for drivers</p>
        <h1 className="mt-1 text-[28px] font-semibold leading-tight">Sign in</h1>
        <p className="mt-2 text-[15px] text-muted">Use the company code, Employee ID and PIN your office gave you. You stay signed in on this phone.</p>
      </div>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Company code">
          {(id) => <Input id={id} value={company} onChange={(e) => setCompany(e.target.value)} autoCapitalize="none" autoCorrect="off" required className="h-12 text-[17px]" />}
        </Field>
        <Field label="Employee ID">
          {(id) => <Input id={id} value={employee} onChange={(e) => setEmployee(e.target.value)} autoCapitalize="characters" autoCorrect="off" required className="h-12 text-[17px]" />}
        </Field>
        <Field label="PIN" hint="6 digits">
          {(id, d) => (
            <Input
              id={id}
              aria-describedby={d}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              required
              className="h-12 text-[22px] tracking-[0.4em]"
            />
          )}
        </Field>
        {error ? (
          <p role="alert" className="border-l-4 border-signal bg-signal-tint px-3 py-2 text-[15px] text-signal">
            {error}
          </p>
        ) : null}
        <Button type="submit" busy={busy} disabled={pin.length !== 6 || !company.trim() || !employee.trim()} className="h-12 text-[17px]">
          Sign in
        </Button>
      </form>
      <a href="/" className="text-[14px] text-muted underline">
        Office staff or fleet owner? Sign in here
      </a>
      <a href="/privacy" className="text-[14px] text-muted underline">
        Privacy policy
      </a>
    </main>
  );
}

const useMyTrips = () =>
  useQuery({ queryKey: ['driver-trips'], queryFn: () => cached<{ items: TripRow[] }>('trips', '/v1/trips'), refetchInterval: 120_000 });

const GPS_TEXT: Record<GpsState, string> = {
  off: '',
  starting: 'Finding your location…',
  sharing: 'Sharing your location with the office while this trip is under way.',
  denied: 'Location is blocked. In Chrome, tap the lock icon next to the address, then allow Location.',
  unavailable: 'Your location is not available. Turn on Location in the phone settings.',
  tracker: 'The truck’s own GPS tracker is reporting, so your phone’s location is not needed.',
};

function LocationBar({ trip }: { trip: TripRow }) {
  const gps = usePhoneGps(trip.id);
  const [screenOn, setScreenOn] = useState(() => localStorage.getItem('viking.driver.screenOn') === '1');
  const canKeepOn = useKeepScreenOn(screenOn && gps.state === 'sharing');
  const problem = gps.state === 'denied' || gps.state === 'unavailable';
  return (
    <div role="status" className={cn('flex flex-col gap-1.5 px-4 py-2.5 text-[14px]', problem ? 'bg-signal-tint text-signal' : 'bg-route-tint text-route-dark')}>
      <span className="flex items-start gap-2">
        {problem ? <LocateOff className="mt-0.5 size-4 shrink-0" aria-hidden /> : <LocateFixed className="mt-0.5 size-4 shrink-0" aria-hidden />}
        <span>
          {GPS_TEXT[gps.state]}
          {gps.state === 'sharing' && gps.lastSent ? ` Last sent ${gps.lastSent.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}.` : ''}
          {gps.state === 'sharing' && gps.pending > 5 ? ` ${gps.pending} points waiting for signal.` : ''}
        </span>
      </span>
      {gps.state === 'sharing' && canKeepOn ? (
        <label className="flex items-center gap-2 pl-6 text-ink">
          <input
            type="checkbox"
            checked={screenOn}
            onChange={(e) => {
              setScreenOn(e.target.checked);
              localStorage.setItem('viking.driver.screenOn', e.target.checked ? '1' : '0');
            }}
          />
          Keep the screen on while driving (location stops when the screen turns off)
        </label>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ layout
function useInstallPrompt() {
  const [prompt, setPrompt] = useState<(Event & { prompt: () => Promise<void> }) | null>(null);
  useEffect(() => {
    const h = (e: Event) => {
      e.preventDefault();
      setPrompt(e as Event & { prompt: () => Promise<void> });
    };
    window.addEventListener('beforeinstallprompt', h);
    return () => window.removeEventListener('beforeinstallprompt', h);
  }, []);
  return prompt ? () => void prompt.prompt().then(() => setPrompt(null)) : null;
}

function Frame() {
  const { me, signOut } = useSession();
  const qc = useQueryClient();
  const install = useInstallPrompt();
  const [online, setOnline] = useState(navigator.onLine);
  const refresh = useCallback(() => void qc.invalidateQueries(), [qc]);
  const queue = useStageQueue(refresh);
  const trips = useMyTrips();
  const underWay = trips.data?.items.find((t) => ACTIVE.includes(t.status));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return (
    <div className="mx-auto flex min-h-dvh max-w-[560px] flex-col">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-rule bg-surface px-4 py-3">
        <Link to="/driver" className="min-w-0">
          <span className="block truncate text-[17px] font-semibold">{me.fullName}</span>
          <span className="block truncate text-[13px] text-muted">
            Employee ID {me.employeeCode}, {me.tenantName}
          </span>
        </Link>
        <button className="shrink-0 text-[14px] text-route underline" onClick={() => void signOut()}>
          Sign out
        </button>
      </header>
      {underWay ? <LocationBar trip={underWay} /> : null}
      {!online || queue.items.length ? (
        <div role="status" className="flex items-start gap-2 bg-marigold-tint px-4 py-2.5 text-[14px]">
          <CloudOff className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {!online ? 'No signal. ' : ''}
            {queue.items.length
              ? `${queue.items.length} step${queue.items.length === 1 ? '' : 's'} saved on this phone, sent automatically when there is signal.`
              : 'Photos, goods, fuel and expenses need signal; trip steps are saved and sent later.'}
          </span>
        </div>
      ) : null}
      {queue.problems.length ? (
        <div role="alert" className="flex flex-col gap-1 bg-signal-tint px-4 py-2.5 text-[14px] text-signal">
          <span className="font-medium">Some saved steps were not accepted. Call your office:</span>
          {queue.problems.map((p) => (
            <span key={p}>{p}</span>
          ))}
          <button className="self-start underline" onClick={queue.dismiss}>
            Close
          </button>
        </div>
      ) : null}
      {install ? (
        <button onClick={install} className="bg-route px-4 py-2.5 text-left text-[14px] font-medium text-white">
          Add Viking to your home screen, so it opens like an app
        </button>
      ) : null}
      <main className="flex flex-1 flex-col gap-6 px-4 py-5">
        <Outlet />
      </main>
    </div>
  );
}

// ------------------------------------------------------------------ my trips
function MyTrips() {
  const trips = useMyTrips();
  if (trips.isLoading) return <Loading label="Loading your trips" />;
  if (trips.error) return <ErrorNote error={trips.error} />;
  const items = trips.data?.items ?? [];
  const active = items.filter((t) => ACTIVE.includes(t.status));
  const done = items.filter((t) => !ACTIVE.includes(t.status) && t.status !== 'BOOKED').slice(0, 10);
  return (
    <>
      <AttendanceCard />
      <div className="flex items-center justify-between">
        <h1 className="text-[22px] font-semibold">Your trips</h1>
        <button onClick={() => void trips.refetch()} className="flex items-center gap-1.5 text-[14px] text-route" aria-label="Refresh trips">
          <RefreshCw className={cn('size-4', trips.isFetching && 'animate-spin')} aria-hidden /> Refresh
        </button>
      </div>
      {!active.length ? (
        <p className="border border-rule bg-surface px-4 py-6 text-[15px] text-muted">No trip assigned to you right now. When the office assigns one, it appears here.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {active.map((t) => (
            <li key={t.id}>
              <Link to={`/driver/trips/${t.id}`} className="flex flex-col gap-2 border border-rule bg-surface px-4 py-4 active:bg-rule-soft">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[18px] font-semibold tabular-nums">{t.tripNo}</span>
                  {t.registrationNo ? <Plate reg={t.registrationNo} size="sm" /> : null}
                </div>
                <Status value={t.status} tone="progress" />
                <span className="text-[15px]">{NOW[t.status]}</span>
                {t.customerName ? <span className="text-[14px] text-muted">For {t.customerName}</span> : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {done.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-[16px] font-semibold text-muted">Finished</h2>
          <ul className="flex flex-col divide-y divide-rule-soft border-y border-rule">
            {done.map((t) => (
              <li key={t.id}>
                <Link to={`/driver/trips/${t.id}`} className="flex items-center justify-between py-3 text-[15px]">
                  <span className="tabular-nums">{t.tripNo}</span>
                  <span className="text-muted">{humanize(t.status)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

// ------------------------------------------------------------------ one trip
function TripScreen() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const { me } = useSession();
  const trip = useQuery({ queryKey: ['trip', id], queryFn: () => cached<TripDetail>(`trip.${id}`, `/v1/trips/${id}`) });
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<unknown>(null);
  const [savedOffline, setSavedOffline] = useState(false);
  const [sheet, setSheet] = useState<'fuel' | 'expense' | null>(null);

  if (trip.isLoading) return <Loading label="Opening the trip" />;
  if (trip.error || !trip.data) return <ErrorNote error={trip.error ?? new Error('Trip not found')} />;
  const t = trip.data;
  const next = nextStage(t.status);
  const onTrip = t.crew.some((c) => c.userId === me.userId);

  const move = async () => {
    if (!next) return;
    setMoving(true);
    setMoveError(null);
    setSavedOffline(false);
    const where = await here();
    const local = () => {
      enqueueMove({ tripId: t.id, tripNo: t.tripNo, status: next, version: t.version, ...where, at: new Date().toISOString() });
      // Show the new stage straight away; the server confirms it later.
      const updated = { ...t, status: next, version: t.version + 1 };
      qc.setQueryData(['trip', id], updated);
      localStorage.setItem(`viking.driver.cache.trip.${id}`, JSON.stringify(updated));
      setSavedOffline(true);
    };
    try {
      if (!navigator.onLine) local();
      else {
        await api(`/v1/trips/${t.id}/status`, { method: 'POST', body: { status: next, version: t.version, ...where } });
        await Promise.all([qc.invalidateQueries({ queryKey: ['trip', id] }), qc.invalidateQueries({ queryKey: ['driver-trips'] }), qc.invalidateQueries({ queryKey: ['cargo', id] })]);
      }
    } catch (err) {
      if (isOffline(err)) local();
      else {
        setMoveError(err);
        if (err instanceof ApiError && err.status === 409) void trip.refetch();
      }
    } finally {
      setMoving(false);
    }
  };

  return (
    <>
      <Link to="/driver" className="flex items-center gap-1 text-[15px] text-route">
        <ChevronLeft className="size-4" aria-hidden /> Your trips
      </Link>
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-[24px] font-semibold tabular-nums">{t.tripNo}</h1>
          {t.vehicle ? <Plate reg={t.vehicle.registrationNo} /> : null}
        </div>
        <Status value={t.status} tone="progress" />
        {t.customer ? <p className="text-[15px] text-muted">For {t.customer.name}</p> : null}
        {t.goodsSummary ? <p className="text-[15px]">{t.goodsSummary}</p> : null}
        {t.notes ? <p className="border-l-4 border-marigold bg-marigold-tint px-3 py-2 text-[15px]">{t.notes}</p> : null}
      </div>

      {onTrip && next ? (
        <section className="flex flex-col gap-2 border border-ink bg-surface p-4">
          <p className="text-[15px]">{NOW[t.status]}</p>
          <Button busy={moving} onClick={() => void move()} className="h-14 text-[18px]">
            {ACTION[next]}
          </Button>
          <p className="text-[13px] text-muted">Your location is saved with this step.</p>
          {savedOffline ? <p className="text-[14px] text-[#8a5a00]">Saved on this phone. It will be sent when there is signal.</p> : null}
          <ErrorNote error={moveError} />
        </section>
      ) : (
        <p className="text-[15px] text-muted">{NOW[t.status] ?? `This trip is ${humanize(t.status).toLowerCase()}.`}</p>
      )}

      {t.stops.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-[18px] font-semibold">Stops</h2>
          <ol className="flex flex-col divide-y divide-rule-soft border-y border-rule">
            {t.stops.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-muted">{s.kind === 'PICKUP' ? 'Pickup' : s.kind === 'DELIVERY' ? 'Delivery' : 'Stop'}</p>
                  <p className="text-[16px]">{s.name}</p>
                  {s.address ? <p className="text-[14px] text-muted">{s.address}</p> : null}
                </div>
                <a
                  className="flex shrink-0 items-center gap-1.5 border border-route px-3 py-2 text-[14px] font-medium text-route"
                  href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent([s.name, s.address].filter(Boolean).join(', '))}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Navigation className="size-4" aria-hidden /> Directions
                </a>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {onTrip && ACTIVE.concat(['UNLOADED']).includes(t.status) ? (
        <section className="grid grid-cols-2 gap-3">
          {t.vehicle ? (
            <Button variant="secondary" onClick={() => setSheet('fuel')} className="h-12">
              <Fuel className="size-4" aria-hidden /> Fuel filled
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => setSheet('expense')} className="h-12">
            <ReceiptIndianRupee className="size-4" aria-hidden /> Money spent
          </Button>
        </section>
      ) : null}

      <div className="driver-cargo">
        <TripCargo tripId={t.id} status={t.status} stops={t.stops} />
      </div>

      {onTrip && t.vehicle && ACTIVE.concat(['UNLOADED']).includes(t.status) ? <Emergency tripId={t.id} here={here} /> : null}

      {t.plannedStart ? <p className="text-[13px] text-muted">Planned start {formatDateTime(t.plannedStart)}</p> : null}
      {sheet === 'fuel' && t.vehicle ? <RecordFuel tripId={t.id} vehicleId={t.vehicle.id} onClose={() => setSheet(null)} /> : null}
      {sheet === 'expense' ? <AddExpense tripId={t.id} onClose={() => setSheet(null)} /> : null}
    </>
  );
}

// ------------------------------------------------------------------ app
const router = createBrowserRouter([
  {
    element: <Frame />,
    children: [
      { path: '/driver', element: <MyTrips /> },
      { path: '/driver/trips/:id', element: <TripScreen /> },
      { path: '/driver/leave', element: <DriverLeave /> },
      { path: '*', element: <Navigate to="/driver" replace /> },
    ],
  },
]);

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: (n, err) => n < 2 && !(err instanceof ApiError && err.status < 500), refetchOnWindowFocus: true } },
});

function Signed({ onSignedOut }: { onSignedOut: () => void }) {
  const me = useQuery({ queryKey: ['me'], queryFn: () => cached<Me>('me', '/v1/me'), retry: false });
  if (me.isLoading) return <Loading label="Opening Viking" />;
  if (me.error || !me.data) {
    const err = me.error;
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      return (
        <main className="mx-auto flex max-w-[440px] flex-col gap-4 px-5 py-16">
          <h1 className="text-[22px] font-semibold">You can't use the driver app with this login</h1>
          <ErrorNote error={err} />
          <Button
            variant="secondary"
            onClick={() => {
              driverSignOut();
              onSignedOut();
            }}
          >
            Sign in again
          </Button>
        </main>
      );
    }
    return <ErrorNote error={err} />;
  }
  return (
    <SessionProvider
      me={me.data}
      onSignOut={async () => {
        driverSignOut();
        onSignedOut();
      }}
    >
      <RouterProvider router={router} />
    </SessionProvider>
  );
}

/** Call before the first render, so every request carries the driver's token. */
export function installDriverTokens(): void {
  setTokenProvider(driverIdToken);
}

export function DriverApp() {
  const [signedIn, setSignedIn] = useState(isSignedIn);
  useEffect(() => {
    // Installable app with the app shell kept on the phone.
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = '/driver.webmanifest';
    document.head.appendChild(link);
    document.title = 'Viking for drivers';
    if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }, []);
  return (
    <QueryClientProvider client={queryClient}>
      {signedIn ? (
        <Signed
          onSignedOut={() => {
            queryClient.clear();
            setSignedIn(false);
          }}
        />
      ) : (
        <SignIn onDone={() => setSignedIn(true)} />
      )}
    </QueryClientProvider>
  );
}
