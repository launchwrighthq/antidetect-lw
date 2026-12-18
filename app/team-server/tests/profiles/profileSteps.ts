// Profile steps over the HTTP routes, as a core would take them.
import { randomBytes, randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { CreateRevisionResponse } from "@antidetect/contracts";
import { call, sha256OfBytes, type CallResult, type Member } from "./teamFixture.ts";

export async function createProfile(url: string, member: Member, groupId: string, id = `p-${randomUUID()}`) {
  const created = await call(url, member, "POST", "/v1/profiles", { id, groupId, recordCt: "ct-record", keyVersion: 1 });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  return id;
}

export async function acquire(url: string, member: Member, profileId: string, body: Record<string, unknown> = { kind: "run" }) {
  return call<{ fence: number; expiresAt: string; code?: string }>(url, member, "POST", `/v1/profiles/${profileId}/lock`, body);
}

export async function startRevision(url: string, member: Member, profileId: string, parentRev: number, fence: number) {
  const bytes = randomBytes(64);
  const started = await call<CreateRevisionResponse>(url, member, "POST", `/v1/profiles/${profileId}/revisions`, {
    parentRev,
    fence,
    sizeBytes: bytes.length,
    sha256: sha256OfBytes(bytes),
    keyVersion: 1,
  });
  return { started, bytes };
}

export async function putArchive(uploadUrl: string, bytes: Uint8Array): Promise<void> {
  const put = await fetch(uploadUrl, { method: "PUT", body: bytes });
  expect(put.status, await put.text()).toBe(200);
}

export function commit(url: string, member: Member, profileId: string, rev: number, fence: number): Promise<CallResult> {
  return call(url, member, "POST", `/v1/profiles/${profileId}/revisions/${rev}/commit`, { fence });
}

// Create, upload and commit one revision; answers the commit result.
export async function upload(url: string, member: Member, profileId: string, parentRev: number, fence: number) {
  const { started, bytes } = await startRevision(url, member, profileId, parentRev, fence);
  if (started.status !== 201) return { result: started as unknown as CallResult, rev: 0, bytes };
  await putArchive(started.body.uploadUrl, bytes);
  return { result: await commit(url, member, profileId, started.body.rev, fence), rev: started.body.rev, bytes };
}
