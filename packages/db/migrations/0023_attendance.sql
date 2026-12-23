-- Staff attendance and leave.

create table attendance (
  tenant_id     uuid not null references tenant (id),
  user_id       uuid not null,
  day           date not null,
  status        text not null check (status in ('PRESENT', 'HALF_DAY', 'ABSENT', 'ON_LEAVE', 'WEEKLY_OFF', 'HOLIDAY')),
  source        text not null check (source in ('SELF', 'OFFICE', 'LEAVE')),
  check_in_at   timestamptz,
  check_out_at  timestamptz,
  note          text,
  marked_by     uuid,
  updated_at    timestamptz not null default now(),
  primary key (tenant_id, user_id, day),
  foreign key (tenant_id, user_id) references app_user (tenant_id, id),
  check (check_out_at is null or (check_in_at is not null and check_out_at >= check_in_at))
);
create index attendance_day_idx on attendance (tenant_id, day);

create table leave_request (
  id             uuid not null default gen_random_uuid(),
  tenant_id      uuid not null references tenant (id),
  user_id        uuid not null,
  kind           text not null check (kind in ('CASUAL', 'SICK', 'EARNED', 'UNPAID')),
  from_day       date not null,
  to_day         date not null,
  days           integer not null check (days between 1 and 60),
  reason         text not null,
  status         text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  decided_by     uuid,
  decided_at     timestamptz,
  decision_note  text,
  created_at     timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references app_user (tenant_id, id),
  check (to_day >= from_day),
  -- Nobody decides their own leave.
  check (decided_by is null or decided_by <> user_id or status = 'CANCELLED')
);
create index leave_request_user_idx on leave_request (tenant_id, user_id, from_day desc);
create index leave_request_pending_idx on leave_request (tenant_id, status) where status = 'PENDING';

create table leave_allowance (
  tenant_id      uuid not null references tenant (id),
  kind           text not null check (kind in ('CASUAL', 'SICK', 'EARNED')),
  days_per_year  integer not null check (days_per_year between 0 and 60),
  updated_by     uuid,
  updated_at     timestamptz not null default now(),
  primary key (tenant_id, kind)
);

do $$
declare t text;
begin
  foreach t in array array['attendance', 'leave_request', 'leave_allowance']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
    execute format('create policy no_vendor on %I as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null)', t);
  end loop;
end $$;

grant select, insert, update, delete on attendance to viking_app;
grant select, insert, update on leave_request to viking_app;
grant select, insert, update on leave_allowance to viking_app;

insert into permission (code, description) values
  ('attendance:self', 'Mark your own attendance and ask for leave'),
  ('attendance:read', 'View everyone''s attendance and leave'),
  ('attendance:write', 'Correct attendance, decide leave requests and set leave allowances')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from role r
join (values
  ('COMPANY_ADMIN', 'attendance:self'), ('COMPANY_ADMIN', 'attendance:read'), ('COMPANY_ADMIN', 'attendance:write'),
  ('MANAGER', 'attendance:self'), ('MANAGER', 'attendance:read'), ('MANAGER', 'attendance:write'),
  ('ACCOUNTANT', 'attendance:self'), ('ACCOUNTANT', 'attendance:read'),
  ('DRIVER', 'attendance:self'), ('HELPER', 'attendance:self')
) as p (role_name, code) on p.role_name = r.name
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
