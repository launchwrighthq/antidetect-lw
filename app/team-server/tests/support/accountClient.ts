// Account flows over HTTP for the server tests: setup, login, invite and
// register, and a JSON call helper. Every user and machine goes through the
// real routes, so the tests see what a core sees.
import { createCipheriv, generateKeyPairSync, randomBytes } from "node:crypto";
import type { KeyWrap, LoginResponse, MachineEnrollment, TeamRole } from "@antidetect/contracts";

export interface Answer<T = Record<string, unknown>> {
  status: number;
  body: T;
}

export interface Session {
  token: string;
  userId: string;
  email: string;
  password: string;
  role: TeamRole;
  machineId: string;
  approved: boolean;
}

export const TEST_PASSWORD = "correct horse battery";

export async function api<T = Record<string, unknown>>(
  baseUrl: string,
  method: string,
  path: string,
  options: { body?: unknown; token?: string; headers?: Record<string, string> } = {},
): Promise<Answer<T>> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const answer = await fetch(new URL(path, baseUrl), {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await answer.text();
  return { status: answer.status, body: (text === "" ? {} : JSON.parse(text)) as T };
}

export function newMachine(name: string): MachineEnrollment {
  const { publicKey } = generateKeyPairSync("x25519");
  return { name, os: "linux", publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64") };
}

// Ciphertext the way a core makes it: AES-256-GCM, iv, tag and body in base64.
export function seal(key: Buffer, plaintext: Buffer | string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

// A stand-in wrap: the group key sealed under a fresh key. The server only
// stores it, so the test needs ciphertext, not a real X25519 exchange.
export function fakeWrap(groupId: string, version: number, machineId: string | null, groupKey: Buffer): KeyWrap {
  return { groupId, version, machineId, wrapped: seal(randomBytes(32), groupKey) };
}

function expectStatus<T>(answer: Answer<T>, status: number, what: string): T {
  if (answer.status !== status) {
    throw new Error(`${what}: expected ${status}, got ${answer.status} ${JSON.stringify(answer.body)}`);
  }
  return answer.body;
}

function toSession(body: LoginResponse, password: string): Session {
  return {
    token: body.sessionToken,
    userId: body.user.id,
    email: body.user.email,
    password,
    role: body.user.role,
    machineId: body.machine.id,
    approved: body.machine.approved,
  };
}

export async function login(baseUrl: string, email: string, password: string, machine: MachineEnrollment): Promise<Session> {
  const body = expectStatus(
    await api<LoginResponse>(baseUrl, "POST", "/v1/auth/login", { body: { email, password, machine } }),
    200,
    `login ${email}`,
  );
  return toSession(body, password);
}

export async function setupOwner(baseUrl: string, setupToken: string, email = "owner@team.example"): Promise<Session> {
  expectStatus(
    await api(baseUrl, "POST", "/v1/setup", { body: { setupToken, email, password: TEST_PASSWORD } }),
    201,
    "setup",
  );
  return login(baseUrl, email, TEST_PASSWORD, newMachine("owner-laptop"));
}

export async function invite(baseUrl: string, by: Session, role: TeamRole): Promise<string> {
  const body = expectStatus(
    await api<{ code: string }>(baseUrl, "POST", "/v1/invites", { token: by.token, body: { role } }),
    201,
    `invite ${role}`,
  );
  return body.code;
}

export async function register(baseUrl: string, code: string, email: string, machineName = `${email}-pc`): Promise<Session> {
  const body = expectStatus(
    await api<LoginResponse>(baseUrl, "POST", "/v1/auth/register", {
      body: { inviteCode: code, email, password: TEST_PASSWORD, machine: newMachine(machineName) },
    }),
    201,
    `register ${email}`,
  );
  return toSession(body, TEST_PASSWORD);
}

export async function createGroup(
  baseUrl: string,
  by: Session,
  id: string,
  nameCt: string,
  isDefault: boolean,
  wraps: KeyWrap[],
): Promise<void> {
  expectStatus(
    await api(baseUrl, "POST", "/v1/groups", { token: by.token, body: { id, nameCt, isDefault, wraps } }),
    201,
    `create group ${id}`,
  );
}

export async function approve(baseUrl: string, by: Session, machineId: string, wraps: KeyWrap[] = []): Promise<void> {
  expectStatus(
    await api(baseUrl, "POST", `/v1/machines/${machineId}/approve`, { token: by.token, body: { wraps } }),
    200,
    `approve ${machineId}`,
  );
}

// Invite, register and approve one user with no grant.
export async function addUser(baseUrl: string, owner: Session, role: TeamRole, email: string): Promise<Session> {
  const user = await register(baseUrl, await invite(baseUrl, owner, role), email);
  await approve(baseUrl, owner, user.machineId);
  return { ...user, approved: true };
}
