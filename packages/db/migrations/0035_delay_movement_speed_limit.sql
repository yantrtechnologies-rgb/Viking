-- Telematics phase 4c, second part: late-delivery and movement-without-a-trip alerts, and a
-- speed limit of a truck's own.

-- Minutes past a delivery stop's expected time before the trip counts as late; null = off.
alter table alert_settings add column delay_minutes integer default 60 check (delay_minutes is null or delay_minutes between 15 and 1440);
-- Alert when a truck that is not on any trip is driven. Off until the company asks for it:
-- many fleets move trucks to the workshop or the pump without a trip.
alter table alert_settings add column unplanned_movement boolean not null default false;

-- A loaded tanker and a light pickup should not share one limit. Null = the company's limit.
alter table vehicle add column speed_limit_kmph integer check (speed_limit_kmph is null or speed_limit_kmph between 20 and 150);

alter table alert drop constraint if exists alert_kind_check;
alter table alert add constraint alert_kind_check
  check (kind in ('GEOFENCE_ENTER', 'GEOFENCE_EXIT', 'OVERSPEED', 'STOPPAGE', 'NO_SIGNAL', 'ROUTE_DEVIATION', 'SOS', 'BREAKDOWN', 'IDLING', 'DELAYED', 'UNPLANNED_MOVEMENT'));
