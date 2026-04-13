import { type HealthCheckResult } from "@steamdeck-dualboot/shared";
import { type BootManagerContext, type BootManagerProvider } from "./provider.js";

export class RefindProvider implements BootManagerProvider {
  public readonly id = "refind" as const;

  public async getStatus(): Promise<HealthCheckResult> {
    return {
      ok: false,
      category: "bootmanager",
      summary: "rEFInd support is scaffolded but not bundled yet.",
      details: ["Provider wiring exists, but repository assets and installer flow still need hardware validation."],
      remediation: ["Use Clover for now, or extend assets and validation before enabling rEFInd install on real devices."]
    };
  }

  public async install(): Promise<HealthCheckResult> {
    return await this.getStatus();
  }

  public async validate(): Promise<HealthCheckResult> {
    return await this.getStatus();
  }

  public async repair(): Promise<HealthCheckResult> {
    return await this.getStatus();
  }

  public async uninstall(): Promise<HealthCheckResult> {
    return await this.getStatus();
  }
}
