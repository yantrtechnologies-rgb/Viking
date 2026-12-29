-- A fleet owner can be a Hindu Undivided Family. For income tax deducted on hire payments an HUF
-- is treated like an individual (1%), not like a firm or company (2%).
alter table fleet_owner drop constraint if exists fleet_owner_owner_type_check;
alter table fleet_owner add constraint fleet_owner_owner_type_check check (owner_type in ('INDIVIDUAL', 'HUF', 'FIRM', 'COMPANY'));
