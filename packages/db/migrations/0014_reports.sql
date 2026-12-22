-- Phase 5: dashboards and profitability. Reports read existing records; only a permission is added.
insert into permission (code, description) values
  ('report:read', 'View dashboards and profitability reports')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, 'report:read'
from role r
where r.name in ('COMPANY_ADMIN', 'ACCOUNTANT', 'MANAGER')
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
