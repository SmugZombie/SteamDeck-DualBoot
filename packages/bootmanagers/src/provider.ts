import { type EfiService } from "@steamdeck-dualboot/efi";
import { type EfiPartition, type HealthCheckResult } from "@steamdeck-dualboot/shared";

export interface BootManagerContext {
  efiService: EfiService;
  efiPartition: EfiPartition;
  mountRoot: string;
  dryRun: boolean;
}

export interface BootManagerProvider {
  readonly id: "clover" | "refind";
  getStatus(context: BootManagerContext): Promise<HealthCheckResult>;
  install(context: BootManagerContext): Promise<HealthCheckResult>;
  validate(context: BootManagerContext): Promise<HealthCheckResult>;
  repair(context: BootManagerContext): Promise<HealthCheckResult>;
  uninstall(context: BootManagerContext): Promise<HealthCheckResult>;
}
