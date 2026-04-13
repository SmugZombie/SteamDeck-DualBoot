import { getFilesystemStrategy } from "@steamdeck-dualboot/core";
import { ResizePlanSchema, SafetyError, SizeRequestSchema, ValidationError, type InspectReport, type ResizePlan } from "@steamdeck-dualboot/shared";

const GIB = 1024 * 1024 * 1024;
const MIN_STEAMOS_PARTITION_BYTES = 64 * GIB;
const MIN_STEAMOS_FREE_AFTER_RESIZE_BYTES = 20 * GIB;
const SAFETY_BUFFER_BYTES = 4 * GIB;

export class ResizePlanner {
  public createPlan(report: InspectReport, request: { freeGiB?: number; percent?: number }): ResizePlan {
    SizeRequestSchema.parse(request);

    const targetPartition = report.steamOsDataPartition;
    const efiPartition = report.efiPartition;

    if (!targetPartition) {
      throw new ValidationError("SteamOS data partition could not be identified. Planning stops here to avoid guessing.");
    }

    if (!efiPartition) {
      throw new ValidationError("EFI system partition could not be identified. Planning stops here to avoid guessing.");
    }

    if (!targetPartition.filesystem) {
      throw new ValidationError(`Filesystem on ${targetPartition.path} could not be identified.`);
    }

    if (targetPartition.filesystem.resizeSupport === "unsupported") {
      throw new ValidationError(`Unsupported filesystem on ${targetPartition.path}: ${targetPartition.filesystem.type}`);
    }

    const strategy = getFilesystemStrategy(targetPartition.filesystem.type);
    strategy.validatePartition(targetPartition);

    const currentSizeBytes = targetPartition.sizeBytes;
    const usedBytes = targetPartition.filesystem.usedBytes;
    const requestedFreeSpaceBytes = request.freeGiB !== undefined
      ? Math.floor(request.freeGiB * GIB)
      : Math.floor((currentSizeBytes * (request.percent ?? 0)) / 100);

    const resultingPartitionSizeBytes = currentSizeBytes - requestedFreeSpaceBytes;
    if (resultingPartitionSizeBytes < MIN_STEAMOS_PARTITION_BYTES) {
      throw new SafetyError("The requested shrink would leave too little space for SteamOS.", [
        `Minimum partition size: ${MIN_STEAMOS_PARTITION_BYTES} bytes`,
        `Requested result: ${resultingPartitionSizeBytes} bytes`
      ]);
    }

    const remainingUserHeadroom = resultingPartitionSizeBytes - MIN_STEAMOS_FREE_AFTER_RESIZE_BYTES;
    if (remainingUserHeadroom < SAFETY_BUFFER_BYTES) {
      throw new SafetyError("The requested shrink leaves too little safety headroom for SteamOS updates and recovery.", [
        `Minimum free-after-resize threshold: ${MIN_STEAMOS_FREE_AFTER_RESIZE_BYTES} bytes`,
        `Additional safety buffer: ${SAFETY_BUFFER_BYTES} bytes`
      ]);
    }

    if (usedBytes !== null) {
      const minimumSizeBasedOnUsage = usedBytes + MIN_STEAMOS_FREE_AFTER_RESIZE_BYTES;
      if (resultingPartitionSizeBytes < minimumSizeBasedOnUsage) {
        throw new SafetyError("The requested shrink is smaller than current used space plus the required safety headroom.", [
          `Current used bytes: ${usedBytes}`,
          `Required minimum target size: ${minimumSizeBasedOnUsage}`
        ]);
      }
    }

    const partitionEndBytes = targetPartition.startBytes + resultingPartitionSizeBytes;
    const executionSteps = [
      ...strategy.buildExecutionSteps(targetPartition, resultingPartitionSizeBytes),
      {
        id: "resize-partition",
        summary: "Shrink the GPT partition boundary",
        command: "parted",
        args: ["-s", targetPartition.path.replace(/p?\d+$/, ""), "unit", "B", "resizepart", String(targetPartition.number), `${partitionEndBytes}B`],
        humanDescription: `Move the end of ${targetPartition.path} to ${partitionEndBytes} bytes.`,
        verification: "parted print free reflects the new partition end.",
        destructive: true
      },
      {
        id: "verify-gpt",
        summary: "Validate GPT after resizing",
        command: "sgdisk",
        args: ["-v", targetPartition.path.replace(/p?\d+$/, "")],
        humanDescription: "Validate GPT after the partition boundary change.",
        verification: "sgdisk reports no GPT problems.",
        destructive: false
      }
    ];

    return ResizePlanSchema.parse({
      version: 1,
      createdAt: new Date().toISOString(),
      plannerVersion: "0.1.0",
      targetDisk: targetPartition.path.replace(/p?\d+$/, ""),
      targetPartition: targetPartition.path,
      filesystemType: targetPartition.filesystem.type,
      efiPartition,
      requestedFreeSpaceBytes,
      resultingPartitionSizeBytes,
      resultingUnallocatedBytes: requestedFreeSpaceBytes,
      expectedUsedBytesAtPlanTime: usedBytes,
      minimumSteamOsFreeBytesAfterResize: MIN_STEAMOS_FREE_AFTER_RESIZE_BYTES,
      warnings: [
        "Partition shrinking always carries risk, including data loss and boot failure.",
        "A current backup is strongly recommended before apply."
      ],
      preconditions: [
        "Steam Deck detection must remain supported.",
        "GPT validation must pass immediately before apply.",
        "Target partition identity must match the saved plan.",
        "Power should be connected and battery should be healthy."
      ],
      plannedOperations: executionSteps.map((step) => `${step.command} ${step.args.join(" ")}`),
      executionSteps,
      rationale: [
        targetPartition.selectionReason ?? `The planner selected ${targetPartition.path} as the only supported SteamOS data partition.`,
        `Requested unallocated space: ${requestedFreeSpaceBytes} bytes.`,
        `Filesystem strategy: ${targetPartition.filesystem.type}.`
      ]
    });
  }
}
