import { describe, expect, it } from "vitest";
import { SteamDeckDetector, type DmiReader } from "@steamdeck-dualboot/platform-steamdeck";

class FakeDmiReader implements DmiReader {
  public constructor(private readonly values: Record<string, string | null>) {}

  public async read(path: string): Promise<string | null> {
    return this.values[path] ?? null;
  }
}

describe("SteamDeckDetector", () => {
  it("reports high confidence for known Valve DMI markers", async () => {
    const detector = new SteamDeckDetector(new FakeDmiReader({
      "/sys/class/dmi/id/sys_vendor": "Valve",
      "/sys/class/dmi/id/product_name": "Jupiter",
      "/sys/class/dmi/id/board_name": "Jupiter",
      "/sys/class/dmi/id/bios_version": "F7A0123"
    }));

    const result = await detector.detect();
    expect(result.confidence).toBe("high");
    expect(result.supportedForDestructiveOps).toBe(true);
  });

  it("fails closed when no markers are present", async () => {
    const detector = new SteamDeckDetector(new FakeDmiReader({}));
    const result = await detector.detect();
    expect(result.confidence).toBe("none");
    expect(result.supportedForDestructiveOps).toBe(false);
  });
});
