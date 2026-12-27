-- Where a truck has been says where its driver has been. Location history gets its own
-- right (it used to ride on "view vehicles", which drivers and helpers hold).

insert into permission (code, description) values
  ('tracking:history', 'See where a truck has been (location history and playback)')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from role r
join (values
  ('COMPANY_ADMIN', 'tracking:history'),
  ('MANAGER', 'tracking:history'),
  ('FLEET_OWNER', 'tracking:history')
) as p (role_name, code) on p.role_name = r.name
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;

-- A connection can now be disconnected for good (it could only be paused before).
grant delete on gps_integration to viking_app;

-- The simulated provider: a kind of connection with no outside provider behind it.
-- The inline check from 0005 was named by PostgreSQL; drop it by that name and add a named one.
alter table gps_integration drop constraint if exists gps_integration_kind_check;
alter table gps_integration add constraint gps_integration_kind_check check (kind in ('PUSH_WEBHOOK', 'PULL_API', 'SIMULATED'));
