import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { useSave } from '../lib/form';
import { formatDateTime } from '../lib/format';
import { useSession } from '../lib/session';
import type { Customer } from '../lib/types';
import { Button, ErrorNote, Loading, Select, Sheet, Status } from '../components/ui';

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
  customerName: string;
  expiresAt: string;
  token: string;
}

/** For one customer: create a link to their own page of consignments and dues, and withdraw it. */
export function CustomerPortalLinks({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const [days, setDays] = useState('30');
  const [created, setCreated] = useState<Created | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokeError, setRevokeError] = useState<unknown>(null);
  const key = ['portal-links', customer.id];
  const links = useQuery({ queryKey: key, queryFn: () => api<{ items: LinkRow[] }>(`/v1/customers/${customer.id}/portal-links`) });
  const create = useSave<{ expiresInDays: number }, Created>('POST', `/v1/customers/${customer.id}/portal-links`, [key], (r) => {
    setCreated(r);
    setCopied(false);
  });
  const editable = can('customer:write');
  const url = created ? `${location.origin}/portal/${created.token}` : '';
  const message = created ? `Your consignments and invoices with us: ${url}` : '';

  const revoke = async (id: string) => {
    if (!window.confirm('Withdraw this link? Anyone who has it will no longer be able to open it.')) return;
    try {
      setRevokeError(null);
      await api(`/v1/portal-links/${id}/revoke`, { method: 'POST', body: {} });
      if (created?.id === id) setCreated(null);
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      setRevokeError(e);
    }
  };

  return (
    <Sheet open title={`Customer page: ${customer.name}`} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="text-[14px] text-muted">
          A link this customer can open without an account. It shows their consignments under way, what was delivered in the last 60 days, and their unpaid invoices. Freight for each trip, your costs, the crew and other customers are never shown.
        </p>
        <p className="text-[14px]">Anyone who has the link can open it, so send it only to the person at the customer who should see their invoices.</p>
        {editable ? (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="portal-days" className="text-[14px] text-muted">
              Link works for
            </label>
            <Select id="portal-days" className="w-auto" value={days} onChange={(e) => setDays(e.target.value)}>
              {[7, 30, 60, 90].map((d) => (
                <option key={d} value={d}>
                  {d} days
                </option>
              ))}
            </Select>
            <Button busy={create.isPending} onClick={() => create.mutate({ expiresInDays: Number(days) })}>
              Create link
            </Button>
          </div>
        ) : null}
        <ErrorNote error={create.error} />
        {created ? (
          <div className="flex flex-col gap-2 border border-route bg-route-tint p-4">
            <p className="text-[14px] font-medium">Copy the link now. For safety it is shown only once; you can always create another.</p>
            <input readOnly aria-label="Customer page link" value={url} className="w-full border border-rule bg-white px-3 py-2 font-mono text-[13px]" onFocus={(e) => e.currentTarget.select()} />
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={async () => {
                  await navigator.clipboard.writeText(url);
                  setCopied(true);
                }}
              >
                {copied ? 'Copied' : 'Copy link'}
              </Button>
              <a className="inline-flex items-center border border-rule bg-white px-3 py-1.5 text-[14px] font-medium" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
                Send on WhatsApp
              </a>
            </div>
          </div>
        ) : null}
        <ErrorNote error={revokeError ?? links.error} />
        {links.isLoading ? (
          <Loading />
        ) : links.data?.items.length ? (
          <ul className="flex flex-col divide-y divide-rule border border-rule">
            {links.data.items.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-[14px]">
                <span className="flex flex-col">
                  <span>
                    Created {formatDateTime(l.createdAt)}
                    {l.createdByName ? ` by ${l.createdByName}` : ''}
                  </span>
                  <span className="text-[13px] text-muted">
                    Works until {formatDateTime(l.expiresAt)}. {l.viewCount ? `Opened ${l.viewCount} ${l.viewCount === 1 ? 'time' : 'times'}, last ${formatDateTime(l.lastViewedAt!)}` : 'Not opened yet'}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  {l.active ? <Status value="Working" tone="done" /> : <Status value={l.revokedAt ? 'Withdrawn' : 'Expired'} tone="neutral" />}
                  {editable && l.active ? (
                    <Button variant="ghost" onClick={() => revoke(l.id)}>
                      Withdraw
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[14px] text-muted">No links yet for this customer.</p>
        )}
      </div>
    </Sheet>
  );
}
