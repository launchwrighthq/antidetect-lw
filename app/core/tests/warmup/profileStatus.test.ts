// D11: new becomes warming at the first session, warming becomes active at the
// last done session, and a status the user set stays.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { onFirstSessionStart, onLastSessionDone } from "../../src/warmup/profileStatus.ts";
import { WarmupWorld } from "./support/warmupWorld.ts";

describe("warm-up profile status", () => {
  let world: WarmupWorld;

  beforeEach(async () => {
    world = await WarmupWorld.create();
  });

  afterEach(async () => {
    await world.close();
  });

  async function status(id: string): Promise<string | undefined> {
    return (await world.profiles.get(id))?.status;
  }

  it("moves new to warming at the first session and warming to active at the last done", async () => {
    const id = await world.addProfile();
    expect(await status(id)).toBe("new");
    expect(await onFirstSessionStart(world.profiles, id)).toBe(true);
    expect(await status(id)).toBe("warming");
    expect(await onFirstSessionStart(world.profiles, id)).toBe(false);
    expect(await onLastSessionDone(world.profiles, id)).toBe(true);
    expect(await status(id)).toBe("active");
  });

  it("keeps flagged as flagged", async () => {
    const id = await world.addProfile({ status: "flagged" });
    await onFirstSessionStart(world.profiles, id);
    await onLastSessionDone(world.profiles, id);
    expect(await status(id)).toBe("flagged");
  });

  it("leaves new as new when the last session ends without a first start", async () => {
    const id = await world.addProfile();
    expect(await onLastSessionDone(world.profiles, id)).toBe(false);
    expect(await status(id)).toBe("new");
  });
});
