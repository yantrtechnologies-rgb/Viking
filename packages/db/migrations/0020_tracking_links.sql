-- Customer tracking links: a read-only page for one trip, opened without an account.
-- The link holds a random token; only its SHA-256 hash is kept here.

create table tracking_link (
  id              uuid not null default gen_random_uuid(),
  tenant_id       uuid not null references tenant (id),
  trip_id         uuid not null,
  token_hash      text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at      timestamptz not null,
  revoked_at      timestamptz,
  revoked_by      uuid,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  view_count      integer not null default 0,
  last_viewed_at  timestamptz,
  primary key (id),
  unique (tenant_id, id),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id),
  check (expires_at > created_at)
);
create index tracking_link_trip_idx on tracking_link (tenant_id, trip_id, created_at desc);

alter table tracking_link enable row level security;
alter table tracking_link force row level security;
create policy tenant_isolation on tracking_link using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy no_vendor on tracking_link as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null);
-- Opening a link finds its company from the token before any company is known; read only.
create policy platform_resolve on tracking_link for select using (app_is_platform_admin());

grant select, insert, update on tracking_link to viking_app;
