-- Viking Phase 1 foundation: tenancy, RBAC, branches, vehicles, customers, audit, outbox.
--
-- Tenant isolation is enforced by PostgreSQL Row-Level Security, not only by application code:
--   * every tenant-owned table carries tenant_id and a policy that compares it with the
--     transaction-local setting app.tenant_id (set by the API for each request);
--   * FORCE ROW LEVEL SECURITY applies the policy to the table owner as well;
--   * the application connects as viking_app, which has no BYPASSRLS and no DDL rights;
--   * composite foreign keys (tenant_id, id) make it impossible for a row to point at
--     another tenant's row even if a policy were misconfigured.

do $$ begin
  if not exists (select from pg_roles where rolname = 'viking_app') then
    create role viking_app nologin;
  end if;
end $$;

create or replace function app_tenant_id() returns uuid
language sql stable as $$
  select nullif(current_setting('app.tenant_id', true), '')::uuid
$$;

create or replace function app_is_platform_admin() returns boolean
language sql stable as $$
  select coalesce(current_setting('app.platform_admin', true), '') = 'on'
$$;

-- Set for users who log in on behalf of a fleet owner (vendor): a person or firm that
-- hands trucks to the transport company, which leases and operates them. Restrictive
-- policies below confine such users to their own fleet owner's data inside the tenant.
create or replace function app_fleet_owner_id() returns uuid
language sql stable as $$
  select nullif(current_setting('app.fleet_owner_id', true), '')::uuid
$$;

-- ---------------------------------------------------------------- tenants
create table tenant (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  slug        text not null unique,
  status      text not null default 'ACTIVE' check (status in ('ACTIVE', 'SUSPENDED')),
  fleet_limit integer not null default 50 check (fleet_limit > 0),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------- permissions (global catalog)
create table permission (
  code        text primary key,
  description text not null
);

-- ---------------------------------------------------------------- branches
create table branch (
  id         uuid not null default gen_random_uuid(),
  tenant_id  uuid not null references tenant (id),
  code       text not null,
  name       text not null,
  address    text,
  gstin      text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version    integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, code)
);

-- ---------------------------------------------------------------- fleet owners (vendors)
-- "SaaS within SaaS": a tenant (transport company) onboards fleet owners who supply
-- trucks under the company's operation. Lease terms and owner settlements arrive with
-- the finance phase; this table is the anchor they will reference.
create table fleet_owner (
  id         uuid not null default gen_random_uuid(),
  tenant_id  uuid not null references tenant (id),
  name       text not null,
  owner_type text not null default 'INDIVIDUAL' check (owner_type in ('INDIVIDUAL', 'FIRM', 'COMPANY')),
  pan        text check (pan is null or pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  gstin      text,
  phone      text not null,
  email      text,
  address    text,
  status     text not null default 'ACTIVE' check (status in ('ACTIVE', 'INACTIVE')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version    integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, name)
);
create unique index fleet_owner_pan_uq on fleet_owner (tenant_id, pan) where pan is not null;

-- ---------------------------------------------------------------- users and roles
create table app_user (
  id          uuid not null default gen_random_uuid(),
  tenant_id   uuid not null references tenant (id),
  cognito_sub text unique,
  email       text not null,
  full_name   text not null,
  phone       text,
  branch_id   uuid,
  fleet_owner_id uuid,      -- set only for vendor logins
  status      text not null default 'INVITED' check (status in ('INVITED', 'ACTIVE', 'DISABLED')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, email),
  foreign key (tenant_id, branch_id) references branch (tenant_id, id),
  foreign key (tenant_id, fleet_owner_id) references fleet_owner (tenant_id, id)
);

create table role (
  id          uuid not null default gen_random_uuid(),
  tenant_id   uuid not null references tenant (id),
  name        text not null,
  description text,
  is_system   boolean not null default false,
  created_at  timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, name)
);

create table role_permission (
  tenant_id       uuid not null,
  role_id         uuid not null,
  permission_code text not null references permission (code),
  primary key (tenant_id, role_id, permission_code),
  foreign key (tenant_id, role_id) references role (tenant_id, id) on delete cascade
);

