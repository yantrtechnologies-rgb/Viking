-- Telematics phase 4c, last part: alerts can be closed with an outcome, and notification
-- rules can send email as well as WhatsApp.

-- ---------------------------------------------------------------- closing an alert
alter table alert add column closed_by uuid;
alter table alert add column closed_at timestamptz;
alter table alert add column outcome text check (outcome is null or outcome in ('RESOLVED', 'FALSE_ALARM', 'NO_ACTION_NEEDED'));
alter table alert add column close_note text;

-- The old rules knew two states; replace every check that mentions the status.
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'alert'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%status%' loop
    execute format('alter table alert drop constraint %I', c);
  end loop;
end $$;
alter table alert add constraint alert_status_check check (status in ('OPEN', 'ACKNOWLEDGED', 'CLOSED'));
alter table alert add constraint alert_acknowledged_check check ((status = 'OPEN') = (acknowledged_at is null));
alter table alert add constraint alert_closed_check check ((status = 'CLOSED') = (closed_at is not null) and (status = 'CLOSED') = (outcome is not null));

-- Open -> acknowledged -> closed, or open -> closed. Never backwards, and what was written when
-- the alert was acknowledged stays as it was.
create or replace function alert_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Alerts cannot be deleted' using errcode = '42501';
  end if;
  if old.status = 'CLOSED' then
    raise exception 'This alert is closed' using errcode = '42501';
  end if;
  if old.status = 'ACKNOWLEDGED' and (new.status <> 'CLOSED' or new.acknowledged_at is distinct from old.acknowledged_at
     or new.acknowledged_by is distinct from old.acknowledged_by or new.note is distinct from old.note) then
    raise exception 'This alert has already been acknowledged' using errcode = '42501';
  end if;
  if new.kind <> old.kind or new.vehicle_id <> old.vehicle_id or new.occurred_at <> old.occurred_at
     or new.details <> old.details or new.dedup_key <> old.dedup_key then
    raise exception 'An alert cannot be changed, only acknowledged or closed' using errcode = '42501';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- email notifications
alter table notification add column email text;
alter table notification alter column phone drop not null;
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'notification'::regclass and (
      (contype = 'c' and pg_get_constraintdef(oid) like '%channel%') or (contype = 'u' and pg_get_constraintdef(oid) like '%phone%')) loop
    execute format('alter table notification drop constraint %I', c);
  end loop;
end $$;
alter table notification add constraint notification_channel_check
  check ((channel = 'WHATSAPP' and phone is not null) or (channel = 'EMAIL' and email is not null));
-- One message per person, per alert, per rule, step and channel.
create unique index notification_once_idx on notification (tenant_id, alert_id, rule_id, level, channel, coalesce(phone, email));
