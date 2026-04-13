import { describe, expect, it } from "vitest";
import { SystemCommandRunner } from "@steamdeck-dualboot/core";

describe("SystemCommandRunner", () => {
  it("captures stdout and parsed output", async () => {
    const runner = new SystemCommandRunner();
    const result = await runner.run("node", ["-e", "process.stdout.write('42')"], {
      parse: (stdout) => Number(stdout)
    });

    expect(result.stdout).toBe("42");
    expect(result.parsed).toBe(42);
    expect(result.exitCode).toBe(0);
  });

  it("supports dry-run parsing", async () => {
    const runner = new SystemCommandRunner();
    const result = await runner.run("echo", ["hello"], {
      dryRun: true,
      parse: () => "parsed"
    });
    expect(result.dryRun).toBe(true);
    expect(result.parsed).toBe("parsed");
  });
});
