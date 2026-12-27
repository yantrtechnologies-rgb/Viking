-- Two more alerts from tracker data, and two limits a plan can set.

-- ---------------------------------------------------------------- alerts
-- A sudden fall in the tank while the truck stands still, and a tracker that has lost its
-- power feed. Both on unless the company switches them off.
alter table alert_settings add column fuel_drop_alert boolean not null default true;
alter table alert_settings add column power_cut_alert boolean not null default true;

alter table alert drop constraint if exists alert_kind_check;
alter table alert add constraint alert_kind_check
  check (kind in ('GEOFENCE_ENTER', 'GEOFENCE_EXIT', 'OVERSPEED', 'STOPPAGE', 'NO_SIGNAL', 'ROUTE_DEVIATION', 'SOS', 'BREAKDOWN', 'IDLING', 'DELAYED', 'UNPLANNED_MOVEMENT', 'FUEL_DROP', 'POWER_CUT'));

-- ---------------------------------------------------------------- plan limits
-- How many days of location history a company may look back over, and how many marked places
-- it may keep. Null means no limit beyond the platform's own (90 days of history).
-- Copied to the company when the plan is assigned, like the truck allowance.
alter table plan add column history_days integer check (history_days is null or history_days between 7 and 90);
alter table plan add column geofence_limit integer check (geofence_limit is null or geofence_limit between 1 and 10000);
alter table tenant add column history_days integer;
alter table tenant add column geofence_limit integer;
