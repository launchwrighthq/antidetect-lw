// The percent of the tile busy chip (profile-backup-transfer R2). A job of a 1 MB profile
// spends seconds in the cookie read before its first archive byte, so the chip shows no
// percent until a byte is written.

import { describe, expect, it } from "vitest";
import { busyProgress } from "../src/profileReadModel.ts";
import type { TransferJob } from "../src/transfer/transferTypes.ts";

function job(bytesDone: number, bytesTotal: number): TransferJob {
  return {
    id: "job-1",
    kind: "export",
    profileId: "p1",
    state: "running",
    bytesDone,
    bytesTotal,
    path: null,
    size: null,
    error: null,
    startedAt: "2026-12-11T12:00:00.000Z",
    finishedAt: null,
  };
}

describe("busyProgress", () => {
  it("is null with no job, no total, or no byte written yet", () => {
    expect(busyProgress(null)).toBeNull();
    expect(busyProgress(job(0, 0))).toBeNull();
    expect(busyProgress(job(0, 1_048_576))).toBeNull();
  });

  it("is the floored percent of the written bytes, at most 100", () => {
    expect(busyProgress(job(1, 1_048_576))).toBe(0);
    expect(busyProgress(job(524_288, 1_048_576))).toBe(50);
    expect(busyProgress(job(2_000_000, 1_048_576))).toBe(100);
  });
});
