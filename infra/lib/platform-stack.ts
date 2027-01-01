import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import {
  CfnStage,
  CorsHttpMethod,
  DomainName,
  HttpApi,
  HttpMethod,
  HttpNoneAuthorizer,
  WebSocketApi,
  WebSocketStage,
} from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer, WebSocketLambdaAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration, WebSocketLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { Certificate, CertificateValidation, DnsValidatedCertificate } from 'aws-cdk-lib/aws-certificatemanager';
import {
  AllowedMethods,
  Distribution,
  HeadersFrameOption,
  HeadersReferrerPolicy,
  HttpVersion,
  PriceClass,
  ResponseHeadersPolicy,
  ViewerProtocolPolicy,
} from 'aws-cdk-lib/aws-cloudfront';
import { S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import {
  AccountRecovery,
  ClientAttributes,
  Mfa,
  UserPoolOperation,
  UserPoolEmail,
  StringAttribute,
  UserPool,
  UserPoolClient,
  CfnUserPoolGroup,
} from 'aws-cdk-lib/aws-cognito';
import { AttributeType, BillingMode, StreamViewType, Table, TableEncryption } from 'aws-cdk-lib/aws-dynamodb';
import {
  FlowLogDestination,
  FlowLogTrafficType,
  GatewayVpcEndpointAwsService,
  InstanceClass,
  InstanceSize,
  InstanceType,
  SecurityGroup,
  SubnetType,
  Vpc,
} from 'aws-cdk-lib/aws-ec2';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { Architecture, FilterCriteria, FilterRule, Runtime, StartingPosition } from 'aws-cdk-lib/aws-lambda';
import { DynamoEventSource, SqsDlq } from 'aws-cdk-lib/aws-lambda-event-sources';
import { NodejsFunction, OutputFormat, type NodejsFunctionProps } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import {
  Credentials,
  DatabaseInstance,
  DatabaseInstanceEngine,
  PostgresEngineVersion,
  StorageType,
} from 'aws-cdk-lib/aws-rds';
import { ARecord, AaaaRecord, HostedZone, RecordTarget } from 'aws-cdk-lib/aws-route53';
import { ApiGatewayv2DomainProperties, CloudFrontTarget } from 'aws-cdk-lib/aws-route53-targets';
import { BlockPublicAccess, Bucket, BucketEncryption, HttpMethods, StorageClass } from 'aws-cdk-lib/aws-s3';
import { BucketDeployment, CacheControl, Source } from 'aws-cdk-lib/aws-s3-deployment';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { Trigger } from 'aws-cdk-lib/triggers';
import { CustomResource } from 'aws-cdk-lib';
import { Alarm, ComparisonOperator, TreatMissingData, type IMetric } from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { EmailSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { AwsCustomResource, AwsCustomResourcePolicy, PhysicalResourceId, Provider } from 'aws-cdk-lib/custom-resources';
import { CfnAPIKey } from 'aws-cdk-lib/aws-location';
import type { Construct } from 'constructs';

export interface PlatformStackProps extends StackProps {
  repoRoot: string;
  domainName: string; // viking.xolnet.in
  hostedZoneId: string;
}

const DB_NAME = 'viking';
const APP_DB_USER = 'viking_app';

/**
 * Viking production platform in ap-south-1, built to the cost rules in the spec:
 * no NAT gateway, no load balancer, no EC2. Lambdas that touch PostgreSQL live in isolated
 * subnets and reach only RDS, S3 and DynamoDB (free gateway endpoints); everything that
 * talks to the outside world runs outside the VPC and is fed through the outbox.
 */
export class PlatformStack extends Stack {
  constructor(scope: Construct, id: string, props: PlatformStackProps) {
    super(scope, id, props);
    const { repoRoot } = props;
    const apiDomain = `api.${props.domainName}`;
    const zone = HostedZone.fromHostedZoneAttributes(this, 'Zone', {
      hostedZoneId: props.hostedZoneId,
      zoneName: props.domainName,
    });

    // ---------------------------------------------------------------- network (NAT-free)
    const vpc = new Vpc(this, 'Vpc', {
      // Named explicitly so synthesis needs no AWS lookup; RDS needs subnets in two AZs.
      availabilityZones: ['ap-south-1a', 'ap-south-1b'],
      natGateways: 0,
      subnetConfiguration: [{ name: 'private', subnetType: SubnetType.PRIVATE_ISOLATED, cidrMask: 24 }],
      gatewayEndpoints: {
        S3: { service: GatewayVpcEndpointAwsService.S3 },
        DynamoDB: { service: GatewayVpcEndpointAwsService.DYNAMODB },
      },
      restrictDefaultSecurityGroup: true,
    });
    // Refused connections only: enough to spot probing inside the network, at little cost.
    vpc.addFlowLog('RejectedTraffic', {
      trafficType: FlowLogTrafficType.REJECT,
      destination: FlowLogDestination.toCloudWatchLogs(
        new LogGroup(this, 'VpcFlowLogs', { retention: RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY }),
      ),
    });
    const isolated = { subnetType: SubnetType.PRIVATE_ISOLATED };

    // ---------------------------------------------------------------- PostgreSQL
    const dbSg = new SecurityGroup(this, 'DbSecurityGroup', { vpc, allowAllOutbound: false, description: 'Viking RDS' });
    const db = new DatabaseInstance(this, 'Database', {
      engine: DatabaseInstanceEngine.postgres({ version: PostgresEngineVersion.VER_17 }),
      instanceType: InstanceType.of(InstanceClass.T4G, InstanceSize.SMALL),
      vpc,
      vpcSubnets: isolated,
      securityGroups: [dbSg],
      multiAz: false, // spec: single-AZ initially; switch on when availability requires it
      databaseName: DB_NAME,
      credentials: Credentials.fromGeneratedSecret('viking_admin'),
      iamAuthentication: true,
      allocatedStorage: 50,
      maxAllocatedStorage: 200,
      storageType: StorageType.GP3,
      storageEncrypted: true,
      backupRetention: Duration.days(7),
      deleteAutomatedBackups: false,
      deletionProtection: true,
      removalPolicy: RemovalPolicy.SNAPSHOT,
      publiclyAccessible: false,
      autoMinorVersionUpgrade: true,
      cloudwatchLogsExports: ['postgresql'],
      cloudwatchLogsRetention: RetentionDays.TWO_WEEKS,
    });

    // ---------------------------------------------------------------- outbox (DynamoDB)
    const outboxTable = new Table(this, 'OutboxTable', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      sortKey: { name: 'sk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      stream: StreamViewType.NEW_IMAGE,
      timeToLiveAttribute: 'ttl',
      encryption: TableEncryption.AWS_MANAGED,
      removalPolicy: RemovalPolicy.DESTROY, // transient: events expire after 7 days
    });

    // ---------------------------------------------------------------- Cognito
    const userPool = new UserPool(this, 'UserPool', {
      userPoolName: 'viking-users',
      selfSignUpEnabled: false, // users are invited by their company (or by the platform for admins)
      signInAliases: { email: true },
      standardAttributes: { email: { required: true, mutable: true }, fullname: { required: false, mutable: true } },
      customAttributes: { tenant_id: new StringAttribute({ minLen: 36, maxLen: 36, mutable: false }) },
      mfa: Mfa.OPTIONAL,
      mfaSecondFactor: { otp: true, sms: false },
      passwordPolicy: { minLength: 10, requireDigits: true, requireLowercase: true, requireUppercase: true },
      accountRecovery: AccountRecovery.EMAIL_ONLY,
      // A changed email address takes effect only after its owner confirms it, so nobody can
      // put someone else's address on their own account.
      keepOriginal: { email: true },
      autoVerify: { email: true },
      // Invitations, password resets and codes come from the company's own address, sent through
      // SES (xolnet.in is verified there with DKIM). Replies go to the same mailbox.
      email: UserPoolEmail.withSES({
        fromEmail: 'viking@xolnet.in',
        fromName: 'Viking',
        replyTo: 'viking@xolnet.in',
        sesRegion: 'ap-south-1',
        sesVerifiedDomain: 'xolnet.in',
      }),
      // The invitation names the site: Cognito's default text has no link.
      userInvitation: {
        emailSubject: 'Your Viking account is ready',
        emailBody: [
          '<p>Hello,</p>',
          '<p>You have been given an account on Viking, the transport management app your company uses.</p>',
          `<p><b>Sign in at <a href="https://${props.domainName}">https://${props.domainName}</a></b></p>`,
          '<p>Email: {username}<br>Temporary password: <b>{####}</b></p>',
          '<p>When you sign in you will choose your own password. Accounts that handle money or manage users are also asked to set up an authenticator app (Google Authenticator or Microsoft Authenticator).</p>',
          '<p>The temporary password works for 7 days. If it has expired, ask your company administrator to invite you again.</p>',
          '<p>If you were not expecting this email, you can ignore it.</p>',
        ].join(''),
      },
      userVerification: {
        emailSubject: 'Your Viking verification code',
        emailBody: `<p>Your Viking verification code is <b>{####}</b>.</p><p>Enter it on <a href="https://${props.domainName}">https://${props.domainName}</a>. If you did not ask for it, you can ignore this email.</p>`,
      },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    const webClient = new UserPoolClient(this, 'WebClient', {
      userPool,
      userPoolClientName: 'viking-web',
      generateSecret: false,
      authFlows: { userSrp: true },
      preventUserExistenceErrors: true,
      idTokenValidity: Duration.hours(1),
      accessTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
      // custom:tenant_id is readable but not writable by the client
      // Required attributes (email) must be writable; custom:tenant_id is deliberately absent.
      writeAttributes: new ClientAttributes().withStandardAttributes({
        email: true,
        fullname: true,
        phoneNumber: true,
      }),
    });
    // Driver app: Employee ID + PIN through Cognito's custom challenge only (no passwords,
    // no SRP), with long sessions so drivers on the road are not signed out.
    const driverClient = new UserPoolClient(this, 'DriverClient', {
      userPool,
      userPoolClientName: 'viking-driver',
      generateSecret: false,
      authFlows: { custom: true },
      preventUserExistenceErrors: true,
      idTokenValidity: Duration.hours(1),
      accessTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(90),
      writeAttributes: new ClientAttributes(),
    });
    // PIN hashes, the phone each login is tied to, and lockout state.
    const driverPinTable = new Table(this, 'DriverPinTable', {
      partitionKey: { name: 'login', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      encryption: TableEncryption.AWS_MANAGED,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: RemovalPolicy.RETAIN,
    });
    new CfnUserPoolGroup(this, 'PlatformAdminGroup', {
      userPoolId: userPool.userPoolId,
      groupName: 'platform-admin',
      description: 'Platform super administrators (onboard companies, suspend accounts)',
    });

    // ---------------------------------------------------------------- Lambda functions
    const migrationsDir = join(repoRoot, 'packages/db/migrations');
    const migrationsHash = createHash('sha256')
      .update(
        readdirSync(migrationsDir)
          .filter((f) => f.endsWith('.sql'))
          .sort()
          .map((f) => f + readFileSync(join(migrationsDir, f), 'utf8'))
          .join('\n'),
      )
      .digest('hex')
      .slice(0, 16);

    const fn = (id: string, entry: string, extra: Partial<NodejsFunctionProps> = {}) =>
      new NodejsFunction(this, id, {
        entry: join(repoRoot, 'apps/api/src/aws', entry),
        handler: 'handler',
        runtime: Runtime.NODEJS_24_X,
        architecture: Architecture.ARM_64,
        memorySize: 512,
        timeout: Duration.seconds(15),
        projectRoot: repoRoot,
        depsLockFilePath: join(repoRoot, 'package-lock.json'),
        logGroup: new LogGroup(this, `${id}Logs`, {
          retention: RetentionDays.TWO_WEEKS,
          removalPolicy: RemovalPolicy.DESTROY,
        }),
        ...extra,
        bundling: {
          format: OutputFormat.ESM,
          target: 'node24',
          minify: true,
          sourceMap: true,
          mainFields: ['module', 'main'],
          externalModules: [],
          banner: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
          ...extra.bundling,
        },
        environment: { NODE_OPTIONS: '--enable-source-maps', ...extra.environment },
      });

    const inVpc = (sgName: string) => {
      const sg = new SecurityGroup(this, sgName, { vpc, allowAllOutbound: true });
      db.connections.allowDefaultPortFrom(sg);
      return { vpc, vpcSubnets: isolated, securityGroups: [sg] };
    };

    const dbEnv = {
      DB_HOST: db.dbInstanceEndpointAddress,
      DB_PORT: db.dbInstanceEndpointPort,
      DB_NAME,
      DB_USER: APP_DB_USER,
      NODE_EXTRA_CA_CERTS: '/var/runtime/ca-cert.pem', // RDS CA bundle shipped with the runtime
    };

    // ---------------------------------------------------------------- GPS tracking tables
    // Tracking: device registry, latest position per vehicle, WebSocket connections.
    // Its stream feeds the live-map broadcaster (vehicle-state items only).
    const trackingTable = new Table(this, 'TrackingTable', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      sortKey: { name: 'sk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      stream: StreamViewType.NEW_IMAGE,
      timeToLiveAttribute: 'ttl',
      encryption: TableEncryption.AWS_MANAGED,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: RemovalPolicy.RETAIN,
    });
    // Telemetry: every GPS fix, partitioned per vehicle per day, expiring after 90 days.
    const telemetryTable = new Table(this, 'TelemetryTable', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      sortKey: { name: 'sk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      encryption: TableEncryption.AWS_MANAGED,
      // GPS history is evidence (trips, disputes, settlements): restorable to any second in 35 days.
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // Core business API (private VPC)
    // Two-step sign-in: the ID token says whether the account has an authenticator app set up.
    const preTokenFn = fn('PreTokenFunction', 'preTokenGeneration.ts', {
      memorySize: 256,
      timeout: Duration.seconds(5),
      // Records when an account was first seen with an authenticator (beside the PIN records).
      environment: { SIGN_IN_STATE_TABLE: driverPinTable.tableName },
    });
    driverPinTable.grantReadWriteData(preTokenFn);
    preTokenFn.addToRolePolicy(
      new PolicyStatement({
        // Global sign-out ends sessions opened before the authenticator was set up.
        actions: ['cognito-idp:AdminGetUser', 'cognito-idp:AdminUserGlobalSignOut'],
        // Not userPool.userPoolArn: the pool refers to this function, so naming the pool here would be a cycle.
        resources: [this.formatArn({ service: 'cognito-idp', resource: 'userpool', resourceName: '*' })],
      }),
    );
    userPool.addTrigger(UserPoolOperation.PRE_TOKEN_GENERATION, preTokenFn);

    // Driver PIN check (custom challenge). Outside the VPC; reads only the PIN table.
    const driverSignInFn = fn('DriverSignInFunction', 'driverSignIn.ts', {
      memorySize: 512, // scrypt
      timeout: Duration.seconds(5),
      environment: { DRIVER_PIN_TABLE: driverPinTable.tableName },
    });
    driverPinTable.grantReadWriteData(driverSignInFn);
    userPool.addTrigger(UserPoolOperation.DEFINE_AUTH_CHALLENGE, driverSignInFn);
    userPool.addTrigger(UserPoolOperation.CREATE_AUTH_CHALLENGE, driverSignInFn);
    userPool.addTrigger(UserPoolOperation.VERIFY_AUTH_CHALLENGE_RESPONSE, driverSignInFn);

    // WhatsApp: the number messages come from, and its id once registered (see the notify worker).
    const whatsappSender = (this.node.tryGetContext('whatsappSender') as string | undefined) ?? '';
    const whatsappPhoneNumberId = (this.node.tryGetContext('whatsappPhoneNumberId') as string | undefined) ?? '';
    // The model behind the in-app assistant, as a Bedrock inference profile id (for example
    // "global.amazon.nova-2-lite-v1:0" or "in.anthropic.claude-haiku-5-5"). Empty: the assistant is off and nothing is called or billed.
    const assistantModel = (this.node.tryGetContext('assistantModel') as string | undefined) ?? '';
    const apiFn = fn('CoreApiFunction', 'api.ts', {
      ...inVpc('CoreApiSg'),
      environment: {
        ...dbEnv,
        OUTBOX_TABLE: outboxTable.tableName,
        TRACKING_TABLE: trackingTable.tableName,
        TELEMETRY_TABLE: telemetryTable.tableName,
        DRIVER_PIN_TABLE: driverPinTable.tableName,
        WHATSAPP_SENDER: whatsappSender,
        WHATSAPP_PHONE_NUMBER_ID: whatsappPhoneNumberId,
        ALERT_EMAIL_FROM: 'viking@xolnet.in',
        ASSISTANT_MODEL: assistantModel,
        // Accounts with money or user-management permissions must use two-step sign-in.
        ENFORCE_MFA: 'true',
      },
    });
    db.grantConnect(apiFn, APP_DB_USER);
    outboxTable.grantReadWriteData(apiFn); // also reads what the WhatsApp sender reported
    driverPinTable.grantWriteData(apiFn); // sets new PINs; never reads them back

    // Evidence: loading / delivery photos, signatures, documents. Versioned, private,
    // reached only through short-lived signed links; older files move to cheaper storage.
    const evidenceBucket = new Bucket(this, 'EvidenceBucket', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      removalPolicy: RemovalPolicy.RETAIN,
      cors: [
        {
          allowedMethods: [HttpMethods.PUT, HttpMethods.GET],
          allowedOrigins: [`https://${props.domainName}`, 'http://localhost:5173'],
          allowedHeaders: ['content-type', 'content-length'],
          maxAge: 3600,
        },
      ],
      lifecycleRules: [
        { transitions: [{ storageClass: StorageClass.INFREQUENT_ACCESS, transitionAfter: Duration.days(90) }] },
        { noncurrentVersionExpiration: Duration.days(365) },
      ],
    });
    evidenceBucket.grantPut(apiFn);
    evidenceBucket.grantRead(apiFn);
    apiFn.addEnvironment('EVIDENCE_BUCKET', evidenceBucket.bucketName);
    trackingTable.grantReadData(apiFn);
    telemetryTable.grantReadData(apiFn);
    // Phone GPS from the driver app: fixes into telemetry, latest position into the tracking table.
    telemetryTable.grantWriteData(apiFn);
    trackingTable.grantWriteData(apiFn);

    // Outbox sweeper every 5 minutes (private VPC)
    const sweeperFn = fn('OutboxSweeperFunction', 'sweeper.ts', {
      ...inVpc('SweeperSg'),
      timeout: Duration.seconds(60),
      environment: { ...dbEnv, OUTBOX_TABLE: outboxTable.tableName },
    });
    db.grantConnect(sweeperFn, APP_DB_USER);
    outboxTable.grantWriteData(sweeperFn);
    new Rule(this, 'OutboxSweepSchedule', {
      schedule: Schedule.rate(Duration.minutes(5)),
      targets: [new LambdaFunction(sweeperFn)],
    });

    // Alert checker every minute (private VPC): new GPS points -> geofence, speeding, stoppage
    // and silence alerts. Reads positions and trails from DynamoDB through the gateway endpoint.
    const alertFn = fn('AlertCheckerFunction', 'alertChecker.ts', {
      ...inVpc('AlertCheckerSg'),
      timeout: Duration.seconds(50),
      environment: { ...dbEnv, TRACKING_TABLE: trackingTable.tableName, TELEMETRY_TABLE: telemetryTable.tableName, OUTBOX_TABLE: outboxTable.tableName },
    });
    db.grantConnect(alertFn, APP_DB_USER);
    outboxTable.grantWriteData(alertFn); // queues WhatsApp messages for the notify worker
    trackingTable.grantReadData(alertFn);
    telemetryTable.grantReadData(alertFn);
    new Rule(this, 'AlertCheckSchedule', {
      schedule: Schedule.rate(Duration.minutes(1)),
      targets: [new LambdaFunction(alertFn, { retryAttempts: 0 })],
    });

    // Migrations: in-VPC runner + non-VPC orchestrator, executed on every deployment
    const migrateFn = fn('MigrateFunction', 'migrate.ts', {
      ...inVpc('MigrateSg'),
      timeout: Duration.minutes(5),
      environment: { MIGRATIONS_DIR: '/var/task/migrations', NODE_EXTRA_CA_CERTS: '/var/runtime/ca-cert.pem' },
      bundling: {
        commandHooks: {
          beforeInstall: () => [],
          beforeBundling: () => [],
          afterBundling: (_input: string, output: string) => [
            `node -e "require('fs').cpSync(process.argv[1], process.argv[2], {recursive:true})" "${migrationsDir}" "${join(output, 'migrations')}"`,
          ],
        },
      },
    });
    const orchestratorFn = fn('MigrateOrchestratorFunction', 'migrateOrchestrator.ts', {
      timeout: Duration.minutes(6),
      environment: {
        DB_SECRET_ARN: db.secret!.secretArn,
        MIGRATE_FUNCTION: migrateFn.functionName,
        DB_NAME,
        MIGRATIONS_HASH: migrationsHash, // a changed migration changes this function, re-running the trigger
      },
    });
    db.secret!.grantRead(orchestratorFn);
    migrateFn.grantInvoke(orchestratorFn);
    const migrateTrigger = new Trigger(this, 'MigrateOnDeploy', {
      handler: orchestratorFn,
      executeAfter: [db, migrateFn],
      executeOnHandlerChange: true,
      timeout: Duration.minutes(6),
    });

    // Identity worker: outbox stream -> Cognito invitations (outside the VPC)
    const identityDlq = new Queue(this, 'IdentityWorkerDlq', {
      retentionPeriod: Duration.days(14),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });
    const identityFn = fn('IdentityWorkerFunction', 'identityWorker.ts', {
      environment: { USER_POOL_ID: userPool.userPoolId },
    });
    userPool.grant(identityFn, 'cognito-idp:AdminCreateUser', 'cognito-idp:AdminSetUserPassword', 'cognito-idp:AdminGetUser', 'cognito-idp:AdminUserGlobalSignOut');
    identityFn.addEventSource(
      new DynamoEventSource(outboxTable, {
        startingPosition: StartingPosition.TRIM_HORIZON,
        batchSize: 10,
        retryAttempts: 5,
        bisectBatchOnError: true,
        reportBatchItemFailures: true,
        onFailure: new SqsDlq(identityDlq),
      }),
    );

    // Notify worker: outbox stream -> WhatsApp (AWS End User Messaging Social), outside the VPC.
    // `whatsappPhoneNumberId` is empty until the number is registered with WhatsApp; until
    // then the worker sends nothing and the app says WhatsApp is not connected.
    const notifyDlq = new Queue(this, 'NotifyWorkerDlq', {
      retentionPeriod: Duration.days(14),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });
    const notifyFn = fn('NotifyWorkerFunction', 'notifyWorker.ts', {
      environment: { OUTBOX_TABLE: outboxTable.tableName, WHATSAPP_PHONE_NUMBER_ID: whatsappPhoneNumberId, ALERT_EMAIL_FROM: 'viking@xolnet.in' },
    });
    // Alert emails go out from the same verified address as invitations.
    notifyFn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ses:SendEmail'],
        resources: [`arn:aws:ses:${this.region}:${this.account}:identity/xolnet.in`, `arn:aws:ses:${this.region}:${this.account}:configuration-set/*`],
      }),
    );
    outboxTable.grantWriteData(notifyFn);
    if (whatsappPhoneNumberId) {
      notifyFn.addToRolePolicy(
        new PolicyStatement({
          actions: ['social-messaging:SendWhatsAppMessage'],
          resources: [`arn:aws:social-messaging:${this.region}:${this.account}:phone-number-id/${whatsappPhoneNumberId.replace(/^phone-number-id-/, '')}`],
        }),
      );
    }
    notifyFn.addEventSource(
      new DynamoEventSource(outboxTable, {
        startingPosition: StartingPosition.LATEST,
        batchSize: 10,
        retryAttempts: 5,
        bisectBatchOnError: true,
        reportBatchItemFailures: true,
        onFailure: new SqsDlq(notifyDlq),
        filters: [FilterCriteria.filter({ eventName: ['INSERT'], dynamodb: { NewImage: { type: { S: ['notification.whatsapp', 'notification.email'] } } } })],
      }),
    );

    // Tracking worker: outbox stream -> device registry in DynamoDB (outside the VPC)
    const trackingDlq = new Queue(this, 'TrackingWorkerDlq', {
      retentionPeriod: Duration.days(14),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });
    const trackingWorkerFn = fn('TrackingWorkerFunction', 'trackingWorker.ts', {
      environment: { TRACKING_TABLE: trackingTable.tableName },
    });
    trackingTable.grantReadWriteData(trackingWorkerFn);
    trackingWorkerFn.addEventSource(
      new DynamoEventSource(outboxTable, {
        startingPosition: StartingPosition.TRIM_HORIZON,
        batchSize: 10,
        retryAttempts: 5,
        bisectBatchOnError: true,
        reportBatchItemFailures: true,
        onFailure: new SqsDlq(trackingDlq),
        filters: [
          FilterCriteria.filter({ dynamodb: { NewImage: { type: { S: FilterRule.beginsWith('device.') } } } }),
          FilterCriteria.filter({ dynamodb: { NewImage: { type: { S: FilterRule.beginsWith('integration.') } } } }),
          FilterCriteria.filter({ dynamodb: { NewImage: { type: { S: ['vehicle.indexed'] } } } }),
        ],
      }),
    );

    // GPS ingestion for hardware trackers (outside the VPC, never touches PostgreSQL)
    const gpsIngestFn = fn('GpsIngestFunction', 'gpsIngest.ts', {
      memorySize: 256,
      timeout: Duration.seconds(10),
      environment: { TRACKING_TABLE: trackingTable.tableName, TELEMETRY_TABLE: telemetryTable.tableName },
    });
    trackingTable.grantReadWriteData(gpsIngestFn);
    telemetryTable.grantWriteData(gpsIngestFn);

    // Key pair that seals provider API keys: the API encrypts with the public half (no
    // AWS call from inside the VPC); only the poller can read the private half.
    const sealSecret = new Secret(this, 'IntegrationSealKey', {
      description: 'Viking: private key that opens GPS provider API keys',
      removalPolicy: RemovalPolicy.RETAIN,
    });
    const sealFn = new NodejsFunction(this, 'SealKeyPairFunction', {
      entry: join(repoRoot, 'infra/lambda/seal-keypair.ts'),
      handler: 'handler',
      runtime: Runtime.NODEJS_24_X,
      architecture: Architecture.ARM_64,
      timeout: Duration.minutes(1),
      projectRoot: repoRoot,
      depsLockFilePath: join(repoRoot, 'package-lock.json'),
      logGroup: new LogGroup(this, 'SealKeyPairLogs', { retention: RetentionDays.TWO_WEEKS, removalPolicy: RemovalPolicy.DESTROY }),
      bundling: { format: OutputFormat.ESM, target: 'node24', minify: true, externalModules: [],
        banner: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
    });
    sealSecret.grantRead(sealFn);
    sealSecret.grantWrite(sealFn);
    const sealKeyPair = new CustomResource(this, 'SealKeyPair', {
      serviceToken: new Provider(this, 'SealKeyPairProvider', { onEventHandler: sealFn }).serviceToken,
      properties: { SecretArn: sealSecret.secretArn },
    });
    apiFn.addEnvironment('SEAL_PUBLIC_KEY', sealKeyPair.getAttString('PublicKey'));

    // Throwaway company for a load test (apps/api/scripts/loadTestSetup.ts). Only present when
    // the stack is deployed with `-c loadTest=true`; the next ordinary deployment removes it.
    if (this.node.tryGetContext('loadTest') === 'true') {
      const loadFn = fn('LoadTestSetupFunction', '../../scripts/loadTestSetup.ts', {
        ...inVpc('LoadTestSetupSg'),
        memorySize: 1024,
        timeout: Duration.minutes(14),
        environment: { ...dbEnv, OUTBOX_TABLE: outboxTable.tableName, TRACKING_TABLE: trackingTable.tableName, TELEMETRY_TABLE: telemetryTable.tableName },
      });
      db.grantConnect(loadFn, APP_DB_USER);
      outboxTable.grantReadWriteData(loadFn);
      trackingTable.grantReadData(loadFn);
      telemetryTable.grantReadData(loadFn);
    }

    // One-time demo company loader (apps/api/scripts/demoLoader.ts). Only present when the
    // stack is deployed with `-c demoLoader=true`; the next ordinary deployment removes it.
    if (this.node.tryGetContext('demoLoader') === 'true') {
      const loaderFn = fn('DemoLoaderFunction', '../../scripts/demoLoader.ts', {
        ...inVpc('DemoLoaderSg'),
        memorySize: 1024,
        timeout: Duration.minutes(14),
        environment: {
          ...dbEnv,
          OUTBOX_TABLE: outboxTable.tableName,
          TRACKING_TABLE: trackingTable.tableName,
          TELEMETRY_TABLE: telemetryTable.tableName,
          DRIVER_PIN_TABLE: driverPinTable.tableName,
          EVIDENCE_BUCKET: evidenceBucket.bucketName,
          SEAL_PUBLIC_KEY: sealKeyPair.getAttString('PublicKey'),
        },
      });
      db.grantConnect(loaderFn, APP_DB_USER);
      outboxTable.grantReadWriteData(loaderFn);
      driverPinTable.grantWriteData(loaderFn);
      evidenceBucket.grantPut(loaderFn);
      evidenceBucket.grantRead(loaderFn);
      trackingTable.grantReadWriteData(loaderFn);
      telemetryTable.grantReadWriteData(loaderFn);
      const starterFn = fn('DemoLoaderStarterFunction', '../../scripts/demoLoaderStarter.ts', {
        timeout: Duration.minutes(15),
        environment: { DB_SECRET_ARN: db.secret!.secretArn, LOADER_FUNCTION: loaderFn.functionName, DB_NAME },
      });
      db.secret!.grantRead(starterFn);
      loaderFn.grantInvoke(starterFn);
    }

    // Poller for provider APIs (Tata Fleet Edge, GPS vendor platforms), every minute.
    const pollerFn = fn('GpsPollerFunction', 'gpsPoller.ts', {
      memorySize: 512,
      timeout: Duration.seconds(55),
      environment: {
        TRACKING_TABLE: trackingTable.tableName,
        TELEMETRY_TABLE: telemetryTable.tableName,
        SEAL_SECRET_ARN: sealSecret.secretArn,
      },
    });
    trackingTable.grantReadWriteData(pollerFn);
    telemetryTable.grantWriteData(pollerFn);
    sealSecret.grantRead(pollerFn);
    new Rule(this, 'GpsPollSchedule', { schedule: Schedule.rate(Duration.minutes(1)), targets: [new LambdaFunction(pollerFn)] });

    // ---------------------------------------------------------------- HTTP API
    const apiCertificate = new Certificate(this, 'ApiCertificate', {
      domainName: apiDomain,
      validation: CertificateValidation.fromDns(zone),
    });
    const apiDomainName = new DomainName(this, 'ApiDomainName', { domainName: apiDomain, certificate: apiCertificate });
    const httpApi = new HttpApi(this, 'HttpApi', {
      apiName: 'viking-api',
      defaultDomainMapping: { domainName: apiDomainName },
      disableExecuteApiEndpoint: true,
      corsPreflight: {
        allowOrigins: [`https://${props.domainName}`, 'http://localhost:5173'],
        allowMethods: [CorsHttpMethod.ANY],
        allowHeaders: ['authorization', 'content-type', 'idempotency-key'],
        maxAge: Duration.hours(1),
      },
    });
    // Access log: who called which route, the result and timings. No query strings or bodies
    // (GPS device tokens travel in some query strings).
    const apiAccessLogs = new LogGroup(this, 'ApiAccessLogs', { retention: RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY });
    (httpApi.defaultStage!.node.defaultChild as CfnStage).accessLogSettings = {
      destinationArn: apiAccessLogs.logGroupArn,
      format: JSON.stringify({
        requestId: '$context.requestId',
        time: '$context.requestTime',
        ip: '$context.identity.sourceIp',
        route: '$context.routeKey',
        status: '$context.status',
        bytes: '$context.responseLength',
        latencyMs: '$context.responseLatency',
        integrationMs: '$context.integrationLatency',
        user: '$context.authorizer.claims.sub',
        tenant: '$context.authorizer.claims.custom:tenant_id',
        error: '$context.integrationErrorMessage',
      }),
    };
    const apiStage = httpApi.defaultStage!.node.defaultChild as CfnStage;
    apiStage.defaultRouteSettings = {
      throttlingBurstLimit: 200,
      throttlingRateLimit: 100,
    };
    // Customer tracking pages need no account, so they get a tight limit of their own and can
    // never use up the capacity the signed-in app relies on.
    // A free-form map passed to CloudFormation as is, so the keys use its capitalised names.
    apiStage.routeSettings = {
      // The health check needs no account either; a monitor asks a few times a minute.
      'GET /health': { ThrottlingBurstLimit: 10, ThrottlingRateLimit: 5 },
      'GET /public/track/{token}': { ThrottlingBurstLimit: 20, ThrottlingRateLimit: 10 },
      'GET /public/portal/{token}': { ThrottlingBurstLimit: 10, ThrottlingRateLimit: 5 },
      // Place search and route planning are paid per request: limits that cover a busy office
      // typing into search boxes, and stop a stolen session from running up a large bill.
      'ANY /v1/geo/{proxy+}': { ThrottlingBurstLimit: 20, ThrottlingRateLimit: 5 },
      // Each question to the assistant is paid for: a few a second across everyone is plenty,
      // and the daily limits per person and per company sit behind this.
      'POST /v1/assistant/ask': { ThrottlingBurstLimit: 10, ThrottlingRateLimit: 3 },
    };
    const integration = new HttpLambdaIntegration('CoreApiIntegration', apiFn);
    httpApi.addRoutes({
      path: '/v1/{proxy+}',
      methods: [HttpMethod.GET, HttpMethod.POST, HttpMethod.PUT, HttpMethod.PATCH, HttpMethod.DELETE],
      integration,
      authorizer: new HttpJwtAuthorizer(
        'CognitoAuthorizer',
        `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`,
        { jwtAudience: [webClient.userPoolClientId, driverClient.userPoolClientId] },
      ),
    });
    const healthRoutes = httpApi.addRoutes({ path: '/health', methods: [HttpMethod.GET], integration, authorizer: new HttpNoneAuthorizer() });
    for (const r of healthRoutes) apiStage.node.addDependency(r);
    // Place search and route planning. The business API has no internet access, so this small
    // function runs outside the VPC. It holds no company data, accepts only office (web) tokens, and
    // asks the business API before every paid lookup (edit-geofences permission and a daily cap per company).
    const geoFn = fn('GeoFunction', 'geo.ts', { memorySize: 256, timeout: Duration.seconds(15), environment: { CORE_API_URL: `https://${apiDomain}` } });
    geoFn.addToRolePolicy(
      new PolicyStatement({
        actions: ['geo-places:Autocomplete', 'geo-places:GetPlace', 'geo-routes:CalculateRoutes'],
        resources: [`arn:aws:geo-places:${this.region}::provider/default`, `arn:aws:geo-routes:${this.region}::provider/default`],
      }),
    );
    const geoRoutes = httpApi.addRoutes({
      path: '/v1/geo/{proxy+}',
      methods: [HttpMethod.ANY],
      integration: new HttpLambdaIntegration('GeoIntegration', geoFn),
      authorizer: new HttpJwtAuthorizer('GeoAuthorizer', `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`, { jwtAudience: [webClient.userPoolClientId] }),
    });
    for (const r of geoRoutes) apiStage.node.addDependency(r);

    // The in-app assistant. Outside the VPC because it has to reach the AI model; it holds no
    // company data, accepts only web app tokens, and asks the business API before every answer
    // (plan, daily limits). Its AWS role is its only credential: there is no API key.
    const assistantFn = fn('AssistantFunction', 'assistant.ts', {
      memorySize: 512,
      timeout: Duration.seconds(29),
      environment: { CORE_API_URL: `https://${apiDomain}`, ASSISTANT_MODEL: assistantModel },
    });
    if (assistantModel) {
      assistantFn.addToRolePolicy(
        new PolicyStatement({
          actions: ['bedrock:InvokeModel'],
          // The routing profile in this account, and the models of that one family it routes to.
          resources: [
            `arn:aws:bedrock:${this.region}:${this.account}:inference-profile/${assistantModel}`,
            assistantModel.includes('amazon.nova') ? 'arn:aws:bedrock:*::foundation-model/amazon.nova-*' : 'arn:aws:bedrock:*::foundation-model/anthropic.claude-*',
          ],
        }),
      );
    }
    const assistantRoutes = httpApi.addRoutes({
      path: '/v1/assistant/ask',
      methods: [HttpMethod.POST],
      integration: new HttpLambdaIntegration('AssistantIntegration', assistantFn),
      authorizer: new HttpJwtAuthorizer('AssistantAuthorizer', `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`, { jwtAudience: [webClient.userPoolClientId] }),
    });
    for (const r of assistantRoutes) apiStage.node.addDependency(r);
    // The link's random token is the key; the function looks it up (only its hash is stored).
    const publicRoutes = httpApi.addRoutes({ path: '/public/track/{token}', methods: [HttpMethod.GET], integration, authorizer: new HttpNoneAuthorizer() });
    // The stage's per-route limit names this route, so the route must exist first.
    for (const r of publicRoutes) apiStage.node.addDependency(r);
    // The customer page: all of one customer's consignments and dues, by the same kind of link.
    const portalRoutes = httpApi.addRoutes({ path: '/public/portal/{token}', methods: [HttpMethod.GET], integration, authorizer: new HttpNoneAuthorizer() });
    for (const r of portalRoutes) apiStage.node.addDependency(r);
    // Trackers authenticate with their own device token, checked inside the function.
    const gpsIntegration = new HttpLambdaIntegration('GpsIngestIntegration', gpsIngestFn);
    httpApi.addRoutes({ path: '/gps/osmand', methods: [HttpMethod.GET, HttpMethod.POST], integration: gpsIntegration, authorizer: new HttpNoneAuthorizer() });
    httpApi.addRoutes({ path: '/gps/traccar', methods: [HttpMethod.POST], integration: gpsIntegration, authorizer: new HttpNoneAuthorizer() });
    httpApi.addRoutes({ path: '/gps/devices/{deviceId}/points', methods: [HttpMethod.POST], integration: gpsIntegration, authorizer: new HttpNoneAuthorizer() });
    httpApi.addRoutes({ path: '/gps/hooks/{integrationId}', methods: [HttpMethod.POST], integration: gpsIntegration, authorizer: new HttpNoneAuthorizer() });

    // ---------------------------------------------------------------- live positions (WebSocket)
    const wsAuthFn = fn('WsAuthorizerFunction', 'wsAuthorizer.ts', {
      memorySize: 256,
      environment: { USER_POOL_ID: userPool.userPoolId, USER_POOL_CLIENT_ID: webClient.userPoolClientId },
    });
    const wsConnectFn = fn('WsConnectFunction', 'wsConnect.ts', {
      ...inVpc('WsConnectSg'),
      environment: { ...dbEnv, TRACKING_TABLE: trackingTable.tableName },
    });
    db.grantConnect(wsConnectFn, APP_DB_USER);
    trackingTable.grantReadWriteData(wsConnectFn);
    const wsApi = new WebSocketApi(this, 'LiveApi', {
      apiName: 'viking-live',
      connectRouteOptions: {
        integration: new WebSocketLambdaIntegration('WsConnect', wsConnectFn),
        authorizer: new WebSocketLambdaAuthorizer('WsAuthorizer', wsAuthFn, { identitySource: ['route.request.querystring.token'] }),
      },
      disconnectRouteOptions: { integration: new WebSocketLambdaIntegration('WsDisconnect', wsConnectFn) },
    });
    const wsStage = new WebSocketStage(this, 'LiveStage', {
      webSocketApi: wsApi,
      stageName: 'live',
      autoDeploy: true,
      throttle: { burstLimit: 100, rateLimit: 50 },
    });
    const wsBroadcastFn = fn('WsBroadcastFunction', 'wsBroadcast.ts', {
      memorySize: 256,
      environment: { TRACKING_TABLE: trackingTable.tableName, WS_ENDPOINT: wsStage.callbackUrl },
    });
    trackingTable.grantReadWriteData(wsBroadcastFn);
    wsStage.grantManagementApiAccess(wsBroadcastFn);
    wsBroadcastFn.addEventSource(
      new DynamoEventSource(trackingTable, {
        startingPosition: StartingPosition.LATEST,
        batchSize: 100,
        maxBatchingWindow: Duration.seconds(1), // coalesce bursts into one push per second
        retryAttempts: 2,
        filters: [FilterCriteria.filter({ dynamodb: { NewImage: { kind: { S: ['VEHICLE_STATE'] } } } })],
      }),
    );

    // ---------------------------------------------------------------- map tiles (Amazon Location Service)
    // A browser key restricted to map tiles and to the Viking web origins.
    const mapsKey = new CfnAPIKey(this, 'MapsKey', {
      keyName: 'viking-web-maps',
      noExpiry: true,
      restrictions: {
        allowActions: ['geo-maps:GetTile', 'geo-maps:GetStaticMap'],
        allowResources: [`arn:aws:geo-maps:${this.region}::provider/default`],
        allowReferers: [`https://${props.domainName}/*`, 'http://localhost:5173/*'],
      },
    });
    const mapsKeyValue = new AwsCustomResource(this, 'MapsKeyValue', {
      onUpdate: {
        service: 'Location',
        action: 'describeKey',
        parameters: { KeyName: mapsKey.keyName },
        physicalResourceId: PhysicalResourceId.of(mapsKey.attrKeyArn),
      },
      policy: AwsCustomResourcePolicy.fromSdkCalls({ resources: [mapsKey.attrKeyArn] }),
      installLatestAwsSdk: false,
    });
    const mapStyleUrl = `https://maps.geo.${this.region}.amazonaws.com/v2/styles/Standard/descriptor?key=${mapsKeyValue.getResponseField('Key')}&color-scheme=Light`;
    new ARecord(this, 'ApiAlias', {
      zone,
      recordName: apiDomain,
      target: RecordTarget.fromAlias(
        new ApiGatewayv2DomainProperties(apiDomainName.regionalDomainName, apiDomainName.regionalHostedZoneId),
      ),
    });

    // ---------------------------------------------------------------- web hosting
    // CloudFront needs its certificate and WAF ACL in us-east-1. The organization's region
    // policy blocks CloudFormation there but allows the ACM and WAF APIs, so both are created
    // from this stack through those APIs rather than through a us-east-1 stack.
    const webCertificate = new DnsValidatedCertificate(this, 'WebCertificate', {
      domainName: props.domainName,
      hostedZone: zone,
      region: 'us-east-1',
    });
    const webAclFn = new NodejsFunction(this, 'WebAclResourceFunction', {
      entry: join(repoRoot, 'infra/lambda/cloudfront-web-acl.ts'),
      handler: 'handler',
      runtime: Runtime.NODEJS_24_X,
      architecture: Architecture.ARM_64,
      timeout: Duration.minutes(2),
      projectRoot: repoRoot,
      depsLockFilePath: join(repoRoot, 'package-lock.json'),
      logGroup: new LogGroup(this, 'WebAclResourceLogs', { retention: RetentionDays.TWO_WEEKS, removalPolicy: RemovalPolicy.DESTROY }),
      bundling: { format: OutputFormat.ESM, target: 'node24', minify: true, externalModules: [],
        banner: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
    });
    webAclFn.addToRolePolicy(new PolicyStatement({
      actions: ['wafv2:CreateWebACL', 'wafv2:UpdateWebACL', 'wafv2:DeleteWebACL', 'wafv2:GetWebACL', 'wafv2:ListWebACLs'],
      resources: ['*'],
    }));
    const webAcl = new CustomResource(this, 'WebAcl', {
      serviceToken: new Provider(this, 'WebAclProvider', { onEventHandler: webAclFn }).serviceToken,
      properties: { Name: 'viking-web', RateLimit: 2000 },
    });

    const webBucket = new Bucket(this, 'WebBucket', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    // Security headers for the web app. connect-src lists exactly where the browser may call:
    // the Viking API and the Cognito sign-in endpoint for this region.
    const securityHeaders = new ResponseHeadersPolicy(this, 'WebSecurityHeaders', {
      securityHeadersBehavior: {
        contentSecurityPolicy: {
          override: true,
          contentSecurityPolicy: [
            "default-src 'self'",
            `connect-src 'self' https://${apiDomain} https://cognito-idp.${this.region}.amazonaws.com ${wsApi.apiEndpoint} https://maps.geo.${this.region}.amazonaws.com https://${evidenceBucket.bucketRegionalDomainName}`,
            `img-src 'self' data: blob: https://maps.geo.${this.region}.amazonaws.com https://${evidenceBucket.bucketRegionalDomainName}`,
            // 'self': the map's worker file and the driver app's service worker (/sw.js).
            "worker-src 'self' blob:",
            "child-src blob:",
            "style-src 'self'",
            "font-src 'self'",
            "script-src 'self'",
            "object-src 'none'",
            "base-uri 'self'",
            "frame-ancestors 'none'",
            "form-action 'self'",
          ].join('; '),
        },
        strictTransportSecurity: { override: true, accessControlMaxAge: Duration.days(365), includeSubdomains: true },
        contentTypeOptions: { override: true },
        frameOptions: { override: true, frameOption: HeadersFrameOption.DENY },
        referrerPolicy: { override: true, referrerPolicy: HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN },
      },
    });
    const distribution = new Distribution(this, 'WebDistribution', {
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(webBucket),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: AllowedMethods.ALLOW_GET_HEAD,
        responseHeadersPolicy: securityHeaders,
      },
      defaultRootObject: 'index.html',
      errorResponses: [
        { httpStatus: 403, responseHttpStatus: 200, responsePagePath: '/index.html', ttl: Duration.seconds(0) },
        { httpStatus: 404, responseHttpStatus: 200, responsePagePath: '/index.html', ttl: Duration.seconds(0) },
      ],
      domainNames: [props.domainName],
      certificate: webCertificate,
      webAclId: webAcl.getAttString('Arn'),
      priceClass: PriceClass.PRICE_CLASS_200, // includes India edge locations
      httpVersion: HttpVersion.HTTP2_AND_3,
    });
    for (const [id, Rec] of [
      ['WebAliasA', ARecord],
      ['WebAliasAaaa', AaaaRecord],
    ] as const) {
      new Rec(this, id, { zone, target: RecordTarget.fromAlias(new CloudFrontTarget(distribution)) });
    }

    // Web app files. Hashed assets are cached for a year; index.html and the runtime
    // config.json are always revalidated so a deployment is visible immediately.
    const webDist = join(repoRoot, 'apps/web/dist');
    if (!existsSync(join(webDist, 'index.html'))) {
      throw new Error('apps/web/dist is missing. Run "npm run build -w @viking/web" before synth or deploy.');
    }
    const assets = new BucketDeployment(this, 'WebAssets', {
      destinationBucket: webBucket,
      sources: [Source.asset(webDist, { exclude: ['index.html', 'config.json', '*.map'] })],
      cacheControl: [CacheControl.fromString('public, max-age=31536000, immutable')],
      prune: false,
      memoryLimit: 512,
    });
    const shell = new BucketDeployment(this, 'WebShell', {
      destinationBucket: webBucket,
      sources: [
        Source.asset(webDist, { exclude: ['assets', 'assets/**', 'config.json', '*.map'] }),
        Source.jsonData('config.json', {
          apiUrl: `https://${apiDomain}`,
          userPoolId: userPool.userPoolId,
          userPoolClientId: webClient.userPoolClientId,
          driverClientId: driverClient.userPoolClientId,
          wsUrl: wsStage.url,
          mapStyleUrl,
        }),
      ],
      cacheControl: [CacheControl.fromString('no-cache')],
      prune: false,
      distribution,
      distributionPaths: ['/index.html', '/config.json', '/', '/sw.js', '/driver.webmanifest'],
    });
    shell.node.addDependency(assets);

    // ---------------------------------------------------------------- deploy order
    // New code must not run before the database change it needs. Without this a function could
    // be swapped in a few seconds before its migration finished and fail until it did.
    for (const f of [apiFn, alertFn, sweeperFn]) f.node.addDependency(migrateTrigger);

    // ---------------------------------------------------------------- alarms
    // One topic; each alarm emails it. The address is asked to confirm once, by AWS.
    const alarmTopic = new Topic(this, 'AlarmTopic', { displayName: 'Viking alarms', enforceSSL: true });
    const alarmEmail = (this.node.tryGetContext('alarmEmail') as string | undefined) ?? 'viking@xolnet.in';
    if (alarmEmail) alarmTopic.addSubscription(new EmailSubscription(alarmEmail));
    const tellSomeone = new SnsAction(alarmTopic);
    const alarm = (id: string, metric: IMetric, description: string, threshold = 1, periods = 1, below = false) => {
      const a = new Alarm(this, id, {
        metric,
        threshold,
        evaluationPeriods: periods,
        comparisonOperator: below ? ComparisonOperator.LESS_THAN_THRESHOLD : ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
        alarmDescription: description,
      });
      a.addAlarmAction(tellSomeone);
      a.addOkAction(tellSomeone);
    };
    const five = { period: Duration.minutes(5), statistic: 'Sum' };
    alarm('ApiErrorsAlarm', apiFn.metricErrors(five), 'The business API is failing: 5 or more errors in 5 minutes. People see errors in the app. See docs/runbooks/operations.md.', 5);
    alarm('ApiServerErrorAlarm', httpApi.metricServerError(five), 'The API is answering with server errors: 5 or more in 5 minutes. See docs/runbooks/operations.md.', 5);
    alarm('AlertCheckerErrorsAlarm', alertFn.metricErrors(five), 'The minute checker has failed for 15 minutes: no GPS alerts, visits or messages are being produced. See docs/runbooks/operations.md.', 1, 3);
    alarm('GpsIngestErrorsAlarm', gpsIngestFn.metricErrors(five), 'Tracker positions are being refused: 5 or more failures in 5 minutes. See docs/runbooks/operations.md.', 5);
    alarm('GpsPollerErrorsAlarm', pollerFn.metricErrors(five), 'The GPS provider fetcher has failed for 15 minutes: connected providers are not being read. See docs/runbooks/operations.md.', 1, 3);
    alarm('AssistantErrorsAlarm', assistantFn.metricErrors(five), 'The in-app assistant is failing: 5 or more errors in 5 minutes. People see "could not answer just now". See docs/runbooks/operations.md.', 5);
    alarm('NotifyWorkerErrorsAlarm', notifyFn.metricErrors(five), 'The WhatsApp and email sender is failing. See docs/runbooks/operations.md.');
    for (const [id, q, what] of [
      ['IdentityDlqAlarm', identityDlq, 'An invitation or sign-in change could not be passed to the sign-in service.'],
      ['NotifyDlqAlarm', notifyDlq, 'An alert message could not be sent after several tries.'],
      ['TrackingDlqAlarm', trackingDlq, 'A tracker or truck change could not be passed to the tracking store.'],
    ] as const) {
      alarm(id, q.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: 'Maximum' }), `${what} The event is parked in a queue for 14 days. See docs/runbooks/operations.md.`);
    }
    alarm('DatabaseCpuAlarm', db.metricCPUUtilization({ period: Duration.minutes(5), statistic: 'Average' }), 'The database has been above 80% processor use for 15 minutes. See docs/runbooks/operations.md.', 80, 3);
    alarm('DatabaseStorageAlarm', db.metricFreeStorageSpace({ period: Duration.minutes(15), statistic: 'Minimum' }), 'The database has less than 2 GB of free space. See docs/runbooks/operations.md.', 2 * 1024 ** 3, 1, true);

    // ---------------------------------------------------------------- outputs
    new CfnOutput(this, 'ApiUrl', { value: `https://${apiDomain}` });
    new CfnOutput(this, 'WebUrl', { value: `https://${props.domainName}` });
    new CfnOutput(this, 'WebBucketName', { value: webBucket.bucketName });
    new CfnOutput(this, 'DistributionId', { value: distribution.distributionId });
    new CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', { value: webClient.userPoolClientId });
    new CfnOutput(this, 'DatabaseEndpoint', { value: db.dbInstanceEndpointAddress });
  }
}
