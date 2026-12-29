import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { daysUntil, formatDate, humanize } from '../lib/format';
import { useSession } from '../lib/session';
import type { AuditEntry, ExpiringDocument } from '../lib/types';
import { Empty, ErrorNote, Loading, PageHeader, Plate, Status, Table, Td } from '../components/ui';
import { useVehicles } from './Vehicles';
import { BusinessSummary } from './BusinessSummary';
import { FleetMapCard } from '../components/FleetMapCard';
import { SegmentBar } from '../components/charts';

/**
 * The first screen for company staff: what needs attention today. Counts come from the
 * live fleet; anything that is not recorded yet is left out rather than shown as zero.
 */
export function Overview() {
  const { me, can } = useSession();
  const vehicles = useVehicles();
  const expiring = useQuery({
    queryKey: ['expiring'],
    queryFn: () => api<{ items: ExpiringDocument[] }>('/v1/vehicles/documents/expiring?days=30'),
    enabled: can('vehicle:read'),
  });

  const list = vehicles.data?.items ?? [];
  const count = (pred: (s: string) => boolean) => list.filter((v) => pred(v.status)).length;
  const figures = [
    { label: 'Vehicles in the fleet', value: count((s) => s !== 'INACTIVE') },
    { label: 'Available now', value: count((s) => s === 'AVAILABLE') },
    { label: 'On a trip', value: count((s) => ['ASSIGNED', 'LOADING', 'IN_TRANSIT', 'UNLOADING'].includes(s)) },
    { label: 'Off the road', value: count((s) => s === 'UNDER_MAINTENANCE' || s === 'BREAKDOWN'), alert: true },
  ];

  return (
    <div className="flex flex-col gap-10">
      <PageHeader title={`Good to see you${me.fullName ? `, ${me.fullName.split(' ')[0]}` : ''}`} description={me.tenantName ?? undefined} />

      {vehicles.isLoading ? (
        <Loading />
      ) : vehicles.error ? (
        <ErrorNote error={vehicles.error} />
      ) : !list.length ? (
        <Empty title="Start by adding your fleet" action={<Link className="font-medium text-route hover:underline" to="/vehicles">Go to vehicles</Link>}>
          Add your trucks, and the fleet owners whose trucks you run. Trips, fuel and billing build on this.
        </Empty>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <div className="order-2 lg:order-1">
            <FleetMapCard />
          </div>
          <section aria-label="Fleet today" className="order-1 flex flex-col gap-6 rounded-[10px] border border-rule bg-surface p-5 lg:order-2">
            <h2 className="text-[18px] font-semibold">Fleet today</h2>
            <div className="grid grid-cols-2 gap-x-6 gap-y-6">
              {figures.map((f) => (
                <div key={f.label}>
                  <p className={`font-plate text-[44px] font-bold leading-none tabular-nums ${f.alert && f.value ? 'text-signal' : ''}`}>{f.value}</p>
                  <p className="mt-2 text-[15px] text-muted">{f.label}</p>
                </div>
              ))}
            </div>
            <SegmentBar
              label="Vehicles by what they are doing"
              segments={[
                { label: 'on a trip', value: figures[2]!.value, tone: 'bg-transit' },
                { label: 'available', value: figures[1]!.value, tone: 'bg-route' },
                { label: 'off the road', value: figures[3]!.value, tone: 'bg-signal' },
              ]}
            />
            <Link to="/vehicles" className="mt-auto text-[15px] font-medium text-route hover:underline">
              See all vehicles
            </Link>
          </section>
        </div>
      )}

      {can('report:read') && !me.fleetOwnerId ? <BusinessSummary /> : null}

      <section className="flex flex-col gap-4">
        <h2 className="text-[20px] font-semibold">Documents expiring in the next 30 days</h2>
        {expiring.isLoading ? (
          <Loading />
        ) : expiring.error ? (
          <ErrorNote error={expiring.error} />
        ) : !expiring.data?.items.length ? (
          <p className="text-[15px] text-muted">Nothing expires in the next 30 days.</p>
        ) : (
          <Table head={['Vehicle', 'Document', 'Expires', '']}>
            {expiring.data.items.map((d) => {
              const left = daysUntil(d.validTo);
              return (
                <tr key={d.documentId}>
                  <Td>
                    <Link to={`/vehicles/${d.vehicleId}`}>
                      <Plate reg={d.registrationNo} size="sm" />
                    </Link>
                  </Td>
                  <Td>{humanize(d.docType)}</Td>
                  <Td>{formatDate(d.validTo)}</Td>
                  <Td>{left < 0 ? <Status value="Expired" tone="exception" /> : <Status value={`${left} days left`} tone="attention" />}</Td>
                </tr>
              );
            })}
          </Table>
        )}
      </section>
    </div>
  );
}

export function Audit() {
  const audit = useQuery({
    queryKey: ['audit'],
    queryFn: () => api<{ items: AuditEntry[]; chainIntact: boolean; brokenAt: number | null }>('/v1/audit'),
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Audit trail" description="Every change made in your company, newest first. Entries cannot be edited or deleted." />
      {audit.isLoading ? (
        <Loading />
      ) : audit.error || !audit.data ? (
        <ErrorNote error={audit.error} />
      ) : (
        <>
          {audit.data.chainIntact ? (
            <p className="border-l-[3px] border-route bg-route-tint px-3 py-2 text-[14px] text-route">
              Integrity check passed: no entry has been altered or removed.
            </p>
          ) : (
            <p role="alert" className="border-l-[3px] border-signal bg-signal-tint px-3 py-2 text-[14px] text-signal">
              Integrity check failed at entry {audit.data.brokenAt}. An entry was altered or removed outside Viking. Contact support.
            </p>
          )}
          <Table head={['When', 'What happened', 'Details']}>
            {audit.data.items.map((a) => (
              <tr key={a.id}>
                <Td className="whitespace-nowrap tabular-nums">{new Date(a.createdAt).toLocaleString('en-IN')}</Td>
                <Td>{humanize(a.action.replace('.', '_'))}</Td>
                <Td className="max-w-[48ch] truncate text-[14px] text-muted">{a.after ? JSON.stringify(a.after) : ''}</Td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </div>
  );
}
