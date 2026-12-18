// Name patterns of "Create several": the slot `{n}` takes the profile number.

const SLOT = "{n}";

export function hasNumberSlot(pattern: string): boolean {
  return pattern.includes(SLOT);
}

// `{n}` is zero-padded to the digit count of the last number of the batch.
export function patternName(pattern: string, n: number, lastNumber: number): string {
  const width = String(lastNumber).length;
  return pattern.split(SLOT).join(String(n).padStart(width, "0"));
}

// The first number after the highest one that an existing name holds in the slot.
// "Profile 07" and "Profile 7" both match 7.
export function nextFreeNumber(pattern: string, existingNames: readonly string[]): number {
  if (!hasNumberSlot(pattern)) return 1;
  const regex = slotRegex(pattern);
  let highest = 0;
  for (const name of existingNames) {
    const match = regex.exec(name);
    if (!match) continue;
    const numbers = match.slice(1).map(Number);
    if (numbers.some((value) => value !== numbers[0])) continue;
    highest = Math.max(highest, numbers[0]!);
  }
  return highest + 1;
}

function slotRegex(pattern: string): RegExp {
  const parts = pattern.split(SLOT).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${parts.join("(\\d+)")}$`);
}
