-- Telematics phase 2b: what a truck and its tracker are, and who agreed to share the truck's
-- position.

-- ---------------------------------------------------------------- truck
alter table vehicle add column year_of_manufacture integer check (year_of_manufacture between 1980 and 2100);

-- ---------------------------------------------------------------- tracker details
alter table gps_device
  add column manufacturer      text,
  add column model             text,
  add column serial_no         text,
  add column firmware          text,
  add column sim_provider      text,
  add column sim_iccid         text check (sim_iccid is null or sim_iccid ~ '^[0-9]{18,22}$'),
  add column installed_on      date,
  add column reporting_seconds integer check (reporting_seconds is null or reporting_seconds between 5 and 3600);

-- How long a tracker may be quiet before it counts as stale, then offline. Per company,
-- because a tracker that reports every 10 minutes is not "stale" after 5.
alter table alert_settings
  add column device_stale_minutes   integer not null default 15 check (device_stale_minutes between 1 and 1440),
  add column device_offline_minutes integer not null default 60 check (device_offline_minutes between 2 and 10080),
  add constraint alert_settings_device_order check (device_offline_minutes > device_stale_minutes);

-- ---------------------------------------------------------------- consent to share a truck's position
-- A truck that belongs to a fleet owner is only fed from a company-wide provider connection
-- once that owner has agreed. The owner can agree in their own login, or the company records
-- how the owner agreed (for example a clause in the lease). Withdrawing stops new positions.
create table vehicle_data_consent (
  id                   uuid not null default gen_random_uuid(),
  tenant_id            uuid not null references tenant (id),
  vehicle_id           uuid not null,
  fleet_owner_id       uuid,
  given_by             uuid not null,
  given_by_fleet_owner boolean not null default false,
  basis                text not null check (char_length(basis) between 5 and 300),
  given_at             timestamptz not null default now(),
  withdrawn_at         timestamptz,
  withdrawn_by         uuid,
  withdrawn_reason     text,
  primary key (id),
  unique (tenant_id, id),
  foreign key (tenant_id, vehicle_id) references vehicle (tenant_id, id),
  check ((withdrawn_at is null) = (withdrawn_by is null))
);
create unique index vehicle_data_consent_active_uq on vehicle_data_consent (tenant_id, vehicle_id) where withdrawn_at is null;

alter table vehicle_data_consent enable row level security;
alter table vehicle_data_consent force row level security;
create policy tenant_isolation on vehicle_data_consent
  using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
-- A fleet owner sees and records consent for their own trucks only.
create policy vendor_scope on vehicle_data_consent as restrictive
  using (app_fleet_owner_id() is null or fleet_owner_id = app_fleet_owner_id())
  with check (app_fleet_owner_id() is null or fleet_owner_id = app_fleet_owner_id());

grant select, insert, update on vehicle_data_consent to viking_app;
