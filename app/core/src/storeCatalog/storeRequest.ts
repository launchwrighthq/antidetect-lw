// One GET to a Chrome Web Store host with its deadlines and headers (extensions-marketplace spec
// 2.9, 2.10). The caller passes Node's global fetch, which reads no proxy env and keeps no
// cookie, so a request goes over the machine's direct connection and sends no cookie.

// Milliseconds.
export interface StoreDeadlines {
  firstByteMs: number;
  totalMs: number;
}

// An answer of a store host with a status the caller does not accept. `subject` names the
// extension id, the query or the icon in the log line.
export class WebStoreStatusError extends Error {
  readonly status: number;
  readonly subject: string;

  constructor(status: number, subject: string, detail?: string) {
    super(`The Chrome Web Store answered HTTP ${status} for ${subject}${detail ? `: ${detail}` : ""}.`);
    this.name = "WebStoreStatusError";
    this.status = status;
    this.subject = subject;
  }
}

// A DNS, TLS or connection failure. The cause holds the error of fetch.
export class WebStoreUnreachableError extends Error {
  readonly subject: string;

  constructor(subject: string, cause: unknown) {
    super(`Cannot reach the Chrome Web Store for ${subject}.`, { cause });
    this.name = "WebStoreUnreachableError";
    this.subject = subject;
  }
}

export class WebStoreTimeoutError extends Error {
  readonly subject: string;
  readonly deadlineMs: number;

  constructor(subject: string, deadlineMs: number) {
    super(`The Chrome Web Store did not answer for ${subject} within ${deadlineMs} ms.`);
    this.name = "WebStoreTimeoutError";
    this.subject = subject;
    this.deadlineMs = deadlineMs;
  }
}

const USER_AGENT_SYSTEMS: Partial<Record<NodeJS.Platform, string>> = {
  win32: "Windows NT 10.0; Win64; x64",
  darwin: "Macintosh; Intel Mac OS X 10_15_7",
};

// The reduced user agent of desktop Chrome: only the major version varies.
export function chromeUserAgent(chromeVersion: string, platform: NodeJS.Platform = process.platform): string {
  const major = chromeVersion.split(".")[0];
  const system = USER_AGENT_SYSTEMS[platform] ?? "X11; Linux x86_64";
  return `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

export interface StoreRequest {
  fetch: typeof fetch;
  url: string;
  // The version of the newest installed engine, for the user agent.
  chromeVersion: string;
  deadlines: StoreDeadlines;
  subject: string;
  // Replaces the Chrome user agent. Only the store pages set it (spec 2.10).
  userAgent?: string;
  redirect?: RequestInit["redirect"];
}

// `read` consumes the body inside the total deadline. fetch reports a network failure as a
// TypeError, also when the connection drops inside the body.
export async function storeRequest<T>(request: StoreRequest, read: (response: Response) => Promise<T>): Promise<T> {
  const { deadlines, subject } = request;
  const abort = new AbortController();
  let expiredMs: number | null = null;
  const expireAfter = (deadlineMs: number): NodeJS.Timeout =>
    setTimeout(() => {
      expiredMs ??= deadlineMs;
      abort.abort();
    }, deadlineMs);
  const firstByte = expireAfter(deadlines.firstByteMs);
  const total = expireAfter(deadlines.totalMs);
  try {
    const response = await request.fetch(request.url, {
      redirect: request.redirect ?? "follow",
      headers: {
        "user-agent": request.userAgent ?? chromeUserAgent(request.chromeVersion),
        "accept-language": "en",
      },
      signal: abort.signal,
    });
    clearTimeout(firstByte);
    return await read(response);
  } catch (error) {
    if (expiredMs !== null) throw new WebStoreTimeoutError(subject, expiredMs);
    if (error instanceof TypeError) throw new WebStoreUnreachableError(subject, error);
    throw error;
  } finally {
    clearTimeout(firstByte);
    clearTimeout(total);
  }
}

// The body, or null when it is larger than maxBytes.
export async function readBodyUpTo(response: Response, maxBytes: number): Promise<Buffer | null> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > maxBytes) return null;
  const chunks: Buffer[] = [];
  let total = 0;
  if (!response.body) return Buffer.alloc(0);
  for await (const chunk of response.body) {
    total += chunk.byteLength;
    if (total > maxBytes) return null;
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
