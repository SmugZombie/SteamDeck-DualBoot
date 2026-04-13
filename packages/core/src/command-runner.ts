import { spawn } from "node:child_process";
import { z } from "zod";
import { CommandError, type ParsedCommandResult, ParsedCommandSchema } from "@steamdeck-dualboot/shared";

export interface CommandRunOptions<TParsed> {
  parse?: (stdout: string, stderr: string) => TParsed;
  dryRun?: boolean;
  allowedExitCodes?: number[];
  cwd?: string;
}

export interface CommandRunner {
  run<TParsed = undefined>(
    command: string,
    args: string[],
    options?: CommandRunOptions<TParsed>
  ): Promise<ParsedCommandResult<TParsed>>;
}

export class SystemCommandRunner implements CommandRunner {
  public async run<TParsed = undefined>(
    command: string,
    args: string[],
    options?: CommandRunOptions<TParsed>
  ): Promise<ParsedCommandResult<TParsed>> {
    const dryRun = options?.dryRun ?? false;

    if (dryRun) {
      return ParsedCommandSchema.parse({
        command,
        args,
        stdout: "",
        stderr: "",
        exitCode: 0,
        parsed: options?.parse ? options.parse("", "") : undefined,
        dryRun: true
      }) as ParsedCommandResult<TParsed>;
    }

    return await new Promise<ParsedCommandResult<TParsed>>((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: options?.cwd,
        stdio: ["ignore", "pipe", "pipe"]
      });

      let stdout = "";
      let stderr = "";

      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString();
      });

      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });

      child.on("error", (error) => {
        reject(new CommandError(`Failed to run ${command}: ${error.message}`));
      });

      child.on("close", (exitCode) => {
        const code = exitCode ?? -1;
        const allowedExitCodes = options?.allowedExitCodes ?? [0];

        if (!allowedExitCodes.includes(code)) {
          reject(
            new CommandError(`Command failed: ${command} ${args.join(" ")}`, [
              `Exit code: ${code}`,
              stderr.trim() || "No stderr output captured."
            ])
          );
          return;
        }

        let parsed: TParsed | undefined;
        try {
          parsed = options?.parse ? options.parse(stdout, stderr) : undefined;
        } catch (error) {
          reject(
            new CommandError(`Unable to parse output from ${command}.`, [
              error instanceof Error ? error.message : String(error),
              stdout.trim() || "No stdout output captured."
            ])
          );
          return;
        }

        resolve(
          ParsedCommandSchema.parse({
            command,
            args,
            stdout,
            stderr,
            exitCode: code,
            parsed,
            dryRun: false
          }) as ParsedCommandResult<TParsed>
        );
      });
    });
  }
}

export const commandCaptureSchema = z.object({
  command: z.string(),
  args: z.array(z.string()),
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.number().int(),
  parsed: z.unknown().optional(),
  dryRun: z.boolean()
});
