-- Phase 2: trip management (spec section 7).
-- Trips carry owner_id copied from the vehicle at assignment, so a fleet owner's login
-- sees exactly the trips run on their trucks through the same restrictive RLS rule.

create table trip_counter (
  tenant_id  uuid not null references tenant (id),
  period     text not null,          -- YYYYMM
  last_value integer not null default 0,
  primary key (tenant_id, period)
);

create table trip (
  id              uuid not null default gen_random_uuid(),
  tenant_id       uuid not null references tenant (id),
  trip_no         text not null,
  customer_id     uuid,              -- null for empty movements
  vehicle_id      uuid,
  owner_id        uuid,              -- fleet owner of the vehicle at assignment time
  status          text not null default 'BOOKED' check (status in (
                    'BOOKED', 'ASSIGNED', 'TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT',
                    'ARRIVED', 'UNLOADING', 'UNLOADED', 'POD_VERIFIED', 'INVOICED', 'PAID',
                    'CLOSED', 'CANCELLED')),
  trip_type       text not null default 'DELIVERY' check (trip_type in ('DELIVERY', 'RETURN', 'EMPTY_MOVEMENT')),
  goods_summary   text,
  freight_amount  numeric(14, 2) check (freight_amount is null or freight_amount >= 0),
  planned_start   timestamptz,
  planned_end     timestamptz,
  actual_start    timestamptz,
  actual_end      timestamptz,
  notes           text,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  version         integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, trip_no),
  foreign key (tenant_id, customer_id) references customer (tenant_id, id),
  foreign key (tenant_id, vehicle_id) references vehicle (tenant_id, id),
  foreign key (tenant_id, owner_id) references fleet_owner (tenant_id, id),
  check (planned_end is null or planned_start is null or planned_end >= planned_start),
  check (trip_type = 'EMPTY_MOVEMENT' or customer_id is not null)
);
create index trip_status_idx on trip (tenant_id, status);
create index trip_vehicle_idx on trip (tenant_id, vehicle_id);
create index trip_owner_idx on trip (tenant_id, owner_id) where owner_id is not null;

create table trip_stop (
  id          uuid not null default gen_random_uuid(),
  tenant_id   uuid not null,
  trip_id     uuid not null,
  seq         integer not null check (seq > 0),
  kind        text not null check (kind in ('PICKUP', 'DELIVERY', 'WAYPOINT')),
  name        text not null,
  address     text,
  lat         numeric(9, 6) check (lat is null or lat between -90 and 90),
  lng         numeric(9, 6) check (lng is null or lng between -180 and 180),
  planned_at  timestamptz,
  arrived_at  timestamptz,
  departed_at timestamptz,
  primary key (id),
  unique (tenant_id, trip_id, seq),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id) on delete cascade
);

create table trip_crew (
  tenant_id uuid not null,
  trip_id   uuid not null,
  user_id   uuid not null,
  crew_role text not null check (crew_role in ('DRIVER', 'HELPER')),
  primary key (tenant_id, trip_id, user_id),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id) on delete cascade,
  foreign key (tenant_id, user_id) references app_user (tenant_id, id)
);
create index trip_crew_user_idx on trip_crew (tenant_id, user_id);

-- Timestamped history of every status change (spec: audit history of the trip lifecycle).
create table trip_status_history (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null,
  trip_id     uuid not null,
  from_status text,
  to_status   text not null,
  actor_user_id uuid,
  note        text,
  lat         numeric(9, 6),
  lng         numeric(9, 6),
  created_at  timestamptz not null default now(),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id) on delete cascade
);
create index trip_history_idx on trip_status_history (tenant_id, trip_id, id);

-- ---------------------------------------------------------------- row-level security
do $$
declare t text;
begin
  foreach t in array array['trip_counter', 'trip', 'trip_stop', 'trip_crew', 'trip_status_history']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())',
      t);
  end loop;
end $$;

create policy vendor_scope on trip as restrictive
  using (app_fleet_owner_id() is null or owner_id = app_fleet_owner_id())
  with check (app_fleet_owner_id() is null or owner_id = app_fleet_owner_id());
do $$
declare t text;
begin
  foreach t in array array['trip_stop', 'trip_crew', 'trip_status_history']
  loop
    execute format($f$
      create policy vendor_scope on %I as restrictive
        using (app_fleet_owner_id() is null or exists (
          select 1 from trip x where x.tenant_id = %I.tenant_id and x.id = %I.trip_id
            and x.owner_id = app_fleet_owner_id()))
        with check (app_fleet_owner_id() is null)$f$, t, t, t);
  end loop;
end $$;
-- Vendors never create or change trips; counters are operator-only.
create policy vendor_none on trip_counter as restrictive using (app_fleet_owner_id() is null);

grant select, insert, update on trip_counter, trip, trip_stop to viking_app;
grant delete on trip_stop to viking_app;
grant select, insert, delete on trip_crew to viking_app;
grant select, insert on trip_status_history to viking_app;   -- history is append-only

-- ---------------------------------------------------------------- permissions
insert into permission (code, description) values
  ('trip:read', 'View all trips'),
  ('trip:write', 'Create, plan, assign and cancel trips'),
  ('trip:progress', 'Move assigned trips through their stages (drivers see only their own trips)')
on conflict (code) do update set description = excluded.description;

-- Grant the new permissions to existing tenants' standard roles. Row-level security is
-- forced even for the table owner, so it is lifted only for this statement and restored.
alter table role_permission no force row level security;
alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from role r
join (values
  ('COMPANY_ADMIN', 'trip:read'), ('COMPANY_ADMIN', 'trip:write'), ('COMPANY_ADMIN', 'trip:progress'),
  ('MANAGER', 'trip:read'), ('MANAGER', 'trip:write'), ('MANAGER', 'trip:progress'),
  ('ACCOUNTANT', 'trip:read'),
  ('DRIVER', 'trip:progress'),
  ('HELPER', 'trip:progress'),
  ('FLEET_OWNER', 'trip:read')
) as p(role_name, code) on p.role_name = r.name
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
alter table role_permission force row level security;
