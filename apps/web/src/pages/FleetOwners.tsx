import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { LeaseSection } from './Settlements';
import { Link, useParams } from 'react-router';
import { api } from '../lib/api';
import { humanize } from '../lib/format';
import { clean, useFormState, useSave } from '../lib/form';
import { useSession } from '../lib/session';
import type { FleetOwner, VehicleStatus } from '../lib/types';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Plate, Select, Sheet, Status, Table, Td } from '../components/ui';

export function FleetOwners() {
  const { can, me } = useSession();
  const owners = useQuery({ queryKey: ['fleet-owners'], queryFn: () => api<{ items: FleetOwner[] }>('/v1/fleet-owners') });
  const [adding, setAdding] = useState(false);
  const operator = !me.fleetOwnerId && can('fleet_owner:write');

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={me.fleetOwnerId ? 'My details' : 'Fleet owners'}
        description={
          me.fleetOwnerId
            ? `Your record with ${me.tenantName}.`
            : 'People and firms who hand their trucks to you to run. Each can have their own login to see only their trucks.'
        }
        actions={operator ? <Button onClick={() => setAdding(true)}>Add fleet owner</Button> : undefined}
      />
      {owners.isLoading ? (
        <Loading />
      ) : owners.error ? (
        <ErrorNote error={owners.error} />
      ) : !owners.data?.items.length ? (
        <Empty title="No fleet owners yet" action={operator ? <Button onClick={() => setAdding(true)}>Add the first fleet owner</Button> : undefined}>
          Add a fleet owner before registering a leased truck, so the truck, its trips and later its payouts are linked to them.
        </Empty>
      ) : (
        <Table head={['Fleet owner', 'Type', 'Phone', 'PAN', 'Trucks', 'Status']}>
          {owners.data.items.map((o) => (
            <tr key={o.id} className="hover:bg-paper/70">
              <Td>
                <Link to={`/fleet-owners/${o.id}`} className="font-medium text-route hover:underline">
                  {o.name}
                </Link>
              </Td>
              <Td>{humanize(o.ownerType)}</Td>
              <Td className="tabular-nums">{o.phone}</Td>
              <Td className="tabular-nums">{o.pan}</Td>
              <Td className="tabular-nums">{o.vehicleCount ?? 0}</Td>
              <Td>
                <Status value={o.status} />
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {adding ? <AddFleetOwner onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

function AddFleetOwner({ onClose }: { onClose: () => void }) {
  const f = useFormState({ name: '', ownerType: 'INDIVIDUAL', phone: '', email: '', pan: '', gstin: '', address: '' });
  const save = useSave<object>('POST', '/v1/fleet-owners', [['fleet-owners']], onClose);
  const submit = () => save.mutate(clean(f.values));
  return (
    <Sheet
      open
      title="Add fleet owner"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={submit}>
            Add fleet owner
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Name" error={save.errors['name']}>
          {(id) => <Input id={id} {...f.bind('name')} required />}
        </Field>
        <Field label="Type">
          {(id) => (
            <Select id={id} {...f.bind('ownerType')}>
              <option value="INDIVIDUAL">Individual</option>
              <option value="HUF">HUF (Hindu Undivided Family)</option>
              <option value="FIRM">Firm</option>
              <option value="COMPANY">Company</option>
            </Select>
          )}
        </Field>
        <Field label="Phone" error={save.errors['phone']}>
          {(id) => <Input id={id} type="tel" {...f.bind('phone')} required />}
        </Field>
        <Field label="Email" error={save.errors['email']}>
          {(id) => <Input id={id} type="email" {...f.bind('email')} />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="PAN" error={save.errors['pan']}>
            {(id) => <Input id={id} className="uppercase" {...f.bind('pan')} />}
          </Field>
          <Field label="GSTIN" error={save.errors['gstin']}>
            {(id) => <Input id={id} className="uppercase" {...f.bind('gstin')} />}
          </Field>
        </div>
        <Field label="Address" error={save.errors['address']}>
          {(id) => <Input id={id} {...f.bind('address')} />}
        </Field>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

export function FleetOwnerDetail() {
  const { id = '' } = useParams();
  const { can, me } = useSession();
  const owner = useQuery({
    queryKey: ['fleet-owner', id],
    queryFn: () =>
      api<FleetOwner & { vehicles: Array<{ id: string; registrationNo: string; vehicleType: string; status: VehicleStatus }> }>(
        `/v1/fleet-owners/${id}`,
      ),
  });
  const [inviting, setInviting] = useState(false);
  const statusSave = useSave<{ status: string; version: number }>('PATCH', `/v1/fleet-owners/${id}`, [['fleet-owner', id], ['fleet-owners']]);
  const operator = !me.fleetOwnerId && can('fleet_owner:write');

  if (owner.isLoading) return <Loading />;
  if (owner.error || !owner.data) return <ErrorNote error={owner.error ?? new Error('Fleet owner not found')} />;
  const o = owner.data;

  return (
    <div className="flex flex-col gap-8">
      {!me.fleetOwnerId ? (
        <Link to="/fleet-owners" className="text-[14px] text-route hover:underline">
          Back to fleet owners
        </Link>
      ) : null}
      <PageHeader
        title={o.name}
        description={[humanize(o.ownerType), o.phone, o.email].filter(Boolean).join(', ')}
        actions={
          operator ? (
            <>
              <Button variant="secondary" onClick={() => setInviting(true)} disabled={o.status !== 'ACTIVE'}>
                Give them a login
              </Button>
              <Button
                variant={o.status === 'ACTIVE' ? 'danger' : 'secondary'}
                busy={statusSave.isPending}
                onClick={() => statusSave.mutate({ status: o.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE', version: o.version })}
              >
                {o.status === 'ACTIVE' ? 'Mark inactive' : 'Reactivate'}
              </Button>
            </>
          ) : undefined
        }
      />
      <ErrorNote error={statusSave.error} />
      <dl className="grid grid-cols-2 gap-x-10 gap-y-4 sm:grid-cols-4">
        {[
          ['Status', <Status key="s" value={o.status} />],
          ['PAN', o.pan ?? 'Not recorded'],
          ['GSTIN', o.gstin ?? 'Not recorded'],
          ['Address', o.address ?? 'Not recorded'],
        ].map(([k, val]) => (
          <div key={String(k)}>
            <dt className="text-[13px] text-muted">{k}</dt>
            <dd className="mt-0.5 text-[16px]">{val}</dd>
          </div>
        ))}
      </dl>
      <section className="flex flex-col gap-4">
        <h2 className="text-[20px] font-semibold">Trucks</h2>
        {!o.vehicles.length ? (
          <Empty title="No trucks linked">Register a vehicle as leased from {o.name} to link it here.</Empty>
        ) : (
          <Table head={['Registration', 'Type', 'Status']}>
            {o.vehicles.map((v) => (
              <tr key={v.id}>
                <Td>
                  <Link to={`/vehicles/${v.id}`}>
                    <Plate reg={v.registrationNo} />
                  </Link>
                </Td>
                <Td>{v.vehicleType}</Td>
                <Td>
                  <Status value={v.status} />
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </section>
      <LeaseSection ownerId={id} ownerName={o.name} />
      {inviting ? <InviteVendor ownerId={id} ownerName={o.name} onClose={() => setInviting(false)} /> : null}
    </div>
  );
}

function InviteVendor({ ownerId, ownerName, onClose }: { ownerId: string; ownerName: string; onClose: () => void }) {
  const f = useFormState({ fullName: '', email: '', phone: '' });
  const [done, setDone] = useState<string | null>(null);
  const save = useSave<object>('POST', `/v1/fleet-owners/${ownerId}/users`, [['users']], () => setDone(f.values.email));
  const submit = () => save.mutate(clean(f.values));
  return (
    <Sheet
      open
      title={`Login for ${ownerName}`}
      onClose={onClose}
      footer={
        done ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button busy={save.isPending} onClick={submit}>
              Send invitation
            </Button>
          </>
        )
      }
    >
      {done ? (
        <p className="bg-route-tint px-4 py-3 text-[15px] text-route">
          Invitation sent to {done}. They will see only {ownerName}'s record and trucks.
        </p>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <p className="text-[15px] text-muted">
            This person signs in to the fleet owner view. They see only {ownerName}'s trucks, never your customers, staff or other owners.
          </p>
          <Field label="Full name" error={save.errors['fullName']}>
            {(id) => <Input id={id} {...f.bind('fullName')} required />}
          </Field>
          <Field label="Email" error={save.errors['email']}>
            {(id) => <Input id={id} type="email" {...f.bind('email')} required />}
          </Field>
          <Field label="Phone" error={save.errors['phone']}>
            {(id) => <Input id={id} type="tel" {...f.bind('phone')} />}
          </Field>
          <ErrorNote error={save.error} />
        </form>
      )}
    </Sheet>
  );
}
