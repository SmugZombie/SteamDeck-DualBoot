import { describe, expect, it } from "vitest";
import { parseBlkidExport, parseEfibootmgr, parseFindmntJson, parseLsblkJson, parsePartedMachine } from "@steamdeck-dualboot/disk";

describe("command output parsers", () => {
  it("parses realistic lsblk JSON", () => {
    const stdout = JSON.stringify({
      blockdevices: [
        {
          name: "nvme0n1",
          path: "/dev/nvme0n1",
          type: "disk",
          size: "512110190592",
          pttype: "gpt",
          children: [
            {
              name: "nvme0n1p1",
              path: "/dev/nvme0n1p1",
              type: "part",
              size: "67108864",
              parttype: "c12a7328-f81f-11d2-ba4b-00a0c93ec93b",
              partlabel: "EFI",
              mountpoints: ["/efi"],
              fstype: "vfat",
              label: "EFI",
              uuid: "ABCD-EF12",
              fsavail: "10485760",
              fsused: "56623104"
            }
          ]
        }
      ]
    });
    const parsed = parseLsblkJson(stdout);
    expect(parsed.blockdevices[0]?.children?.[0]?.fstype).toBe("vfat");
  });

  it("parses realistic parted machine output", () => {
    const stdout = [
      "BYT;",
      "/dev/nvme0n1:512110190592B:nvme:512:512:gpt:Test Disk:;",
      "1:1048576B:67108863B:66060288B:fat32:EFI:boot, esp;",
      "2:67108864B:512110190558B:512043081695B:free;"
    ].join("\n");
    const parsed = parsePartedMachine(stdout);
    expect(parsed.partitionTable).toBe("gpt");
    expect(parsed.partitions[0]?.number).toBe(1);
    expect(parsed.freeSegments[0]?.sizeBytes).toBe(512043081695);
  });

  it("parses realistic blkid export output", () => {
    const stdout = [
      "DEVNAME=/dev/nvme0n1p8",
      "UUID=abcd-1234",
      "TYPE=btrfs",
      "LABEL=rootfs"
    ].join("\n");
    const parsed = parseBlkidExport(stdout);
    expect(parsed.TYPE).toBe("btrfs");
    expect(parsed.UUID).toBe("abcd-1234");
  });

  it("parses realistic findmnt JSON", () => {
    const stdout = JSON.stringify({
      filesystems: [
        {
          source: "/dev/nvme0n1p8",
          target: "/",
          fstype: "btrfs"
        }
      ]
    });
    const parsed = parseFindmntJson(stdout);
    expect(parsed.filesystems[0]?.target).toBe("/");
  });

  it("parses realistic efibootmgr output", () => {
    const stdout = [
      "BootCurrent: 0001",
      "Timeout: 1 seconds",
      "Boot0001* SteamOS\tHD(1,GPT,11111111-2222-3333-4444-555555555555,0x800,0x100000)/File(\\EFI\\steamos\\steamcl.efi)",
      "Boot0005* SteamDeck DualBoot Clover\tHD(1,GPT,11111111-2222-3333-4444-555555555555,0x800,0x100000)/File(\\EFI\\CLOVER\\CLOVERX64.efi)"
    ].join("\n");
    const parsed = parseEfibootmgr(stdout);
    expect(parsed[1]?.label).toContain("SteamDeck DualBoot Clover");
    expect(parsed[1]?.partitionNumber).toBe(1);
  });
});
