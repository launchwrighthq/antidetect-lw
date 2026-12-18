// The core side of the /v1/profiles routes of the team server (team-sharing spec
// 2.7 to 2.9, 2.12), and the presigned archive transfer. Each method is one
// server call through the signed-in TeamHttp session. teamErrorOf reads the code
// of a refused call; a call with no status never reached the server.

import { createReadStream, createWriteStream } from "node:fs";
import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type {
  AcquireLockRequest,
  AcquireLockResponse,
  CommitRevisionResponse,
  CreateProfileRequest,
  CreateRevisionRequest,
  CreateRevisionResponse,
  DownloadRevisionResponse,
  HeartbeatResponse,
  ListProfilesResponse,
  RevisionInfo,
  TeamProfileState,
  UpdateRecordRequest,
  UpdateRecordResponse,
} from "@antidetect/contracts";

export type TeamMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

// The slice of TeamHttp this client uses.
export interface TeamRequester {
  request<T>(method: TeamMethod, path: string, body?: unknown): Promise<T>;
}

export interface TeamProfileClient {
  list(since: string | null): Promise<ListProfilesResponse>;
  create(request: CreateProfileRequest): Promise<TeamProfileState>;
  updateRecord(profileId: string, request: UpdateRecordRequest): Promise<UpdateRecordResponse>;
  remove(profileId: string): Promise<void>;
  acquire(profileId: string, request: AcquireLockRequest): Promise<AcquireLockResponse>;
  heartbeat(profileId: string, fence: number): Promise<HeartbeatResponse>;
  release(profileId: string, fence: number): Promise<void>;
  // force answers the new lock; a live takeover answers null (202).
  takeover(profileId: string, force: boolean): Promise<AcquireLockResponse | null>;
  cancelCheckout(profileId: string): Promise<void>;
  createRevision(profileId: string, request: CreateRevisionRequest): Promise<CreateRevisionResponse>;
  commitRevision(profileId: string, rev: number, fence: number): Promise<CommitRevisionResponse>;
  listRevisions(profileId: string): Promise<RevisionInfo[]>;
  downloadRevision(profileId: string, rev: number): Promise<DownloadRevisionResponse>;
  // onBytes gets the running count of bytes sent or received.
  putArchive(url: string, file: string, sizeBytes: number, onBytes: ByteCounter): Promise<void>;
  // Writes the object to file and returns its sha256 in hex.
  getArchive(url: string, file: string, onBytes: ByteCounter): Promise<string>;
}

export type ByteCounter = (bytesDone: number) => void;

export interface TeamCallErrorInfo {
  status: number | null;
  code: string | null;
  fields: Record<string, unknown>;
}

// Reads status, code and the extra body fields of an error that TeamHttp threw.
export function teamErrorOf(error: unknown): TeamCallErrorInfo {
  if (typeof error !== "object" || error === null) return { status: null, code: null, fields: {} };
  const record = error as Record<string, unknown>;
  const statusValue = record.status ?? record.statusCode;
  const status = typeof statusValue === "number" ? statusValue : null;
  const body = typeof record.body === "object" && record.body !== null ? (record.body as Record<string, unknown>) : {};
  const fields = typeof record.fields === "object" && record.fields !== null ? (record.fields as Record<string, unknown>) : body;
  const codeValue = record.code ?? body.code;
  return { status, code: typeof codeValue === "string" ? codeValue : null, fields };
}

// TeamHttp answers team_offline for a network failure, a timeout or a 5xx.
export function isUnreachable(error: unknown): boolean {
  const info = teamErrorOf(error);
  return info.status === null || info.code === "team_offline";
}

function profilePath(profileId: string, rest = ""): string {
  return `/v1/profiles/${encodeURIComponent(profileId)}${rest}`;
}

export function createTeamProfileClient(http: TeamRequester): TeamProfileClient {
  return {
    list: (since) => http.request("GET", since ? `/v1/profiles?since=${encodeURIComponent(since)}` : "/v1/profiles"),
    create: (request) => http.request("POST", "/v1/profiles", request),
    updateRecord: (profileId, request) => http.request("PATCH", profilePath(profileId, "/record"), request),
    remove: (profileId) => http.request("DELETE", profilePath(profileId)),
    acquire: (profileId, request) => http.request("POST", profilePath(profileId, "/lock"), request),
    heartbeat: (profileId, fence) => http.request("POST", profilePath(profileId, "/lock/heartbeat"), { fence }),
    release: (profileId, fence) => http.request("DELETE", profilePath(profileId, "/lock"), { fence }),
    async takeover(profileId, force) {
      const answer = await http.request<AcquireLockResponse | null | undefined>(
        "POST",
        profilePath(profileId, "/lock/takeover"),
        { force },
      );
      return force && answer ? answer : null;
    },
    cancelCheckout: (profileId) => http.request("DELETE", profilePath(profileId, "/checkout")),
    createRevision: (profileId, request) => http.request("POST", profilePath(profileId, "/revisions"), request),
    commitRevision: (profileId, rev, fence) =>
      http.request("POST", profilePath(profileId, `/revisions/${rev}/commit`), { fence }),
    listRevisions: (profileId) => http.request("GET", profilePath(profileId, "/revisions")),
    downloadRevision: (profileId, rev) => http.request("GET", profilePath(profileId, `/revisions/${rev}/download`)),
    putArchive,
    getArchive,
  };
}

async function putArchive(url: string, file: string, sizeBytes: number, onBytes: ByteCounter): Promise<void> {
  const counted = countingStream(onBytes);
  // pipe does not forward a read error, so the body stream carries it to fetch.
  createReadStream(file)
    .on("error", (error) => counted.destroy(error))
    .pipe(counted);
  const response = await fetch(url, {
    method: "PUT",
    headers: { "content-length": String(sizeBytes), "content-type": "application/octet-stream" },
    body: Readable.toWeb(counted) as ReadableStream,
    duplex: "half",
  } as RequestInit);
  if (!response.ok) throw new Error(`the archive upload answered HTTP ${response.status}`);
}

async function getArchive(url: string, file: string, onBytes: ByteCounter): Promise<string> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`the archive download answered HTTP ${response.status}`);
  const hash = createHash("sha256");
  const hashing = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      hash.update(chunk);
      done(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body as never), hashing, countingStream(onBytes), createWriteStream(file));
  return hash.digest("hex");
}

function countingStream(onBytes: ByteCounter): Transform {
  let bytesDone = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytesDone += chunk.length;
      onBytes(bytesDone);
      done(null, chunk);
    },
  });
}
