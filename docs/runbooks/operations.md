# Viking operations runbook

For whoever at Xolnet is looking after the live system. It says what each alarm means, what
to check first, and what to do. Everything here is for the Viking account in Mumbai
(ap-south-1); never touch the Superstar account.

Start with **Platform → Platform health** in Viking (sign in as the platform admin). It shows
in one screen whether the database answers, whether events are being passed on, when the alert
checker last recorded something, and how many trucks each company has reporting.

## Alarms

Alarms email `viking@xolnet.in`. AWS sent that address one confirmation email when alarms were
first deployed; **until someone clicks the link in it, no alarm email arrives.** Each alarm
also emails when it clears.

| Alarm | What it means | Check first | What to do |
|---|---|---|---|
| ApiErrorsAlarm, ApiServerErrorAlarm | People are seeing errors in the app. | The CoreApi function's log for the lines marked `"level":"error"`. | If it began right after a deploy, redeploy the previous commit. If the log says the database refused connections, see the database rows below. |
| AlertCheckerErrorsAlarm | The minute checker has failed for 15 minutes. No GPS alerts, visits, late-delivery alerts or alert messages are produced meanwhile. | The AlertChecker function's log. | A single failure during a deploy clears itself. A repeating `Failed query` means a database change did not apply: check the Migrate function's log and redeploy. |
| GpsIngestErrorsAlarm | Trackers are sending positions and Viking is refusing them. | The GpsIngest function's log. | Usually one tracker sending bad data: find its device id in the log and tell the company. If every tracker fails, check the tracking tables exist and redeploy the previous commit. |
| GpsPollerErrorsAlarm | Connected GPS providers are not being read. | The GpsPoller function's log, and Tracking → GPS connections → History in the affected company. | A provider that is down is retried with growing waits by itself. If the function itself fails, redeploy the previous commit. |
| AssistantErrorsAlarm | The Ask Viking assistant has failed 5 or more times in 5 minutes. People see "could not answer just now"; nothing else is affected. | The AssistantFunction log. | "model error 403" means AWS has withdrawn or not yet granted model access: check Amazon Bedrock in the console. "rate limited" clears itself. To stop the errors at once, empty `assistantModel` in `infra/cdk.json` and deploy; see `docs/assistant.md`. |
| NotifyWorkerErrorsAlarm | WhatsApp or email alert messages are failing. | The NotifyWorker function's log; Tracking → WhatsApp alerts in the company shows each message's result. | WhatsApp: check the number is still connected in AWS End User Messaging Social and Meta has not paused the template. Email: check the `xolnet.in` identity in SES is still verified and sending is not paused. |
| IdentityDlqAlarm | An invitation or a sign-in change could not be passed to the sign-in service after 5 tries. | The IdentityWorker function's log. | Fix the cause, then send the invitation again from Team in the company. Messages stay in the queue for 14 days. |
| NotifyDlqAlarm | An alert message could not be sent after 5 tries. | The NotifyWorker function's log. | The alert itself is still in the app. Fix the cause; the message is not re-sent automatically. |
| TrackingDlqAlarm | A tracker or truck change did not reach the tracking store. | The TrackingWorker function's log. | Open the tracker or truck in Viking and save it again; that sends the change afresh. |
| DatabaseCpuAlarm | The database has been above 80% processor use for 15 minutes. | RDS → Performance Insights for the top statements. | If one report is the cause, ask the company to narrow its dates. If it is steady growth, move the database up one size (a few minutes of downtime; do it at night). |
| DatabaseStorageAlarm | Less than 2 GB of database space is free. | RDS → the instance → storage. | Increase the allocated storage (no downtime). |

## Things no alarm covers

- **A company's trucks stop reporting.** That is normally the tracker or the provider, not
  Viking. Platform health shows trucks reporting per company; the company sees it on Tracking →
  Trackers and gets "No signal" alerts for trucks on a trip.
- **An SOS nobody answers.** Platform health lists any SOS or breakdown open for more than 30
  minutes. Phone the company.
