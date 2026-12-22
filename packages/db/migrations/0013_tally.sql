-- Phase 4: Tally connector.
-- Ledger and voucher-type names for each company, and a record of every export so the same
-- invoice, receipt or settlement is not sent to Tally twice by accident.

create table tally_settings (
  tenant_id  uuid not null references tenant (id),
  settings   jsonb not null,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  version    integer not null default 1,
  primary key (tenant_id)
);

create table tally_export (
  id           uuid not null default gen_random_uuid(),
  tenant_id    uuid not null references tenant (id),
  period_from  date not null,
  period_to    date not null,
  kinds        text[] not null,
  counts       jsonb not null,
  masters_xml  text not null,
  vouchers_xml text not null,
  created_by   uuid,
  created_at   timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id),
  check (period_to >= period_from)
);
create index tally_export_recent_idx on tally_export (tenant_id, created_at desc);

create table tally_export_item (
  tenant_id uuid not null,
  export_id uuid not null,
  kind      text not null check (kind in ('INVOICE', 'CREDIT_NOTE', 'RECEIPT', 'ADVANCE', 'SETTLEMENT', 'PAYOUT')),
  source_id uuid not null,
  number    text not null,
  primary key (tenant_id, export_id, kind, source_id),
  foreign key (tenant_id, export_id) references tally_export (tenant_id, id)
);
create index tally_export_item_source_idx on tally_export_item (tenant_id, kind, source_id);

-- Exports are a record of what was sent; they are never edited.
create or replace function tally_export_guard() returns trigger language plpgsql as $$
begin
  raise exception 'Tally exports cannot be changed or deleted' using errcode = '42501';
end $$;
create trigger tally_export_guard before update or delete on tally_export for each row execute function tally_export_guard();
create trigger tally_export_item_guard before update or delete on tally_export_item for each row execute function tally_export_guard();

do $$
declare t text;
begin
  foreach t in array array['tally_settings', 'tally_export', 'tally_export_item']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
    execute format('create policy no_vendor on %I as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null)', t);
  end loop;
end $$;

grant select, insert, update on tally_settings to viking_app;
grant select, insert on tally_export, tally_export_item to viking_app;

insert into permission (code, description) values
  ('accounts:export', 'Set up and download exports to Tally')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, 'accounts:export'
from role r
where r.name in ('COMPANY_ADMIN', 'ACCOUNTANT')
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
