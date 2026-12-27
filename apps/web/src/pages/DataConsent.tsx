import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useSave } from '../lib/form';
import { useSession } from '../lib/session';
import { Button, ErrorNote, Field, Input, Sheet, Status } from '../components/ui';

interface ConsentRow {
  id: string;
  basis: string;
  givenByFleetOwner: boolean;
  givenAt: string;
  givenByName: string | null;
  withdrawnAt: string | null;
  withdrawnReason: string | null;
}
interface Consent {
  needed: boolean;
  sharing: boolean;
  active: ConsentRow | null;
  history: ConsentRow[];
}

/**
 * On a truck's page: whether its position may be taken from a company-wide GPS connection.
 * The company's own trucks need nobody's agreement; a fleet owner's truck needs its owner's.
 */
export function VehicleDataConsent({ vehicleId }: { vehicleId: string }) {
  const { me } = useSession();
  const consent = useQuery({ queryKey: ['data-consent', vehicleId], queryFn: () => api<Consent>(`/v1/vehicles/${vehicleId}/data-consent`) });
  const [form, setForm] = useState<'give' | 'withdraw' | null>(null);
  const c = consent.data;
  if (consent.error) return <ErrorNote error={consent.error} />;
  if (!c || !c.needed) return null;
  const owner = Boolean(me.fleetOwnerId);

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[20px] font-semibold">Sharing this truck&apos;s position</h2>
        {c.active ? (
          <Button variant="secondary" onClick={() => setForm('withdraw')}>
            Withdraw consent
          </Button>
        ) : (
          <Button onClick={() => setForm('give')}>{owner ? 'Agree to share' : 'Record the owner\u2019s consent'}</Button>
        )}
      </div>
      <p className="max-w-[68ch] text-[15px] text-ink-soft">
        {owner
          ? 'This is your truck. The transport company can take its position from its own GPS connections only if you agree. A connection you set up yourself, and a tracker fitted on the truck, are not affected.'
          : 'This truck belongs to a fleet owner. A GPS connection for the whole company feeds it only once the owner has agreed. The owner\u2019s own connection and a tracker registered on the truck are not affected.'}
      </p>
      <div className="flex items-center gap-3">
        <Status value={c.sharing ? 'Owner has agreed' : 'Waiting for the owner\u2019s consent'} tone={c.sharing ? 'done' : 'attention'} />
        {c.active ? (
          <span className="text-[14px] text-muted">
            {c.active.givenByFleetOwner ? 'Given by the owner' : 'Recorded by the company'}
            {c.active.givenByName ? ` (${c.active.givenByName})` : ''} on {formatDateTime(c.active.givenAt)}
          </span>
        ) : null}
      </div>
      {c.active ? <p className="max-w-[68ch] border-l-[3px] border-rule pl-3 text-[15px]">{c.active.basis}</p> : null}
      {c.history.some((h) => h.withdrawnAt) ? (
        <ul className="max-w-[68ch] text-[14px] text-muted">
          {c.history
            .filter((h) => h.withdrawnAt)
            .map((h) => (
              <li key={h.id}>
                Agreed on {formatDateTime(h.givenAt)}, withdrawn on {formatDateTime(h.withdrawnAt!)}: {h.withdrawnReason}
              </li>
            ))}
        </ul>
      ) : null}
      {form ? <ConsentForm vehicleId={vehicleId} mode={form} owner={owner} onClose={() => setForm(null)} /> : null}
    </section>
  );
}

function ConsentForm({ vehicleId, mode, owner, onClose }: { vehicleId: string; mode: 'give' | 'withdraw'; owner: boolean; onClose: () => void }) {
  const giving = mode === 'give';
  const [text, setText] = useState(giving && owner ? 'I agree that this truck\u2019s position may be shared with the transport company.' : '');
  const save = useSave<object>('POST', `/v1/vehicles/${vehicleId}/data-consent${giving ? '' : '/withdraw'}`, [['data-consent', vehicleId]], onClose);
  const submit = () => save.mutate(giving ? { basis: text } : { reason: text });
  return (
    <Sheet
      open
      title={giving ? (owner ? 'Agree to share this truck\u2019s position' : 'Record the owner\u2019s consent') : 'Withdraw consent'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} variant={giving ? 'primary' : 'danger'} onClick={submit}>
            {giving ? (owner ? 'I agree' : 'Record consent') : 'Withdraw consent'}
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field
          label={giving ? (owner ? 'Your agreement, in your words' : 'How the owner agreed') : 'Reason'}
          hint={
            giving
              ? owner
                ? 'This is recorded with your name and the time.'
                : 'Say where the agreement is written down, for example "Clause 9 of the lease dated 1 April 2026". It is recorded with your name and the time.'
              : 'Company-wide GPS connections stop feeding this truck at once. Positions already stored are kept.'
          }
          error={save.errors[giving ? 'basis' : 'reason']}
        >
          {(id, d) => <Input id={id} aria-describedby={d} value={text} onChange={(e) => setText(e.target.value)} required />}
        </Field>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}
