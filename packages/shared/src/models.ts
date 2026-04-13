import { z } from "zod";

export const SizeRequestSchema = z.object({
  freeGiB: z.number().positive().optional(),
  percent: z.number().positive().max(90).optional()
}).superRefine((value, ctx) => {
  if ((value.freeGiB === undefined) === (value.percent === undefined)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Provide exactly one of freeGiB or percent."
    });
  }
});

export const FilesystemInfoSchema = z.object({
  type: z.string(),
  uuid: z.string().nullable(),
  label: z.string().nullable(),
  mountpoint: z.string().nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  usedBytes: z.number().int().nonnegative().nullable(),
  availableBytes: z.number().int().nonnegative().nullable(),
  resizeSupport: z.enum(["ext4", "btrfs", "unsupported"])
});

export const PartitionSchema = z.object({
  path: z.string(),
  name: z.string(),
  number: z.number().int().positive(),
  startBytes: z.number().int().nonnegative(),
  endBytes: z.number().int().positive(),
  sizeBytes: z.number().int().positive(),
  partType: z.string().nullable(),
  partLabel: z.string().nullable(),
  gptTypeGuid: z.string().nullable(),
  filesystem: FilesystemInfoSchema.nullable(),
  mountpoints: z.array(z.string()),
  isEfiSystemPartition: z.boolean(),
  isSteamOsDataPartition: z.boolean(),
  selectionReason: z.string().nullable()
});

export const DiskDeviceSchema = z.object({
  path: z.string(),
  name: z.string(),
  sizeBytes: z.number().int().positive(),
  transport: z.string().nullable(),
  model: z.string().nullable(),
  serial: z.string().nullable(),
  ptType: z.string().nullable(),
  gptValid: z.boolean(),
  warnings: z.array(z.string()),
  partitions: z.array(PartitionSchema)
});

export const EfiPartitionSchema = z.object({
  partitionPath: z.string(),
  mountpoint: z.string().nullable(),
  filesystem: z.string(),
  partLabel: z.string().nullable(),
  partUuid: z.string().nullable(),
  sizeBytes: z.number().int().positive()
});

export const BootEntrySchema = z.object({
  bootNum: z.string(),
  label: z.string(),
  disk: z.string().nullable(),
  partitionNumber: z.number().int().positive().nullable(),
  filePath: z.string().nullable(),
  isActive: z.boolean(),
  raw: z.string()
});

export const ExecutionStepSchema = z.object({
  id: z.string(),
  summary: z.string(),
  command: z.string(),
  args: z.array(z.string()),
  humanDescription: z.string(),
  verification: z.string(),
  destructive: z.boolean()
});

export const ResizePlanSchema = z.object({
  version: z.literal(1),
  createdAt: z.string(),
  plannerVersion: z.string(),
  targetDisk: z.string(),
  targetPartition: z.string(),
  filesystemType: z.string(),
  efiPartition: EfiPartitionSchema,
  requestedFreeSpaceBytes: z.number().int().positive(),
  resultingPartitionSizeBytes: z.number().int().positive(),
  resultingUnallocatedBytes: z.number().int().nonnegative(),
  expectedUsedBytesAtPlanTime: z.number().int().nonnegative().nullable(),
  minimumSteamOsFreeBytesAfterResize: z.number().int().nonnegative(),
  warnings: z.array(z.string()),
  preconditions: z.array(z.string()),
  plannedOperations: z.array(z.string()),
  executionSteps: z.array(ExecutionStepSchema),
  rationale: z.array(z.string())
});

export const ResizeRequestSchema = SizeRequestSchema.extend({
  dryRun: z.boolean().default(false)
});

export const ExecutionResultSchema = z.object({
  planPath: z.string().nullable(),
  executedAt: z.string(),
  dryRun: z.boolean(),
  completedSteps: z.array(z.string()),
  skippedSteps: z.array(z.string()),
  warnings: z.array(z.string()),
  recoveryFile: z.string().nullable()
});

export const HealthCheckResultSchema = z.object({
  ok: z.boolean(),
  category: z.enum(["disk", "efi", "bootmanager", "power", "platform"]),
  summary: z.string(),
  details: z.array(z.string()),
  remediation: z.array(z.string())
});

export const SteamDeckDetectionSchema = z.object({
  confidence: z.enum(["high", "medium", "low", "none"]),
  supportedForDestructiveOps: z.boolean(),
  reasons: z.array(z.string()),
  dmi: z.object({
    sysVendor: z.string().nullable(),
    productName: z.string().nullable(),
    boardName: z.string().nullable(),
    biosVersion: z.string().nullable()
  })
});

export const InspectReportSchema = z.object({
  generatedAt: z.string(),
  steamDeck: SteamDeckDetectionSchema,
  disks: z.array(DiskDeviceSchema),
  efiPartition: EfiPartitionSchema.nullable(),
  steamOsDataPartition: PartitionSchema.nullable(),
  warnings: z.array(z.string())
});

export type DiskDevice = z.infer<typeof DiskDeviceSchema>;
export type Partition = z.infer<typeof PartitionSchema>;
export type FilesystemInfo = z.infer<typeof FilesystemInfoSchema>;
export type EfiPartition = z.infer<typeof EfiPartitionSchema>;
export type BootEntry = z.infer<typeof BootEntrySchema>;
export type ResizeRequest = z.infer<typeof ResizeRequestSchema>;
export type ResizePlan = z.infer<typeof ResizePlanSchema>;
export type ExecutionStep = z.infer<typeof ExecutionStepSchema>;
export type ExecutionResult = z.infer<typeof ExecutionResultSchema>;
export type HealthCheckResult = z.infer<typeof HealthCheckResultSchema>;
export type SteamDeckDetection = z.infer<typeof SteamDeckDetectionSchema>;
export type InspectReport = z.infer<typeof InspectReportSchema>;

export const ParsedCommandSchema = z.object({
  command: z.string(),
  args: z.array(z.string()),
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.number().int(),
  parsed: z.unknown().optional(),
  dryRun: z.boolean()
});

export type ParsedCommandResult<TParsed = unknown> = Omit<z.infer<typeof ParsedCommandSchema>, "parsed"> & {
  parsed?: TParsed;
};
