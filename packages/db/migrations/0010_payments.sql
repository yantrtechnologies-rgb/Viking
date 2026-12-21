-- Phase 4: customer payments, allocation to invoices, and credit notes.
-- Receivable on an invoice = total - live allocations - credit notes.
-- Payments are never edited or deleted: a bounced cheque is reversed with a reason.
-- Credit notes are numbered (own series, at most 16 characters) and never change.

create table payment (
  id              uuid not null default gen_random_uuid(),
  tenant_id       uuid not null,
  receipt_no      text not null,
  idempotency_key text not null,
  customer_id     uuid not null,
  received_on     date not null,
  mode            text not null check (mode in ('NEFT', 'RTGS', 'IMPS', 'UPI', 'CHEQUE', 'CASH', 'OTHER')),
  reference       text,
  amount          numeric(14, 2) not null check (amount >= 0),
  tds_amount      numeric(14, 2) not null default 0 check (tds_amount >= 0),
  status          text not null default 'RECEIVED' check (status in ('RECEIVED', 'REVERSED')),
  notes           text,
  reverse_reason  text,
  reversed_by     uuid,
  reversed_at     timestamptz,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  version         integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, receipt_no),
  unique (tenant_id, idempotency_key),
  foreign key (tenant_id, customer_id) references customer (tenant_id, id),
  check (amount + tds_amount > 0),
  check (status <> 'REVERSED' or reverse_reason is not null)
);
create index payment_customer_idx on payment (tenant_id, customer_id, received_on desc);

create table payment_allocation (
  id          uuid not null default gen_random_uuid(),
  tenant_id   uuid not null,
  payment_id  uuid not null,
  invoice_id  uuid not null,
  amount      numeric(14, 2) not null check (amount > 0),
  active      boolean not null default true,
  created_by  uuid,
  created_at  timestamptz not null default now(),
  primary key (id),
  foreign key (tenant_id, payment_id) references payment (tenant_id, id),
  foreign key (tenant_id, invoice_id) references invoice (tenant_id, id)
);
create index payment_allocation_invoice_idx on payment_allocation (tenant_id, invoice_id) where active;
create index payment_allocation_payment_idx on payment_allocation (tenant_id, payment_id);

create table credit_note (
  id              uuid not null default gen_random_uuid(),
  tenant_id       uuid not null,
  credit_note_no  text not null,
  invoice_id      uuid not null,
  customer_id     uuid not null,
  note_date       date not null,
  reason          text not null,
  taxable_value   numeric(14, 2) not null check (taxable_value > 0),
  gst_rate        numeric(5, 2) not null,
  cgst            numeric(14, 2) not null default 0,
  sgst            numeric(14, 2) not null default 0,
  igst            numeric(14, 2) not null default 0,
  tax_on_reverse_charge numeric(14, 2) not null default 0,
  round_off       numeric(6, 2) not null default 0,
  total           numeric(14, 2) not null check (total > 0),
  created_by      uuid,
  created_at      timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, credit_note_no),
  foreign key (tenant_id, invoice_id) references invoice (tenant_id, id),
  foreign key (tenant_id, customer_id) references customer (tenant_id, id)
);
create index credit_note_invoice_idx on credit_note (tenant_id, invoice_id);

-- Money records are append-only.
create or replace function payment_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'payments cannot be deleted; reverse them' using errcode = '42501'; end if;
  if old.status = 'REVERSED' then raise exception 'a reversed payment cannot change' using errcode = '42501'; end if;
  if new.amount is distinct from old.amount or new.tds_amount is distinct from old.tds_amount
     or new.customer_id is distinct from old.customer_id or new.receipt_no is distinct from old.receipt_no
     or new.received_on is distinct from old.received_on then
    raise exception 'a recorded payment cannot be edited; reverse it and record it again' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger payment_guard before update or delete on payment for each row execute function payment_guard();

create or replace function allocation_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'allocations cannot be deleted' using errcode = '42501'; end if;
  if new.amount is distinct from old.amount or new.invoice_id is distinct from old.invoice_id
     or new.payment_id is distinct from old.payment_id or (old.active = false and new.active = true) then
    raise exception 'an allocation can only be released' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger allocation_guard before update or delete on payment_allocation for each row execute function allocation_guard();

create or replace function credit_note_guard() returns trigger language plpgsql as $$
begin
  raise exception 'credit notes cannot be changed or deleted' using errcode = '42501';
end $$;
create trigger credit_note_guard before update or delete on credit_note for each row execute function credit_note_guard();

do $$
declare t text;
begin
  foreach t in array array['payment', 'payment_allocation', 'credit_note']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
    execute format('create policy no_vendor on %I as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null)', t);
  end loop;
end $$;

grant select, insert, update on payment, payment_allocation to viking_app;
grant select, insert on credit_note to viking_app;

insert into permission (code, description) values ('payment:write', 'Record and reverse customer payments')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, 'payment:write' from role r where r.name in ('COMPANY_ADMIN', 'ACCOUNTANT')
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
