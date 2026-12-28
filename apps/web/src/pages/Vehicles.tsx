import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { VEHICLE_DOCUMENT_TYPES, VEHICLE_STATUSES } from '@viking/domain';
import { api } from '../lib/api';
import { VehicleDevices } from './Devices';
import { VehicleDataConsent } from './DataConsent';
import { daysUntil, formatDate, formatNumber, humanize } from '../lib/format';
import { clean, useFormState, useSave } from '../lib/form';
import { useSession } from '../lib/session';
import { FuelSensor } from './FuelSensor';
import type { Branch, FleetOwner, Vehicle, VehicleDocument } from '../lib/types';
import { VehicleMaintenance } from './Maintenance';
import { VehicleTyres } from './Tyres';
import {
  Button,
  Empty,
  ErrorNote,
  Field,
  Input,
  Loading,
  PageHeader,
  Plate,
  Select,
  Sheet,
  Status,
  Table,
  Td,
} from '../components/ui';

export function useVehicles() {
  return useQuery({ queryKey: ['vehicles'], queryFn: () => api<{ items: Vehicle[] }>('/v1/vehicles') });
}

export function Vehicles() {
  const { can, has, me } = useSession();
  const vehicles = useVehicles();
  const owners = useQuery({
    queryKey: ['fleet-owners'],
    queryFn: () => api<{ items: FleetOwner[] }>('/v1/fleet-owners'),
    enabled: can('fleet_owner:read'),
  });
  const ownerName = useMemo(() => new Map(owners.data?.items.map((o) => [o.id, o.name])), [owners.data]);
  const [filter, setFilter] = useState('');
  const [adding, setAdding] = useState(false);
  const vendor = Boolean(me.fleetOwnerId);

  const rows = (vehicles.data?.items ?? []).filter((v) => !filter || v.status === filter);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={vendor ? 'My trucks' : 'Vehicles'}
        description={vendor ? `Trucks you supply to ${me.tenantName}.` : 'Company-owned and leased trucks, their status and documents.'}
        actions={can('vehicle:write') && !vendor ? <Button onClick={() => setAdding(true)}>Add vehicle</Button> : undefined}
      />
      <div className="flex items-center gap-3">
        <label className="text-[14px] text-muted" htmlFor="status-filter">
          Show
        </label>
        <Select id="status-filter" className="w-56" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All statuses</option>
          {VEHICLE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {humanize(s)}
            </option>
          ))}
        </Select>
        <span className="text-[14px] text-muted">{rows.length} shown</span>
      </div>

      {vehicles.isLoading ? (
        <Loading />
      ) : vehicles.error ? (
        <ErrorNote error={vehicles.error} />
      ) : !vehicles.data?.items.length ? (
        <Empty
          title={vendor ? 'No trucks linked to you yet' : 'No vehicles yet'}
          action={can('vehicle:write') && !vendor ? <Button onClick={() => setAdding(true)}>Add the first vehicle</Button> : undefined}
        >
          {vendor
            ? 'When the company registers a truck under your name, it appears here.'
            : 'Add company-owned trucks, or trucks leased from a fleet owner. Add the fleet owner first for leased trucks.'}
        </Empty>
      ) : (
        <Table head={['Registration', 'Type', 'Owner', 'Odometer', 'Status']}>
          {rows.map((v) => (
            <tr key={v.id} className="hover:bg-paper/70">
              <Td>
                <Link to={`/vehicles/${v.id}`} className="rounded focus-visible:outline-2">
                  <Plate reg={v.registrationNo} />
                </Link>
              </Td>
              <Td>
                {v.vehicleType}
                {v.make ? <span className="text-muted"> {v.make}</span> : null}
              </Td>
              <Td>{v.ownership === 'OWNED' ? <span className="text-muted">Company</span> : (ownerName.get(v.ownerId ?? '') ?? humanize(v.ownership))}</Td>
              <Td className="tabular-nums">{formatNumber(v.odometerKm)} km</Td>
              <Td>
                <Status value={v.status} />
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {adding ? <AddVehicle owners={owners.data?.items ?? []} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

function AddVehicle({ owners, onClose }: { owners: FleetOwner[]; onClose: () => void }) {
  const navigate = useNavigate();
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<{ items: Branch[] }>('/v1/branches') });
  const f = useFormState({
    registrationNo: '',
    vehicleType: '',
    make: '',
    model: '',
    branchId: '',
    ownership: 'OWNED',
    ownerId: '',
    capacityKg: '',
    fuelTankLitres: '',
    expectedKmpl: '',
    odometerKm: '',
    chassisNo: '',
    engineNo: '',
    yearOfManufacture: '',
  });
  const save = useSave<object, Vehicle>('POST', '/v1/vehicles', [['vehicles'], ['fleet-owners']], (v) => {
    onClose();
    navigate(`/vehicles/${v.id}`);
  });
  const num = (s: string) => (s === '' ? undefined : Number(s));
  const branchId = f.values.branchId || branches.data?.items[0]?.id || '';
  const leased = f.values.ownership !== 'OWNED';
  const submit = () =>
    save.mutate(
      clean({
        ...f.values,
        branchId,
        ownerId: leased ? f.values.ownerId : '',
        capacityKg: num(f.values.capacityKg),
        fuelTankLitres: num(f.values.fuelTankLitres),
        expectedKmpl: num(f.values.expectedKmpl),
        odometerKm: num(f.values.odometerKm),
        yearOfManufacture: num(f.values.yearOfManufacture),
      }),
    );

  return (
    <Sheet
      open
      title="Add vehicle"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={submit}>
            Add vehicle
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Registration number" hint="As on the plate, for example OD 02 AB 1234." error={save.errors['registrationNo']}>
          {(id, d) => <Input id={id} aria-describedby={d} {...f.bind('registrationNo')} required className="uppercase" />}
        </Field>
        {f.values.registrationNo.replace(/[\s-]/g, '').length >= 8 ? (
          <Plate reg={f.values.registrationNo.replace(/[\s-]/g, '').toUpperCase()} />
        ) : null}
        <Field label="Vehicle type" hint="For example 10-wheeler, container, trailer, LCV." error={save.errors['vehicleType']}>
          {(id, d) => <Input id={id} aria-describedby={d} {...f.bind('vehicleType')} required />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Make">{(id) => <Input id={id} {...f.bind('make')} />}</Field>
          <Field label="Model">{(id) => <Input id={id} {...f.bind('model')} />}</Field>
        </div>
        <Field label="Branch" error={save.errors['branchId']}>
          {(id) => (
            <Select id={id} value={branchId} onChange={f.bind('branchId').onChange}>
              {branches.data?.items.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Ownership" error={save.errors['ownership']}>
          {(id) => (
            <Select id={id} {...f.bind('ownership')}>
              <option value="OWNED">Company-owned</option>
              <option value="LEASED">Leased from a fleet owner</option>
              <option value="THIRD_PARTY">Third-party vehicle</option>
            </Select>
          )}
        </Field>
        {leased ? (
          <Field
            label="Fleet owner"
            hint={owners.length ? undefined : 'Add the fleet owner under Fleet owners first.'}
            error={save.errors['ownerId']}
          >
            {(id, d) => (
              <Select id={id} aria-describedby={d} {...f.bind('ownerId')} required>
                <option value="">Choose a fleet owner</option>
                {owners.filter((o) => o.status === 'ACTIVE').map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Capacity (kg)" error={save.errors['capacityKg']}>
            {(id) => <Input id={id} type="number" min={0} {...f.bind('capacityKg')} />}
          </Field>
          <Field label="Fuel tank (litres)" error={save.errors['fuelTankLitres']}>
            {(id) => <Input id={id} type="number" min={0} {...f.bind('fuelTankLitres')} />}
          </Field>
          <Field label="Expected mileage (km/l)" error={save.errors['expectedKmpl']}>
            {(id) => <Input id={id} type="number" min={0} step="0.1" {...f.bind('expectedKmpl')} />}
          </Field>
          <Field label="Odometer (km)" error={save.errors['odometerKm']}>
            {(id) => <Input id={id} type="number" min={0} {...f.bind('odometerKm')} />}
          </Field>
        </div>
        <Field label="Chassis number (VIN)" hint="On the registration certificate. Truck makers\u2019 telematics usually identify a truck by this." error={save.errors['chassisNo']}>
          {(id, d) => <Input id={id} aria-describedby={d} {...f.bind('chassisNo')} className="uppercase" />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Engine number" error={save.errors['engineNo']}>
            {(id) => <Input id={id} {...f.bind('engineNo')} className="uppercase" />}
          </Field>
          <Field label="Year of manufacture" error={save.errors['yearOfManufacture']}>
            {(id) => <Input id={id} type="number" min={1980} max={2100} {...f.bind('yearOfManufacture')} />}
          </Field>
        </div>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

export function VehicleDetail() {
  const { id = '' } = useParams();
  const { can, has, me } = useSession();
  const vehicle = useQuery({
    queryKey: ['vehicle', id],
    queryFn: () => api<Vehicle & { documents: VehicleDocument[] }>(`/v1/vehicles/${id}`),
  });
  const [addingDoc, setAddingDoc] = useState(false);
  const [editing, setEditing] = useState(false);
  const statusSave = useSave<{ status: string; version: number }>('PATCH', `/v1/vehicles/${id}`, [['vehicle', id], ['vehicles']]);
  const editable = can('vehicle:write') && !me.fleetOwnerId;

  if (vehicle.isLoading) return <Loading />;
  if (vehicle.error || !vehicle.data) return <ErrorNote error={vehicle.error ?? new Error('Vehicle not found')} />;
  const v = vehicle.data;

  return (
    <div className="flex flex-col gap-8">
      <Link to="/vehicles" className="text-[14px] text-route hover:underline">
        Back to vehicles
      </Link>
      <div className="flex flex-wrap items-center gap-6 border-b border-rule pb-6">
        <Plate reg={v.registrationNo} size="lg" />
        <div>
          <p className="text-[22px] font-semibold">
            {[v.vehicleType, [v.make, v.model].filter(Boolean).join(' ')].filter(Boolean).join(', ')}
          </p>
          <div className="mt-1 flex items-center gap-3">
            <Status value={v.status} />
            <span className="text-[14px] text-muted">{humanize(v.ownership)}</span>
          </div>
        </div>
        {editable ? (
          <div className="ml-auto flex items-center gap-2">
            <label htmlFor="status" className="text-[14px] text-muted">
              Change status
            </label>
            <Select
              id="status"
              className="w-52"
              value={v.status}
              disabled={statusSave.isPending}
              onChange={(e) => statusSave.mutate({ status: e.target.value, version: v.version })}
            >
              {VEHICLE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {humanize(s)}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
      </div>
      <ErrorNote error={statusSave.error} />

      <dl className="grid grid-cols-2 gap-x-10 gap-y-4 sm:grid-cols-4">
        {[
          ['Capacity', v.capacityKg ? `${formatNumber(v.capacityKg)} kg` : 'Not recorded'],
          ['Fuel tank', v.fuelTankLitres ? `${formatNumber(v.fuelTankLitres)} litres` : 'Not recorded'],
          ['Expected mileage', v.expectedKmpl ? `${v.expectedKmpl} km/l` : 'Not recorded'],
          ['Odometer', `${formatNumber(v.odometerKm)} km`],
          ['Chassis number (VIN)', v.chassisNo ?? 'Not recorded'],
          ['Engine number', v.engineNo ?? 'Not recorded'],
          ['Year of manufacture', v.yearOfManufacture ? String(v.yearOfManufacture) : 'Not recorded'],
          ['Speed limit', v.speedLimitKmph ? `${v.speedLimitKmph} km/h (this truck)` : 'The company\u2019s limit'],
        ].map(([k, val]) => (
          <div key={k}>
            <dt className="text-[13px] text-muted">{k}</dt>
            <dd className="break-all text-[17px] font-medium tabular-nums">{val}</dd>
          </div>
        ))}
        {editable ? (
          <div className="flex items-end">
            <Button variant="secondary" onClick={() => setEditing(true)}>
              Edit details
            </Button>
          </div>
        ) : null}
      </dl>

      {can('tracking:history') && has('FUEL_SENSOR') ? <FuelSensor vehicleId={v.id} /> : null}

      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="text-[20px] font-semibold">Documents</h2>
          {editable ? (
            <Button variant="secondary" onClick={() => setAddingDoc(true)}>
              Add document
            </Button>
          ) : null}
        </div>
        {!v.documents.length ? (
          <Empty title="No documents recorded">Record insurance, fitness, PUC, permit and tax validity to get expiry alerts.</Empty>
        ) : (
          <Table head={['Document', 'Number', 'Valid from', 'Valid until', '']}>
            {v.documents.map((d) => {
              const left = daysUntil(d.validTo);
              return (
                <tr key={d.id}>
                  <Td className="font-medium">{humanize(d.docType)}</Td>
                  <Td>{d.docNumber}</Td>
                  <Td>{formatDate(d.validFrom)}</Td>
                  <Td>{formatDate(d.validTo)}</Td>
                  <Td>
                    {left < 0 ? (
                      <Status value="Expired" tone="exception" />
                    ) : left <= 30 ? (
                      <Status value={`${left} days left`} tone="attention" />
                    ) : (
                      <Status value="Valid" tone="done" />
                    )}
                  </Td>
                </tr>
              );
            })}
          </Table>
        )}
      </section>
      {!me.fleetOwnerId && has('MAINTENANCE') ? <VehicleMaintenance vehicleId={id} registrationNo={v.registrationNo} editable={can('maintenance:write')} /> : null}
      {!me.fleetOwnerId && has('TYRES') ? <VehicleTyres vehicleId={id} editable={can('maintenance:write')} /> : null}
      <VehicleDevices vehicleId={id} />
      {can('integration:write') ? <VehicleDataConsent vehicleId={id} /> : null}
      {editing ? <EditVehicle vehicle={v} onClose={() => setEditing(false)} /> : null}
      {addingDoc ? <AddDocument vehicleId={id} onClose={() => setAddingDoc(false)} /> : null}
    </div>
  );
}

/** Corrects what is recorded about a truck. The registration number, owner and branch are not changed here. */
function EditVehicle({ vehicle, onClose }: { vehicle: Vehicle; onClose: () => void }) {
  const text = (v: string | number | null) => (v === null || v === undefined ? '' : String(v));
  const f = useFormState({
    vehicleType: vehicle.vehicleType,
    make: text(vehicle.make),
    model: text(vehicle.model),
    capacityKg: text(vehicle.capacityKg),
    fuelTankLitres: text(vehicle.fuelTankLitres),
    expectedKmpl: text(vehicle.expectedKmpl),
    odometerKm: text(vehicle.odometerKm),
    chassisNo: text(vehicle.chassisNo),
    engineNo: text(vehicle.engineNo),
    yearOfManufacture: text(vehicle.yearOfManufacture),
    speedLimitKmph: text(vehicle.speedLimitKmph ?? null),
  });
  const save = useSave<object>('PATCH', `/v1/vehicles/${vehicle.id}`, [['vehicle', vehicle.id], ['vehicles']], onClose);
  const num = (s: string) => (s === '' ? undefined : Number(s));
  const submit = () =>
    save.mutate({
      ...clean({
        vehicleType: f.values.vehicleType,
        make: f.values.make,
        model: f.values.model,
        capacityKg: num(f.values.capacityKg),
        fuelTankLitres: num(f.values.fuelTankLitres),
        expectedKmpl: num(f.values.expectedKmpl),
        odometerKm: num(f.values.odometerKm),
        chassisNo: f.values.chassisNo.trim().toUpperCase(),
        engineNo: f.values.engineNo.trim().toUpperCase(),
        yearOfManufacture: num(f.values.yearOfManufacture),
        speedLimitKmph: f.values.speedLimitKmph === '' ? null : Number(f.values.speedLimitKmph),
      }),
      version: vehicle.version,
    });
  return (
    <Sheet
      open
      title={`Edit ${vehicle.registrationNo}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={submit}>
            Save changes
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Vehicle type" error={save.errors['vehicleType']}>
          {(id) => <Input id={id} {...f.bind('vehicleType')} required />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Make">{(id) => <Input id={id} {...f.bind('make')} />}</Field>
          <Field label="Model">{(id) => <Input id={id} {...f.bind('model')} />}</Field>
          <Field label="Capacity (kg)" error={save.errors['capacityKg']}>
            {(id) => <Input id={id} type="number" min={0} {...f.bind('capacityKg')} />}
          </Field>
          <Field label="Fuel tank (litres)" error={save.errors['fuelTankLitres']}>
            {(id) => <Input id={id} type="number" min={0} {...f.bind('fuelTankLitres')} />}
          </Field>
          <Field label="Expected mileage (km/l)" error={save.errors['expectedKmpl']}>
            {(id) => <Input id={id} type="number" min={0} step="0.1" {...f.bind('expectedKmpl')} />}
          </Field>
          <Field label="Odometer (km)" error={save.errors['odometerKm']}>
            {(id) => <Input id={id} type="number" min={0} {...f.bind('odometerKm')} />}
          </Field>
        </div>
        <Field label="Chassis number (VIN)" hint="Used to match this truck in a truck maker\u2019s telematics." error={save.errors['chassisNo']}>
          {(id, d) => <Input id={id} aria-describedby={d} {...f.bind('chassisNo')} className="uppercase" />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Engine number" error={save.errors['engineNo']}>
            {(id) => <Input id={id} {...f.bind('engineNo')} className="uppercase" />}
          </Field>
          <Field label="Year of manufacture" error={save.errors['yearOfManufacture']}>
            {(id) => <Input id={id} type="number" min={1980} max={2100} {...f.bind('yearOfManufacture')} />}
          </Field>
        </div>
        <Field label="Speed limit for this truck (km/h)" hint="Leave empty to use the company\u2019s limit from Alert settings. Between 20 and 150." error={save.errors['speedLimitKmph']}>
          {(id, d) => <Input id={id} aria-describedby={d} type="number" min={20} max={150} {...f.bind('speedLimitKmph')} />}
        </Field>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

function AddDocument({ vehicleId, onClose }: { vehicleId: string; onClose: () => void }) {
  const f = useFormState({ docType: 'INSURANCE', docNumber: '', validFrom: '', validTo: '' });
  const save = useSave<object>('POST', `/v1/vehicles/${vehicleId}/documents`, [['vehicle', vehicleId], ['expiring']], onClose);
  const submit = () => save.mutate(clean(f.values));
  return (
    <Sheet
      open
      title="Add document"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={submit}>
            Save document
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Document">
          {(id) => (
            <Select id={id} {...f.bind('docType')}>
              {VEHICLE_DOCUMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {humanize(t)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Number" error={save.errors['docNumber']}>
          {(id) => <Input id={id} {...f.bind('docNumber')} />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Valid from" error={save.errors['validFrom']}>
            {(id) => <Input id={id} type="date" {...f.bind('validFrom')} />}
          </Field>
          <Field label="Valid until" error={save.errors['validTo']}>
            {(id) => <Input id={id} type="date" required {...f.bind('validTo')} />}
          </Field>
        </div>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}
