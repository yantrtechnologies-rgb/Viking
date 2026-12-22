-- Detention: free waiting time and a charge per day beyond it, on the rate card; a waiver per trip.
alter table rate_card add column detention_free_hours integer check (detention_free_hours between 0 and 720);
alter table rate_card add column detention_per_day numeric(12, 2) check (detention_per_day > 0);
alter table rate_card add constraint rate_card_detention_both check ((detention_free_hours is null) = (detention_per_day is null));

alter table trip add column detention_waived_at timestamptz;
alter table trip add column detention_waived_by uuid;
alter table trip add column detention_waive_reason text;
alter table trip add constraint trip_detention_waiver check ((detention_waived_at is null) = (detention_waive_reason is null));

alter table invoice_line drop constraint invoice_line_kind_check;
alter table invoice_line add constraint invoice_line_kind_check check (kind in ('FREIGHT', 'CHARGE', 'DETENTION'));
