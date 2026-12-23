import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { formatDate, formatRupees } from '../lib/format';
import { Empty, ErrorNote, Loading, PageHeader } from '../components/ui';

interface InboxItem {
  id: string;
  title: string;
  detail: string;
  amount: number | null;
  at: string | null;
  href: string;
}
interface InboxGroup {
  key: string;
  title: string;
  action: string;
  count: number;
  amount: number | null;
  href: string;
  items: InboxItem[];
}
export interface InboxData {
  total: number;
  groups: InboxGroup[];
}

export const inboxQuery = { queryKey: ['inbox'], queryFn: () => api<InboxData>('/v1/inbox'), refetchInterval: 120_000 };

/** The number shown beside "Inbox" in the menu; nothing while it loads or when there is nothing to do. */
export function useInboxCount(enabled: boolean): number {
  const q = useQuery({ ...inboxQuery, enabled });
  return q.data?.total ?? 0;
}

export function Inbox() {
  const q = useQuery(inboxQuery);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Inbox" description="Everything waiting on you, across trips, costs, billing and the fleet. Open an item to act on it." />
      {q.isLoading ? <Loading /> : null}
      <ErrorNote error={q.error} />
      {q.data && q.data.groups.length === 0 ? (
        <Empty title="Nothing is waiting on you">New fuel bills, deliveries to verify, invoices to issue and expiring papers will show up here.</Empty>
      ) : null}
      {q.data?.groups.map((g) => (
        <section key={g.key} aria-labelledby={`inbox-${g.key}`} className="border border-rule bg-surface">
          <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b border-rule px-5 py-4">
            <div>
              <h2 id={`inbox-${g.key}`} className="text-[17px] font-semibold">
                {g.title} <span className="font-plate text-[15px] text-muted">({g.count})</span>
              </h2>
              <p className="text-[14px] text-muted">{g.action}</p>
            </div>
            <div className="flex items-baseline gap-5">
              {g.amount ? <span className="font-plate text-[15px] tabular-nums">{formatRupees(g.amount)}</span> : null}
              <Link to={g.href} className="text-[14px] font-medium text-route hover:underline">
                See all
              </Link>
            </div>
          </header>
          <ul className="divide-y divide-rule">
            {g.items.map((i) => (
              <li key={i.id}>
                <Link to={i.href} className="flex items-baseline justify-between gap-4 px-5 py-3 hover:bg-paper focus-visible:bg-paper">
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-medium">{i.title}</span>
                    {i.detail ? <span className="block truncate text-[13px] text-muted">{i.detail}</span> : null}
                  </span>
                  <span className="shrink-0 text-right">
                    {i.amount != null ? <span className="block font-plate text-[14px] tabular-nums">{formatRupees(i.amount)}</span> : null}
                    {i.at ? <span className="block text-[13px] text-muted">{formatDate(i.at)}</span> : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {g.count > g.items.length ? (
            <p className="border-t border-rule px-5 py-2.5 text-[14px] text-muted">
              And {g.count - g.items.length} more.{' '}
              <Link to={g.href} className="text-route hover:underline">
                See them all
              </Link>
            </p>
          ) : null}
        </section>
      ))}
    </div>
  );
}
