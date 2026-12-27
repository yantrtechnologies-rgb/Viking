-- Telematics phase 4c: a record of every visit to a marked place (with how long the truck
-- stayed), and an alert for a truck standing with its engine running.

-- ---------------------------------------------------------------- visits
-- One row per visit, whether or not the place raises an alert. This is what answers "how long
-- was the truck at the customer's gate?". GPS says the truck was there; it does not say goods
-- were loaded or delivered.
create table geofence_visit (
  id          uuid not null default gen_random_uuid(),
  tenant_id   uuid not null references tenant (id),
  vehicle_id  uuid not null,
  geofence_id uuid not null,
  trip_id     uuid,
  entered_at  timestamptz not null,
  left_at     timestamptz,
  minutes     integer check (minutes is null or minutes >= 0),
  primary key (id),
  unique (tenant_id, vehicle_id, geofence_id, entered_at),
  foreign key (tenant_id, vehicle_id) references vehicle (tenant_id, id),
  foreign key (tenant_id, geofence_id) references geofence (tenant_id, id),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id),
  check ((left_at is null) = (minutes is null)),
  check (left_at is null or left_at >= entered_at)
);
create index geofence_visit_place_idx on geofence_visit (tenant_id, geofence_id, entered_at desc);
create index geofence_visit_vehicle_idx on geofence_visit (tenant_id, vehicle_id, entered_at desc);
create index geofence_visit_trip_idx on geofence_visit (tenant_id, trip_id) where trip_id is not null;

alter table geofence_visit enable row level security;
alter table geofence_visit force row level security;
create policy tenant_isolation on geofence_visit
  using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
-- A fleet owner sees visits by their own trucks only.
create policy vendor_scope on geofence_visit as restrictive
  using (app_fleet_owner_id() is null or exists (
    select 1 from vehicle v where v.tenant_id = geofence_visit.tenant_id and v.id = geofence_visit.vehicle_id
      and v.owner_id = app_fleet_owner_id()))
  with check (app_fleet_owner_id() is null);

grant select, insert, update on geofence_visit to viking_app;

-- ---------------------------------------------------------------- idling alert
-- Minutes a truck may stand with its engine on before an alert; null switches it off.
alter table alert_settings add column idling_minutes integer default 15 check (idling_minutes is null or idling_minutes between 5 and 720);

alter table alert drop constraint if exists alert_kind_check;
alter table alert add constraint alert_kind_check
  check (kind in ('GEOFENCE_ENTER', 'GEOFENCE_EXIT', 'OVERSPEED', 'STOPPAGE', 'NO_SIGNAL', 'ROUTE_DEVIATION', 'SOS', 'BREAKDOWN', 'IDLING'));
