-- Vehicle maintenance: service schedules per truck, and workshop visits with cost and downtime.

create table maintenance_schedule (
  id             uuid not null default gen_random_uuid(),
  tenant_id      uuid not null references tenant (id),
  vehicle_id     uuid not null,
  kind           text not null check (kind in ('GENERAL_SERVICE', 'ENGINE_OIL', 'BRAKES', 'TYRES', 'BATTERY', 'CLUTCH', 'SUSPENSION', 'ELECTRICAL', 'BODY', 'BREAKDOWN_REPAIR', 'OTHER')),
  every_km       integer check (every_km between 500 and 500000),
  every_days     integer check (every_days between 7 and 1095),
  last_done_on   date,
  last_done_km   numeric(12, 1) check (last_done_km >= 0),
  updated_by     uuid,
  updated_at     timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, vehicle_id, kind),
  foreign key (tenant_id, vehicle_id) references vehicle (tenant_id, id),
  check (every_km is not null or every_days is not null)
);

create table maintenance_job (
  id             uuid not null default gen_random_uuid(),
  tenant_id      uuid not null references tenant (id),
  vehicle_id     uuid not null,
  kind           text not null check (kind in ('GENERAL_SERVICE', 'ENGINE_OIL', 'BRAKES', 'TYRES', 'BATTERY', 'CLUTCH', 'SUSPENSION', 'ELECTRICAL', 'BODY', 'BREAKDOWN_REPAIR', 'OTHER')),
  description    text not null,
  workshop       text,
  off_road       boolean not null default true,
  opened_on      date not null,
  opened_by      uuid,
  odometer_km    numeric(12, 1) check (odometer_km >= 0),
  status         text not null default 'OPEN' check (status in ('OPEN', 'CLOSED', 'CANCELLED')),
  closed_on      date,
  closed_by      uuid,
  parts_cost     numeric(12, 2) not null default 0 check (parts_cost >= 0),
  labour_cost    numeric(12, 2) not null default 0 check (labour_cost >= 0),
  bill_no        text,
  note           text,
  cancel_reason  text,
  created_at     timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id),
  foreign key (tenant_id, vehicle_id) references vehicle (tenant_id, id),
  check ((status = 'CLOSED') = (closed_on is not null)),
  check (closed_on is null or closed_on >= opened_on),
  check ((status = 'CANCELLED') = (cancel_reason is not null))
);
create index maintenance_job_vehicle_idx on maintenance_job (tenant_id, vehicle_id, opened_on desc);
create index maintenance_job_open_idx on maintenance_job (tenant_id, status) where status = 'OPEN';

-- A closed or cancelled visit is a record of money spent: it cannot be changed or deleted.
create or replace function maintenance_job_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Workshop visits cannot be deleted; cancel them instead' using errcode = '42501';
  end if;
  if old.status <> 'OPEN' then
    raise exception 'This workshop visit is already %', lower(old.status) using errcode = '42501';
  end if;
  return new;
end $$;
create trigger maintenance_job_guard before update or delete on maintenance_job for each row execute function maintenance_job_guard();

do $$
declare t text;
begin
  foreach t in array array['maintenance_schedule', 'maintenance_job']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
    execute format('create policy no_vendor on %I as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null)', t);
  end loop;
end $$;

grant select, insert, update, delete on maintenance_schedule to viking_app;
grant select, insert, update on maintenance_job to viking_app;

insert into permission (code, description) values
  ('maintenance:write', 'Record workshop visits and set service schedules')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, 'maintenance:write'
from role r
where r.name in ('COMPANY_ADMIN', 'MANAGER')
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
