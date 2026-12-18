// The 10 s team poll of team-sharing spec 2.3: a failing task logs and the
// next tasks still run; stop ends the rounds.

import { describe, expect, it } from "vitest";
import { createTeamPoller } from "../../src/team/teamPoller.ts";

describe("team poller", () => {
  it("runs every task even when one fails", async () => {
    const ran: string[] = [];
    const logs: string[] = [];
    const poller = createTeamPoller({
      tasks: [
        async function profiles() {
          ran.push("profiles");
        },
        async function keys() {
          throw new Error("server said no");
        },
        async function events() {
          ran.push("events");
        },
      ],
      log: (line) => logs.push(line),
    });
    await poller.runOnce();
    expect(ran).toEqual(["profiles", "events"]);
    expect(logs).toEqual(["team poll task 1 (keys) failed: server said no"]);
  });

  it("schedules a round every interval until stopped", async () => {
    const timers: Array<{ callback: () => void; ms: number; cleared: boolean }> = [];
    let rounds = 0;
    const poller = createTeamPoller({
      intervalMs: 10_000,
      tasks: [async () => void (rounds += 1)],
      setTimer: (callback, ms) => {
        const timer = { callback, ms, cleared: false };
        timers.push(timer);
        return { clear: () => void (timer.cleared = true) };
      },
    });
    poller.start();
    await new Promise((resolve) => setImmediate(resolve));
    expect(rounds).toBe(1);
    expect(timers.map((timer) => timer.ms)).toEqual([10_000]);
    timers[0]!.callback();
    await new Promise((resolve) => setImmediate(resolve));
    expect(rounds).toBe(2);
    poller.stop();
    expect(timers.at(-1)!.cleared).toBe(true);
  });
});
