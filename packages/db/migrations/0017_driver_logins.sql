-- Driver and helper logins: Employee ID + PIN on the driver app (no email address).
alter table app_user add column employee_code text;
alter table app_user add constraint app_user_employee_code_format check (employee_code is null or employee_code ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,18}[A-Za-z0-9]$');
create unique index app_user_employee_code_uq on app_user (tenant_id, lower(employee_code)) where employee_code is not null;
