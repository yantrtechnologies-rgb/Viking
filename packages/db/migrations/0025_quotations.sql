-- Quotations: a price offered to a customer, which becomes a booked trip once accepted.

create table quotation (
  id             uuid not null default gen_random_uuid(),
  tenant_id      uuid not null references tenant (id),
  quote_no       text not null,
  customer_id    uuid not null,
  origin         text not null,
  destination    text not null,
  goods_summary  text,
  vehicle_type   text,
  weight_kg      numeric(10, 1) check (weight_kg > 0),
  amount         numeric(14, 2) not null check (amount >= 0),
  rate_lane_id   uuid,
  freight_source text not null default 'MANUAL' check (freight_source in ('MANUAL', 'RATE_CARD')),
  freight_detail jsonb,
  valid_until    date not null,
  notes          text,
  status         text not null default 'DRAFT' check (status in ('DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'CONVERTED')),
  sent_at        timestamptz,
  accepted_at    timestamptz,
  decline_reason text,
  trip_id        uuid,
  created_by     uuid,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, quote_no),
  foreign key (tenant_id, customer_id) references customer (tenant_id, id),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id),
  check ((status = 'CONVERTED') = (trip_id is not null)),
  check ((status = 'DECLINED') = (decline_reason is not null))
);
create index quotation_status_idx on quotation (tenant_id, status, created_at desc);
-- One trip per quotation.
create unique index quotation_trip_uq on quotation (tenant_id, trip_id) where trip_id is not null;

alter table quotation enable row level security;
alter table quotation force row level security;
create policy tenant_isolation on quotation using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy no_vendor on quotation as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null);
grant select, insert, update on quotation to viking_app;

insert into permission (code, description) values
  ('quote:read', 'View quotations and customers'' credit position'),
  ('quote:write', 'Prepare quotations and record the customer''s answer')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from role r
join (values
  ('COMPANY_ADMIN', 'quote:read'), ('COMPANY_ADMIN', 'quote:write'),
  ('MANAGER', 'quote:read'), ('MANAGER', 'quote:write'),
  ('ACCOUNTANT', 'quote:read')
) as p (role_name, code) on p.role_name = r.name
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
