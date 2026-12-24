-- Stock: stores, items, an append-only stock ledger with a running balance that cannot go
-- below zero, and stock counts that correct the books only after a second person approves.

create table warehouse (
  id         uuid not null default gen_random_uuid(),
  tenant_id  uuid not null references tenant (id),
  branch_id  uuid not null,
  name       text not null,
  active     boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id),
  foreign key (tenant_id, branch_id) references branch (tenant_id, id)
);
create unique index warehouse_name_uq on warehouse (tenant_id, lower(name));

create table product (
  id            uuid not null default gen_random_uuid(),
  tenant_id     uuid not null references tenant (id),
  sku           text not null,
  name          text not null,
  unit          text not null check (unit in ('PIECE', 'LITRE', 'KG', 'METRE', 'SET', 'BOX', 'TONNE')),
  reorder_level numeric(12, 3) check (reorder_level >= 0),
  -- Weighted average cost of company stock; null until the first receipt.
  average_cost  numeric(14, 2) check (average_cost >= 0),
  active        boolean not null default true,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, sku)
);

create table stock_count (
  id           uuid not null default gen_random_uuid(),
  tenant_id    uuid not null references tenant (id),
  warehouse_id uuid not null,
  product_id   uuid not null,
  ownership    text not null check (ownership in ('COMPANY', 'CUSTODY')),
  system_qty   numeric(12, 3) not null,
  counted_qty  numeric(12, 3) not null check (counted_qty >= 0),
  note         text,
  status       text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  counted_by   uuid not null,
  decided_by   uuid,
  decided_at   timestamptz,
  decision_note text,
  created_at   timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id),
  foreign key (tenant_id, warehouse_id) references warehouse (tenant_id, id),
  foreign key (tenant_id, product_id) references product (tenant_id, id),
  check ((status = 'PENDING') = (decided_by is null)),
  -- Nobody approves their own count.
  check (decided_by is null or decided_by <> counted_by)
);
-- One open count per item, store and owner at a time.
create unique index stock_count_open_uq on stock_count (tenant_id, warehouse_id, product_id, ownership) where status = 'PENDING';
create index stock_count_status_idx on stock_count (tenant_id, status, created_at desc);

create table stock_ledger (
  id              uuid not null default gen_random_uuid(),
  tenant_id       uuid not null references tenant (id),
  warehouse_id    uuid not null,
  product_id      uuid not null,
  ownership       text not null check (ownership in ('COMPANY', 'CUSTODY')),
  kind            text not null check (kind in ('RECEIPT', 'ISSUE', 'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT')),
  qty             numeric(12, 3) not null check (qty <> 0),
  balance_after   numeric(12, 3) not null check (balance_after >= 0),
  unit_cost       numeric(14, 2) check (unit_cost >= 0),
  reference       text,
  note            text,
  vehicle_id      uuid,
  trip_id         uuid,
  transfer_id     uuid,
  stock_count_id  uuid,
  idempotency_key text not null,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, idempotency_key),
  foreign key (tenant_id, warehouse_id) references warehouse (tenant_id, id),
  foreign key (tenant_id, product_id) references product (tenant_id, id),
  foreign key (tenant_id, vehicle_id) references vehicle (tenant_id, id),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id),
  foreign key (tenant_id, stock_count_id) references stock_count (tenant_id, id),
  check ((kind in ('RECEIPT', 'TRANSFER_IN') and qty > 0) or (kind in ('ISSUE', 'TRANSFER_OUT') and qty < 0) or kind = 'ADJUSTMENT'),
  check (ownership = 'COMPANY' or unit_cost is null)
);
create index stock_ledger_card_idx on stock_ledger (tenant_id, product_id, created_at desc);

create table stock_balance (
  tenant_id    uuid not null references tenant (id),
  warehouse_id uuid not null,
  product_id   uuid not null,
  ownership    text not null check (ownership in ('COMPANY', 'CUSTODY')),
  qty          numeric(12, 3) not null default 0 check (qty >= 0),
  updated_at   timestamptz not null default now(),
  primary key (tenant_id, warehouse_id, product_id, ownership),
  foreign key (tenant_id, warehouse_id) references warehouse (tenant_id, id),
  foreign key (tenant_id, product_id) references product (tenant_id, id)
);

do $$
declare t text;
begin
  foreach t in array array['warehouse', 'product', 'stock_count', 'stock_ledger', 'stock_balance']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
    execute format('create policy no_vendor on %I as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null)', t);
  end loop;
end $$;
grant select, insert, update on warehouse, product, stock_count, stock_balance to viking_app;
-- The ledger is a record: lines are added, never changed or removed.
grant select, insert on stock_ledger to viking_app;

insert into permission (code, description) values
  ('inventory:read', 'View stores, items and stock'),
  ('inventory:write', 'Receive, issue, move and count stock; add items and stores'),
  ('inventory:approve', 'Approve stock counts made by someone else')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from role r
join (values
  ('COMPANY_ADMIN', 'inventory:read'), ('COMPANY_ADMIN', 'inventory:write'), ('COMPANY_ADMIN', 'inventory:approve'),
  ('MANAGER', 'inventory:read'), ('MANAGER', 'inventory:write'), ('MANAGER', 'inventory:approve'),
  ('ACCOUNTANT', 'inventory:read')
) as p (role_name, code) on p.role_name = r.name
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
