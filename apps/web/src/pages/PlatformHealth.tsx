import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { formatDateTime, formatNumber } from '../lib/format';
import { ErrorNote, Loading, PageHeader, Status, Table, Td } from '../components/ui';

interface Health {
  checkedAt: string;
  database: { ok: boolean; answeredInMs: number };
  outbox: { waiting: number; oldestMinutes: number | null };
  alertChecker: { lastRecordedMinutesAgo: number | null };
  tracking: { lastPositionMinutesAgo: number | null; trucksReporting: number; trucksWithPosition: number };
  messaging: { whatsappConnected: boolean; emailFrom: string | null };
  attention: string[];
  companies: Array<{
    tenantId: string;
    name: string;
    activeVehicles: number;
    trucksWithPosition: number;
    trucksReporting: number;
    lastPositionMinutesAgo: number | null;
    openAlerts: number;
    emergenciesWaiting: number;
    oldestEmergencyMinutes: number | null;
    messagesLast24h: number;
  }>;
}

const ago = (m: number | null) => (m === null ? 'Never' : m < 1 ? 'Just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} days ago`);

/** For Xolnet: whether the platform is working right now, and how each company's trucks are reporting. */
export function PlatformHealth() {
  const health = useQuery({ queryKey: ['platform-health'], queryFn: () => api<Health>('/v1/platform/health'), refetchInterval: 60_000 });
  const h = health.data;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Platform health"
        description="Whether Viking is working right now. Counts only: no company's trips, customers or money are shown here. The page refreshes every minute."
      />
      {health.isLoading ? (
        <Loading />
      ) : health.error ? (
        <ErrorNote error={health.error} />
      ) : h ? (
        <>
          {h.attention.length ? (
            <section className="flex flex-col gap-2 border-l-[3px] border-signal bg-signal-tint px-4 py-3" aria-labelledby="needs-a-look">
              <h2 id="needs-a-look" className="text-[16px] font-semibold">
                Needs a look
              </h2>
              <ul className="flex list-disc flex-col gap-1 pl-5 text-[15px]">
                {h.attention.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </section>
          ) : (
            <p role="status" className="border-l-[3px] border-route bg-route-tint px-4 py-3 text-[15px]">
              Nothing needs a look. Checked {formatDateTime(h.checkedAt)}.
            </p>
          )}
          <dl className="grid grid-cols-2 gap-x-10 gap-y-5 sm:grid-cols-3">
            {(
              [
                ['Database', h.database.ok ? `Answering (${h.database.answeredInMs} ms)` : 'Not answering'],
                ['Events waiting to be passed on', h.outbox.waiting ? `${formatNumber(h.outbox.waiting)}, oldest ${ago(h.outbox.oldestMinutes)}` : 'None'],
                ['Alert checker last recorded', ago(h.alertChecker.lastRecordedMinutesAgo)],
                ['Last position from any truck', ago(h.tracking.lastPositionMinutesAgo)],
                ['Trucks reporting in the last hour', `${formatNumber(h.tracking.trucksReporting)} of ${formatNumber(h.tracking.trucksWithPosition)} that have ever reported`],
                ['Messages', `WhatsApp ${h.messaging.whatsappConnected ? 'connected' : 'not connected'}; email ${h.messaging.emailFrom ? `from ${h.messaging.emailFrom}` : 'not set up'}`],
              ] as Array<[string, string]>
            ).map(([k, v]) => (
              <div key={k}>
                <dt className="text-[13px] text-muted">{k}</dt>
                <dd className="text-[16px] font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          <section className="flex flex-col gap-3" aria-labelledby="by-company">
            <h2 id="by-company" className="text-[20px] font-semibold">
              By company
            </h2>
            <Table head={['Company', 'Active trucks', 'Reporting in the last hour', 'Last position', 'Open alerts', 'SOS or breakdown waiting', 'Messages in 24 hours']}>
              {h.companies.map((co) => (
                <tr key={co.tenantId}>
                  <Td className="font-medium">{co.name}</Td>
                  <Td className="tabular-nums">{formatNumber(co.activeVehicles)}</Td>
                  <Td className="tabular-nums">
                    {formatNumber(co.trucksReporting)} of {formatNumber(co.trucksWithPosition)}
                  </Td>
                  <Td>{ago(co.lastPositionMinutesAgo)}</Td>
                  <Td className="tabular-nums">{formatNumber(co.openAlerts)}</Td>
                  <Td>{co.emergenciesWaiting ? <Status value={`${co.emergenciesWaiting}, oldest ${ago(co.oldestEmergencyMinutes)}`} tone="exception" /> : 'None'}</Td>
                  <Td className="tabular-nums">{formatNumber(co.messagesLast24h)}</Td>
                </tr>
              ))}
            </Table>
          </section>
        </>
      ) : null}
    </div>
  );
}
