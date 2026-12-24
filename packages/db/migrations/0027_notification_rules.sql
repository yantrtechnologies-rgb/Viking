-- Notification rules: who is told on WhatsApp about which alerts, and who is told next when
-- nobody responds. `notification` is the record of every message handed to the sender.

create table notification_rule (
  id                     uuid not null default gen_random_uuid(),
  tenant_id              uuid not null references tenant (id),
  name                   text not null,
  kinds                  text[] not null check (cardinality(kinds) > 0),
  recipients             jsonb not null check (jsonb_typeof(recipients) = 'array'),
  escalate_after_minutes integer check (escalate_after_minutes between 5 and 720),
  active                 boolean not null default true,
  created_by             uuid,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  primary key (id),
  unique (tenant_id, id)
);
create index notification_rule_tenant_idx on notification_rule (tenant_id) where active;

create table notification (
  id             uuid not null default gen_random_uuid(),
  tenant_id      uuid not null references tenant (id),
  alert_id       uuid not null,
  rule_id        uuid not null,
  level          smallint not null check (level in (1, 2)),
  recipient_name text not null,
  phone          text not null,
  channel        text not null default 'WHATSAPP' check (channel = 'WHATSAPP'),
  body           text not null,
  created_at     timestamptz not null default now(),
  primary key (id),
  foreign key (tenant_id, rule_id) references notification_rule (tenant_id, id) on delete cascade,
  -- One message per person, per alert, per rule and step.
  unique (tenant_id, alert_id, rule_id, level, phone)
);
create index notification_recent_idx on notification (tenant_id, created_at desc);

alter table notification_rule enable row level security;
alter table notification_rule force row level security;
create policy tenant_isolation on notification_rule using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy no_vendor on notification_rule as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null);
grant select, insert, update, delete on notification_rule to viking_app;

alter table notification enable row level security;
alter table notification force row level security;
create policy tenant_isolation on notification using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy no_vendor on notification as restrictive using (app_fleet_owner_id() is null) with check (app_fleet_owner_id() is null);
-- A sent message is a record: it is never edited. Rows go only when their rule is deleted.
grant select, insert, delete on notification to viking_app;

insert into permission (code, description) values
  ('notification:write', 'Decide who is told on WhatsApp about alerts')
on conflict (code) do update set description = excluded.description;

alter table role disable row level security;
alter table role_permission disable row level security;
insert into role_permission (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, 'notification:write'
from role r
where r.name = 'COMPANY_ADMIN'
on conflict do nothing;
alter table role enable row level security;
alter table role_permission enable row level security;
