export function bytesToGiB(bytes: number): number {
  return bytes / 1024 / 1024 / 1024;
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null) {
    return "unknown";
  }

  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }

  return `${value.toFixed(value >= 10 || index === 0 ? 0 : 1)} ${units[index]}`;
}

export function formatPercent(value: number): string {
  return `${value.toFixed(1)}%`;
}
