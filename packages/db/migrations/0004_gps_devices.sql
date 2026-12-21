-- Phase 2: GPS hardware registry (spec section 5: dedicated vehicle GPS hardware).
-- A tracker is linked to one truck. It authenticates with a per-device secret token, of
-- which only a SHA-256 hash is stored; the token is shown once at registration.

create table gps_device (
  id          uuid not null default gen_random_uuid(),
  tenant_id   uuid not null references tenant (id),
  vehicle_id  uuid not null,
  device_id   text not null check (device_id ~ '^[A-Za-z0-9_-]{4,40}$'),
  protocol    text not null check (protocol in ('OSMAND_HTTP', 'TRACCAR_FORWARD', 'VIKING_JSON')),
  label       text,
  token_hash  text not null,
  status      text not null default 'ACTIVE' check (status in ('ACTIVE', 'RETIRED')),
  created_by  uuid,
  created_at  timestamptz not null default now(),
  retired_at  timestamptz,
  primary key (id),
  unique (tenant_id, id),
  foreign key (tenant_id, vehicle_id) references vehicle (tenant_id, id)
);
-- A physical tracker can be active for only one truck across the whole platform,
-- and a truck has at most one active tracker.
create unique index gps_device_active_uq on gps_device (device_id) where status = 'ACTIVE';
create unique index gps_device_vehicle_uq on gps_device (tenant_id, vehicle_id) where status = 'ACTIVE';

alter table gps_device enable row level security;
alter table gps_device force row level security;
create policy tenant_isolation on gps_device
  using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy vendor_scope on gps_device as restrictive
  using (app_fleet_owner_id() is null or exists (
    select 1 from vehicle v where v.tenant_id = gps_device.tenant_id and v.id = gps_device.vehicle_id
      and v.owner_id = app_fleet_owner_id()))
  with check (app_fleet_owner_id() is null);

grant select, insert, update on gps_device to viking_app;

insert into permission (code, description) values
  ('device:write', 'Register and retire GPS trackers on vehicles')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, 'device:write' from role r where r.name in ('COMPANY_ADMIN', 'MANAGER')
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
