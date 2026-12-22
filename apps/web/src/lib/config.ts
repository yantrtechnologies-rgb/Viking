/**
 * Runtime configuration, written next to the app at deploy time (config.json), so the
 * same build works in every environment and no AWS identifiers are baked into it.
 */
export interface AppConfig {
  apiUrl: string;
  userPoolId: string;
  userPoolClientId: string;
  /** App client for the driver app (Employee ID + PIN). */
  driverClientId?: string;
  wsUrl: string;
  mapStyleUrl: string;
  /** Local demo only (apps/api/scripts/local.ts): stand-in for Cognito, and people to sign in as. */
  cognitoEndpoint?: string;
  devPeople?: Array<{ label: string; role: string; token: string }>;
  devDrivers?: Array<{ name: string; companyCode: string; employeeCode: string; pin: string }>;
}

let config: AppConfig | undefined;

export async function loadConfig(): Promise<AppConfig> {
  // `vite --mode demo` talks to the local demo server only, never to AWS.
  const res = await fetch(import.meta.env.MODE === 'demo' ? '/dev/config.json' : '/config.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('The app configuration is missing. Redeploy the web app.');
  config = (await res.json()) as AppConfig;
  return config;
}

export function getConfig(): AppConfig {
  if (!config) throw new Error('Configuration not loaded');
  return config;
}
