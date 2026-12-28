-- Discounts Xolnet can give a company on its subscription: a percentage off, rupees off each
-- truck, or a percentage that grows with the number of trucks. Like plans, they belong to the
-- platform, so only the platform owner can see or change them.
create table discount (
  id                     uuid not null default gen_random_uuid(),
  name                   text not null,
  kind                   text not null check (kind in ('PERCENT', 'AMOUNT_PER_TRUCK', 'VOLUME')),
  percent                numeric(5, 2) check (percent is null or (percent > 0 and percent <= 100)),
  amount_per_truck       numeric(12, 2) check (amount_per_truck is null or amount_per_truck > 0),
  tiers                  jsonb not null default '[]'::jsonb,
  implementation_percent numeric(5, 2) check (implementation_percent is null or (implementation_percent > 0 and implementation_percent <= 100)),
  months                 integer check (months is null or months between 1 and 60),
  active                 boolean not null default true,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  primary key (id)
);
create unique index discount_name_uq on discount (lower(name));

alter table discount enable row level security;
alter table discount force row level security;
create policy platform_only on discount using (app_is_platform_admin()) with check (app_is_platform_admin());
grant select, insert, update on discount to viking_app;

-- The discount a company has been given, and since when (a discount may last a set number of months).
alter table tenant add column discount_id uuid references discount (id);
alter table tenant add column discount_since timestamptz;
