-- Regular bookings: a trip that repeats on chosen days of the week. Each day's trip is booked
-- once; the trip remembers which regular booking and which day it was made for.

create table booking_template (
  id              uuid not null default gen_random_uuid(),
  tenant_id       uuid not null references tenant (id),
  name            text not null,
  customer_id     uuid not null,
  goods_summary   text,
  freight_amount  numeric(14, 2) not null check (freight_amount >= 0),
  stops           jsonb not null check (jsonb_typeof(stops) = 'array'),
  weekdays        smallint[] not null check (cardinality(weekdays) between 1 and 7),
  start_time      text not null check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  starts_on       date not null,
  ends_on         date check (ends_on is null or ends_on >= starts_on),
  active          boolean not null default true,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  version         integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  foreign key (tenant_id, customer_id) references customer (tenant_id, id)
);
create index booking_template_active_idx on booking_template (tenant_id) where active;

alter table booking_template enable row level security;
alter table booking_template force row level security;
create policy tenant_isolation on booking_template using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy no_vendor on booking_template as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null);
grant select, insert, update on booking_template to viking_app;

alter table trip add column booking_template_id uuid;
alter table trip add column booked_for date;
alter table trip add constraint trip_booking_template_fk foreign key (tenant_id, booking_template_id) references booking_template (tenant_id, id);
alter table trip add constraint trip_booked_for_ck check ((booking_template_id is null) = (booked_for is null));
-- One trip per regular booking per day, however many times the booking job runs.
create unique index trip_booking_day_uq on trip (tenant_id, booking_template_id, booked_for) where booking_template_id is not null;
