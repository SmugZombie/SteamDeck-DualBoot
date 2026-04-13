import { SafetyError, type ExecutionStep, type Partition } from "@steamdeck-dualboot/shared";

export interface FilesystemStrategy {
  readonly type: "ext4" | "btrfs";
  buildExecutionSteps(partition: Partition, targetSizeBytes: number): ExecutionStep[];
  validatePartition(partition: Partition): void;
}

export class Ext4FilesystemStrategy implements FilesystemStrategy {
  public readonly type = "ext4" as const;

  public validatePartition(partition: Partition): void {
    if (partition.mountpoints.some((mountpoint) => mountpoint === "/")) {
      throw new SafetyError("The detected ext4 partition is mounted as root. Offline ext4 shrinking is required, so the tool refuses to continue.");
    }
  }

  public buildExecutionSteps(partition: Partition, targetSizeBytes: number): ExecutionStep[] {
    const targetKiB = Math.floor(targetSizeBytes / 1024);
    return [
      {
        id: "fsck-ext4",
        summary: "Run a full ext4 filesystem check",
        command: "e2fsck",
        args: ["-f", "-y", partition.path],
        humanDescription: `Verify ${partition.path} is healthy before shrinking ext4.`,
        verification: "Command exits successfully.",
        destructive: true
      },
      {
        id: "resize2fs",
        summary: "Shrink the ext4 filesystem",
        command: "resize2fs",
        args: [partition.path, `${targetKiB}K`],
        humanDescription: `Resize the ext4 filesystem on ${partition.path} to ${targetKiB} KiB.`,
        verification: "Command exits successfully and blkid still reports TYPE=ext4.",
        destructive: true
      }
    ];
  }
}

export class BtrfsFilesystemStrategy implements FilesystemStrategy {
  public readonly type = "btrfs" as const;

  public validatePartition(partition: Partition): void {
    if (!partition.filesystem?.mountpoint) {
      throw new SafetyError("The detected btrfs partition is not mounted. The tool needs a valid mountpoint to perform a safe btrfs resize.");
    }
  }

  public buildExecutionSteps(partition: Partition, targetSizeBytes: number): ExecutionStep[] {
    const targetGiB = (targetSizeBytes / 1024 / 1024 / 1024).toFixed(2);
    return [
      {
        id: "resize-btrfs",
        summary: "Shrink the btrfs filesystem",
        command: "btrfs",
        args: ["filesystem", "resize", `${targetGiB}g`, partition.filesystem?.mountpoint ?? ""],
        humanDescription: `Resize the btrfs filesystem mounted at ${partition.filesystem?.mountpoint} to ${targetGiB} GiB.`,
        verification: "Command exits successfully and findmnt still reports the same mount.",
        destructive: true
      }
    ];
  }
}

export function getFilesystemStrategy(type: string): FilesystemStrategy {
  switch (type) {
    case "ext4":
      return new Ext4FilesystemStrategy();
    case "btrfs":
      return new BtrfsFilesystemStrategy();
    default:
      throw new SafetyError(`Unsupported filesystem: ${type}`, [
        "Only ext4 and btrfs are supported right now."
      ]);
  }
}
