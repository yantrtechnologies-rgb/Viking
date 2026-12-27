-- The in-app assistant: how many questions each person asked each day, how much text went to
-- and came from the model, and whether answers were found helpful. Counts only: the questions
-- and answers themselves are never stored.
create table assistant_usage (
  tenant_id     uuid not null references tenant (id),
  user_id       uuid not null,
  day           date not null,
  questions     integer not null default 0 check (questions >= 0),
  input_tokens  bigint not null default 0,
  output_tokens bigint not null default 0,
  helpful       integer not null default 0,
  unhelpful     integer not null default 0,
  primary key (tenant_id, user_id, day)
);
create index assistant_usage_day_idx on assistant_usage (tenant_id, day);

alter table assistant_usage enable row level security;
alter table assistant_usage force row level security;
create policy tenant_isolation on assistant_usage using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
grant select, insert, update on assistant_usage to viking_app;

-- Plans made before the assistant existed do not list it. Give it to them, so that adding the
-- assistant does not quietly take it away from companies already on a plan; Xolnet can untick it.
update plan set features = array_append(features, 'ASSISTANT') where not ('ASSISTANT' = any (features));
update tenant set features = array_append(features, 'ASSISTANT') where features is not null and not ('ASSISTANT' = any (features));
