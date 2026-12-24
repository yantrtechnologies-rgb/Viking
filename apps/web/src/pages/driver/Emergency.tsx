import { useMutation } from '@tanstack/react-query';
import { Siren, Wrench } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { Button, ErrorNote, Field, Input } from '../../components/ui';

/**
 * Breakdown report and SOS for the crew of a trip. SOS must be pressed and held, so a phone
 * in a pocket does not raise it. Both need signal; without it the driver is told to call.
 */
const HOLD_MS = 2000;

export function Emergency({ tripId, here }: { tripId: string; here: () => Promise<{ lat?: number; lng?: number }> }) {
  const [breakdown, setBreakdown] = useState(false);
  const [note, setNote] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const raise = useMutation({
    mutationFn: async (kind: 'SOS' | 'BREAKDOWN') => {
      const where = await here();
      await api('/v1/emergency', { method: 'POST', body: { tripId, kind, ...(kind === 'BREAKDOWN' && note.trim() ? { note: note.trim() } : {}), ...where } });
      return { kind, located: where.lat != null };
    },
    onSuccess: ({ kind, located }) => {
      const where = located ? 'Your location was sent with it.' : 'Your location could not be read, so call your office and say where you are.';
      setSent(kind === 'SOS' ? `SOS sent to your office. ${where} If you are in danger, also call 112.` : `Breakdown reported to your office. ${where}`);
      setBreakdown(false);
      setNote('');
    },
  });
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  const start = () => {
    if (raise.isPending) return;
    setSent(null);
    setHolding(true);
    timer.current = setTimeout(() => {
      stop();
      raise.mutate('SOS');
    }, HOLD_MS);
  };
  useEffect(() => stop, []);

  return (
    <section className="flex flex-col gap-3 border-t border-rule pt-5">
      <h2 className="text-[18px] font-semibold">Trouble on the road</h2>
      {sent ? (
        <p role="status" className="border-l-4 border-route bg-surface px-3 py-2 text-[15px]">
          {sent}
        </p>
      ) : null}
      {raise.error ? (
        <div role="alert" className="flex flex-col gap-1">
          <ErrorNote error={raise.error} />
          <p className="text-[14px]">It was not sent. If there is no signal, call your office.</p>
        </div>
      ) : null}
      {breakdown ? (
        <form
          className="flex flex-col gap-3 border border-rule bg-surface p-4"
          onSubmit={(e) => {
            e.preventDefault();
            raise.mutate('BREAKDOWN');
          }}
        >
          <Field label="What is wrong?" hint="For example: tyre burst, engine overheating.">
            {(id, d) => <Input id={id} aria-describedby={d} className="h-12" value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Button type="submit" className="h-12" busy={raise.isPending}>
              Tell the office
            </Button>
            <Button type="button" variant="secondary" className="h-12" onClick={() => setBreakdown(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <Button variant="secondary" className="h-12" onClick={() => { setSent(null); setBreakdown(true); }}>
          <Wrench className="size-4" aria-hidden /> Report a breakdown
        </Button>
      )}
      <button
        type="button"
        aria-label="SOS. Press and hold for two seconds to alert your office."
        disabled={raise.isPending}
        onPointerDown={start}
        onPointerUp={stop}
        onPointerLeave={stop}
        onPointerCancel={stop}
        onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) start(); }}
        onKeyUp={stop}
        onContextMenu={(e) => e.preventDefault()}
        className="relative flex h-14 touch-none select-none items-center justify-center gap-2 overflow-hidden border border-signal bg-signal-tint text-[17px] font-semibold text-signal disabled:opacity-55"
      >
        <span aria-hidden className="absolute inset-y-0 left-0 bg-signal/25" style={{ width: holding ? '100%' : '0%', transition: holding ? `width ${HOLD_MS}ms linear` : 'none' }} />
        <Siren className="relative size-5" aria-hidden />
        <span className="relative">{raise.isPending ? 'Sending SOS' : holding ? 'Keep holding' : 'SOS: press and hold'}</span>
      </button>
      <p className="text-[13px] text-muted">SOS is for danger: an accident, a threat or a medical emergency. Hold the button for two seconds.</p>
    </section>
  );
}
