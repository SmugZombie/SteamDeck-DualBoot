import { promises as fs } from "node:fs";
import { join } from "node:path";
import { type CommandRunner, writeJsonFile } from "@steamdeck-dualboot/core";
import { SafetyError, type BootEntry, type EfiPartition, type HealthCheckResult } from "@steamdeck-dualboot/shared";
import { parseEfibootmgr } from "@steamdeck-dualboot/disk";

export interface MountHandle {
  mountpoint: string;
  mountedByTool: boolean;
}

export class EfiService {
  public constructor(private readonly runner: CommandRunner) {}

  public async mountEfi(efiPartition: EfiPartition, mountpoint: string, dryRun = false): Promise<MountHandle> {
    await fs.mkdir(mountpoint, { recursive: true });

    if (efiPartition.mountpoint) {
      return {
        mountpoint: efiPartition.mountpoint,
        mountedByTool: false
      };
    }

    await this.runner.run("mount", [efiPartition.partitionPath, mountpoint], { dryRun });
    return {
      mountpoint,
      mountedByTool: !dryRun
    };
  }

  public async unmount(handle: MountHandle, dryRun = false): Promise<void> {
    if (!handle.mountedByTool) {
      return;
    }

    await this.runner.run("umount", [handle.mountpoint], { dryRun });
  }

  public async backupManagedFiles(efiMountpoint: string, backupRoot: string): Promise<string> {
    const destination = join(backupRoot, `efi-backup-${Date.now()}`);
    await fs.mkdir(destination, { recursive: true });
    const metadataPath = join(efiMountpoint, "EFI", "steamdeck-dualboot", "metadata.json");

    try {
      const metadataRaw = await fs.readFile(metadataPath, "utf8");
      await fs.writeFile(join(destination, "metadata.json"), metadataRaw, "utf8");
    } catch {
      // No project-managed metadata exists yet. This is expected on first install.
    }

    return destination;
  }

  public async writeManagedMetadata(efiMountpoint: string, metadata: unknown): Promise<string> {
    const metadataPath = join(efiMountpoint, "EFI", "steamdeck-dualboot", "metadata.json");
    await writeJsonFile(metadataPath, metadata);
    return metadataPath;
  }

  public async getBootEntries(): Promise<BootEntry[]> {
    const result = await this.runner.run("efibootmgr", ["-v"], {
      parse: parseEfibootmgr
    });

    return result.parsed ?? [];
  }

  public async ensureBootEntry(label: string, disk: string, partitionNumber: number, loaderPath: string, dryRun = false): Promise<void> {
    await this.runner.run("efibootmgr", [
      "--create",
      "--disk",
      disk,
      "--part",
      String(partitionNumber),
      "--label",
      label,
      "--loader",
      loaderPath
    ], {
      dryRun
    });
  }

  public async removeBootEntriesByLabel(label: string, dryRun = false): Promise<void> {
    const entries = await this.getBootEntries();
    for (const entry of entries.filter((candidate) => candidate.label.includes(label))) {
      await this.runner.run("efibootmgr", ["--bootnum", entry.bootNum, "--delete-bootnum"], { dryRun });
    }
  }

  public async doctor(efiPartition: EfiPartition | null): Promise<HealthCheckResult> {
    if (!efiPartition) {
      return {
        ok: false,
        category: "efi",
        summary: "EFI system partition was not detected.",
        details: ["Without a confirmed EFI system partition, boot manager install and repair remain blocked."],
        remediation: ["Verify GPT partition types and rerun inspect."]
      };
    }

    if (efiPartition.filesystem.toLowerCase() !== "vfat") {
      throw new SafetyError(`Unexpected EFI filesystem type: ${efiPartition.filesystem}`, [
        "The EFI system partition should normally be vfat."
      ]);
    }

    return {
      ok: true,
      category: "efi",
      summary: "EFI partition looks suitable for boot manager installation.",
      details: [`EFI partition: ${efiPartition.partitionPath}`],
      remediation: []
    };
  }
}
