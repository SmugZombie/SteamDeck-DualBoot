import { promises as fs } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { ValidationError, toPrettyJson } from "@steamdeck-dualboot/shared";

export async function writeJsonFile(path: string, value: unknown): Promise<void> {
  await fs.mkdir(dirname(path), { recursive: true });
  await fs.writeFile(path, `${toPrettyJson(value)}\n`, "utf8");
}

export async function readJsonFile<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const raw = await fs.readFile(path, "utf8");
  const parsed = JSON.parse(raw) as unknown;
  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new ValidationError(`The file ${path} is not a valid plan file.`, result.error.issues.map((issue) => issue.message));
  }

  return result.data;
}
