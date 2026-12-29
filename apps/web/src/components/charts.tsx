import { useEffect, useState } from 'react';

export interface BarPoint {
  key: string;
  /** Short label for the axis, for example "12" or "Dec". */
  axis: string;
  /** Full label for the readout and the table, for example "12 Dec". */
  label: string;
  value: number;
}

/** A round number at or above the largest value, so the top gridline is easy to read. */
function niceMax(max: number): number {
  if (max <= 0) return 1;
  if (max <= 5) return Math.ceil(max);
  const pow = 10 ** Math.floor(Math.log10(max));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * pow >= max) ?? 10;
  return step * pow;
}

/**
 * One series over time as bars. Pointing at, tapping or tabbing to a bar shows its value in the
 * line above the chart; with nothing chosen that line shows the total. A table of the same
 * numbers is there for screen readers.
 */
export function BarChart({
  title,
  points,
  format,
  totalLabel,
  height = 190,
}: {
  title: string;
  points: BarPoint[];
  format: (n: number) => string;
  /** Says what the total is, for example "delivered in this period". */
  totalLabel: string;
  height?: number;
}) {
  const [active, setActive] = useState<string | null>(null);
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setGrown(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const max = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const total = points.reduce((s, p) => s + p.value, 0);
  const chosen = points.find((p) => p.key === active);
  const every = Math.max(1, Math.ceil(points.length / 7));
  const lines = [1, 0.5, 0];
  return (
    <figure className="m-0 flex flex-col gap-3">
      <figcaption className="flex min-h-[44px] flex-wrap items-baseline gap-x-3 gap-y-0.5" aria-live="polite">
        <span className="text-[26px] font-semibold leading-none tabular-nums">{format(chosen ? chosen.value : total)}</span>
        <span className="text-[14px] text-muted">{chosen ? chosen.label : totalLabel}</span>
      </figcaption>
      <div className="flex gap-2" aria-hidden>
        <div className="relative w-[52px] shrink-0 text-right text-[12px] tabular-nums text-muted" style={{ height }}>
          {lines.map((f) => (
            <span key={f} className="absolute right-0 -translate-y-1/2 leading-none" style={{ top: `${(1 - f) * 100}%` }}>
              {format(max * f)}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative" style={{ height }} onMouseLeave={() => setActive(null)}>
            {lines.map((f) => (
              <div key={f} className={`absolute inset-x-0 border-t ${f === 0 ? 'border-rule' : 'border-dashed border-rule-soft'}`} style={{ top: `${(1 - f) * 100}%` }} />
            ))}
            <div className="absolute inset-0 flex items-end gap-[2px]">
              {points.map((p) => {
                const on = p.key === active;
                return (
                  <button
                    key={p.key}
                    type="button"
                    tabIndex={-1}
                    onMouseEnter={() => setActive(p.key)}
                    onFocus={() => setActive(p.key)}
                    onBlur={() => setActive(null)}
                    onClick={() => setActive(on ? null : p.key)}
                    className="group flex h-full min-w-0 flex-1 cursor-default items-end justify-center border-0 bg-transparent p-0"
                  >
                    <span
                      className={`block w-full max-w-[30px] rounded-t-[4px] transition-[height] duration-500 ease-out motion-reduce:transition-none ${on ? 'bg-ink' : p.value ? 'bg-route' : 'bg-rule'}`}
                      style={{ height: grown ? (p.value ? `max(3px, ${(p.value / max) * 100}%)` : '2px') : '0%' }}
                    />
                  </button>
                );
              })}
            </div>
          </div>
          <div className="mt-1.5 flex gap-[2px] text-[12px] tabular-nums text-muted">
            {points.map((p, i) => (
              <span key={p.key} className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center">
                {i % every === 0 ? p.axis : ''}
              </span>
            ))}
          </div>
        </div>
      </div>
      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Period</th>
            <th scope="col">{title}</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.key}>
              <th scope="row">{p.label}</th>
              <td>{format(p.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

export interface Segment {
  label: string;
  value: number;
  /** A Tailwind background class from the status colours. */
  tone: string;
}

/** Parts of a whole as one bar, with every part named and counted beneath it. */
export function SegmentBar({ segments, label }: { segments: Segment[]; label: string }) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  const shown = segments.filter((s) => s.value > 0);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex h-3 gap-[2px] overflow-hidden rounded-full bg-rule-soft" role="img" aria-label={`${label}: ${segments.map((s) => `${s.value} ${s.label}`).join(', ')}`}>
        {shown.map((s) => (
          <span key={s.label} className={`h-full ${s.tone}`} style={{ width: `${(s.value / (total || 1)) * 100}%` }} />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-[14px]">
        {segments.map((s) => (
          <li key={s.label} className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${s.tone}`} aria-hidden />
            <span className="font-semibold tabular-nums">{s.value}</span>
            <span className="text-muted">{s.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** How much of a target has been reached, as a filled track with the figures in words. */
export function Meter({ value, of, children }: { value: number; of: number; children: React.ReactNode }) {
  const pct = of > 0 ? Math.min(100, Math.round((value / of) * 100)) : 0;
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setGrown(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[15px] text-muted">{children}</p>
        <p className="text-[22px] font-semibold leading-none tabular-nums">{of > 0 ? `${pct}%` : '–'}</p>
      </div>
      <div className="h-3 overflow-hidden rounded-full bg-rule-soft" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <div className="h-full rounded-full bg-route transition-[width] duration-700 ease-out motion-reduce:transition-none" style={{ width: grown ? `${pct}%` : '0%' }} />
      </div>
    </div>
  );
}
