import { type CommandRunner } from "@steamdeck-dualboot/core";
import { ResizePlanSchema, SafetyError, ValidationError, type ExecutionResult, type InspectReport, type ResizePlan } from "@steamdeck-dualboot/shared";

export class ResizeExecutor {
  public constructor(private readonly runner: CommandRunner) {}

  public validatePlanAgainstReport(plan: ResizePlan, report: InspectReport): void {
    ResizePlanSchema.parse(plan);

    const targetPartition = report.steamOsDataPartition;
    if (!targetPartition || targetPartition.path !== plan.targetPartition) {
      throw new ValidationError("The saved plan no longer matches the detected SteamOS data partition.");
    }

    if (!report.steamDeck.supportedForDestructiveOps) {
      throw new SafetyError("This system is not confidently detected as a Steam Deck. Apply is blocked.");
    }

    const targetDisk = report.disks.find((disk) => disk.path === plan.targetDisk);
    if (!targetDisk || !targetDisk.gptValid) {
      throw new SafetyError("GPT validation failed for the target disk. Apply is blocked.");
    }

    if (!report.efiPartition || report.efiPartition.partitionPath !== plan.efiPartition.partitionPath) {
      throw new SafetyError("The EFI partition no longer matches the saved plan. Apply is blocked.");
    }

    const usedBytes = targetPartition.filesystem?.usedBytes;
    if (plan.expectedUsedBytesAtPlanTime !== null && usedBytes !== null && usedBytes > plan.resultingPartitionSizeBytes - plan.minimumSteamOsFreeBytesAfterResize) {
      throw new SafetyError("The partition now contains more data than the saved plan safely allows.", [
        `Used bytes now: ${usedBytes}`,
        `Expected used bytes when planned: ${plan.expectedUsedBytesAtPlanTime}`
      ]);
    }
  }

  public async execute(plan: ResizePlan, dryRun = false): Promise<ExecutionResult> {
    const completedSteps: string[] = [];
    const skippedSteps: string[] = [];

    for (const step of plan.executionSteps) {
      await this.runner.run(step.command, step.args, {
        dryRun
      });
      if (dryRun) {
        skippedSteps.push(step.id);
      } else {
        completedSteps.push(step.id);
      }
    }

    return {
      planPath: null,
      executedAt: new Date().toISOString(),
      dryRun,
      completedSteps,
      skippedSteps,
      warnings: dryRun ? ["Dry-run mode did not modify the filesystem or partition table."] : [],
      recoveryFile: null
    };
  }
}