create table user_role (
  tenant_id uuid not null,
  user_id   uuid not null,
  role_id   uuid not null,
  primary key (tenant_id, user_id, role_id),
  foreign key (tenant_id, user_id) references app_user (tenant_id, id) on delete cascade,
  foreign key (tenant_id, role_id) references role (tenant_id, id) on delete cascade
);

-- ---------------------------------------------------------------- vehicles
create table vehicle (
  id               uuid not null default gen_random_uuid(),
  tenant_id        uuid not null references tenant (id),
  branch_id        uuid not null,
  owner_id         uuid,     -- fleet owner who supplied the truck; null when the company owns it
  registration_no  text not null,
  vehicle_type     text not null,
  make             text,
  model            text,
  capacity_kg      numeric(10, 2),
  fuel_tank_litres numeric(8, 2),
  expected_kmpl    numeric(5, 2),
  ownership        text not null default 'OWNED' check (ownership in ('OWNED', 'LEASED', 'THIRD_PARTY')),
  engine_no        text,
  chassis_no       text,
  odometer_km      numeric(12, 1) not null default 0 check (odometer_km >= 0),
  status           text not null default 'AVAILABLE' check (status in (
                     'AVAILABLE', 'ASSIGNED', 'LOADING', 'IN_TRANSIT', 'UNLOADING',
                     'UNDER_MAINTENANCE', 'BREAKDOWN', 'INACTIVE')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  version          integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, registration_no),
  foreign key (tenant_id, branch_id) references branch (tenant_id, id),
  foreign key (tenant_id, owner_id) references fleet_owner (tenant_id, id),
  -- Company-owned trucks have no fleet owner; leased / third-party trucks must name one.
  check ((ownership = 'OWNED') = (owner_id is null))
);
create index vehicle_owner_idx on vehicle (tenant_id, owner_id) where owner_id is not null;

create table vehicle_document (
  id         uuid not null default gen_random_uuid(),
  tenant_id  uuid not null,
  vehicle_id uuid not null,
  doc_type   text not null check (doc_type in (
               'INSURANCE', 'REGISTRATION_CERTIFICATE', 'FITNESS', 'PUC', 'ROAD_TAX', 'PERMIT')),
  doc_number text,
  valid_from date,
  valid_to   date not null,
  s3_key     text,
  created_at timestamptz not null default now(),
  primary key (id),
  check (valid_from is null or valid_from <= valid_to),
  foreign key (tenant_id, vehicle_id) references vehicle (tenant_id, id) on delete cascade
);
create index vehicle_document_expiry_idx on vehicle_document (tenant_id, valid_to);

-- ---------------------------------------------------------------- customers
create table customer (
  id                 uuid not null default gen_random_uuid(),
  tenant_id          uuid not null references tenant (id),
  name               text not null,
  gstin              text,
  billing_address    text,
  phone              text,
  email              text,
  payment_terms_days integer not null default 30 check (payment_terms_days between 0 and 365),
  credit_limit       numeric(14, 2) check (credit_limit is null or credit_limit >= 0),
  status             text not null default 'ACTIVE' check (status in ('ACTIVE', 'INACTIVE')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  version            integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, name)
);

-- ---------------------------------------------------------------- audit log (append-only, hash-chained)
create table audit_log (
  id            bigint generated always as identity primary key,
  tenant_id     uuid not null references tenant (id),
  actor_user_id uuid,
  action        text not null,
  entity        text not null,
  entity_id     text,
  before        jsonb,
  after         jsonb,
  created_at    timestamptz not null default now(),
  prev_hash     text,
  hash          text not null
);
create index audit_log_tenant_idx on audit_log (tenant_id, id desc);

-- ---------------------------------------------------------------- transactional outbox
-- Written in the same transaction as the business change; relayed to DynamoDB for the
-- non-VPC integration functions (Cognito, email, Tally ...). See docs, decision G1/G2.
create table outbox_event (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenant (id),
  type       text not null,
  payload    jsonb not null,
  created_at timestamptz not null default now(),
  relayed_at timestamptz
);
create index outbox_unrelayed_idx on outbox_event (created_at) where relayed_at is null;

