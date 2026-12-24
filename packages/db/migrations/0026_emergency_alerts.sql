-- A driver's SOS and breakdown reports are alerts like any other, raised by a person.
alter table alert drop constraint if exists alert_kind_check;
alter table alert add constraint alert_kind_check
  check (kind in ('GEOFENCE_ENTER', 'GEOFENCE_EXIT', 'OVERSPEED', 'STOPPAGE', 'NO_SIGNAL', 'ROUTE_DEVIATION', 'SOS', 'BREAKDOWN'));
