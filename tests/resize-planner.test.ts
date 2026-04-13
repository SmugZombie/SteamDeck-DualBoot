import { describe, expect, it } from "vitest";
import { ResizePlanner } from "@steamdeck-dualboot/disk";
import { type InspectReport } from "@steamdeck-dualboot/shared";

const GIB = 1024 * 1024 * 1024;

function buildReport(): InspectReport {
  return {
    generatedAt: new Date().toISOString(),
    steamDeck: {
      confidence: "high",
      supportedForDestructiveOps: true,
      reasons: ["test fixture"],
      dmi: {
        sysVendor: "Valve",
        productName: "Jupiter",
        boardName: "Jupiter",
        biosVersion: "F7A"
      }
    },
    disks: [
      {
        path: "/dev/nvme0n1",
        name: "nvme0n1",
        sizeBytes: 512 * GIB,
        transport: "nvme",
        model: "Test",
        serial: "123",
        ptType: "gpt",
        gptValid: true,
        warnings: [],
        partitions: []
      }
    ],
    efiPartition: {
      partitionPath: "/dev/nvme0n1p1",
      mountpoint: "/efi",
      filesystem: "vfat",
      partLabel: "EFI",
      partUuid: "UUID-EFI",
      sizeBytes: 512 * 1024 * 1024
    },
    steamOsDataPartition: {
      path: "/dev/nvme0n1p8",
      name: "nvme0n1p8",
      number: 8,
      startBytes: 10 * GIB,
      endBytes: 210 * GIB,
      sizeBytes: 200 * GIB,
      partType: "linux",
      partLabel: "rootfs",
      gptTypeGuid: "guid",
      filesystem: {
        type: "btrfs",
        uuid: "UUID-DATA",
        label: "rootfs",
        mountpoint: "/",
        sizeBytes: 200 * GIB,
        usedBytes: 80 * GIB,
        availableBytes: 120 * GIB,
        resizeSupport: "btrfs"
      },
      mountpoints: ["/"],
      isEfiSystemPartition: false,
      isSteamOsDataPartition: true,
      selectionReason: "fixture"
    },
    warnings: []
  };
}

describe("ResizePlanner", () => {
  it("creates a valid plan for a safe GiB request", () => {
    const planner = new ResizePlanner();
    const plan = planner.createPlan(buildReport(), { freeGiB: 40 });
    expect(plan.requestedFreeSpaceBytes).toBe(40 * GIB);
    expect(plan.executionSteps.some((step) => step.id === "resize-partition")).toBe(true);
  });

  it("rejects plans that leave too little space", () => {
    const planner = new ResizePlanner();
    expect(() => planner.createPlan(buildReport(), { freeGiB: 150 })).toThrowError(/too little space|too little safety/i);
  });
});
