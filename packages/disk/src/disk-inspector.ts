import { ValidationError, type DiskDevice, type EfiPartition, type FilesystemInfo, type InspectReport, type Partition } from "@steamdeck-dualboot/shared";
import { type CommandRunner } from "@steamdeck-dualboot/core";
import { type SteamDeckDetector } from "@steamdeck-dualboot/platform-steamdeck";
import { parseBlkidExport, parseFindmntJson, parseLsblkJson, parsePartedMachine, parseSgdiskValidate, type PartedPrintRecord } from "./parsers.js";

export class DiskInspector {
  public constructor(
    private readonly runner: CommandRunner,
    private readonly steamDeckDetector: SteamDeckDetector
  ) {}

  public async inspect(dryRun = false): Promise<InspectReport> {
    const steamDeck = await this.steamDeckDetector.detect();
    const lsblk = await this.runner.run("lsblk", [
      "-J",
      "-b",
      "-o",
      "NAME,PATH,TYPE,SIZE,TRAN,MODEL,SERIAL,PTTYPE,PARTLABEL,PARTUUID,PARTTYPE,MOUNTPOINTS,FSTYPE,LABEL,UUID,FSAVAIL,FSUSED"
    ], {
      dryRun,
      parse: parseLsblkJson
    });
    const findmnt = await this.runner.run("findmnt", ["-J", "--real"], {
      parse: parseFindmntJson
    });
    const mountMap = new Map<string, string[]>();
    for (const filesystem of findmnt.parsed?.filesystems ?? []) {
      const existing = mountMap.get(filesystem.source) ?? [];
      existing.push(filesystem.target);
      mountMap.set(filesystem.source, existing);
    }

    const disks: DiskDevice[] = [];

    for (const device of lsblk.parsed?.blockdevices ?? []) {
      if (device.type !== "disk") {
        continue;
      }

      const parted = await this.runner.run("parted", ["-s", "-m", device.path, "unit", "B", "print", "free"], {
        dryRun,
        parse: parsePartedMachine
      });
      const sgdisk = await this.runner.run("sgdisk", ["-v", device.path], {
        dryRun,
        allowedExitCodes: [0, 1],
        parse: parseSgdiskValidate
      });

      const partitions = await this.buildPartitions(device.children ?? [], parted.parsed as PartedPrintRecord, mountMap, dryRun);

      disks.push({
        path: device.path,
        name: device.name,
        sizeBytes: Number(device.size),
        transport: device.tran ?? null,
        model: device.model ?? null,
        serial: device.serial ?? null,
        ptType: device.pttype ?? null,
        gptValid: Boolean(sgdisk.parsed?.valid) && parted.parsed?.partitionTable === "gpt",
        warnings: [
          ...(parted.parsed?.partitionTable !== "gpt" ? ["Disk is not using GPT."] : []),
          ...(sgdisk.parsed?.warnings ?? [])
        ],
        partitions
      });
    }

    const efiPartition = disks.flatMap((disk) => disk.partitions).find((partition) => partition.isEfiSystemPartition) ?? null;
    const steamOsDataPartition =
      disks
        .flatMap((disk) => disk.partitions)
        .find((partition) => partition.isSteamOsDataPartition) ?? null;

    return {
      generatedAt: new Date().toISOString(),
      steamDeck,
      disks,
      efiPartition: efiPartition
        ? {
            partitionPath: efiPartition.path,
            mountpoint: efiPartition.filesystem?.mountpoint ?? null,
            filesystem: efiPartition.filesystem?.type ?? "unknown",
            partLabel: efiPartition.partLabel,
            partUuid: efiPartition.filesystem?.uuid ?? null,
            sizeBytes: efiPartition.sizeBytes
          }
        : null,
      steamOsDataPartition,
      warnings: [
        ...(efiPartition ? [] : ["No EFI system partition was detected."]),
        ...(steamOsDataPartition ? [] : ["No likely SteamOS data partition was detected."])
      ]
    };
  }

