-- Revenue protection: earned money that was not billed, from identified to recovered.

create table leakage_finding (
  id               uuid not null default gen_random_uuid(),
  tenant_id        uuid not null references tenant (id),
  kind             text not null check (kind in ('UNBILLED_TRIP', 'CLOSED_WITHOUT_INVOICE', 'NO_FREIGHT', 'CHARGE_NOT_BILLED', 'DETENTION_NOT_BILLED')),
  source_kind      text not null check (source_kind in ('TRIP', 'EXPENSE')),
  source_id        uuid not null,
  trip_id          uuid,
  customer_id      uuid,
  amount           numeric(14, 2) not null check (amount >= 0),
  detail           text not null,
  detected_on      date not null,
  status           text not null default 'IDENTIFIED' check (status in ('IDENTIFIED', 'VALIDATED', 'RECOVERED', 'DISMISSED')),
  validated_by     uuid,
  validated_at     timestamptz,
  validation_note  text,
  recovered_amount numeric(14, 2) check (recovered_amount >= 0),
  recovered_by     uuid,
  recovered_at     timestamptz,
  recovery_note    text,
  dismissed_by     uuid,
  dismissed_at     timestamptz,
  dismiss_reason   text,
  -- Closed by the daily check because the cause went away, not by a person.
  auto_resolved    boolean not null default false,
  created_at       timestamptz not null default now(),
  version          integer not null default 1,
  primary key (id),
  unique (tenant_id, id),
  -- One case per cause, for good: a dismissed case is not raised again.
  unique (tenant_id, kind, source_id),
  foreign key (tenant_id, trip_id) references trip (tenant_id, id),
  check ((status = 'RECOVERED') = (recovered_amount is not null)),
  check ((status = 'DISMISSED') = (dismiss_reason is not null))
);
create index leakage_finding_status_idx on leakage_finding (tenant_id, status);

-- A recovered or dismissed case is a closed record.
create or replace function leakage_finding_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Revenue findings cannot be deleted; dismiss them with a reason' using errcode = '42501';
  end if;
  if old.status in ('RECOVERED', 'DISMISSED') then
    raise exception 'This finding is already %', lower(old.status) using errcode = '42501';
  end if;
  return new;
end $$;
create trigger leakage_finding_guard before update or delete on leakage_finding for each row execute function leakage_finding_guard();

alter table leakage_finding enable row level security;
alter table leakage_finding force row level security;
create policy tenant_isolation on leakage_finding using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy no_vendor on leakage_finding as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null);
grant select, insert, update on leakage_finding to viking_app;

insert into permission (code, description) values
  ('leakage:read', 'View money earned but not billed'),
  ('leakage:write', 'Check for unbilled money and confirm, recover or dismiss each case')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from role r
join (values
  ('COMPANY_ADMIN', 'leakage:read'), ('COMPANY_ADMIN', 'leakage:write'),
  ('ACCOUNTANT', 'leakage:read'), ('ACCOUNTANT', 'leakage:write'),
  ('MANAGER', 'leakage:read')
) as p (role_name, code) on p.role_name = r.name
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
