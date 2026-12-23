-- Tyres tracked by serial number: stock, which truck and wheel, distance run, cost, retreads.

create table tyre (
  id                uuid not null default gen_random_uuid(),
  tenant_id         uuid not null references tenant (id),
  serial_no         text not null,
  brand             text not null,
  model             text,
  size              text not null,
  retread_count     integer not null default 0 check (retread_count >= 0),
  purchased_on      date not null,
  supplier          text,
  purchase_cost     numeric(12, 2) not null check (purchase_cost >= 0),
  total_cost        numeric(12, 2) not null check (total_cost >= 0),
  expected_life_km  integer not null check (expected_life_km between 5000 and 500000),
  status            text not null default 'IN_STOCK' check (status in ('IN_STOCK', 'FITTED', 'AT_RETREAD', 'SCRAPPED')),
  vehicle_id        uuid,
  position          text,
  fitted_on         date,
  fitted_km         numeric(12, 1) check (fitted_km >= 0),
  life_km           numeric(12, 1) not null default 0 check (life_km >= 0),
  total_km          numeric(12, 1) not null default 0 check (total_km >= 0),
  tread_mm          numeric(4, 1) check (tread_mm between 0 and 30),
  tread_checked_on  date,
  scrapped_on       date,
  scrap_reason      text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  version           integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, serial_no),
  foreign key (tenant_id, vehicle_id) references vehicle (tenant_id, id),
  check ((status = 'FITTED') = (vehicle_id is not null)),
  check ((status = 'FITTED') = (position is not null)),
  check ((status = 'FITTED') = (fitted_on is not null)),
  check ((status = 'SCRAPPED') = (scrapped_on is not null))
);
-- One tyre per wheel.
create unique index tyre_wheel_uq on tyre (tenant_id, vehicle_id, position) where status = 'FITTED';
create index tyre_status_idx on tyre (tenant_id, status);

create table tyre_event (
  id            uuid not null default gen_random_uuid(),
  tenant_id     uuid not null references tenant (id),
  tyre_id       uuid not null,
  kind          text not null check (kind in ('PURCHASED', 'FITTED', 'REMOVED', 'INSPECTED', 'SENT_FOR_RETREAD', 'RETREADED', 'SCRAPPED')),
  "on"          date not null,
  vehicle_id    uuid,
  position      text,
  odometer_km   numeric(12, 1),
  km_run        numeric(12, 1),
  tread_mm      numeric(4, 1),
  pressure_psi  numeric(5, 1),
  cost          numeric(12, 2),
  reason        text,
  note          text,
  by_user_id    uuid,
  created_at    timestamptz not null default now(),
  primary key (id),
  foreign key (tenant_id, tyre_id) references tyre (tenant_id, id),
  foreign key (tenant_id, vehicle_id) references vehicle (tenant_id, id)
);
create index tyre_event_tyre_idx on tyre_event (tenant_id, tyre_id, "on" desc);

-- A scrapped tyre is a closed record, and no tyre is ever deleted: its history is money spent.
create or replace function tyre_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Tyres cannot be deleted; scrap them instead' using errcode = '42501';
  end if;
  if old.status = 'SCRAPPED' then
    raise exception 'This tyre is scrapped and cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger tyre_guard before update or delete on tyre for each row execute function tyre_guard();

do $$
declare t text;
begin
  foreach t in array array['tyre', 'tyre_event']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
    execute format('create policy no_vendor on %I as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null)', t);
  end loop;
end $$;

grant select, insert, update on tyre to viking_app;
-- The history is append-only.
grant select, insert on tyre_event to viking_app;

update permission set description = 'Record workshop visits, service schedules and tyres' where code = 'maintenance:write';
