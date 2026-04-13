import { promises as fs } from "node:fs";
import { cp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SafetyError, type HealthCheckResult } from "@steamdeck-dualboot/shared";
import { type BootManagerContext, type BootManagerProvider } from "./provider.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLOVER_ASSET_ROOT = resolve(__dirname, "../../../assets/clover");

export class CloverProvider implements BootManagerProvider {
  public readonly id = "clover" as const;

  public async getStatus(context: BootManagerContext): Promise<HealthCheckResult> {
    const handle = await context.efiService.mountEfi(context.efiPartition, context.mountRoot, context.dryRun);
    try {
      const cloverPath = join(handle.mountpoint, "EFI", "CLOVER");
      const exists = await pathExists(join(cloverPath, "config.plist"));

      return {
        ok: exists,
        category: "bootmanager",
        summary: exists ? "Clover assets are present on the EFI partition." : "Clover is not installed yet.",
        details: [`Checked ${cloverPath}`],
        remediation: exists ? [] : ["Run install-bootmanager --provider clover after reviewing the plan and warnings."]
      };
    } finally {
      await context.efiService.unmount(handle, context.dryRun);
    }
  }

  public async install(context: BootManagerContext): Promise<HealthCheckResult> {
    await this.ensureAssets();
    const handle = await context.efiService.mountEfi(context.efiPartition, context.mountRoot, context.dryRun);
    try {
      const destination = join(handle.mountpoint, "EFI", "CLOVER");

      if (!context.dryRun) {
        const backupPath = await context.efiService.backupManagedFiles(handle.mountpoint, join(handle.mountpoint, "EFI", "steamdeck-dualboot"));
        await fs.mkdir(destination, { recursive: true });
        await cp(CLOVER_ASSET_ROOT, destination, { recursive: true });
        await context.efiService.writeManagedMetadata(handle.mountpoint, {
          provider: this.id,
          managedPaths: ["EFI/CLOVER", "EFI/steamdeck-dualboot/metadata.json"],
          backupPath,
          installedAt: new Date().toISOString()
        });
      }

      await context.efiService.ensureBootEntry(
        "SteamDeck DualBoot Clover",
        this.diskFromPartition(context.efiPartition.partitionPath),
        this.partitionNumber(context.efiPartition.partitionPath),
        "\\EFI\\CLOVER\\CLOVERX64.efi",
        context.dryRun
      );

      if (context.dryRun) {
        return {
          ok: true,
          category: "bootmanager",
          summary: "Dry-run completed for Clover install.",
          details: [
            `Would copy assets from ${CLOVER_ASSET_ROOT}`,
            "Would write EFI metadata and create an efibootmgr entry."
          ],
          remediation: []
        };
      }

      return await this.validate(context);
    } finally {
      await context.efiService.unmount(handle, context.dryRun);
    }
  }

  public async validate(context: BootManagerContext): Promise<HealthCheckResult> {
    const handle = await context.efiService.mountEfi(context.efiPartition, context.mountRoot, context.dryRun);
    try {
      const configPath = join(handle.mountpoint, "EFI", "CLOVER", "config.plist");
      const loaderPath = join(handle.mountpoint, "EFI", "CLOVER", "CLOVERX64.efi");
      const [hasConfig, hasLoader] = await Promise.all([pathExists(configPath), pathExists(loaderPath)]);
      const bootEntries = await context.efiService.getBootEntries();
      const hasBootEntry = bootEntries.some((entry) => entry.label.includes("SteamDeck DualBoot Clover"));

      return {
        ok: hasConfig && hasLoader && (hasBootEntry || context.dryRun),
        category: "bootmanager",
        summary: hasConfig && hasLoader ? "Clover files are present." : "Clover files are incomplete.",
        details: [
          `Config present: ${hasConfig}`,
          `Loader present: ${hasLoader}`,
          `Boot entry present: ${hasBootEntry || context.dryRun}`
        ],
        remediation: hasConfig && hasLoader ? [] : ["Add the Clover EFI binaries to assets/clover before install or repair."]
      };
    } finally {
      await context.efiService.unmount(handle, context.dryRun);
    }
  }

  public async repair(context: BootManagerContext): Promise<HealthCheckResult> {
    return await this.install(context);
  }

  public async uninstall(context: BootManagerContext): Promise<HealthCheckResult> {
    const handle = await context.efiService.mountEfi(context.efiPartition, context.mountRoot, context.dryRun);
    try {
      const metadataPath = join(handle.mountpoint, "EFI", "steamdeck-dualboot", "metadata.json");
      const metadata = await readJsonIfExists(metadataPath);
      if (!metadata || metadata.provider !== this.id || !Array.isArray(metadata.managedPaths) || !metadata.managedPaths.includes("EFI/CLOVER")) {
        throw new SafetyError("Project-managed Clover metadata was not found, so uninstall is blocked.", [
          "This prevents accidental removal of an unrelated Clover installation."
        ]);
      }

      await context.efiService.removeBootEntriesByLabel("SteamDeck DualBoot Clover", context.dryRun);
      if (!context.dryRun) {
        await rm(join(handle.mountpoint, "EFI", "CLOVER"), { recursive: true, force: true });
      }

      return {
        ok: true,
        category: "bootmanager",
        summary: "Project-managed Clover assets were removed.",
        details: ["Only EFI/CLOVER and the matching efibootmgr entries were targeted."],
        remediation: ["Rerun install-bootmanager if you want to restore the project-managed boot manager."]
      };
    } finally {
      await context.efiService.unmount(handle, context.dryRun);
    }
  }

  private async ensureAssets(): Promise<void> {
    const [hasConfig, hasLoader] = await Promise.all([
      pathExists(join(CLOVER_ASSET_ROOT, "config.plist")),
      pathExists(join(CLOVER_ASSET_ROOT, "CLOVERX64.efi"))
    ]);

    if (!hasConfig || !hasLoader) {
      throw new SafetyError("Bundled Clover assets are incomplete.", [
        "Expected assets/clover/config.plist and assets/clover/CLOVERX64.efi.",
        "The repository includes a sample config and a placeholder loader file. Replace the placeholder with a real Clover EFI binary before real hardware use."
      ]);
    }

    const loaderContents = await fs.readFile(join(CLOVER_ASSET_ROOT, "CLOVERX64.efi"), "utf8");
    if (loaderContents.includes("PLACEHOLDER_FOR_REAL_CLOVER_EFI_BINARY")) {
      throw new SafetyError("The Clover EFI loader is still a placeholder.", [
        "Replace assets/clover/CLOVERX64.efi with a real Clover EFI binary before install or repair."
      ]);
    }
  }

  private diskFromPartition(partitionPath: string): string {
    return partitionPath.replace(/p?\d+$/, "");
  }

  private partitionNumber(partitionPath: string): number {
    const match = partitionPath.match(/(\d+)$/);
    if (!match) {
      throw new SafetyError(`Unable to extract partition number from ${partitionPath}.`);
    }

    return Number(match[1]);
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await fs.stat(path);
    return true;
  } catch {
    return false;
  }
}

async function readJsonIfExists(path: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await fs.readFile(path, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}
