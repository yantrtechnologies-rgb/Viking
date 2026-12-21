-- Many-to-many loading and unloading on one trip: goods can be picked up at several
-- stops and dropped at several stops. Each item records where it is picked up and where
-- it is delivered; reconciliation then works across all loadings and deliveries.

alter table trip_stop add constraint trip_stop_tenant_id_uq unique (tenant_id, id);

alter table trip_item add column pickup_stop_id uuid;
alter table trip_item
  add constraint trip_item_pickup_stop_fk foreign key (tenant_id, pickup_stop_id) references trip_stop (tenant_id, id),
  add constraint trip_item_delivery_stop_fk foreign key (tenant_id, stop_id) references trip_stop (tenant_id, id),
  add constraint trip_item_distinct_stops check (pickup_stop_id is null or stop_id is null or pickup_stop_id <> stop_id);

alter table cargo_event
  add constraint cargo_event_stop_fk foreign key (tenant_id, stop_id) references trip_stop (tenant_id, id);
create index cargo_event_trip_idx on cargo_event (tenant_id, trip_id, kind);
