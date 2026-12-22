-- Phase 5: savings measurement against an approved baseline, and ROI scenarios.

create table savings_baseline (
  id             uuid not null default gen_random_uuid(),
  tenant_id      uuid not null references tenant (id),
  version_no     integer not null,
  effective_from date not null,
  metrics        jsonb not null,
  status         text not null default 'DRAFT' check (status in ('DRAFT', 'APPROVED', 'WITHDRAWN')),
  created_by     uuid,
  created_at     timestamptz not null default now(),
  approved_by    uuid,
  approved_at    timestamptz,
  version        integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, version_no),
  check ((status = 'APPROVED') = (approved_at is not null) or status = 'WITHDRAWN')
);

create table savings_entry (
  id             uuid not null default gen_random_uuid(),
  tenant_id      uuid not null references tenant (id),
  category       text not null check (category in ('FUEL_EFFICIENCY', 'FUEL_CLAIM_REJECTED', 'EXPENSE_CLAIM_REJECTED', 'CARGO_LOSS_RECOVERED', 'OTHER')),
  source_kind    text not null check (source_kind in ('VEHICLE_MONTH', 'FUEL_ENTRY', 'EXPENSE', 'DISCREPANCY', 'MANUAL')),
  source_id      uuid not null,
  source_period  text not null default '',
  baseline_id    uuid,
  amount         numeric(14, 2) not null check (amount > 0),
  occurred_on    date not null,
  basis          text not null,
  status         text not null default 'ESTIMATED' check (status in ('ESTIMATED', 'VALIDATED', 'VERIFIED', 'REJECTED')),
  recorded_by    uuid,
  created_at     timestamptz not null default now(),
  validated_by   uuid,
  validated_at   timestamptz,
  verified_by    uuid,
  verified_at    timestamptz,
  rejected_by    uuid,
  rejected_at    timestamptz,
  note           text,
  version        integer not null default 1,
  primary key (id),
  -- A source record backs one saving only (spec G13).
  unique (tenant_id, source_kind, source_id, source_period),
  foreign key (tenant_id, baseline_id) references savings_baseline (tenant_id, id),
  check (verified_by is null or verified_by is distinct from validated_by)
);
create index savings_entry_period_idx on savings_entry (tenant_id, occurred_on);

create table roi_scenario (
  id         uuid not null default gen_random_uuid(),
  tenant_id  uuid not null references tenant (id),
  name       text not null,
  inputs     jsonb not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version    integer not null default 1,
  primary key (id)
);

-- Savings are a record: never deleted. Verified ones are final.
create or replace function savings_entry_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Savings entries cannot be deleted; reject them instead' using errcode = '42501';
  end if;
  if old.status in ('VERIFIED', 'REJECTED') then
    raise exception 'A % saving cannot be changed', lower(old.status) using errcode = '42501';
  end if;
  if new.amount <> old.amount or new.source_id <> old.source_id or new.category <> old.category then
    raise exception 'The amount and source of a saving cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger savings_entry_guard before update or delete on savings_entry for each row execute function savings_entry_guard();

create or replace function savings_baseline_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Baselines cannot be deleted; withdraw them instead' using errcode = '42501';
  end if;
  if old.status <> 'DRAFT' and new.metrics <> old.metrics then
    raise exception 'An approved baseline cannot be changed; make a new version' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger savings_baseline_guard before update or delete on savings_baseline for each row execute function savings_baseline_guard();

do $$
declare t text;
begin
  foreach t in array array['savings_baseline', 'savings_entry', 'roi_scenario']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
    execute format('create policy no_vendor on %I as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null)', t);
  end loop;
end $$;

grant select, insert, update on savings_baseline, savings_entry to viking_app;
grant select, insert, update, delete on roi_scenario to viking_app;

insert into permission (code, description) values
  ('report:read', 'View dashboards, profitability, scorecards, savings and ROI'),
  ('savings:write', 'Record and validate savings, and keep ROI scenarios'),
  ('savings:verify', 'Approve savings baselines and verify savings (not ones you validated)')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from role r
cross join (values ('savings:write'), ('savings:verify')) as p (code)
where r.name = 'COMPANY_ADMIN'
on conflict do nothing;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, 'savings:write'
from role r
where r.name in ('ACCOUNTANT', 'MANAGER')
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