- **Events waiting to be passed on.** Platform health lists this when the oldest has waited
  more than 10 minutes. The OutboxSweeper function retries every minute; check its log.
- **Cost.** The monthly budget alert is separate (AWS Budgets, set at account level).

## Deploying

1. Sign in: `aws login --profile viking`, and confirm the account is 147053416259.
2. `npm run build -w @viking/web`
3. From `infra/`: `npx cdk deploy VikingPlatform --profile viking-cdk --require-approval never`
4. Check: the stack says UPDATE_COMPLETE, `https://api.viking.xolnet.in/health` answers 200,
   and the Migrate function's log says which database changes it applied.

Database changes run before the new code is switched in, so the new code never runs against
the old database. Database changes only ever add things; nothing is dropped in the same
deploy that stops using it.

**Going back:** check out the previous commit and deploy it the same way. Database changes are
not undone, which is safe because they only add.

## Restoring data

See `restore-drill.md`. The drill was run in December 2026.

## Load tests

They need the owner's explicit go-ahead each time, because they load the live system.

**Know this first:** the account allows only 10 Lambda functions to run at once (27 December
2026), shared by the whole app. About 100 tracker positions a second would use all of it and
real users would get errors. Ask AWS to raise "Concurrent executions" for Lambda in Mumbai
(Service Quotas) before testing above about 500 trucks, and before signing a large fleet.

### Results of 27 December 2026 (live site, throwaway company of 500 trucks)

Each truck sent one position every 10 seconds for 3 minutes.

| Trucks | Requests | Failed | Typical answer | 95 in 100 within | Slowest | Throttled | Functions at once (peak) |
|---|---|---|---|---|---|---|---|
| 50 | 900 | 0 | 69 ms | 107 ms | 536 ms | 0 | 4 |
| 200 | 3,598 | 1 (a 503) | 64 ms | 108 ms | 1,482 ms | 2 in the worst minute | 10 (the account limit) |
| 500 | not run | | | | | | |

- The test stopped at 200 because throttling had begun. One tracker position was refused
  (the tracker would send it again) and one live-map push was dropped.
- The steady load is small: about 19 requests a second at 64 ms each needs one or two
  functions. The limit was reached in a burst when many cold functions started together.
- The alert checker handled 200 reporting trucks in under 3 seconds a minute; no errors.
- The business API was unaffected: its slowest answer during the runs was 125 ms.
- No alarm fired.
- **What to do before a fleet of more than about 150 trucks goes live:** ask AWS to raise
  Lambda "Concurrent executions" in Mumbai from 10 to 1,000 (the usual default; free), then
  run 500 and 1,000.

The throwaway company (plates ZZ99LT…) is suspended and stays in the company list.

The increase to 1,000 was requested from AWS on 27 December 2026 (Service Quotas → AWS Lambda →
Concurrent executions, Mumbai). Check its status there; once it says approved, run 500 and 1,000.

How a test is run:

1. Deploy with the setup function: from `infra/`,
   `npx cdk deploy VikingPlatform --profile viking-cdk --require-approval never -c loadTest=true`
2. Make a throwaway company with trackers (its number plates start ZZ99LT, which no state uses):
   invoke the LoadTestSetup function with
   `{ "action": "setup", "trucks": 500, "adminEmail": "<an inbox you own>" }` and save the answer
   to a file. One invitation email goes to that inbox. The answer holds the trackers' tokens;
   keep the file out of the repository.
3. Run `node scripts/load-test.mjs --base https://api.viking.xolnet.in --devices <file> --trucks 50 --seconds 180`,
   then 200, then 500. It stops by itself if more than 5% of requests fail.
4. After each step check Lambda "Throttles" in CloudWatch and Platform health. Stop at the
   first throttle.
5. Close the company: invoke the function with `{ "action": "close", "tenantId": "..." }`.
   The company stays in the list as suspended; its positions delete themselves after 90 days.
6. Deploy again without `-c loadTest=true` to remove the setup function.
