import { describe, expect, it } from "vitest";
import { CloverProvider, RefindProvider } from "@steamdeck-dualboot/bootmanagers";

describe("BootManagerProvider implementations", () => {
  it("exposes provider identifiers", () => {
    expect(new CloverProvider().id).toBe("clover");
    expect(new RefindProvider().id).toBe("refind");
  });

  it("keeps refind fail-closed until assets exist", async () => {
    const result = await new RefindProvider().getStatus({} as never);
    expect(result.ok).toBe(false);
    expect(result.summary).toMatch(/scaffolded/i);
  });
});
