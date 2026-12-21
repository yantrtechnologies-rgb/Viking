-- Phase 4: settlements with fleet owners.
-- A draft is worked out from trips, fuel, charged-back expenses and advances in the period.
-- Approval (by someone other than the preparer) numbers and freezes it; each trip, fill,
-- expense and advance can be on one live settlement only. Paying records the payout.
-- Fleet owners see their own approved and paid settlements, never drafts.

create table lease_terms (
  tenant_id         uuid not null,
  owner_id          uuid not null,
  basis             text not null check (basis in ('REVENUE_SHARE', 'PER_TRIP', 'FIXED_MONTHLY')),
  share_pct         numeric(5, 2) check (share_pct is null or (share_pct >= 0 and share_pct <= 100)),
  per_trip_amount   numeric(12, 2) check (per_trip_amount is null or per_trip_amount >= 0),
  monthly_rent      numeric(12, 2) check (monthly_rent is null or monthly_rent >= 0),
  deduct_fuel       boolean not null default true,
  deduct_categories text[] not null default '{}',
  tds_declaration   boolean not null default false,
  effective_from    date not null,
  notes             text,
  updated_at        timestamptz not null default now(),
  version           integer not null default 1,
  primary key (tenant_id, owner_id),
  foreign key (tenant_id, owner_id) references fleet_owner (tenant_id, id)
);

create table fleet_owner_advance (
  id              uuid not null default gen_random_uuid(),
  tenant_id       uuid not null,
  owner_id        uuid not null,
  idempotency_key text not null,
  kind            text not null default 'ADVANCE' check (kind in ('ADVANCE', 'CARRY_FORWARD')),
  paid_on         date not null,
  amount          numeric(14, 2) not null check (amount > 0),
  mode            text,
  reference       text,
  notes           text,
  from_settlement uuid,           -- for a carry-forward: the settlement that left it owing
  created_by      uuid,
  created_at      timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, idempotency_key),
  foreign key (tenant_id, owner_id) references fleet_owner (tenant_id, id)
);
create index fleet_owner_advance_owner_idx on fleet_owner_advance (tenant_id, owner_id, paid_on);

create table settlement (
  id              uuid not null default gen_random_uuid(),
  tenant_id       uuid not null,
  owner_id        uuid not null,
  settlement_no   text,
  status          text not null default 'DRAFT' check (status in ('DRAFT', 'APPROVED', 'PAID', 'CANCELLED')),
  period_from     date not null,
  period_to       date not null,
  basis           text not null,
  terms           jsonb not null,
  gross           numeric(14, 2) not null default 0,
  fuel            numeric(14, 2) not null default 0,
  expenses        numeric(14, 2) not null default 0,
  advances        numeric(14, 2) not null default 0,
  tds_rate        numeric(5, 2) not null default 0,
  tds             numeric(14, 2) not null default 0,
  net             numeric(14, 2) not null default 0,
  skipped_trips   text[] not null default '{}',
  prepared_by     uuid,
  approved_by     uuid,
  approved_at     timestamptz,
  paid_on         date,
  pay_mode        text,
  pay_reference   text,
  paid_by         uuid,
  cancel_reason   text,
  cancelled_by    uuid,
  cancelled_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  version         integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, settlement_no),
  foreign key (tenant_id, owner_id) references fleet_owner (tenant_id, id),
  check (period_to >= period_from),
  check ((status = 'DRAFT') = (settlement_no is null) or status = 'CANCELLED'),
  check (approved_by is null or approved_by is distinct from prepared_by),
  check (status <> 'PAID' or paid_on is not null),
  check (status <> 'CANCELLED' or cancel_reason is not null)
);
create index settlement_owner_idx on settlement (tenant_id, owner_id, period_from);
-- Overlapping periods for one owner are refused by the API under a lock on the owner row;
-- the unique indexes on settlement_line below stop any item being settled twice regardless.

create table settlement_line (
  id             uuid not null default gen_random_uuid(),
  tenant_id      uuid not null,
  settlement_id  uuid not null,
  owner_id       uuid not null,
  seq            integer not null,
  kind           text not null check (kind in ('EARNING', 'FUEL', 'EXPENSE', 'ADVANCE', 'TDS')),
  trip_id        uuid,
  vehicle_id     uuid,
  fuel_entry_id  uuid,
  expense_id     uuid,
  advance_id     uuid,
  description    text not null,
  amount         numeric(14, 2) not null,
  active         boolean not null default true,
  primary key (id),
  unique (tenant_id, settlement_id, seq),
  foreign key (tenant_id, settlement_id) references settlement (tenant_id, id) on delete cascade,
  foreign key (tenant_id, trip_id) references trip (tenant_id, id),
  foreign key (tenant_id, vehicle_id) references vehicle (tenant_id, id),
  foreign key (tenant_id, fuel_entry_id) references fuel_entry (tenant_id, id),
  foreign key (tenant_id, expense_id) references expense (tenant_id, id),
  foreign key (tenant_id, advance_id) references fleet_owner_advance (tenant_id, id)
);
create unique index settlement_line_trip on settlement_line (tenant_id, trip_id) where active and kind = 'EARNING' and trip_id is not null;
create unique index settlement_line_fuel on settlement_line (tenant_id, fuel_entry_id) where active and fuel_entry_id is not null;
create unique index settlement_line_expense on settlement_line (tenant_id, expense_id) where active and expense_id is not null;
create unique index settlement_line_advance on settlement_line (tenant_id, advance_id) where active and advance_id is not null;

