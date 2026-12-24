-- Platform plans: what a company has bought. Plans belong to the platform, not to a company,
-- so only the platform owner can see or change them.

create table plan (
  id            uuid not null default gen_random_uuid(),
  name          text not null,
  fleet_limit   integer not null check (fleet_limit > 0),
  monthly_price numeric(12, 2) not null check (monthly_price >= 0),
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (id)
);
create unique index plan_name_uq on plan (lower(name));

alter table plan enable row level security;
alter table plan force row level security;
create policy platform_only on plan using (app_is_platform_admin()) with check (app_is_platform_admin());
grant select, insert, update on plan to viking_app;

alter table tenant add column plan_id uuid references plan (id);
