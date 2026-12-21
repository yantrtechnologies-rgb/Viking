-- Universal GPS connections: provider clouds (OEM telematics such as Tata Fleet Edge,
-- GPS vendor platforms, AIS-140 gateways) that push to a Viking webhook or are polled.
-- A fleet owner may connect their own provider account; it then only ever feeds their trucks.

create table gps_integration (
  id               uuid not null default gen_random_uuid(),
  tenant_id        uuid not null references tenant (id),
  fleet_owner_id   uuid,                 -- set: feeds only this owner's trucks
  name             text not null,
  provider         text not null,
  kind             text not null check (kind in ('PUSH_WEBHOOK', 'PULL_API')),
  mapping          jsonb not null,
  pull_config      jsonb,
  secret_sealed    text,                 -- provider API key, envelope-encrypted (never readable by the API)
  token_hash       text,                 -- webhook token for PUSH_WEBHOOK, SHA-256
  status           text not null default 'ACTIVE' check (status in ('ACTIVE', 'PAUSED')),
  created_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  version          integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, name),
  foreign key (tenant_id, fleet_owner_id) references fleet_owner (tenant_id, id),
  check (kind <> 'PULL_API' or (pull_config is not null and secret_sealed is not null)),
  check (kind <> 'PUSH_WEBHOOK' or token_hash is not null)
);

alter table gps_integration enable row level security;
alter table gps_integration force row level security;
create policy tenant_isolation on gps_integration
  using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
-- Fleet owners see and manage only their own connections.
create policy vendor_scope on gps_integration as restrictive
  using (app_fleet_owner_id() is null or fleet_owner_id = app_fleet_owner_id())
  with check (app_fleet_owner_id() is null or fleet_owner_id = app_fleet_owner_id());

grant select, insert, update on gps_integration to viking_app;

insert into permission (code, description) values
  ('integration:write', 'Connect GPS providers and telematics accounts')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, 'integration:write' from role r where r.name in ('COMPANY_ADMIN', 'MANAGER', 'FLEET_OWNER')
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