-- Approved and paid settlements are frozen.
create or replace function settlement_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'DRAFT' then raise exception 'only drafts can be deleted' using errcode = '42501'; end if;
    return old;
  end if;
  if old.status in ('PAID', 'CANCELLED') then raise exception 'a % settlement cannot change', lower(old.status) using errcode = '42501'; end if;
  if old.status = 'APPROVED' and (new.net is distinct from old.net or new.gross is distinct from old.gross
     or new.settlement_no is distinct from old.settlement_no or new.period_from is distinct from old.period_from
     or new.period_to is distinct from old.period_to or new.status not in ('APPROVED', 'PAID', 'CANCELLED')) then
    raise exception 'an approved settlement cannot be edited' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger settlement_guard before update or delete on settlement for each row execute function settlement_guard();

create or replace function settlement_line_guard() returns trigger language plpgsql as $$
declare s text;
begin
  select status into s from settlement where id = coalesce(new.settlement_id, old.settlement_id);
  if s is null or s = 'DRAFT' then return coalesce(new, old); end if;
  -- After approval the only change is releasing lines when the settlement is cancelled.
  if tg_op = 'UPDATE' and s = 'CANCELLED' and old.active and not new.active
     and new.amount = old.amount and new.kind = old.kind then
    return new;
  end if;
  raise exception 'lines of an approved settlement cannot change' using errcode = '42501';
end $$;
create trigger settlement_line_guard before insert or update or delete on settlement_line for each row execute function settlement_line_guard();

create or replace function owner_advance_guard() returns trigger language plpgsql as $$
begin
  raise exception 'advances cannot be changed or deleted' using errcode = '42501';
end $$;
create trigger owner_advance_guard before update or delete on fleet_owner_advance for each row execute function owner_advance_guard();

do $$
declare t text;
begin
  foreach t in array array['lease_terms', 'fleet_owner_advance', 'settlement', 'settlement_line']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
  end loop;
end $$;

-- Fleet owners read their own terms and advances; nothing else, and they write nothing.
create policy vendor_scope on lease_terms as restrictive
  using (app_fleet_owner_id() is null or owner_id = app_fleet_owner_id()) with check (app_fleet_owner_id() is null);
create policy vendor_scope on fleet_owner_advance as restrictive
  using (app_fleet_owner_id() is null or owner_id = app_fleet_owner_id()) with check (app_fleet_owner_id() is null);
-- ...and only approved or paid settlements.
create policy vendor_scope on settlement as restrictive
  using (app_fleet_owner_id() is null or (owner_id = app_fleet_owner_id() and status in ('APPROVED', 'PAID')))
  with check (app_fleet_owner_id() is null);
create policy vendor_scope on settlement_line as restrictive
  using (app_fleet_owner_id() is null or (owner_id = app_fleet_owner_id()
         and exists (select 1 from settlement s where s.id = settlement_id and s.status in ('APPROVED', 'PAID'))))
  with check (app_fleet_owner_id() is null);

grant select, insert, update on lease_terms to viking_app;
grant select, insert on fleet_owner_advance to viking_app;
grant select, insert, update, delete on settlement, settlement_line to viking_app;

insert into permission (code, description) values
  ('settlement:read', 'View fleet-owner settlements'),
  ('settlement:write', 'Set lease terms, record advances to fleet owners and prepare settlements'),
  ('settlement:approve', 'Approve, pay and cancel fleet-owner settlements (not ones you prepared)')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from role r
join (values
  ('COMPANY_ADMIN', 'settlement:read'), ('COMPANY_ADMIN', 'settlement:write'), ('COMPANY_ADMIN', 'settlement:approve'),
  ('ACCOUNTANT', 'settlement:read'), ('ACCOUNTANT', 'settlement:write'), ('ACCOUNTANT', 'settlement:approve'),
  ('MANAGER', 'settlement:read'), ('MANAGER', 'settlement:write'),
  ('FLEET_OWNER', 'settlement:read')
) as p(role_name, code) on p.role_name = r.name
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
