-- Planned routes: the road a company wants its trucks to take between two places, picked
-- from a route planner's alternatives. A trip can name one; the minute checker then raises
-- an alert when the truck goes further off it than the route allows.

create table planned_route (
  id                uuid not null default gen_random_uuid(),
  tenant_id         uuid not null references tenant (id),
  name              text not null check (length(name) between 2 and 120),
  from_name         text not null,
  from_lat          double precision not null,
  from_lng          double precision not null,
  to_name           text not null,
  to_lat            double precision not null,
  to_lng            double precision not null,
  via               jsonb not null default '[]',
  -- [[lng, lat], ...], simplified to the points that matter for the corridor check.
  line              jsonb not null check (jsonb_typeof(line) = 'array' and jsonb_array_length(line) >= 2),
  distance_km       numeric(8, 1) not null check (distance_km > 0),
  duration_minutes  integer not null check (duration_minutes > 0),
  road_label        text,
  corridor_metres   integer not null default 1000 check (corridor_metres between 200 and 10000),
  active            boolean not null default true,
  created_by        uuid,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  version           integer not null default 1,
  primary key (id),
  unique (tenant_id, id)
);
create index planned_route_active_idx on planned_route (tenant_id, active, name);

alter table planned_route enable row level security;
alter table planned_route force row level security;
create policy tenant_isolation on planned_route using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy no_vendor on planned_route as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null);
grant select, insert, update on planned_route to viking_app;

alter table trip add column planned_route_id uuid;
alter table trip add constraint trip_planned_route_fk foreign key (tenant_id, planned_route_id) references planned_route (tenant_id, id);

alter table alert drop constraint if exists alert_kind_check;
alter table alert add constraint alert_kind_check
  check (kind in ('GEOFENCE_ENTER', 'GEOFENCE_EXIT', 'OVERSPEED', 'STOPPAGE', 'NO_SIGNAL', 'ROUTE_DEVIATION'));

-- Daily count of paid place searches and route calculations per company (the cap is in code).
create table geo_usage (
  tenant_id  uuid not null references tenant (id),
  day        date not null,
  kind       text not null check (kind in ('suggest', 'place', 'routes')),
  count      integer not null default 0 check (count >= 0),
  primary key (tenant_id, day, kind)
);
alter table geo_usage enable row level security;
alter table geo_usage force row level security;
create policy tenant_isolation on geo_usage using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy no_vendor on geo_usage as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null);
grant select, insert, update on geo_usage to viking_app;
