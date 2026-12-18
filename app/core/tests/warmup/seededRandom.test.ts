import { describe, expect, it } from "vitest";
import { createFakeClock, systemClock } from "../../src/warmup/clock.ts";
import { createSeededRandom, warmupSeed } from "../../src/warmup/seededRandom.ts";

function draws(seed: string): number[] {
  const random = createSeededRandom(seed);
  return [
    random.next(),
    random.int(1, 6),
    random.float(250, 900),
    Number(random.chance(0.6)),
    random.logNormal(25, 6, 120),
    random.geometric(0.45, 4),
    random.pick([10, 20, 30]),
    random.weightedPick([1, 2, 3], (item) => item),
  ];
}

describe("createSeededRandom", () => {
  it("gives the same sequence for the same seed", () => {
    const seed = warmupSeed("plan-1", "profile-1", 1);
    expect(seed).toBe("plan-1:profile-1:1");
    expect(draws(seed)).toEqual(draws(seed));
  });

  it("gives another sequence for another day or profile", () => {
    const day1 = draws(warmupSeed("plan-1", "profile-1", 1));
    expect(draws(warmupSeed("plan-1", "profile-1", 2))).not.toEqual(day1);
    expect(draws(warmupSeed("plan-1", "profile-2", 1))).not.toEqual(day1);
  });

  it("keeps every draw inside its range", () => {
    const random = createSeededRandom("ranges");
    for (let index = 0; index < 2000; index += 1) {
      const unit = random.next();
      expect(unit).toBeGreaterThanOrEqual(0);
      expect(unit).toBeLessThan(1);
      const whole = random.int(3, 5);
      expect([3, 4, 5]).toContain(whole);
      const dwell = random.logNormal(25, 6, 120);
      expect(dwell).toBeGreaterThanOrEqual(6);
      expect(dwell).toBeLessThanOrEqual(120);
      expect(random.geometric(0.45, 4)).toBeLessThanOrEqual(4);
    }
  });

  it("centres the log-normal on its median and reaches both int ends", () => {
    const random = createSeededRandom("median");
    const values = Array.from({ length: 4001 }, () => random.logNormal(25, 6, 120)).sort((a, b) => a - b);
    expect(values[2000]).toBeGreaterThan(22);
    expect(values[2000]).toBeLessThan(28);
    const ints = new Set(Array.from({ length: 200 }, () => random.int(1, 3)));
    expect([...ints].sort()).toEqual([1, 2, 3]);
  });

  it("weights a pick and skips a zero weight", () => {
    const random = createSeededRandom("weights");
    const counts = { a: 0, b: 0, c: 0 };
    for (let index = 0; index < 3000; index += 1) counts[random.weightedPick(["a", "b", "c"] as const, (item) => (item === "a" ? 3 : item === "b" ? 1 : 0))] += 1;
    expect(counts.c).toBe(0);
    expect(counts.a).toBeGreaterThan(counts.b * 2);
  });

  it("refuses an empty pick and a bad range", () => {
    const random = createSeededRandom("errors");
    expect(() => random.pick([])).toThrow(RangeError);
    expect(() => random.weightedPick([1], () => 0)).toThrow(RangeError);
    expect(() => random.int(5, 1)).toThrow(RangeError);
    expect(() => random.logNormal(25, 30, 120)).toThrow(RangeError);
  });
});

describe("createFakeClock", () => {
  it("resolves a sleep when the time is advanced past it", async () => {
    const clock = createFakeClock(new Date("2026-11-23T09:00:00Z"));
    const woke: string[] = [];
    const long = clock.sleep(2000).then(() => woke.push("long"));
    const short = clock.sleep(1000).then(() => woke.push("short"));
    expect(clock.pendingSleeps()).toBe(2);
    clock.advance(999);
    await Promise.resolve();
    expect(woke).toEqual([]);
    clock.advance(1001);
    await Promise.all([long, short]);
    expect(woke).toEqual(["short", "long"]);
    expect(clock.now().toISOString()).toBe("2026-11-23T09:00:02.000Z");
  });

  it("rejects a sleep when its signal aborts", async () => {
    const clock = createFakeClock(new Date(0));
    const controller = new AbortController();
    const sleep = clock.sleep(5000, controller.signal);
    controller.abort(new Error("stopped"));
    await expect(sleep).rejects.toThrow("stopped");
    expect(clock.pendingSleeps()).toBe(0);
  });
});

describe("systemClock", () => {
  it("sleeps and stops on abort", async () => {
    await systemClock.sleep(5);
    const controller = new AbortController();
    const sleep = systemClock.sleep(60_000, controller.signal);
    controller.abort();
    await expect(sleep).rejects.toMatchObject({ name: "AbortError" });
  });
});
