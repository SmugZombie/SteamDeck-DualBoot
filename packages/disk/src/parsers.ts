import { ValidationError, type BootEntry } from "@steamdeck-dualboot/shared";

export interface LsblkNode {
  name: string;
  path: string;
  type: string;
  size: string;
  tran?: string | null;
  model?: string | null;
  serial?: string | null;
  pttype?: string | null;
  partlabel?: string | null;
  partuuid?: string | null;
  parttype?: string | null;
  mountpoints?: Array<string | null> | null;
  fstype?: string | null;
  label?: string | null;
  uuid?: string | null;
  fsavail?: string | null;
  fsused?: string | null;
  fsusePercent?: string | null;
  children?: LsblkNode[];
}

export interface LsblkOutput {
  blockdevices: LsblkNode[];
}

export interface PartedPartitionRecord {
  number: number;
  startBytes: number;
  endBytes: number;
  sizeBytes: number;
  filesystem: string | null;
  name: string | null;
  flags: string[];
}

export interface PartedPrintRecord {
  diskPath: string;
  diskSizeBytes: number;
  partitionTable: string;
  partitions: PartedPartitionRecord[];
  freeSegments: Array<{ startBytes: number; endBytes: number; sizeBytes: number }>;
}

export interface FindmntOutput {
  filesystems: Array<{
    source: string;
    target: string;
    fstype?: string;
  }>;
}

export function parseLsblkJson(stdout: string): LsblkOutput {
  const parsed = JSON.parse(stdout) as unknown;
  if (!parsed || typeof parsed !== "object" || !("blockdevices" in parsed)) {
    throw new ValidationError("lsblk did not return the expected JSON structure.");
  }

  return parsed as LsblkOutput;
}

export function parseFindmntJson(stdout: string): FindmntOutput {
  const parsed = JSON.parse(stdout) as unknown;
  if (!parsed || typeof parsed !== "object" || !("filesystems" in parsed)) {
    throw new ValidationError("findmnt did not return the expected JSON structure.");
  }

  return parsed as FindmntOutput;
}

export function parseBlkidExport(stdout: string): Record<string, string> {
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .reduce<Record<string, string>>((accumulator, line) => {
      const [key, ...rest] = line.split("=");
      if (!key || rest.length === 0) {
        return accumulator;
      }

      accumulator[key] = rest.join("=");
      return accumulator;
    }, {});
}

export function parsePartedMachine(stdout: string): PartedPrintRecord {
  const lines = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2 || lines[0] !== "BYT;") {
    throw new ValidationError("parted output is missing the BYT header.");
  }

  const diskTokens = lines[1].replace(/;$/, "").split(":");
  const diskPath = diskTokens[0];
  const diskSizeBytes = parsePartedSize(diskTokens[1]);
  const partitionTable = diskTokens[5] ?? "";

  const partitions: PartedPartitionRecord[] = [];
  const freeSegments: Array<{ startBytes: number; endBytes: number; sizeBytes: number }> = [];

  for (const rawLine of lines.slice(2)) {
    const tokens = rawLine.replace(/;$/, "").split(":");
    const label = tokens[4] ?? "";
    const startBytes = parsePartedSize(tokens[1]);
    const endBytes = parsePartedSize(tokens[2]);
    const sizeBytes = parsePartedSize(tokens[3]);

    if (label === "free") {
      freeSegments.push({ startBytes, endBytes, sizeBytes });
      continue;
    }

    partitions.push({
      number: Number(tokens[0]),
      startBytes,
      endBytes,
      sizeBytes,
      filesystem: tokens[4] || null,
      name: tokens[5] || null,
      flags: (tokens[6] || "").split(",").filter(Boolean)
    });
  }

  return {
    diskPath,
    diskSizeBytes,
    partitionTable,
    partitions,
    freeSegments
  };
}

function parsePartedSize(value: string | undefined): number {
  if (!value) {
    throw new ValidationError("parted returned an empty size token.");
  }

  const normalized = value.trim().replace(/B$/, "");
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) {
    throw new ValidationError(`Unable to parse size token from parted: ${value}`);
  }

  return parsed;
}

export function parseSgdiskValidate(stdout: string, stderr: string): { valid: boolean; warnings: string[] } {
  const combined = `${stdout}\n${stderr}`;
  const warnings = combined
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("Warning") || line.startsWith("Problem"));

  return {
    valid: !/problem|corrupt|overlap/i.test(combined),
    warnings
  };
}

export function parseEfibootmgr(stdout: string): BootEntry[] {
  const lines = stdout.split("\n").map((line) => line.trim()).filter(Boolean);
  return lines
    .filter((line) => /^Boot[0-9A-Fa-f]{4}/.test(line))
    .map((line) => {
      const match = line.match(/^Boot([0-9A-Fa-f]{4})(\*)?\s+(.+)$/);
      if (!match) {
        throw new ValidationError(`Unrecognized efibootmgr entry: ${line}`);
      }

      const payload = match[3];
      const hdMatch = payload.match(/HD\((\d+),GPT,[^)]*\).*File\(([^)]+)\)/i);
      const label = payload.split("\t")[0]?.trim() ?? payload;

      return {
        bootNum: match[1],
        label,
        disk: null,
        partitionNumber: hdMatch ? Number(hdMatch[1]) : null,
        filePath: hdMatch ? hdMatch[2].replaceAll("\\\\", "\\") : null,
        isActive: Boolean(match[2]),
        raw: line
      };
    });
}
