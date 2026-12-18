// The start and add refusals of window-synchronizer spec 2.12 over a fake session map (D4, D13, D21).

import { describe, expect, it } from "vitest";
import type { LaunchDisplay } from "@antidetect/contracts";
import { HttpError } from "../src/errors.ts";
import type { LaunchedSession } from "../src/sessionManager.ts";
import { checkFollower, checkStart, noSync, syncActive, type RefusalDeps } from "../src/sync/syncRefusals.ts";

interface FakeProfile {
  display: LaunchDisplay | null;
  mobile: boolean;
}

function deps(profiles: Record<string, FakeProfile>): RefusalDeps {
  return {
    session: (id) => {
      const display = profiles[id]?.display;
      return display ? ({ profileId: id, display } as LaunchedSession) : undefined;
    },
    isMobile: async (id) => profiles[id]!.mobile,
    nameOf: async (id) => `name-${id}`,
  };
}

async function refusal(work: Promise<unknown>): Promise<HttpError> {
  const error = await work.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(HttpError);
  return error as HttpError;
}

const desktop = (display: LaunchDisplay | null): FakeProfile => ({ display, mobile: false });

describe("sync refusals", () => {
  it("refuses a hidden leader and a stopped leader with 422", async () => {
    const hidden = await refusal(checkStart(deps({ L: desktop("hidden"), F: desktop(null) }), "L", ["F"]));
    expect([hidden.statusCode, hidden.code]).toEqual([422, "leader_hidden"]);
    const stopped = await refusal(checkStart(deps({ L: desktop(null), F: desktop(null) }), "L", ["F"]));
    expect([stopped.statusCode, stopped.code]).toEqual([422, "leader_not_running"]);
  });

  it("refuses a mobile follower beside a desktop leader and names both profiles", async () => {
    const profiles = { L: desktop("visible"), M: { display: null, mobile: true } };
    const atStart = await refusal(checkStart(deps(profiles), "L", ["M"]));
    expect([atStart.statusCode, atStart.code]).toEqual([422, "form_factor_mismatch"]);
    expect(atStart.message).toContain("name-M");
    expect(atStart.message).toContain("name-L");
    const atAdd = await refusal(checkFollower(deps(profiles), "L", "M"));
    expect(atAdd.code).toBe("form_factor_mismatch");
  });

  it("refuses 21 followers and accepts 20", async () => {
    const profiles: Record<string, FakeProfile> = { L: desktop("visible") };
    const ids = Array.from({ length: 21 }, (_, index) => `F${index}`);
    for (const id of ids) profiles[id] = desktop(null);
    const tooMany = await refusal(checkStart(deps(profiles), "L", ids));
    expect([tooMany.statusCode, tooMany.code]).toEqual([422, "too_many_followers"]);
    await expect(checkStart(deps(profiles), "L", ids.slice(0, 20))).resolves.toBeUndefined();
  });

  it("refuses the leader in the follower list", async () => {
    const error = await refusal(checkStart(deps({ L: desktop("visible"), F: desktop(null) }), "L", ["F", "L"]));
    expect([error.statusCode, error.code]).toEqual([422, "follower_is_leader"]);
  });

  it("gives 409 for a second start and for a control with no sync", () => {
    expect([syncActive("Main").statusCode, syncActive("Main").code]).toEqual([409, "sync_active"]);
    expect(syncActive("Main").message).toContain("Main");
    expect([noSync().statusCode, noSync().code]).toEqual([409, "no_sync"]);
  });
});
