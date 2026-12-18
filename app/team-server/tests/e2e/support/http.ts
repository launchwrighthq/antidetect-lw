// JSON over HTTP for the two-core tests: one call answers the status and the
// parsed body, so a test asserts a refusal as easily as a success.

export interface JsonAnswer<T = unknown> {
  status: number;
  body: T;
}

export interface JsonClient {
  readonly base: string;
  call<T = unknown>(method: string, path: string, body?: unknown): Promise<JsonAnswer<T>>;
  get<T = unknown>(path: string): Promise<T>;
  post<T = unknown>(path: string, body?: unknown): Promise<T>;
  patch<T = unknown>(path: string, body?: unknown): Promise<T>;
  del(path: string): Promise<void>;
}

export class HttpCallError extends Error {
  constructor(
    readonly method: string,
    readonly path: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`${method} ${path} answered ${status}: ${JSON.stringify(body)}`);
    this.name = "HttpCallError";
  }
}

// bearer() runs per call, so a client follows a token that changes.
export function jsonClient(base: string, bearer?: () => string | null): JsonClient {
  async function call<T>(method: string, path: string, body?: unknown): Promise<JsonAnswer<T>> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    const token = bearer?.();
    if (token) headers.authorization = `Bearer ${token}`;
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(240_000),
    });
    const text = await response.text();
    return { status: response.status, body: (text === "" ? null : parseBody(text)) as T };
  }

  async function ok<T>(method: string, path: string, body?: unknown): Promise<T> {
    const answer = await call<T>(method, path, body);
    if (answer.status < 200 || answer.status > 299) throw new HttpCallError(method, path, answer.status, answer.body);
    return answer.body;
  }

  return {
    base,
    call,
    get: (path) => ok("GET", path),
    post: (path, body) => ok("POST", path, body),
    patch: (path, body) => ok("PATCH", path, body),
    del: async (path) => {
      await ok("DELETE", path);
    },
  };
}

function parseBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// Polls check until it answers a value other than undefined. The last error or
// value goes into the timeout message, so a failure names what it saw.
export async function waitFor<T>(what: string, timeoutMs: number, check: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown = undefined;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value !== undefined) return value;
      last = "no match yet";
    } catch (error) {
      last = error instanceof Error ? error.message : error;
    }
    await sleep(500);
  }
  throw new Error(`${what}: not reached within ${timeoutMs} ms; last: ${JSON.stringify(last)}`);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
