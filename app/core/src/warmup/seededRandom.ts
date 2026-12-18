// The random generator of the browsing loop (spec 2.6, D6). One seed per plan,
// profile and day gives one fixed sequence, so a replay test sees the same
// tool calls and another day sees others. FNV-1a hashes the seed text and
// mulberry32 draws the numbers: neither is for secrets.

export interface SeededRandom {
  // A number in [0, 1).
  next(): number;
  // A whole number from min to max, both included.
  int(min: number, max: number): number;
  float(min: number, max: number): number;
  chance(p: number): boolean;
  pick<T>(items: readonly T[]): T;
  weightedPick<T>(items: readonly T[], weight: (item: T) => number): T;
  // Log-normal around median, clamped to [min, max]. 6 sigma spans ln(max / min).
  logNormal(median: number, min: number, max: number): number;
  // The failures before the first success of chance p, at most max.
  geometric(p: number, max: number): number;
}

function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function warmupSeed(planId: string, profileId: string, day: number): string {
  return `${planId}:${profileId}:${day}`;
}

export function createSeededRandom(seed: string): SeededRandom {
  const next = mulberry32(fnv1a(seed));

  const random: SeededRandom = {
    next,
    int(min, max) {
      if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) throw new RangeError(`int needs whole numbers min <= max, got ${min} and ${max}`);
      return min + Math.floor(next() * (max - min + 1));
    },
    float(min, max) {
      if (max < min) throw new RangeError(`float needs min <= max, got ${min} and ${max}`);
      return min + next() * (max - min);
    },
    chance: (p) => next() < p,
    pick(items) {
      if (items.length === 0) throw new RangeError("pick needs at least one item");
      return items[Math.floor(next() * items.length)] as (typeof items)[number];
    },
    weightedPick(items, weight) {
      const weights = items.map((item) => Math.max(0, weight(item)));
      const total = weights.reduce((sum, value) => sum + value, 0);
      if (total <= 0) throw new RangeError("weightedPick needs at least one item with a positive weight");
      let point = next() * total;
      let chosen = 0;
      for (let index = 0; index < items.length; index += 1) {
        if ((weights[index] as number) <= 0) continue;
        chosen = index;
        point -= weights[index] as number;
        if (point < 0) break;
      }
      return items[chosen] as (typeof items)[number];
    },
    logNormal(median, min, max) {
      if (!(min > 0 && min <= median && median <= max)) throw new RangeError(`logNormal needs 0 < min <= median <= max, got ${min}, ${median}, ${max}`);
      const sigma = Math.log(max / min) / 6;
      const normal = Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
      return Math.min(max, Math.max(min, Math.exp(Math.log(median) + sigma * normal)));
    },
    geometric(p, max) {
      if (!(p > 0 && p <= 1)) throw new RangeError(`geometric needs 0 < p <= 1, got ${p}`);
      let failures = 0;
      while (failures < max && !random.chance(p)) failures += 1;
      return failures;
    },
  };
  return random;
}
