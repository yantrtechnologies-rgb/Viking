-- Expense approvals and unusual-fuel flags become something a plan includes (Professional and
-- Expert in the price list). Every plan and company gets the switch except the Starter plan
-- and the companies on it, so nobody else's way of working changes.
update plan set features = array_append(features, 'EXPENSE_CONTROL')
where not ('EXPENSE_CONTROL' = any (features)) and not (per_truck and lower(name) = 'starter');

update tenant set features = array_append(features, 'EXPENSE_CONTROL')
where features is not null and not ('EXPENSE_CONTROL' = any (features))
  and (plan_id is null or plan_id not in (select id from plan where per_truck and lower(name) = 'starter'));
