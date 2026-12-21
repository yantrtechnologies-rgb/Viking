-- On Amazon RDS only: let the application role log in with IAM database authentication,
-- so Lambda functions inside the VPC never need a stored password (decision G1).
-- On a plain PostgreSQL (local tests) the rds_iam role does not exist and this is a no-op.
do $$ begin
  if exists (select from pg_roles where rolname = 'rds_iam') then
    alter role viking_app login;
    grant rds_iam to viking_app;
  end if;
end $$;
