import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { formatDateTime, formatNumber } from '../lib/format';
import { ErrorNote, Loading, Select } from '../components/ui';

interface FuelEvent {
  at: string;
  until: string;
  from: number;
  to: number;
  amount: number;
  lat: number;
  lng: number;
  entry?: { id: string; litres: number; differenceLitres: number; withinTolerance: boolean; stationName: string | null } | null;
}

interface FuelReport {
  hasData: boolean;
  unit: 'LITRES' | 'PERCENT';
  readings: number;
  from: string | null;
  to: string | null;
  startLevel: number | null;
  endLevel: number | null;
  fills: FuelEvent[];
  drops: FuelEvent[];
  usedLitres: number | null;
  distanceKm: number | null;
  distanceFrom: 'ODOMETER' | 'GPS' | null;
  kmPerLitre: number | null;
  series: Array<{ ts: string; level: number }>;
  unmatchedEntries: Array<{ id: string; filledAt: string; litres: number; stationName: string | null }> | null;
  expectedKmpl: number | null;
  vehicle: { fuelTankLitres: number | null };
}

const PERIODS: Array<[number, string]> = [
  [24, 'Last 24 hours'],
  [72, 'Last 3 days'],
  [168, 'Last 7 days'],
];

/** On a truck's page: the tank level reported by its tracker, with fills, sudden drops and mileage. */
export function FuelSensor({ vehicleId }: { vehicleId: string }) {
  const [hours, setHours] = useState(72);
  const fuel = useQuery({ queryKey: ['fuel-sensor', vehicleId, hours], queryFn: () => api<FuelReport>(`/v1/vehicles/${vehicleId}/fuel-sensor?hours=${hours}`) });
  const r = fuel.data;
  const u = r?.unit === 'PERCENT' ? '%' : ' L';
  const amount = (n: number) => `${formatNumber(n)}${u}`;

  return (
    <section className="flex flex-col gap-4" aria-labelledby="fuel-sensor">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="fuel-sensor" className="text-[20px] font-semibold">
          Fuel from the tracker
        </h2>
        <Select aria-label="Period" className="w-auto" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
          {PERIODS.map(([h, label]) => (
            <option key={h} value={h}>
              {label}
            </option>
          ))}
        </Select>
      </div>
      {fuel.isLoading ? (
        <Loading />
      ) : fuel.error ? (
        <ErrorNote error={fuel.error} />
      ) : !r?.hasData ? (
        <p className="max-w-[68ch] text-[15px] text-muted">
          This truck&apos;s tracker sent no tank readings in this period. Fuel readings come only from trackers with a fuel sensor, through a GPS connection that is set up to read them.
        </p>
      ) : (
        <>
          <p className="max-w-[68ch] text-[15px] text-ink-soft">
            From {formatNumber(r.readings)} tank readings between {formatDateTime(r.from!)} and {formatDateTime(r.to!)}. A tank sensor swings on slopes and under braking, so treat these as figures to check, not as proof.
            {r.unit === 'PERCENT' ? ' Add the tank size to this truck to see litres and mileage.' : ''}
          </p>
          <dl className="grid grid-cols-2 gap-x-10 gap-y-4 sm:grid-cols-4">
            {(
              [
                ['In the tank now', amount(r.endLevel!)],
                ['Filled', r.fills.length ? `${amount(r.fills.reduce((a, f) => a + f.amount, 0))} in ${r.fills.length} ${r.fills.length === 1 ? 'fill' : 'fills'}` : 'No fills seen'],
                ['Used by the engine', r.usedLitres === null ? 'Needs the tank size' : `${formatNumber(r.usedLitres)} L`],
                ['Distance', r.distanceKm === null ? 'Not known' : `${formatNumber(r.distanceKm)} km (${r.distanceFrom === 'ODOMETER' ? 'odometer' : 'GPS'})`],
                ['Mileage', r.kmPerLitre === null ? 'Too little driving to say' : `${r.kmPerLitre} km per litre`],
                ['Expected mileage', r.expectedKmpl ? `${r.expectedKmpl} km per litre` : 'Not set on this truck'],
                ['Sudden drops', r.drops.length ? `${r.drops.length} to check` : 'None'],
              ] as Array<[string, string]>
            ).map(([k, v]) => (
              <div key={k}>
                <dt className="text-[13px] text-muted">{k}</dt>
                <dd className="text-[17px] font-medium tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          <LevelChart report={r} unit={u} />
          {r.drops.length ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-[16px] font-semibold">Sudden drops to check</h3>
              <p className="max-w-[68ch] text-[14px] text-muted">The level fell faster than an engine burns fuel while the truck stood still. It may be a sensor swing, or fuel taken out. Ask the driver before deciding.</p>
              <ul className="flex flex-col divide-y divide-rule-soft border-y border-rule-soft">
                {r.drops.map((d) => (
                  <li key={d.at} className="flex flex-wrap items-baseline justify-between gap-3 py-2 text-[15px]">
                    <span className="tabular-nums">{formatDateTime(d.at)}</span>
                    <span className="font-medium tabular-nums text-signal">
                      Down {amount(d.amount)} ({amount(d.from)} to {amount(d.to)})
                    </span>
                    <a className="text-route underline" href={`https://www.openstreetmap.org/?mlat=${d.lat}&mlon=${d.lng}#map=15/${d.lat}/${d.lng}`} target="_blank" rel="noreferrer">
                      Where
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {r.fills.length ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-[16px] font-semibold">Fills seen by the sensor</h3>
              <ul className="flex flex-col divide-y divide-rule-soft border-y border-rule-soft">
                {r.fills.map((f) => (
                  <li key={f.at} className="flex flex-wrap items-baseline justify-between gap-3 py-2 text-[15px]">
                    <span className="tabular-nums">{formatDateTime(f.at)}</span>
                    <span className="font-medium tabular-nums">Up {amount(f.amount)}</span>
                    <span className={f.entry === null ? 'text-signal' : f.entry && !f.entry.withinTolerance ? 'text-signal' : 'text-muted'}>
                      {f.entry === undefined
                        ? ''
                        : f.entry === null
                          ? 'No fuel entry recorded near this time'
                          : f.entry.withinTolerance
                            ? `Matches the entry of ${formatNumber(f.entry.litres)} L${f.entry.stationName ? ` at ${f.entry.stationName}` : ''}`
                            : `Entry says ${formatNumber(f.entry.litres)} L: ${formatNumber(Math.abs(f.entry.differenceLitres))} L ${f.entry.differenceLitres > 0 ? 'more' : 'less'} than the sensor saw`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {r.unmatchedEntries?.length ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-[16px] font-semibold">Fuel entries the sensor did not see</h3>
              <ul className="flex flex-col divide-y divide-rule-soft border-y border-rule-soft">
                {r.unmatchedEntries.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-3 py-2 text-[15px]">
                    <span className="tabular-nums">{formatDateTime(e.filledAt)}</span>
                    <span className="font-medium tabular-nums">{formatNumber(e.litres)} L</span>
                    <span className="text-muted">{e.stationName ?? ''}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

/** The level over time as a plain line, with fills and drops marked. */
function LevelChart({ report, unit }: { report: FuelReport; unit: string }) {
  const s = report.series;
  if (s.length < 2) return null;
  const W = 720;
  const H = 180;
  const pad = { l: 44, r: 12, t: 12, b: 24 };
  const t0 = Date.parse(s[0]!.ts);
  const t1 = Date.parse(s.at(-1)!.ts);
  const top = report.unit === 'PERCENT' ? 100 : Math.max(report.vehicle.fuelTankLitres ?? 0, ...s.map((p) => p.level)) || 1;
  const x = (ts: string) => pad.l + ((Date.parse(ts) - t0) / Math.max(1, t1 - t0)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v / top) * (H - pad.t - pad.b);
  const line = s.map((p, i) => `${i ? 'L' : 'M'}${x(p.ts).toFixed(1)},${y(p.level).toFixed(1)}`).join(' ');
  return (
    <figure className="flex flex-col gap-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[720px] border border-rule bg-surface" role="img" aria-label={`Tank level from ${formatDateTime(s[0]!.ts)} to ${formatDateTime(s.at(-1)!.ts)}`}>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={pad.l} x2={W - pad.r} y1={y(top * f)} y2={y(top * f)} stroke="currentColor" className="text-rule" strokeWidth="1" />
            <text x={pad.l - 6} y={y(top * f) + 4} textAnchor="end" className="fill-current text-muted" fontSize="11">
              {Math.round(top * f)}
              {unit.trim()}
            </text>
          </g>
        ))}
        <path d={line} fill="none" stroke="#1e5b3f" strokeWidth="2" />
        {report.fills.map((f) => (
          <circle key={`f${f.at}`} cx={x(f.until)} cy={y(f.to)} r="4" fill="#2c5e9e" />
        ))}
        {report.drops.map((d) => (
          <circle key={`d${d.at}`} cx={x(d.until)} cy={y(d.to)} r="4" fill="#b3261e" />
        ))}
        <text x={pad.l} y={H - 6} className="fill-current text-muted" fontSize="11">
          {formatDateTime(s[0]!.ts)}
        </text>
        <text x={W - pad.r} y={H - 6} textAnchor="end" className="fill-current text-muted" fontSize="11">
          {formatDateTime(s.at(-1)!.ts)}
        </text>
      </svg>
      <figcaption className="flex flex-wrap gap-4 text-[13px] text-muted">
        <span>
          <span className="mr-1 inline-block size-2 rounded-full" style={{ background: '#2c5e9e' }} />
          Fill
        </span>
        <span>
          <span className="mr-1 inline-block size-2 rounded-full" style={{ background: '#b3261e' }} />
          Sudden drop
        </span>
      </figcaption>
    </figure>
  );
}
