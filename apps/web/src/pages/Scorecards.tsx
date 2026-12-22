import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { ScoreFactor } from '@viking/domain';
import { api } from '../lib/api';
import { Button, Empty, ErrorNote, Loading, PageHeader } from '../components/ui';
import { PeriodPicker, presetPeriods } from './Profitability';

interface Card { id: string; name: string; trips: number; score: number | null; factors: ScoreFactor[] }

const scoreTone = (s: number | null) => (s === null ? 'text-muted' : s >= 80 ? 'text-route' : s >= 60 ? 'text-[#8a5a00]' : 'text-[#a3341f]');

function Bar({ score }: { score: number | null }) {
  return (
    <div className="h-1.5 w-full rounded-full bg-rule-soft" aria-hidden>
      {score !== null ? <div className={`h-1.5 rounded-full ${score >= 80 ? 'bg-route' : score >= 60 ? 'bg-[#c98a00]' : 'bg-[#a3341f]'}`} style={{ width: `${score}%` }} /> : null}
    </div>
  );
}

export function Scorecards() {
  const [kind, setKind] = useState<'driver' | 'vehicle'>('driver');
  const [period, setPeriod] = useState(() => {
    const p = presetPeriods()[0]!;
    return { from: p.from, to: p.to };
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['scorecards', kind, period], queryFn: () => api<{ items: Card[] }>(`/v1/reports/scorecards?kind=${kind}&from=${period.from}&to=${period.to}`) });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Scorecards"
        description="Each score is built from factors you can see: what was measured, its score out of 100 and the rule. A factor with no data in the period is left out rather than counted against anyone."
      />
      <div className="flex flex-wrap items-end gap-6">
        <div className="flex gap-2" role="group" aria-label="Show">
          <Button variant={kind === 'driver' ? 'primary' : 'secondary'} onClick={() => setKind('driver')}>Drivers</Button>
          <Button variant={kind === 'vehicle' ? 'primary' : 'secondary'} onClick={() => setKind('vehicle')}>Trucks</Button>
        </div>
        <PeriodPicker value={period} onChange={setPeriod} />
      </div>
      {q.isLoading ? <Loading /> : q.error ? <ErrorNote error={q.error} /> : !q.data?.items.length ? (
        <Empty title={kind === 'driver' ? 'No driver activity in this period' : 'No trucks yet'}>Scores appear once trips, fuel and claims are recorded.</Empty>
      ) : (
        <ul className="flex flex-col divide-y divide-rule border-y border-rule">
          {q.data.items.map((c) => {
            const open = openId === c.id;
            return (
              <li key={c.id}>
                <button type="button" aria-expanded={open} onClick={() => setOpenId(open ? null : c.id)} className="grid w-full grid-cols-[4rem_1fr_auto] items-center gap-4 py-3 text-left hover:bg-paper focus-visible:outline-2 focus-visible:outline-route">
                  <span className={`text-[28px] font-semibold tabular-nums ${scoreTone(c.score)}`}>{c.score ?? '–'}</span>
                  <span>
                    <span className="block font-medium">{c.name}</span>
                    <span className="block text-[14px] text-muted">{c.trips} delivered {c.trips === 1 ? 'trip' : 'trips'}</span>
                  </span>
                  <span className="text-[14px] text-route">{open ? 'Hide' : 'How it is scored'}</span>
                </button>
                {open ? (
                  <div className="grid gap-4 pb-5 pl-[5rem] md:grid-cols-2">
                    {c.factors.map((f) => (
                      <div key={f.key} className="flex flex-col gap-1.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="font-medium">{f.label}</span>
                          <span className={`tabular-nums ${scoreTone(f.score)}`}>{f.score === null ? 'No data' : `${f.score} / 100`}</span>
                        </div>
                        <Bar score={f.score} />
                        <p className="text-[14px]">{f.value}</p>
                        <p className="text-[13px] text-muted">{f.rule}. Weight {f.weight}%.</p>
                      </div>
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
