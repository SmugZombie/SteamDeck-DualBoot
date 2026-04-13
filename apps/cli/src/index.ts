#!/usr/bin/env node
import { promises as fs } from "node:fs";
import { join, resolve } from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { Command } from "commander";
import { CloverProvider, RefindProvider, type BootManagerProvider } from "@steamdeck-dualboot/bootmanagers";
import { SystemCommandRunner, readJsonFile, writeJsonFile, writeRecoveryNotes, buildPlanRecoveryLines } from "@steamdeck-dualboot/core";
import { DiskInspector, ResizeExecutor, ResizePlanner } from "@steamdeck-dualboot/disk";
import { EfiService } from "@steamdeck-dualboot/efi";
import { SteamDeckDetector } from "@steamdeck-dualboot/platform-steamdeck";
import {
  AppError,
  ResizePlanSchema,
  createLogger,
  formatBytes,
  toPrettyJson,
  type HealthCheckResult,
  type InspectReport,
  type ResizePlan
} from "@steamdeck-dualboot/shared";

type GlobalOptions = {
  json?: boolean;
  dryRun?: boolean;
};

const logger = createLogger({ name: "steamdeck-dualboot" });
const runner = new SystemCommandRunner();
const steamDeckDetector = new SteamDeckDetector();
const diskInspector = new DiskInspector(runner, steamDeckDetector);
const resizePlanner = new ResizePlanner();
const resizeExecutor = new ResizeExecutor(runner);
const efiService = new EfiService(runner);

const program = new Command();
program
  .name("steamdeck-dualboot")
  .description("Safety-first Steam Deck dual-boot preparation and boot manager tooling.")
  .option("--json", "Print structured JSON output")
  .option("--dry-run", "Show what would happen without making changes");

program
  .command("inspect")
  .description("Detect Steam Deck hardware and inspect disks, filesystems, and EFI state.")
  .action(async () => {
    const options = program.opts<GlobalOptions>();
    const report = await diskInspector.inspect(false);
    const powerWarning = await detectPowerWarning();
    if (powerWarning) {
      report.warnings.push(powerWarning);
    }
    print(options, report, renderInspectReport(report));
  });

program
  .command("plan")
  .description("Generate a saved resize plan without making changes.")
  .option("--free-gib <n>", "Requested free unallocated space in GiB")
  .option("--percent <n>", "Requested free unallocated space as a percentage of the target partition")
  .option("--output <file>", "Where to save the generated plan file")
  .action(async (commandOptions: { freeGib?: string; percent?: string; output?: string }) => {
    const options = program.opts<GlobalOptions>();
    const report = await diskInspector.inspect(false);
    const plan = resizePlanner.createPlan(report, {
      freeGiB: commandOptions.freeGib !== undefined ? Number(commandOptions.freeGib) : undefined,
      percent: commandOptions.percent !== undefined ? Number(commandOptions.percent) : undefined
    });

    const planPath = resolve(commandOptions.output ?? `steamdeck-dualboot-plan-${Date.now()}.json`);
    const recoveryPath = resolve(`steamdeck-dualboot-recovery-plan-${Date.now()}.txt`);
    await writeJsonFile(planPath, plan);
    await writeRecoveryNotes(recoveryPath, "SteamDeck DualBoot Recovery Notes", buildPlanRecoveryLines(plan));

    print(options, { planPath, recoveryPath, plan }, renderPlan(plan, planPath, recoveryPath));
  });

program
  .command("apply")
  .description("Apply a previously generated resize plan.")
  .requiredOption("--plan-file <file>", "Path to a saved ResizePlan JSON file")
  .option("--yes-text <value>", "Typed confirmation text for non-interactive use")
  .action(async (commandOptions: { planFile: string; yesText?: string }) => {
    const options = program.opts<GlobalOptions>();
    const plan = await readJsonFile(commandOptions.planFile, ResizePlanSchema);
    const report = await diskInspector.inspect(false);
    resizeExecutor.validatePlanAgainstReport(plan, report);

    const confirmationText = `SHRINK ${plan.targetPartition}`;
    await requireTypedConfirmation(
      confirmationText,
      [
        `This will shrink ${plan.targetPartition} and leave ${formatBytes(plan.resultingUnallocatedBytes)} unallocated.`,
        "A mistake here can make the device unbootable or cause data loss.",
        `If you understand, type exactly: ${confirmationText}`
      ],
      commandOptions.yesText
    );

    const result = await resizeExecutor.execute(plan, options.dryRun);
    const recoveryPath = resolve(`steamdeck-dualboot-recovery-apply-${Date.now()}.txt`);
    await writeRecoveryNotes(recoveryPath, "SteamDeck DualBoot Apply Recovery Notes", [
      ...buildPlanRecoveryLines(plan),
      "",
      `Apply run finished at ${result.executedAt}.`,
      `Dry run: ${String(result.dryRun)}`
    ]);

    result.planPath = resolve(commandOptions.planFile);
    result.recoveryFile = recoveryPath;
    print(options, result, renderApplyResult(result));
  });

