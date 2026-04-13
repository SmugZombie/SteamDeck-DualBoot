import { type HealthCheckResult } from "@steamdeck-dualboot/shared";

export function health(ok: boolean, category: HealthCheckResult["category"], summary: string, details: string[], remediation: string[]): HealthCheckResult {
  return {
    ok,
    category,
    summary,
    details,
    remediation
  };
}
