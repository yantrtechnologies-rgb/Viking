-- A tracker can be recorded before it is fitted: bought, on the shelf, waiting for a truck.
-- In stock it has no truck and no token; fitting it gives it both.
alter table gps_device alter column vehicle_id drop not null;
alter table gps_device alter column token_hash drop not null;

do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'gps_device'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%status%' loop
    execute format('alter table gps_device drop constraint %I', c);
  end loop;
end $$;
alter table gps_device add constraint gps_device_status_check check (status in ('IN_STOCK', 'ACTIVE', 'RETIRED'));
-- A working tracker is on a truck and has a token. One in stock has neither.
alter table gps_device add constraint gps_device_fitted_check
  check ((status = 'ACTIVE' and vehicle_id is not null and token_hash is not null) or (status = 'IN_STOCK' and vehicle_id is null) or status = 'RETIRED');
-- The same tracker cannot sit in one company's stock twice.
create unique index gps_device_stock_uq on gps_device (tenant_id, device_id) where status = 'IN_STOCK';
