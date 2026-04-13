import { promises as fs } from "node:fs";
import { SteamDeckDetectionSchema, type SteamDeckDetection } from "@steamdeck-dualboot/shared";

export interface DmiReader {
  read(path: string): Promise<string | null>;
}

export class SysfsDmiReader implements DmiReader {
  public async read(path: string): Promise<string | null> {
    try {
      return (await fs.readFile(path, "utf8")).trim();
    } catch {
      return null;
    }
  }
}

export class SteamDeckDetector {
  public constructor(private readonly reader: DmiReader = new SysfsDmiReader()) {}

  public async detect(): Promise<SteamDeckDetection> {
    const [sysVendor, productName, boardName, biosVersion] = await Promise.all([
      this.reader.read("/sys/class/dmi/id/sys_vendor"),
      this.reader.read("/sys/class/dmi/id/product_name"),
      this.reader.read("/sys/class/dmi/id/board_name"),
      this.reader.read("/sys/class/dmi/id/bios_version")
    ]);

    const reasons: string[] = [];
    let score = 0;

    const checks: Array<[string | null, RegExp, string]> = [
      [sysVendor, /valve/i, "DMI sys_vendor contains Valve."],
      [productName, /jupiter|galileo|steam deck/i, "DMI product_name matches known Steam Deck identifiers."],
      [boardName, /jupiter|galileo/i, "DMI board_name matches known Steam Deck boards."],
      [biosVersion, /f7a|f7g|steam/i, "BIOS version contains known Steam Deck markers."]
    ];

    for (const [value, regex, message] of checks) {
      if (value && regex.test(value)) {
        score += 1;
        reasons.push(message);
      }
    }

    let confidence: SteamDeckDetection["confidence"] = "none";
    if (score >= 3) {
      confidence = "high";
    } else if (score === 2) {
      confidence = "medium";
    } else if (score === 1) {
      confidence = "low";
    }

    if (score === 0) {
      reasons.push("No trusted Steam Deck hardware markers were detected.");
    }

    return SteamDeckDetectionSchema.parse({
      confidence,
      supportedForDestructiveOps: confidence === "high" || confidence === "medium",
      reasons,
      dmi: {
        sysVendor,
        productName,
        boardName,
        biosVersion
      }
    });
  }
}
