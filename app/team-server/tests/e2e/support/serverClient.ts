// A direct team server client with its own machine key, for the checks a core
// route does not cover: reading GET /v1/events, making a second group, and a
// member that tries to read a group it has no grant to (spec 3.3 key wrap).
import type {
  KeyWrap,
  LoginResponse,
  MachineEnrollment,
} from "@antidetect/contracts";
// The core's own crypto, so the wraps this client makes open in a real core.
import {
  generateMachineKeyPair,
  unwrapGroupKey,
  type MachineKeyPair,
} from "../../../../core/src/team/teamCrypto.ts";
import { jsonClient, type JsonClient } from "./http.ts";

export interface ServerClient {
  readonly api: JsonClient;
  readonly keys: MachineKeyPair;
  readonly userId: string;
  readonly machineId: string;
  // The group key this machine unwraps from its own wraps (GET /v1/keys).
  groupKey(groupId: string): Promise<Buffer | null>;
}

function enrollment(name: string, keys: MachineKeyPair): MachineEnrollment {
  return { name, publicKey: keys.publicKey, os: "linux" };
}

async function fromLogin(serverUrl: string, path: string, body: Record<string, unknown>, keys: MachineKeyPair): Promise<ServerClient> {
  const anonymous = jsonClient(serverUrl);
  const login = await anonymous.post<LoginResponse>(path, body);
  const api = jsonClient(serverUrl, () => login.sessionToken);
  return {
    api,
    keys,
    userId: login.user.id,
    machineId: login.machine.id,
    async groupKey(groupId) {
      const wraps = await api.get<KeyWrap[]>("/v1/keys");
      const own = wraps
        .filter((wrap) => wrap.groupId === groupId)
        .sort((left, right) => right.version - left.version)[0];
      return own ? unwrapGroupKey(keys.privateKey, own, login.machine.id) : null;
    },
  };
}

export function loginDirect(serverUrl: string, email: string, password: string, machineName: string): Promise<ServerClient> {
  const keys = generateMachineKeyPair();
  return fromLogin(serverUrl, "/v1/auth/login", { email, password, machine: enrollment(machineName, keys) }, keys);
}

export function registerDirect(
  serverUrl: string,
  inviteCode: string,
  email: string,
  password: string,
  machineName: string,
): Promise<ServerClient> {
  const keys = generateMachineKeyPair();
  return fromLogin(
    serverUrl,
    "/v1/auth/register",
    { inviteCode, email, password, machine: enrollment(machineName, keys) },
    keys,
  );
}
