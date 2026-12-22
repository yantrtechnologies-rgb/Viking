-- Phase 2 completion: geofences, alert settings and the alert inbox.

create table geofence (
  id              uuid not null default gen_random_uuid(),
  tenant_id       uuid not null references tenant (id),
  name            text not null,
  purpose         text not null check (purpose in ('DEPOT', 'CUSTOMER_SITE', 'FUEL_STATION', 'CHECKPOINT', 'NO_GO', 'OTHER')),
  customer_id     uuid,
  lat             double precision not null check (lat between -90 and 90),
  lng             double precision not null check (lng between -180 and 180),
  radius_metres   integer not null check (radius_metres between 50 and 50000),
  alert_on_enter  boolean not null default false,
  alert_on_exit   boolean not null default false,
  active          boolean not null default true,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  version         integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  foreign key (tenant_id, customer_id) references customer (tenant_id, id)
);

-- One row per company; missing means the defaults.
create table alert_settings (
  tenant_id          uuid not null references tenant (id),
  overspeed_kmph     integer check (overspeed_kmph between 20 and 150),
  stoppage_minutes   integer check (stoppage_minutes between 5 and 1440),
  no_signal_minutes  integer check (no_signal_minutes between 10 and 1440),
  updated_by         uuid,
  updated_at         timestamptz not null default now(),
  primary key (tenant_id)
);

create table alert (
  id               uuid not null default gen_random_uuid(),
  tenant_id        uuid not null references tenant (id),
  kind             text not null check (kind in ('GEOFENCE_ENTER', 'GEOFENCE_EXIT', 'OVERSPEED', 'STOPPAGE', 'NO_SIGNAL')),
  vehicle_id       uuid not null,
  trip_id          uuid,
  geofence_id      uuid,
  occurred_at      timestamptz not null,
  lat              double precision,
  lng              double precision,
  details          jsonb not null default '{}',
  dedup_key        text not null,
  status           text not null default 'OPEN' check (status in ('OPEN', 'ACKNOWLEDGED')),
  acknowledged_by  uuid,
  acknowledged_at  timestamptz,
  note             text,
  created_at       timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, dedup_key),
  foreign key (tenant_id, vehicle_id) references vehicle (tenant_id, id),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id),
  foreign key (tenant_id, geofence_id) references geofence (tenant_id, id),
  check ((status = 'ACKNOWLEDGED') = (acknowledged_at is not null))
);
create index alert_open_idx on alert (tenant_id, status, occurred_at desc);
create index alert_vehicle_idx on alert (tenant_id, vehicle_id, occurred_at desc);

-- What the minute checker remembers about each truck between runs.
create table vehicle_alert_state (
  tenant_id   uuid not null references tenant (id),
  vehicle_id  uuid not null,
  memory      jsonb not null,
  updated_at  timestamptz not null default now(),
  primary key (tenant_id, vehicle_id),
  foreign key (tenant_id, vehicle_id) references vehicle (tenant_id, id)
);

-- Alerts are a record: never deleted, and only acknowledged.
create or replace function alert_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Alerts cannot be deleted' using errcode = '42501';
  end if;
  if old.status = 'ACKNOWLEDGED' then
    raise exception 'This alert has already been acknowledged' using errcode = '42501';
  end if;
  if new.kind <> old.kind or new.vehicle_id <> old.vehicle_id or new.occurred_at <> old.occurred_at
     or new.details <> old.details or new.dedup_key <> old.dedup_key then
    raise exception 'An alert cannot be changed, only acknowledged' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger alert_guard before update or delete on alert for each row execute function alert_guard();

do $$
declare t text;
begin
  foreach t in array array['geofence', 'alert_settings', 'alert', 'vehicle_alert_state']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
    execute format('create policy no_vendor on %I as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null)', t);
  end loop;
end $$;

grant select, insert, update on geofence, alert to viking_app;
grant select, insert, update on alert_settings, vehicle_alert_state to viking_app;

insert into permission (code, description) values
  ('geofence:write', 'Create and change geofences'),
  ('alert:read', 'View alerts'),
  ('alert:write', 'Acknowledge alerts and change alert settings')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from role r
cross join (values ('geofence:write'), ('alert:read'), ('alert:write')) as p (code)
where r.name in ('COMPANY_ADMIN', 'MANAGER')
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
