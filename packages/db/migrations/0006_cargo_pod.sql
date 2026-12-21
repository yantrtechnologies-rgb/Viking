-- Phase 3: goods on trips, loading and unloading with evidence, automatic discrepancy
-- detection with an investigation workflow, and electronic proof of delivery (spec 8, 9).
-- Evidence and history are append-only: the application can add, never change or delete.

create table trip_item (
  id             uuid not null default gen_random_uuid(),
  tenant_id      uuid not null,
  trip_id        uuid not null,
  stop_id        uuid,                       -- delivery stop this item goes to
  description    text not null,
  sku            text,
  hsn_code       text check (hsn_code is null or hsn_code ~ '^[0-9]{4,8}$'),
  uom            text not null default 'NOS',
  quantity       numeric(14, 3) not null check (quantity > 0),
  packages       integer check (packages is null or packages >= 0),
  weight_kg      numeric(12, 2) check (weight_kg is null or weight_kg >= 0),
  declared_value numeric(14, 2) check (declared_value is null or declared_value >= 0),
  fragile        boolean not null default false,
  hazardous      boolean not null default false,
  handling_notes text,
  ownership      text not null default 'CUSTOMER_CUSTODY' check (ownership in ('CUSTOMER_CUSTODY', 'COMPANY_STOCK')),
  created_at     timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id) on delete cascade
);
create index trip_item_trip_idx on trip_item (tenant_id, trip_id);

-- One loading or unloading at a stop. idempotency_key makes offline re-submission safe.
create table cargo_event (
  id               uuid not null default gen_random_uuid(),
  tenant_id        uuid not null,
  trip_id          uuid not null,
  stop_id          uuid,
  kind             text not null check (kind in ('LOADING', 'UNLOADING')),
  idempotency_key  text not null,
  recorded_by      uuid,
  recorded_at      timestamptz not null default now(),
  lat              numeric(9, 6),
  lng              numeric(9, 6),
  driver_acknowledged_by uuid,
  recipient_name   text,
  recipient_phone  text,
  remarks          text,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, idempotency_key),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id) on delete cascade,
  check (kind = 'LOADING' or recipient_name is not null)
);

create table cargo_event_line (
  tenant_id     uuid not null,
  event_id      uuid not null,
  trip_item_id  uuid not null,
  qty_good      numeric(14, 3) not null default 0 check (qty_good >= 0),
  qty_damaged   numeric(14, 3) not null default 0 check (qty_damaged >= 0),
  qty_rejected  numeric(14, 3) not null default 0 check (qty_rejected >= 0),
  condition_note text,
  primary key (tenant_id, event_id, trip_item_id),
  foreign key (tenant_id, event_id) references cargo_event (tenant_id, id) on delete cascade,
  foreign key (tenant_id, trip_item_id) references trip_item (tenant_id, id)
);

-- Photos, signatures and documents. The file lives in S3; this row proves what was
-- uploaded (SHA-256), when, where and by whom.
create table evidence_file (
  id           uuid not null default gen_random_uuid(),
  tenant_id    uuid not null,
  trip_id      uuid not null,
  kind         text not null check (kind in ('PHOTO', 'SIGNATURE', 'DOCUMENT')),
  s3_key       text not null unique,
  sha256       text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  content_type text not null,
  size_bytes   integer check (size_bytes is null or size_bytes between 1 and 26214400),
  captured_at  timestamptz,
  lat          numeric(9, 6),
  lng          numeric(9, 6),
  uploaded_by  uuid,
  created_at   timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id)
);

-- Which evidence belongs to which loading / unloading (files are uploaded first, then linked).
create table cargo_event_evidence (
  tenant_id   uuid not null,
  event_id    uuid not null,
  evidence_id uuid not null,
  primary key (tenant_id, event_id, evidence_id),
  foreign key (tenant_id, event_id) references cargo_event (tenant_id, id) on delete cascade,
  foreign key (tenant_id, evidence_id) references evidence_file (tenant_id, id)
);