-- ---------------------------------------------------------------- row-level security
alter table tenant enable row level security;
alter table tenant force row level security;
create policy tenant_self on tenant
  using (id = app_tenant_id() or app_is_platform_admin())
  with check (app_is_platform_admin());

do $$
declare t text;
begin
  foreach t in array array['branch', 'fleet_owner', 'app_user', 'role', 'role_permission', 'user_role',
                           'vehicle', 'vehicle_document', 'customer', 'audit_log', 'outbox_event']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())',
      t);
  end loop;
end $$;

-- The platform admin may read users across tenants (support and onboarding checks only).
create policy platform_read_users on app_user for select using (app_is_platform_admin());
-- The outbox sweeper runs as platform admin to relay events that a request failed to relay.
create policy platform_outbox_read on outbox_event for select using (app_is_platform_admin());
create policy platform_outbox_mark on outbox_event for update
  using (app_is_platform_admin()) with check (app_is_platform_admin());

-- Vendor confinement. RESTRICTIVE policies are AND-ed with the tenant policy, so a vendor
-- login sees only its own fleet owner's rows even if it were granted a broader role.
create policy vendor_scope on fleet_owner as restrictive
  using (app_fleet_owner_id() is null or id = app_fleet_owner_id())
  with check (app_fleet_owner_id() is null or id = app_fleet_owner_id());
create policy vendor_scope on vehicle as restrictive
  using (app_fleet_owner_id() is null or owner_id = app_fleet_owner_id())
  with check (app_fleet_owner_id() is null or owner_id = app_fleet_owner_id());
create policy vendor_scope on vehicle_document as restrictive
  using (app_fleet_owner_id() is null or exists (
    select 1 from vehicle v
    where v.tenant_id = vehicle_document.tenant_id and v.id = vehicle_document.vehicle_id
      and v.owner_id = app_fleet_owner_id()))
  with check (app_fleet_owner_id() is null or exists (
    select 1 from vehicle v
    where v.tenant_id = vehicle_document.tenant_id and v.id = vehicle_document.vehicle_id
      and v.owner_id = app_fleet_owner_id()));
create policy vendor_scope on app_user as restrictive
  using (app_fleet_owner_id() is null or fleet_owner_id = app_fleet_owner_id());
-- Vendors never see the operator's customers, branches' users or audit trail.
create policy vendor_none on customer as restrictive using (app_fleet_owner_id() is null);
create policy vendor_none on audit_log as restrictive for select using (app_fleet_owner_id() is null);

-- ---------------------------------------------------------------- privileges
grant usage on schema public to viking_app;
grant select, insert, update on tenant to viking_app;
grant select on permission to viking_app;
grant select, insert, update, delete on branch, fleet_owner, app_user, role, role_permission, user_role,
                                        vehicle, vehicle_document, customer to viking_app;
grant select, insert on audit_log to viking_app;          -- no update, no delete: append-only
grant select, insert, update on outbox_event to viking_app;
grant execute on function app_tenant_id(), app_is_platform_admin(), app_fleet_owner_id() to viking_app;

-- ---------------------------------------------------------------- permission catalog
insert into permission (code, description) values
  ('branch:read', 'View branches and warehouses'),
  ('branch:write', 'Create and edit branches and warehouses'),
  ('vehicle:read', 'View vehicles and their documents'),
  ('vehicle:write', 'Create and edit vehicles and their documents'),
  ('vehicle:delete', 'Deactivate vehicles'),
  ('fleet_owner:read', 'View fleet owners (vendors)'),
  ('fleet_owner:write', 'Onboard and edit fleet owners and their logins'),
  ('customer:read', 'View customers'),
  ('customer:write', 'Create and edit customers'),
  ('user:read', 'View users'),
  ('user:write', 'Invite users and change their roles'),
  ('role:read', 'View roles and permissions'),
  ('role:write', 'Create and edit roles'),
  ('audit:read', 'Read the audit log')
on conflict (code) do update set description = excluded.description;
