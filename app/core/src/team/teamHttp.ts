// The one HTTP client of the core to the team server (team-sharing spec 2.3,
// 2.4). Every call has a 10 s timeout (spec 2.7). A server error body
// { code, message } becomes an HttpError with that status, so a core route
// passes it through. A 401 fires onUnauthorized: the core then signs out.

import { TEAM_CALL_TIMEOUT_SECONDS } from "@antidetect/contracts";
import { HttpError } from "../errors.ts";

export interface TeamRequestOptions {
  // Sent as x-team-agent-token-id, so the server logs the agent token.
  agentTokenId?: string;
  // false sends no session token, as setup, login and health need none.
  auth?: boolean;
  // A server to ask before it is stored, as connect does with /v1/health.
  serverUrl?: string;
}

export interface TeamHttp {
  request<T>(method: string, path: string, body?: unknown, options?: TeamRequestOptions): Promise<T>;
  lastContactAt(): Date | null;
  lastFailureAt(): Date | null;
  onUnauthorized(callback: () => void): void;
}

export interface TeamHttpOptions {
  serverUrl(): string | null;
  sessionToken(): Promise<string | null>;
  timeoutMs?: number;
  now?: () => Date;
  fetchImpl?: typeof fetch;
}

// The server did not answer: a network failure, a timeout or a 5xx answer.
export class TeamUnreachableError extends HttpError {
  constructor(serverUrl: string, reason: string, cause?: unknown) {
    super(409, `the team server ${serverUrl} did not answer: ${reason}`, {
      code: "team_offline",
      fields: { serverUrl },
      cause,
    });
    this.name = "TeamUnreachableError";
  }
}

export function createTeamHttp(options: TeamHttpOptions): TeamHttp {
  const timeoutMs = options.timeoutMs ?? TEAM_CALL_TIMEOUT_SECONDS * 1000;
  const now = options.now ?? (() => new Date());
  const fetchImpl = options.fetchImpl ?? fetch;
  const unauthorizedCallbacks: Array<() => void> = [];
  let contactAt: Date | null = null;
  let failureAt: Date | null = null;

  async function request<T>(method: string, path: string, body?: unknown, opts: TeamRequestOptions = {}): Promise<T> {
    const serverUrl = opts.serverUrl ?? options.serverUrl();
    if (!serverUrl) throw new HttpError(409, "no team server is set; connect to a team first", { code: "team_offline" });
    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (opts.agentTokenId) headers["x-team-agent-token-id"] = opts.agentTokenId;
    if (opts.auth !== false) {
      const token = await options.sessionToken();
      if (!token) throw new HttpError(401, "not signed in to the team", { code: "unauthorized" });
      headers.authorization = `Bearer ${token}`;
    }
    let response: Response;
    try {
      response = await fetchImpl(joinUrl(serverUrl, path), {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      failureAt = now();
      throw new TeamUnreachableError(serverUrl, `${method} ${path}: ${errorText(error)}`, error);
    }
    if (response.status >= 500) {
      failureAt = now();
      const text = await readText(response);
      throw new TeamUnreachableError(serverUrl, `${method} ${path} answered ${response.status} ${text}`.trim());
    }
    contactAt = now();
    if (response.status === 401 && opts.auth !== false) {
      for (const callback of unauthorizedCallbacks) callback();
    }
    if (!response.ok) throw await serverError(response, method, path);
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  return {
    request,
    lastContactAt: () => contactAt,
    lastFailureAt: () => failureAt,
    onUnauthorized: (callback) => {
      unauthorizedCallbacks.push(callback);
    },
  };
}

async function serverError(response: Response, method: string, path: string): Promise<HttpError> {
  const text = await readText(response);
  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = undefined;
  }
  if (typeof parsed === "object" && parsed !== null && typeof (parsed as { message?: unknown }).message === "string") {
    const { code, message, ...fields } = parsed as { code?: unknown; message: string; [field: string]: unknown };
    return new HttpError(response.status, message, { code: typeof code === "string" ? code : undefined, fields });
  }
  return new HttpError(response.status, `team server answered ${response.status} to ${method} ${path}`);
}

async function readText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch (error) {
    return `(body unreadable: ${errorText(error)})`;
  }
}

function joinUrl(serverUrl: string, path: string): string {
  return `${serverUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
