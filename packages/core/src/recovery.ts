import { promises as fs } from "node:fs";
import { dirname } from "node:path";
import { type ResizePlan } from "@steamdeck-dualboot/shared";

export async function writeRecoveryNotes(path: string, title: string, lines: string[]): Promise<void> {
  await fs.mkdir(dirname(path), { recursive: true });
  const body = [title, "", ...lines].join("\n");
  await fs.writeFile(path, `${body}\n`, "utf8");
}

export function buildPlanRecoveryLines(plan: ResizePlan): string[] {
  return [
    "This file was generated before any partition changes were applied.",
    `Target disk: ${plan.targetDisk}`,
    `Target partition: ${plan.targetPartition}`,
    `Requested free space: ${plan.requestedFreeSpaceBytes} bytes`,
    `Resulting partition size: ${plan.resultingPartitionSizeBytes} bytes`,
    "",
    "Recovery outline:",
    "1. Do not reboot during partition changes unless the tool tells you to stop.",
    "2. If apply fails, review the structured log and the saved plan file.",
    "3. Verify GPT and filesystem state with lsblk, parted -s -m <disk> unit B print free, and sgdisk -v <disk>.",
    "4. Re-run doctor before attempting repair."
  ];
}