program
  .command("install-bootmanager")
  .description("Install or repair a graphical UEFI boot manager on the EFI system partition.")
  .option("--provider <provider>", "Boot manager provider to use", "clover")
  .action(async (commandOptions: { provider: string }) => {
    const options = program.opts<GlobalOptions>();
    const report = await diskInspector.inspect(false);
    const provider = getProvider(commandOptions.provider);
    const context = await buildBootManagerContext(report, options);
    const result = await provider.install(context);
    print(options, result, renderHealth(result));
  });

program
  .command("doctor")
  .description("Inspect platform, GPT, EFI, and boot manager health.")
  .option("--provider <provider>", "Boot manager provider to inspect", "clover")
  .action(async (commandOptions: { provider: string }) => {
    const options = program.opts<GlobalOptions>();
    const report = await diskInspector.inspect(false);
    const provider = getProvider(commandOptions.provider);
    const checks = await doctor(report, provider, options);
    print(options, checks, checks.map(renderHealth).join("\n\n"));
  });

program
  .command("repair")
  .description("Repair the project-managed boot manager installation and boot entry.")
  .option("--provider <provider>", "Boot manager provider to repair", "clover")
  .action(async (commandOptions: { provider: string }) => {
    const options = program.opts<GlobalOptions>();
    const report = await diskInspector.inspect(false);
    const provider = getProvider(commandOptions.provider);
    const context = await buildBootManagerContext(report, options);
    const result = await provider.repair(context);
    print(options, result, renderHealth(result));
  });

program
  .command("uninstall-bootmanager")
  .description("Remove only the boot manager assets that this project installed.")
  .option("--provider <provider>", "Boot manager provider to uninstall", "clover")
  .action(async (commandOptions: { provider: string }) => {
    const options = program.opts<GlobalOptions>();
    const report = await diskInspector.inspect(false);
    const provider = getProvider(commandOptions.provider);
    const context = await buildBootManagerContext(report, options);
    const result = await provider.uninstall(context);
    print(options, result, renderHealth(result));
  });

program.parseAsync(process.argv).catch((error: unknown) => {
  const appError = normalizeError(error);
  const payload = {
    error: appError.code,
    message: appError.message,
    details: appError.details ?? []
  };
  if (program.opts<GlobalOptions>().json) {
    console.error(toPrettyJson(payload));
  } else {
    console.error(`Error: ${appError.message}`);
    for (const detail of appError.details ?? []) {
      console.error(`- ${detail}`);
    }
  }
  logger.error(payload);
  process.exitCode = 1;
});

async function buildBootManagerContext(report: InspectReport, options: GlobalOptions) {
  if (!report.efiPartition) {
    throw new AppError("EFI_MISSING", "EFI partition is required for boot manager operations.");
  }

  return {
    efiService,
    efiPartition: report.efiPartition,
    mountRoot: resolve(".steamdeck-dualboot/efi"),
    dryRun: options.dryRun ?? false
  };
}

async function doctor(report: InspectReport, provider: BootManagerProvider, options: GlobalOptions): Promise<HealthCheckResult[]> {
  const results: HealthCheckResult[] = [];
  results.push({
    ok: report.steamDeck.supportedForDestructiveOps,
    category: "platform",
    summary: report.steamDeck.supportedForDestructiveOps ? "Steam Deck detection is sufficiently confident." : "Steam Deck detection is not confident enough for destructive operations.",
    details: report.steamDeck.reasons,
    remediation: report.steamDeck.supportedForDestructiveOps ? [] : ["Inspect is still allowed, but apply remains blocked on unsupported systems."]
  });
  results.push({
    ok: report.disks.every((disk) => disk.gptValid),
    category: "disk",
    summary: report.disks.every((disk) => disk.gptValid) ? "GPT validation passed for detected disks." : "One or more disks failed GPT validation.",
    details: report.disks.flatMap((disk) => [`${disk.path}: gptValid=${disk.gptValid}`, ...disk.warnings]),
    remediation: report.disks.every((disk) => disk.gptValid) ? [] : ["Run sgdisk -v on the affected disk and fix GPT issues before apply."]
  });
  results.push(await efiService.doctor(report.efiPartition));

  if (report.efiPartition) {
    results.push(await provider.getStatus(await buildBootManagerContext(report, options)));
  }

  const powerWarning = await detectPowerWarning();
  results.push({
    ok: !powerWarning,
    category: "power",
    summary: powerWarning ? "Power state may be unsafe for partition changes." : "No obvious power warning was detected.",
    details: powerWarning ? [powerWarning] : ["Battery and AC checks did not report a problem."],
    remediation: powerWarning ? ["Connect AC power and verify the battery is above a comfortable threshold before apply."] : []
  });

  return results;
}

