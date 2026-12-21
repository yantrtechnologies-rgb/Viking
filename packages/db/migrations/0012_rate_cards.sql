-- Phase 4: freight rate cards.
-- A card (for one customer, or standard when customer_id is null) holds lanes priced per trip,
-- per tonne or per kilometre. Trips priced from a card keep a copy of how the freight was
-- worked out, so later changes to the card do not change booked trips.

create table rate_card (
  id          uuid not null default gen_random_uuid(),
  tenant_id   uuid not null,
  customer_id uuid,
  name        text not null,
  valid_from  date not null,
  valid_to    date,
  status      text not null default 'ACTIVE' check (status in ('ACTIVE', 'ARCHIVED')),
  notes       text,
  created_by  uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  version     integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  foreign key (tenant_id, customer_id) references customer (tenant_id, id),
  check (valid_to is null or valid_to >= valid_from)
);
create index rate_card_customer_idx on rate_card (tenant_id, customer_id);

create table rate_lane (
  id                uuid not null default gen_random_uuid(),
  tenant_id         uuid not null,
  rate_card_id      uuid not null,
  origin            text not null,
  destination       text not null,
  origin_key        text not null,
  destination_key   text not null,
  vehicle_type      text,
  basis             text not null check (basis in ('PER_TRIP', 'PER_TONNE', 'PER_KM')),
  rate              numeric(12, 2) not null check (rate > 0),
  min_charge        numeric(12, 2) check (min_charge is null or min_charge >= 0),
  distance_km       numeric(8, 1) check (distance_km is null or distance_km > 0),
  extra_stop_charge numeric(12, 2) check (extra_stop_charge is null or extra_stop_charge >= 0),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id),
  foreign key (tenant_id, rate_card_id) references rate_card (tenant_id, id) on delete cascade,
  check (basis <> 'PER_KM' or distance_km is not null),
  check (origin_key <> destination_key)
);
-- One price per lane and truck type on a card.
create unique index rate_lane_uq on rate_lane (tenant_id, rate_card_id, origin_key, destination_key, coalesce(lower(vehicle_type), ''));
create index rate_lane_lookup_idx on rate_lane (tenant_id, origin_key, destination_key);

alter table trip add column rate_lane_id uuid;
alter table trip add constraint trip_rate_lane_fk foreign key (tenant_id, rate_lane_id) references rate_lane (tenant_id, id) on delete set null (rate_lane_id);
alter table trip add column freight_source text not null default 'MANUAL' check (freight_source in ('MANUAL', 'RATE_CARD'));
alter table trip add column freight_detail jsonb;

do $$
declare t text;
begin
  foreach t in array array['rate_card', 'rate_lane']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
    -- Customer prices are not for fleet owners.
    execute format('create policy no_vendor on %I as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null)', t);
  end loop;
end $$;

grant select, insert, update, delete on rate_card, rate_lane to viking_app;

insert into permission (code, description) values
  ('rate:read', 'View freight rate cards'),
  ('rate:write', 'Create and change freight rate cards')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from role r
join (values
  ('COMPANY_ADMIN', 'rate:read'), ('COMPANY_ADMIN', 'rate:write'),
  ('ACCOUNTANT', 'rate:read'), ('ACCOUNTANT', 'rate:write'),
  ('MANAGER', 'rate:read'), ('MANAGER', 'rate:write')
) as p(role_name, code) on p.role_name = r.name
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
