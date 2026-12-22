# Restore drill (PITR)

Spec §10 asks for a documented point-in-time restore. This drill proves that the database can be
brought back to a chosen second, inside the private network, with the data intact, and measures
how long it takes. Run it before the pilot and then every quarter.

**Costs money and creates AWS resources** (a second db.t4g.micro for about an hour, under ₹50).
Run only with the platform owner's go-ahead. Everything here is in Viking-Prod (147053416259),
Mumbai (ap-south-1). Never run it in any other account.

## What is backed up

| Data | How | Can go back |
|---|---|---|
| Business database (Postgres 17) | RDS automated backups and transaction logs | Any second in the last 7 days |
| Live positions, devices, live-map connections (DynamoDB `TrackingTable`) | Point-in-time recovery | Any second in the last 35 days |
| GPS history (`TelemetryTable`) | Point-in-time recovery | Any second in the last 35 days |
| Evidence photos and documents (S3) | Versioning; deleted or replaced files are kept as old versions | 365 days |

Targets (approved design): recovery point 5 minutes, recovery time 60 minutes.

## Steps

Use the `viking` CLI profile. Check the account first and stop if it is not 147053416259.

```bash
export AWS_PROFILE=viking AWS_REGION=ap-south-1
test "$(aws sts get-caller-identity --query Account --output text)" = "147053416259" || exit 1
```

1. **Find the live database and its network settings.**

   ```bash
   DB=$(aws rds describe-db-instances --query "DBInstances[?TagList[?Key=='project' && Value=='viking']].DBInstanceIdentifier | [0]" --output text)
   aws rds describe-db-instances --db-instance-identifier "$DB" \
     --query "DBInstances[0].{latest:LatestRestorableTime,subnets:DBSubnetGroup.DBSubnetGroupName,sg:VpcSecurityGroups[0].VpcSecurityGroupId,params:DBParameterGroups[0].DBParameterGroupName}"
   ```

   `LatestRestorableTime` should be within about 5-7 minutes of now (RDS ships transaction logs
   about every 5 minutes; the first drill measured 6 min 41 s).

2. **Count rows in the live database** (read only):

   ```bash
   ORCH=$(aws lambda list-functions --query "Functions[?contains(FunctionName,'MigrateOrchestrator')].FunctionName | [0]" --output text)
   aws lambda invoke --function-name "$ORCH" --cli-binary-format raw-in-base64-out \
     --payload '{"drill":true}' live-counts.json && cat live-counts.json
   ```

3. **Restore to a point 15 minutes ago** into the same private subnets and security group. Note the
   start time.

   ```bash
   T=$(date -u -d '15 minutes ago' +%Y-%m-%dT%H:%M:%SZ)
   aws rds restore-db-instance-to-point-in-time \
     --source-db-instance-identifier "$DB" --target-db-instance-identifier viking-restore-drill \
     --restore-time "$T" --db-instance-class db.t4g.micro --no-multi-az --no-publicly-accessible \
     --db-subnet-group-name <subnets> --vpc-security-group-ids <sg> --db-parameter-group-name <params> \
     --no-deletion-protection --tags Key=project,Value=viking Key=purpose,Value=restore-drill
   aws rds wait db-instance-available --db-instance-identifier viking-restore-drill
   ```

4. **Count rows in the restored copy.** The check uses the same database password, which the restore
   carries over; it runs inside the private network and changes nothing.

   ```bash
   HOST=$(aws rds describe-db-instances --db-instance-identifier viking-restore-drill --query "DBInstances[0].Endpoint.Address" --output text)
   aws lambda invoke --function-name "$ORCH" --cli-binary-format raw-in-base64-out \
     --payload "{\"drill\":true,\"restoreHost\":\"$HOST\"}" restored-counts.json && cat restored-counts.json
   ```

   Pass if: the same number of companies; every count is at most the live count, and differs only
   by what was entered in the last 15 minutes; `latestAudit` is at or just before `T`.

5. **GPS history** (optional, no cost until restored): restore `TelemetryTable` to `T` as a new
   table, compare item counts for one truck and day, then delete the new table.

6. **Delete the restored database** and confirm it is gone:

   ```bash
   aws rds delete-db-instance --db-instance-identifier viking-restore-drill --skip-final-snapshot --delete-automated-backups
   aws rds wait db-instance-deleted --db-instance-identifier viking-restore-drill
   ```

7. **Record the result** below: start and finish times, the counts, and anything that went wrong.

## Real recovery

For a real recovery, restore as above to just before the incident, then point the stack at the new
instance (CDK `fromRestore` change, reviewed and deployed), confirm with step 4, and only then
delete the damaged instance. Keep the damaged instance stopped (not deleted) until the business
owner has confirmed the data.

## Drill log

| Date | Restored to | Minutes to available | Counts match | Run by | Notes |
|---|---|---|---|---|---|
| 2026-12-22 | 08:06:44 UTC (15 min back) | 29 (requested 08:21:44, available 08:50:53) | Yes: 0 companies, all 8 tables readable and equal to live (no companies created yet) | Claude, on the platform owner's go-ahead | Restored copy reached over TLS from the private network with the live password. Latest restorable time was 6 min 41 s behind, slightly over the 5-minute target: RDS ships transaction logs about every 5 minutes, so expect up to ~7 minutes. Copy deleted with its backups. Repeat once the pilot company has real data. |
