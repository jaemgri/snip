export interface AppConfig {
  apiUrl: string;
  region: string;
  userPoolId: string;
  clientId: string;
  cognitoDomain: string;
}

/**
 * config.json is written by CDK at deploy time (see lib/snip-stack.ts), so the same
 * build works in any AWS account. For local dev, copy it from the deployed site into web/public/.
 */
export async function loadConfig(): Promise<AppConfig> {
  const res = await fetch("/config.json", { cache: "no-store" });
  if (!res.ok) throw new Error("config.json not found");
  return res.json();
}
