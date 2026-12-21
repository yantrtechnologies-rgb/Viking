-- Phase 4: GST invoices for delivered trips.
-- Drafts have no number. Issuing assigns the next number of the financial year,
-- freezes the supplier and customer details, and moves the trips to INVOICED.
-- An issued invoice is never edited or deleted; it can only be cancelled with a reason,
-- and its number is never reused.

create table billing_settings (
  tenant_id       uuid primary key references tenant (id),
  legal_name      text not null,
  gst_regime      text not null default 'RCM' check (gst_regime in ('RCM', 'FCM_5', 'FCM_18')),
  gst_rate        numeric(5, 2) not null default 5 check (gst_rate >= 0 and gst_rate <= 28),
  sac_code        text not null default '996791' check (sac_code ~ '^[0-9]{4,8}$'),
  invoice_prefix  text not null check (invoice_prefix ~ '^[A-Z0-9]{1,5}$'),
  pan             text,
  bank_name       text,
  bank_account_no text,
  bank_ifsc       text,
  terms           text,
  updated_at      timestamptz not null default now(),
  version         integer not null default 1
);

create table invoice_series (
  tenant_id uuid not null references tenant (id),
  prefix    text not null,
  fy        text not null check (fy ~ '^[0-9]{4}$'),
  last_no   integer not null default 0 check (last_no >= 0),
  primary key (tenant_id, prefix, fy)
);

create table invoice (
  id              uuid not null default gen_random_uuid(),
  tenant_id       uuid not null,
  invoice_no      text,
  status          text not null default 'DRAFT' check (status in ('DRAFT', 'ISSUED', 'CANCELLED')),
  customer_id     uuid not null,
  branch_id       uuid not null,
  invoice_date    date not null,
  due_date        date not null,
  include_charges boolean not null default true,
  gst_regime      text not null check (gst_regime in ('RCM', 'FCM_5', 'FCM_18')),
  gst_rate        numeric(5, 2) not null,
  reverse_charge  boolean not null,
  inter_state     boolean not null,
  supplier_state  text,
  place_of_supply text,
  taxable_value   numeric(14, 2) not null default 0,
  cgst            numeric(14, 2) not null default 0,
  sgst            numeric(14, 2) not null default 0,
  igst            numeric(14, 2) not null default 0,
  tax_on_reverse_charge numeric(14, 2) not null default 0,
  round_off       numeric(6, 2) not null default 0,
  total           numeric(14, 2) not null default 0,
  amount_in_words text,
  supplier        jsonb,      -- frozen at issue: legal name, GSTIN, address, PAN, bank
  buyer           jsonb,      -- frozen at issue: name, GSTIN, billing address
  notes           text,
  cancel_reason   text,
  created_by      uuid,
  issued_by       uuid,
  issued_at       timestamptz,
  cancelled_by    uuid,
  cancelled_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  version         integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, invoice_no),
  foreign key (tenant_id, customer_id) references customer (tenant_id, id),
  foreign key (tenant_id, branch_id) references branch (tenant_id, id),
  check (due_date >= invoice_date),
  check ((status = 'DRAFT') = (invoice_no is null)),
  check (status <> 'CANCELLED' or cancel_reason is not null)
);
create index invoice_status_idx on invoice (tenant_id, status, invoice_date desc);
create index invoice_customer_idx on invoice (tenant_id, customer_id);

create table invoice_line (
  id            uuid not null default gen_random_uuid(),
  tenant_id     uuid not null,
  invoice_id    uuid not null,
  seq           integer not null,
  trip_id       uuid,
  expense_id    uuid,
  kind          text not null check (kind in ('FREIGHT', 'CHARGE')),
  description   text not null,
  sac_code      text not null,
  taxable_value numeric(14, 2) not null check (taxable_value >= 0),
  gst_rate      numeric(5, 2) not null,
  cgst          numeric(14, 2) not null default 0,
  sgst          numeric(14, 2) not null default 0,
  igst          numeric(14, 2) not null default 0,
  primary key (id),
  unique (tenant_id, invoice_id, seq),
  foreign key (tenant_id, invoice_id) references invoice (tenant_id, id) on delete cascade,
  foreign key (tenant_id, trip_id) references trip (tenant_id, id),
  foreign key (tenant_id, expense_id) references expense (tenant_id, id)
);

-- A trip is on at most one live invoice (a draft or an issued one).
create table invoice_trip (
  tenant_id  uuid not null,
  invoice_id uuid not null,
  trip_id    uuid not null,
  active     boolean not null default true,
  primary key (tenant_id, invoice_id, trip_id),
  foreign key (tenant_id, invoice_id) references invoice (tenant_id, id) on delete cascade,
  foreign key (tenant_id, trip_id) references trip (tenant_id, id)
);
create unique index invoice_trip_live on invoice_trip (tenant_id, trip_id) where active;

-- Issued invoices are frozen: only the cancellation fields may change.
create or replace function invoice_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'DRAFT' then raise exception 'issued invoices cannot be deleted' using errcode = '42501'; end if;
    return old;
  end if;
  if old.status = 'CANCELLED' then raise exception 'a cancelled invoice cannot change' using errcode = '42501'; end if;
  if old.status = 'ISSUED' and (
       new.status not in ('ISSUED', 'CANCELLED') or new.invoice_no is distinct from old.invoice_no
       or new.total is distinct from old.total or new.taxable_value is distinct from old.taxable_value
       or new.invoice_date is distinct from old.invoice_date or new.customer_id is distinct from old.customer_id
       or new.buyer is distinct from old.buyer or new.supplier is distinct from old.supplier) then
    raise exception 'an issued invoice cannot be edited' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger invoice_guard before update or delete on invoice for each row execute function invoice_guard();

create or replace function invoice_line_guard() returns trigger language plpgsql as $$
declare s text;
begin
  select status into s from invoice where id = coalesce(old.invoice_id, new.invoice_id);
  if s is not null and s <> 'DRAFT' then
    raise exception 'lines of an issued invoice cannot change' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger invoice_line_guard before insert or update or delete on invoice_line for each row execute function invoice_line_guard();

do $$
declare t text;
begin
  foreach t in array array['invoice', 'invoice_line', 'invoice_trip', 'invoice_series', 'billing_settings']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
    -- Invoices are between the company and its customers; fleet owners never see them.
    execute format('create policy no_vendor on %I as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null)', t);
  end loop;
end $$;

grant select, insert, update, delete on invoice, invoice_line, invoice_trip to viking_app;
grant select, insert, update on invoice_series, billing_settings to viking_app;

insert into permission (code, description) values
  ('invoice:read', 'View invoices'),
  ('invoice:write', 'Prepare draft invoices'),
  ('invoice:issue', 'Issue and cancel invoices, and change billing settings')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from role r
join (values
  ('COMPANY_ADMIN', 'invoice:read'), ('COMPANY_ADMIN', 'invoice:write'), ('COMPANY_ADMIN', 'invoice:issue'),
  ('ACCOUNTANT', 'invoice:read'), ('ACCOUNTANT', 'invoice:write'), ('ACCOUNTANT', 'invoice:issue'),
  ('MANAGER', 'invoice:read'), ('MANAGER', 'invoice:write')
) as p(role_name, code) on p.role_name = r.name
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