  private async buildPartitions(
    nodes: NonNullable<ReturnType<typeof parseLsblkJson>["blockdevices"][number]["children"]>,
    parted: PartedPrintRecord,
    mountMap: Map<string, string[]>,
    dryRun: boolean
  ): Promise<Partition[]> {
    const partitions: Partition[] = [];
    for (const node of nodes) {
      if (node.type !== "part") {
        continue;
      }

      const partitionNumber = extractPartitionNumber(node.name);
      const partedRecord = parted.partitions.find((entry) => entry.number === partitionNumber);
      if (!partedRecord) {
        throw new ValidationError(`Unable to match partition ${node.path} to parted output.`);
      }

      const blkid = await this.runner.run("blkid", ["-o", "export", node.path], {
        dryRun,
        parse: parseBlkidExport,
        allowedExitCodes: [0, 2]
      });

      const filesystem = toFilesystemInfo(node, blkid.parsed ?? {});
      const mountpoints = mergeMountpoints((node.mountpoints ?? []).filter((value): value is string => Boolean(value)), mountMap.get(node.path) ?? []);
      const isEfi = isEfiPartition(node, partedRecord);
      const selectionReason = inferSteamOsDataReason(node, filesystem, mountpoints, partedRecord);

      partitions.push({
        path: node.path,
        name: node.name,
        number: partitionNumber,
        startBytes: partedRecord.startBytes,
        endBytes: partedRecord.endBytes,
        sizeBytes: partedRecord.sizeBytes,
        partType: node.parttype ?? null,
        partLabel: node.partlabel ?? null,
        gptTypeGuid: node.parttype ?? null,
        filesystem,
        mountpoints,
        isEfiSystemPartition: isEfi,
        isSteamOsDataPartition: selectionReason !== null,
        selectionReason
      });
    }

    return partitions;
  }
}

function toFilesystemInfo(node: {
  fstype?: string | null;
  label?: string | null;
  uuid?: string | null;
  mountpoints?: Array<string | null> | null;
  fsavail?: string | null;
  fsused?: string | null;
}, blkid: Record<string, string>): FilesystemInfo | null {
  const type = blkid.TYPE ?? node.fstype ?? null;
  if (!type) {
    return null;
  }

  return {
    type,
    uuid: blkid.UUID ?? node.uuid ?? null,
    label: blkid.LABEL ?? node.label ?? null,
    mountpoint: (node.mountpoints ?? []).find((value): value is string => Boolean(value)) ?? null,
    sizeBytes: null,
    usedBytes: parseOptionalNumber(node.fsused),
    availableBytes: parseOptionalNumber(node.fsavail),
    resizeSupport: type === "ext4" ? "ext4" : type === "btrfs" ? "btrfs" : "unsupported"
  };
}

function isEfiPartition(
  node: { parttype?: string | null; partlabel?: string | null; fstype?: string | null },
  partedRecord: PartedPrintRecord["partitions"][number]
): boolean {
  return (
    /c12a7328-f81f-11d2-ba4b-00a0c93ec93b/i.test(node.parttype ?? "") ||
    /efi/i.test(node.partlabel ?? "") ||
    partedRecord.flags.includes("boot") ||
    partedRecord.flags.includes("esp") ||
    node.fstype === "vfat"
  );
}

function inferSteamOsDataReason(
  node: { path: string; fstype?: string | null; label?: string | null },
  filesystem: FilesystemInfo | null,
  mountpoints: string[],
  partedRecord: PartedPrintRecord["partitions"][number]
): string | null {
  if (!filesystem) {
    return null;
  }

  if (mountpoints.includes("/home") || mountpoints.includes("/var")) {
    return `Partition ${node.path} is mounted at a SteamOS data location (${mountpoints.join(", ")}).`;
  }

  if (mountpoints.includes("/") && (filesystem.type === "btrfs" || filesystem.type === "ext4")) {
    return `Partition ${node.path} is mounted as root and uses a supported filesystem (${filesystem.type}).`;
  }

  if ((node.label ?? "").toLowerCase().includes("home")) {
    return `Partition ${node.path} has a filesystem label that suggests user data.`;
  }

  if (partedRecord.sizeBytes > 50 * 1024 * 1024 * 1024 && (filesystem.type === "btrfs" || filesystem.type === "ext4")) {
    return `Partition ${node.path} is the largest supported Linux filesystem on the disk.`;
  }

  return null;
}

function extractPartitionNumber(name: string): number {
  const match = name.match(/(\d+)$/);
  if (!match) {
    throw new ValidationError(`Unable to determine partition number for ${name}.`);
  }

  return Number(match[1]);
}

function parseOptionalNumber(value: string | null | undefined): number | null {
  if (!value) {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function mergeMountpoints(left: string[], right: string[]): string[] {
  return [...new Set([...left, ...right])];
}