create table discrepancy_case (
  id             uuid not null default gen_random_uuid(),
  tenant_id      uuid not null,
  trip_id        uuid not null,
  trip_item_id   uuid not null,
  event_id       uuid not null,
  kind           text not null check (kind in ('SHORTAGE', 'EXCESS', 'DAMAGE', 'REJECTION')),
  quantity       numeric(14, 3) not null check (quantity > 0),
  value_estimate numeric(14, 2),
  status         text not null default 'OPEN' check (status in ('OPEN', 'INVESTIGATING', 'RESOLVED', 'WRITTEN_OFF')),
  owner_user_id  uuid,
  resolution     text,
  created_at     timestamptz not null default now(),
  resolved_at    timestamptz,
  resolved_by    uuid,
  version        integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, event_id, trip_item_id, kind),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id),
  foreign key (tenant_id, trip_item_id) references trip_item (tenant_id, id),
  foreign key (tenant_id, event_id) references cargo_event (tenant_id, id),
  check ((status in ('RESOLVED', 'WRITTEN_OFF')) = (resolution is not null))
);

create table discrepancy_note (
  id         bigint generated always as identity primary key,
  tenant_id  uuid not null,
  case_id    uuid not null,
  author_id  uuid,
  note       text not null,
  status_to  text,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, case_id) references discrepancy_case (tenant_id, id)
);

-- Proof of delivery for one delivery stop, verified by a manager.
create table proof_of_delivery (
  id                 uuid not null default gen_random_uuid(),
  tenant_id          uuid not null,
  trip_id            uuid not null,
  unloading_event_id uuid not null,
  status             text not null default 'PENDING' check (status in ('PENDING', 'VERIFIED', 'DISPUTED')),
  verified_by        uuid,
  verified_at        timestamptz,
  note               text,
  created_at         timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id),
  unique (tenant_id, unloading_event_id),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id),
  foreign key (tenant_id, unloading_event_id) references cargo_event (tenant_id, id)
);

-- ---------------------------------------------------------------- row-level security
do $$
declare t text;
begin
  foreach t in array array['trip_item', 'cargo_event', 'cargo_event_line', 'evidence_file', 'cargo_event_evidence',
                           'discrepancy_case', 'discrepancy_note', 'proof_of_delivery']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
  end loop;
  -- Fleet owners read cargo records of trips on their own trucks, never write.
  foreach t in array array['trip_item', 'cargo_event', 'evidence_file', 'discrepancy_case', 'proof_of_delivery']
  loop
    execute format($f$
      create policy vendor_scope on %I as restrictive
        using (app_fleet_owner_id() is null or exists (
          select 1 from trip x where x.tenant_id = %I.tenant_id and x.id = %I.trip_id and x.owner_id = app_fleet_owner_id()))
        with check (app_fleet_owner_id() is null)$f$, t, t, t);
  end loop;
end $$;
create policy vendor_scope on cargo_event_line as restrictive
  using (app_fleet_owner_id() is null or exists (
    select 1 from cargo_event e join trip x on x.tenant_id = e.tenant_id and x.id = e.trip_id
    where e.tenant_id = cargo_event_line.tenant_id and e.id = cargo_event_line.event_id and x.owner_id = app_fleet_owner_id()))
  with check (app_fleet_owner_id() is null);
create policy vendor_none on discrepancy_note as restrictive using (app_fleet_owner_id() is null);
create policy vendor_none on cargo_event_evidence as restrictive using (app_fleet_owner_id() is null);

grant select, insert on trip_item, cargo_event, cargo_event_line, evidence_file, cargo_event_evidence, discrepancy_note to viking_app;
grant delete on trip_item to viking_app;            -- only before loading (enforced by the API)
grant select, insert, update on discrepancy_case, proof_of_delivery to viking_app;

insert into permission (code, description) values
  ('cargo:write', 'Record goods, loading and unloading'),
  ('pod:verify', 'Verify proof of delivery and resolve goods discrepancies')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from role r
join (values
  ('COMPANY_ADMIN', 'cargo:write'), ('COMPANY_ADMIN', 'pod:verify'),
  ('MANAGER', 'cargo:write'), ('MANAGER', 'pod:verify'),
  ('DRIVER', 'cargo:write'), ('HELPER', 'cargo:write')
) as p(role_name, code) on p.role_name = r.name
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
