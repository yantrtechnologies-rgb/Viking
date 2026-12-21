-- Phase 4: fuel and trip expenses with approval, and fuel anomaly checks (spec 11).
-- Anomalies send an entry for review; they never label anyone as fraudulent.

create table fuel_entry (
  id              uuid not null default gen_random_uuid(),
  tenant_id       uuid not null,
  vehicle_id      uuid not null,
  trip_id         uuid,
  owner_id        uuid,                       -- fleet owner of the truck at the time
  driver_user_id  uuid,
  idempotency_key text not null,
  source          text not null default 'MANUAL' check (source in ('MANUAL', 'FUEL_CARD', 'SENSOR')),
  fuel_type       text not null default 'DIESEL' check (fuel_type in ('DIESEL', 'PETROL', 'CNG', 'LNG', 'ADBLUE')),
  litres          numeric(10, 2) not null check (litres > 0),
  price_per_litre numeric(8, 2) not null check (price_per_litre > 0),
  amount          numeric(12, 2) not null check (amount > 0),
  odometer_km     numeric(12, 1) check (odometer_km is null or odometer_km >= 0),
  full_tank       boolean not null default true,
  station_name    text,
  receipt_no      text,
  fuel_card_last4 text check (fuel_card_last4 is null or fuel_card_last4 ~ '^[0-9]{4}$'),
  filled_at       timestamptz not null,
  lat             numeric(9, 6),
  lng             numeric(9, 6),
  receipt_evidence_id uuid,
  anomalies       jsonb not null default '[]',
  status          text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  recorded_by     uuid,
  decided_by      uuid,
  decided_at      timestamptz,
  decision_note   text,
  created_at      timestamptz not null default now(),
  version         integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, idempotency_key),
  foreign key (tenant_id, vehicle_id) references vehicle (tenant_id, id),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id),
  check (abs(amount - litres * price_per_litre) <= greatest(5, amount * 0.02)),
  check (decided_by is null or decided_by <> recorded_by)
);
create index fuel_entry_vehicle_idx on fuel_entry (tenant_id, vehicle_id, filled_at desc);
create index fuel_entry_status_idx on fuel_entry (tenant_id, status);

create table expense (
  id              uuid not null default gen_random_uuid(),
  tenant_id       uuid not null,
  trip_id         uuid,
  vehicle_id      uuid,
  owner_id        uuid,
  idempotency_key text not null,
  category        text not null check (category in ('TOLL', 'PARKING', 'LOADING_CHARGES', 'UNLOADING_CHARGES',
                    'DRIVER_ALLOWANCE', 'HELPER_ALLOWANCE', 'REPAIR', 'POLICE_RTO', 'WEIGHBRIDGE', 'OTHER')),
  amount          numeric(12, 2) not null check (amount > 0),
  description     text,
  incurred_at     timestamptz not null,
  paid_by         text not null default 'DRIVER_CASH' check (paid_by in ('DRIVER_CASH', 'COMPANY', 'FASTAG', 'FLEET_OWNER')),
  recoverable     boolean not null default false,   -- to be billed on to the customer
  receipt_evidence_id uuid,
  status          text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  recorded_by     uuid,
  decided_by      uuid,
  decided_at      timestamptz,
  decision_note   text,
  created_at      timestamptz not null default now(),
  version         integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, idempotency_key),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id),
  foreign key (tenant_id, vehicle_id) references vehicle (tenant_id, id),
  check (trip_id is not null or vehicle_id is not null),
  check (decided_by is null or decided_by <> recorded_by)
);
create index expense_trip_idx on expense (tenant_id, trip_id);
create index expense_status_idx on expense (tenant_id, status);

do $$
declare t text;
begin
  foreach t in array array['fuel_entry', 'expense']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
    -- Fleet owners see fuel and costs of their own trucks, read-only.
    execute format($f$create policy vendor_scope on %I as restrictive
      using (app_fleet_owner_id() is null or owner_id = app_fleet_owner_id())
      with check (app_fleet_owner_id() is null)$f$, t);
  end loop;
end $$;

grant select, insert, update on fuel_entry, expense to viking_app;

insert into permission (code, description) values
  ('expense:write', 'Record fuel and trip expenses'),
  ('expense:approve', 'Approve or reject fuel and expenses (never your own)'),
  ('expense:read', 'View fuel and expenses of all trucks')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from role r
join (values
  ('COMPANY_ADMIN', 'expense:write'), ('COMPANY_ADMIN', 'expense:approve'), ('COMPANY_ADMIN', 'expense:read'),
  ('MANAGER', 'expense:write'), ('MANAGER', 'expense:approve'), ('MANAGER', 'expense:read'),
  ('ACCOUNTANT', 'expense:read'), ('ACCOUNTANT', 'expense:approve'),
  ('DRIVER', 'expense:write'), ('HELPER', 'expense:write'),
  ('FLEET_OWNER', 'expense:read')
) as p(role_name, code) on p.role_name = r.name
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
