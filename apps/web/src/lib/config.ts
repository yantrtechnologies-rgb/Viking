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
}

let config: AppConfig | undefined;

export async function loadConfig(): Promise<AppConfig> {
  const res = await fetch('/config.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('The app configuration is missing. Redeploy the web app.');
  config = (await res.json()) as AppConfig;
  return config;
}

export function getConfig(): AppConfig {
  if (!config) throw new Error('Configuration not loaded');
  return config;
}
