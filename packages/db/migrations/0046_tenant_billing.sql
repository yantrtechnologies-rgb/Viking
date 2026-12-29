-- Whether a company pays for its plan month by month or once a year. Viking only records this,
-- so the price shown for the company is the one it really pays.
alter table tenant add column billing text not null default 'MONTHLY' check (billing in ('MONTHLY', 'YEARLY'));
