// The Host header checks of the local servers: the core HTTP server and the MCP
// port. A DNS-rebinding page reaches a local port under its own host name, so a
// server on a loopback bind answers only these names (cookie spec A3, A4).

const LOCAL_NAMES: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "[::1]"]);

interface HostParts {
  name: string;
  port: number | undefined;
}

function splitHost(host: string): HostParts {
  const match = /^(\[[^\]]*\]|[^:]*)(?::(\d+))?$/.exec(host.trim().toLowerCase());
  if (!match) return { name: "", port: undefined };
  return { name: match[1] ?? "", port: match[2] === undefined ? undefined : Number(match[2]) };
}

// With port undefined, the name alone decides. A Host with no port means port 80 for http.
export function isLocalHost(host: string | undefined, port: number | undefined): boolean {
  if (host === undefined) return false;
  const parts = splitHost(host);
  if (!LOCAL_NAMES.has(parts.name)) return false;
  return port === undefined || (parts.port ?? 80) === port;
}

// The binds that keep a server on this computer. Unset is the 127.0.0.1 default.
export function isLoopbackBind(bindHost: string | undefined): boolean {
  if (bindHost === undefined) return true;
  const host = bindHost.trim().toLowerCase();
  return host === "localhost" || host === "::1" || host.startsWith("127.");
}
