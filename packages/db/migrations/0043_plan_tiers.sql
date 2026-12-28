-- Plans as sold in the sales brochure (December 2026): Starter, Professional and Expert, priced
-- per truck a month, with a yearly price, a one-time implementation fee and a minimum of five
-- trucks. A plan now also switches whole parts of Viking on and off, not just the six add-ons.

alter table plan add column per_truck boolean not null default false;
alter table plan add column annual_price numeric;
alter table plan add column onboarding_fee numeric;
alter table plan add column min_trucks integer check (min_trucks is null or min_trucks >= 1);

-- Plans and companies that exist today were sold with everything in Viking. Give them every new
-- switch, so that adding the switches takes nothing away from anyone; Xolnet can untick them.
update plan set features = (select array_agg(distinct f) from unnest(features || array['REGULAR_BOOKINGS', 'DISCREPANCIES_INBOX', 'QUOTATIONS', 'RATE_CARDS', 'DRIVING_ALERTS', 'ROUTE_PLANNING', 'GPS_ALERTS', 'ESCALATIONS', 'MULTI_GPS', 'DETENTION', 'TALLY', 'REVENUE_PROTECTION', 'FLEET_OWNERS', 'OWNER_CONTRIBUTION', 'MAINTENANCE', 'TYRES', 'INVENTORY', 'ATTENDANCE', 'CUSTOM_ROLES', 'AUDIT_TRAIL', 'PROFITABILITY', 'SCORECARDS', 'SAVINGS_ROI']) as f);
update tenant set features = (select array_agg(distinct f) from unnest(features || array['REGULAR_BOOKINGS', 'DISCREPANCIES_INBOX', 'QUOTATIONS', 'RATE_CARDS', 'DRIVING_ALERTS', 'ROUTE_PLANNING', 'GPS_ALERTS', 'ESCALATIONS', 'MULTI_GPS', 'DETENTION', 'TALLY', 'REVENUE_PROTECTION', 'FLEET_OWNERS', 'OWNER_CONTRIBUTION', 'MAINTENANCE', 'TYRES', 'INVENTORY', 'ATTENDANCE', 'CUSTOM_ROLES', 'AUDIT_TRAIL', 'PROFITABILITY', 'SCORECARDS', 'SAVINGS_ROI']) as f) where features is not null;

-- The three plans on sale. Left alone if a plan of the same name is already there.
insert into plan (name, fleet_limit, monthly_price, per_truck, annual_price, onboarding_fee, min_trucks, features)
select 'Starter', 5, 1999, true, 21989, 9999, 5,
  array['LOCATION_HISTORY', 'GPS_CONNECTIONS']
where not exists (select 1 from plan where lower(name) = lower('Starter'));

insert into plan (name, fleet_limit, monthly_price, per_truck, annual_price, onboarding_fee, min_trucks, features)
select 'Professional', 5, 2999, true, 32989, 19999, 5,
  array['LOCATION_HISTORY', 'GPS_CONNECTIONS', 'ALERT_MESSAGES', 'FUEL_SENSOR', 'BILLING_CHECK', 'REGULAR_BOOKINGS', 'DISCREPANCIES_INBOX', 'QUOTATIONS', 'RATE_CARDS', 'DRIVING_ALERTS', 'ROUTE_PLANNING', 'GPS_ALERTS', 'DETENTION', 'TALLY', 'FLEET_OWNERS', 'MAINTENANCE', 'ATTENDANCE', 'PROFITABILITY']
where not exists (select 1 from plan where lower(name) = lower('Professional'));

insert into plan (name, fleet_limit, monthly_price, per_truck, annual_price, onboarding_fee, min_trucks, features)
select 'Expert', 5, 3999, true, 43989, 29999, 5,
  array['LOCATION_HISTORY', 'GPS_CONNECTIONS', 'ALERT_MESSAGES', 'FUEL_SENSOR', 'BILLING_CHECK', 'REGULAR_BOOKINGS', 'DISCREPANCIES_INBOX', 'QUOTATIONS', 'RATE_CARDS', 'DRIVING_ALERTS', 'ROUTE_PLANNING', 'GPS_ALERTS', 'DETENTION', 'TALLY', 'FLEET_OWNERS', 'MAINTENANCE', 'ATTENDANCE', 'PROFITABILITY', 'ESCALATIONS', 'MULTI_GPS', 'REVENUE_PROTECTION', 'OWNER_CONTRIBUTION', 'TYRES', 'INVENTORY', 'CUSTOM_ROLES', 'AUDIT_TRAIL', 'SCORECARDS', 'SAVINGS_ROI', 'ASSISTANT']
where not exists (select 1 from plan where lower(name) = lower('Expert'));