function getProvider(name: string): BootManagerProvider {
  switch (name) {
    case "clover":
      return new CloverProvider();
    case "refind":
      return new RefindProvider();
    default:
      throw new AppError("UNKNOWN_PROVIDER", `Unsupported boot manager provider: ${name}`);
  }
}

function renderInspectReport(report: InspectReport): string {
  const lines = [
    `Steam Deck support confidence: ${report.steamDeck.confidence}`,
    report.steamDeck.reasons.map((reason) => `- ${reason}`).join("\n"),
    "",
    "Detected disks:"
  ];

  for (const disk of report.disks) {
    lines.push(`- ${disk.path} (${formatBytes(disk.sizeBytes)}), GPT valid: ${String(disk.gptValid)}`);
    for (const partition of disk.partitions) {
      lines.push(`  ${partition.path} ${partition.filesystem?.type ?? "unknown"} ${formatBytes(partition.sizeBytes)} mount=${partition.mountpoints.join(",") || "unmounted"}`);
      if (partition.selectionReason) {
        lines.push(`  reason: ${partition.selectionReason}`);
      }
    }
  }

  if (report.warnings.length > 0) {
    lines.push("", "Warnings:");
    lines.push(...report.warnings.map((warning) => `- ${warning}`));
  }

  return lines.join("\n");
}

function renderPlan(plan: ResizePlan, planPath: string, recoveryPath: string): string {
  return [
    `Plan saved to ${planPath}`,
    `Recovery notes saved to ${recoveryPath}`,
    "",
    `Target partition: ${plan.targetPartition}`,
    `Filesystem: ${plan.filesystemType}`,
    `Unallocated space to create: ${formatBytes(plan.requestedFreeSpaceBytes)}`,
    `Resulting partition size: ${formatBytes(plan.resultingPartitionSizeBytes)}`,
    "",
    "Planned operations:",
    ...plan.plannedOperations.map((operation) => `- ${operation}`),
    "",
    "Warnings:",
    ...plan.warnings.map((warning) => `- ${warning}`)
  ].join("\n");
}

function renderApplyResult(result: { executedAt: string; dryRun: boolean; completedSteps: string[]; skippedSteps: string[]; recoveryFile: string | null }): string {
  return [
    `Apply finished at ${result.executedAt}`,
    `Dry run: ${String(result.dryRun)}`,
    `Completed steps: ${result.completedSteps.join(", ") || "none"}`,
    `Skipped steps: ${result.skippedSteps.join(", ") || "none"}`,
    `Recovery notes: ${result.recoveryFile ?? "not written"}`
  ].join("\n");
}

function renderHealth(result: HealthCheckResult): string {
  return [
    `${result.ok ? "OK" : "ATTENTION"}: ${result.summary}`,
    ...result.details.map((detail) => `- ${detail}`),
    ...(result.remediation.length > 0 ? ["Remediation:", ...result.remediation.map((step) => `- ${step}`)] : [])
  ].join("\n");
}

function print(options: GlobalOptions, jsonValue: unknown, text: string): void {
  if (options.json) {
    console.log(toPrettyJson(jsonValue));
  } else {
    console.log(text);
  }
}

async function detectPowerWarning(): Promise<string | null> {
  const batteryCapacityPath = "/sys/class/power_supply/BAT1/capacity";
  const acOnlinePath = "/sys/class/power_supply/AC/online";

  try {
    const [batteryCapacity, acOnline] = await Promise.all([
      fs.readFile(batteryCapacityPath, "utf8"),
      fs.readFile(acOnlinePath, "utf8")
    ]);
    const battery = Number(batteryCapacity.trim());
    const ac = acOnline.trim() === "1";
    if (!ac || battery < 40) {
      return `Battery is ${battery}% and AC online is ${String(ac)}.`;
    }
  } catch {
    return "Power state could not be detected from sysfs. Treat this as a warning before any destructive action.";
  }

  return null;
}

async function requireTypedConfirmation(expected: string, explanationLines: string[], providedValue?: string): Promise<void> {
  if (providedValue !== undefined) {
    if (providedValue !== expected) {
      throw new AppError("CONFIRMATION_FAILED", "The provided confirmation text did not match exactly.");
    }
    return;
  }

  console.log(explanationLines.join("\n"));
  const rl = readline.createInterface({ input, output });
  try {
    const answer = await rl.question("> ");
    if (answer.trim() !== expected) {
      throw new AppError("CONFIRMATION_FAILED", "Confirmation text did not match exactly. No changes were applied.");
    }
  } finally {
    rl.close();
  }
}

function normalizeError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }

  if (error instanceof Error) {
    return new AppError("UNEXPECTED_ERROR", error.message);
  }

  return new AppError("UNEXPECTED_ERROR", String(error));
}
