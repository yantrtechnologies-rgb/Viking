-- The distance and driving time a trip covered by GPS, worked out once when the goods are
-- unloaded, so that reports over many trips need not read every position again. For review:
-- nothing is charged on these.
alter table trip add column gps_km numeric(10, 1) check (gps_km is null or gps_km >= 0);
alter table trip add column gps_driving_minutes integer check (gps_driving_minutes is null or gps_driving_minutes >= 0);
alter table trip add column gps_computed_at timestamptz;
