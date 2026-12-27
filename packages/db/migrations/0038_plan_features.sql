-- Telematics phase 4f: what a plan includes. A plan lists the add-on features a company on it
-- may use; the list is copied to the company when the plan is assigned, as the truck allowance
-- is, because a company cannot read the plan table. Null on a company means "everything",
-- which is what every company has had until now.
alter table plan add column features text[] not null default array['LOCATION_HISTORY', 'GPS_CONNECTIONS', 'ALERT_MESSAGES', 'FUEL_SENSOR', 'BILLING_CHECK'];
alter table tenant add column features text[];
