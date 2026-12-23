import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { useSave } from '../lib/form';
import { formatDateTime } from '../lib/format';
import { useSession } from '../lib/session';
import { Button, ErrorNote, Select, Status, Table, Td } from '../components/ui';

interface LinkRow {
  id: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  viewCount: number;
  lastViewedAt: string | null;
  createdByName: string | null;
  active: boolean;
}
interface Created {
  id: string;
  tripNo: string;
  expiresAt: string;
  token: string;
}

/** On a trip: give the customer a link to follow the consignment, and withdraw it. */
export function TripTracking({ tripId, status }: { tripId: string; status: string }) {
  const { can, me } = useSession();
  const qc = useQueryClient();
  const [days, setDays] = useState('7');
  const [created, setCreated] = useState<Created | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokeError, setRevokeError] = useState<unknown>(null);
  const links = useQuery({ queryKey: ['tracking-links', tripId], queryFn: () => api<{ items: LinkRow[] }>(`/v1/trips/${tripId}/tracking-links`) });
  const create = useSave<{ expiresInDays: number }, Created>('POST', `/v1/trips/${tripId}/tracking-links`, [['tracking-links', tripId]], (r) => {
    setCreated(r);
    setCopied(false);
  });
  if (me.fleetOwnerId || status === 'CANCELLED') return null;
  const editable = can('trip:write');
  const url = created ? `${location.origin}/track/${created.token}` : '';
  const message = created ? `Track consignment ${created.tripNo}: ${url}` : '';

  const copy = async () => {
    await navigator.clipboard.writeText(url);
    setCopied(true);
  };
  const revoke = async (id: string) => {
    if (!window.confirm('Withdraw this link? Anyone who has it will no longer be able to open it.')) return;
    try {
      setRevokeError(null);
      await api(`/v1/tracking-links/${id}/revoke`, { method: 'POST', body: {} });
      if (created?.id === id) setCreated(null);
      await qc.invalidateQueries({ queryKey: ['tracking-links', tripId] });
    } catch (e) {
      setRevokeError(e);
    }
  };

  const items = links.data?.items ?? [];
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-[20px] font-semibold">Share with the customer</h2>
        <p className="text-[14px] text-muted">A link the customer can open without an account to see the stage, stops and, while the goods are on the truck, where it is. Freight, costs and crew are never shown.</p>
      </div>
      {editable ? (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={`days-${tripId}`} className="text-[14px] text-muted">
            Link works for
          </label>
          <Select id={`days-${tripId}`} className="w-auto" value={days} onChange={(e) => setDays(e.target.value)}>
            {[1, 3, 7, 14, 30].map((d) => (
              <option key={d} value={d}>
                {d} {d === 1 ? 'day' : 'days'}
              </option>
            ))}
          </Select>
          <Button variant="secondary" busy={create.isPending} onClick={() => create.mutate({ expiresInDays: Number(days) })}>
            Create tracking link
          </Button>
        </div>
      ) : null}
      <ErrorNote error={create.error} />
      {created ? (
        <div className="flex flex-col gap-2 border border-route bg-route-tint p-4">
          <p className="text-[14px] font-medium">Copy the link now. For safety it is shown only once; you can always create another.</p>
          <input readOnly aria-label="Tracking link" value={url} className="w-full border border-rule bg-white px-3 py-2 font-mono text-[13px]" onFocus={(e) => e.currentTarget.select()} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={copy}>{copied ? 'Copied' : 'Copy link'}</Button>
            <a className="inline-flex items-center border border-rule bg-white px-3 py-1.5 text-[14px] font-medium" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
              Send on WhatsApp
            </a>
          </div>
        </div>
      ) : null}
      <ErrorNote error={revokeError ?? links.error} />
      {items.length ? (
        <Table head={['Created', 'Works until', 'Opened', '', '']}>
          {items.map((l) => (
            <tr key={l.id}>
              <Td>
                <div className="flex flex-col">
                  <span>{formatDateTime(l.createdAt)}</span>
                  {l.createdByName ? <span className="text-[13px] text-muted">by {l.createdByName}</span> : null}
                </div>
              </Td>
              <Td>{formatDateTime(l.expiresAt)}</Td>
              <Td>{l.viewCount ? `${l.viewCount} ${l.viewCount === 1 ? 'time' : 'times'}, last ${formatDateTime(l.lastViewedAt!)}` : <span className="text-muted">Not yet</span>}</Td>
              <Td>{l.active ? <Status value="Working" tone="done" /> : <Status value={l.revokedAt ? 'Withdrawn' : 'Expired'} tone="neutral" />}</Td>
              <Td>
                {editable && l.active ? (
                  <Button variant="ghost" onClick={() => revoke(l.id)}>
                    Withdraw
                  </Button>
                ) : null}
              </Td>
            </tr>
          ))}
        </Table>
      ) : null}
    </section>
  );
}
