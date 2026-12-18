import { createServer, type Server } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { Agent, type Dispatcher } from "undici";
import { PROBES, refusedTunnelStatus, requestThroughLease, type ProbeContext } from "../src/gate/probes.ts";
import { DEFAULT_INTEL_REJECT, type GateInput, type IntelRejectFlag } from "../src/gate/types.ts";
import { PROBE_WORDS, pickProbeWord } from "../src/gate/words.ts";
import { fakeGateInput, fakeIntel, fakeRequest, refusedTunnel, type FakeAnswer } from "./support/gateFakes.ts";

const DISPATCHER = {} as Dispatcher;

function context(
  answers: Record<string, FakeAnswer> = {},
  input: Partial<GateInput> = {},
  intelReject: readonly IntelRejectFlag[] = DEFAULT_INTEL_REJECT,
) {
  const fake = fakeRequest(answers);
  const signal = new AbortController().signal;
  const ctx: ProbeContext = {
    input: fakeGateInput(input),
    intelReject,
    word: "coffee",
    get: (url, headers, maxBodyBytes) => fake.request(url, { dispatcher: DISPATCHER, headers, signal, maxBodyBytes }),
  };
  return { ctx, calls: fake.calls };
}

describe("ipv4 probe", () => {
  it("fails an IPv6 exit IP without a request", async () => {
    const { ctx, calls } = context({}, { exitIp: "2001:db8::1" });
    await expect(PROBES.ipv4(ctx)).resolves.toEqual({ result: "fail", reason: "the exit IP 2001:db8::1 is IPv6" });
    expect(calls).toEqual([]);
  });

  it("fails when api64.ipify.org answers an IPv6 address through the lease", async () => {
    const { ctx, calls } = context({ "https://api64.ipify.org": { body: "2001:db8::7\n" } });
    await expect(PROBES.ipv4(ctx)).resolves.toEqual({
      result: "fail",
      reason: "api64.ipify.org answered the IPv6 address 2001:db8::7",
    });
    expect(calls.map((call) => call.url)).toEqual(["https://api64.ipify.org"]);
  });

  it("passes an IPv4 answer", async () => {
    const { ctx } = context();
    await expect(PROBES.ipv4(ctx)).resolves.toEqual({ result: "pass", reason: "IPv4 203.0.113.7" });
  });

  it("is unknown when the echo request fails", async () => {
    const { ctx } = context({ "https://api64.ipify.org": new Error("socket hang up") });
    await expect(PROBES.ipv4(ctx)).resolves.toEqual({ result: "unknown", reason: "api64.ipify.org: socket hang up" });
  });
});

describe("intel probe", () => {
  it("fails a hosting exit", async () => {
    const { ctx, calls } = context({}, { intel: fakeIntel({ hosting: true }) });
    await expect(PROBES.intel(ctx)).resolves.toEqual({ result: "fail", reason: "hosting" });
    expect(calls).toEqual([]);
  });

  it("passes a hosting exit when hosting is not in the reject list", async () => {
    const { ctx } = context({}, { intel: fakeIntel({ hosting: true }) }, ["vpn", "proxy", "tor", "datacenter"]);
    await expect(PROBES.intel(ctx)).resolves.toMatchObject({ result: "pass" });
  });

  it("matches the datacenter flag on the connection type, and names every raised flag", async () => {
    const { ctx } = context({}, { intel: fakeIntel({ connection: "datacenter", vpn: true }) });
    await expect(PROBES.intel(ctx)).resolves.toEqual({ result: "fail", reason: "vpn, datacenter" });
  });

  it("treats a null flag as not raised", async () => {
    const { ctx } = context({}, { intel: fakeIntel({ proxy: null, tor: null }) });
    await expect(PROBES.intel(ctx)).resolves.toMatchObject({ result: "pass" });
  });

  it("is unknown with no intel, or when no intel source answered", async () => {
    await expect(PROBES.intel(context({}, { intel: null }).ctx)).resolves.toEqual({
      result: "unknown",
      reason: "no intel source answered",
    });
    const silent = fakeIntel({ sources: [{ name: "ip-api.com", ok: false }] });
    await expect(PROBES.intel(context({}, { intel: silent }).ctx)).resolves.toMatchObject({ result: "unknown" });
  });
});

describe("google probe", () => {
  it("searches the word with the profile headers and reads at most 64 KB", async () => {
    const { ctx, calls } = context();
    await expect(PROBES.google(ctx)).resolves.toEqual({ result: "pass", reason: "200" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://www.google.com/search?q=coffee&hl=en");
    expect(calls[0]!.options.headers).toEqual({ "User-Agent": "Mozilla/5.0 (Test)", "Accept-Language": "en-US,en;q=0.9" });
    expect(calls[0]!.options.maxBodyBytes).toBe(65_536);
  });

  it("fails a redirect to /sorry/", async () => {
    const location = "https://www.google.com/sorry/index?continue=https://www.google.com/search%3Fq%3Dcoffee";
    const { ctx } = context({ "https://www.google.com/": { status: 302, headers: { location } } });
    await expect(PROBES.google(ctx)).resolves.toEqual({ result: "fail", reason: "302 to /sorry/index" });
  });

  it("passes a redirect to another path", async () => {
    const { ctx } = context({ "https://www.google.com/": { status: 302, headers: { location: "https://consent.google.com/ml" } } });
    await expect(PROBES.google(ctx)).resolves.toEqual({ result: "pass", reason: "302" });
  });

  it("fails 429", async () => {
    const { ctx } = context({ "https://www.google.com/": { status: 429 } });
    await expect(PROBES.google(ctx)).resolves.toEqual({ result: "fail", reason: "429" });
  });

  it("fails a page that says unusual traffic", async () => {
    const body = "<p>Our systems have detected Unusual Traffic from your computer network.</p>";
    const { ctx } = context({ "https://www.google.com/": { body } });
    await expect(PROBES.google(ctx)).resolves.toEqual({ result: "fail", reason: '200 with "unusual traffic" in the page' });
  });

  it("fails a refused tunnel with its status", async () => {
    const { ctx } = context({ "https://www.google.com/": refusedTunnel(504) });
    await expect(PROBES.google(ctx)).resolves.toEqual({ result: "fail", reason: "the proxy refused the tunnel with 504" });
  });

  it("is unknown on another request error", async () => {
    const { ctx } = context({ "https://www.google.com/": new Error("ECONNRESET") });
    await expect(PROBES.google(ctx)).resolves.toEqual({ result: "unknown", reason: "ECONNRESET" });
  });
});

describe("microsoft probe", () => {
  it("passes login.live.com and reads no body", async () => {
    const { ctx, calls } = context();
    await expect(PROBES.microsoft(ctx)).resolves.toEqual({ result: "pass", reason: "200" });
    expect(calls[0]!.url).toBe("https://login.live.com/");
    expect(calls[0]!.options.maxBodyBytes).toBe(0);
  });

  it("fails a refused CONNECT with 504", async () => {
    const { ctx } = context({ "https://login.live.com/": refusedTunnel(504) });
    await expect(PROBES.microsoft(ctx)).resolves.toEqual({ result: "fail", reason: "the proxy refused the tunnel with 504" });
  });

  it("fails a 5xx status", async () => {
    const { ctx } = context({ "https://login.live.com/": { status: 503 } });
    await expect(PROBES.microsoft(ctx)).resolves.toEqual({ result: "fail", reason: "503" });
  });
});

describe("refusedTunnelStatus", () => {
  it("reads the status from the error or its cause, and null otherwise", () => {
    expect(refusedTunnelStatus(refusedTunnel(407))).toBe(407);
    expect(refusedTunnelStatus(new Error("fetch failed", { cause: refusedTunnel(502) }))).toBe(502);
    expect(refusedTunnelStatus(new Error("ECONNRESET"))).toBeNull();
    expect(refusedTunnelStatus("504")).toBeNull();
  });
});

describe("pickProbeWord", () => {
  it("picks from 50 words", () => {
    expect(new Set(PROBE_WORDS).size).toBe(50);
    expect(pickProbeWord(() => 0)).toBe(PROBE_WORDS[0]);
    expect(pickProbeWord(() => 0.9999)).toBe(PROBE_WORDS[49]);
  });
});

describe("requestThroughLease", () => {
  let server: Server | null = null;
  let agent: Agent | null = null;

  afterEach(async () => {
    await agent?.close();
    server?.close();
    server = null;
    agent = null;
  });

  async function serve(handler: Parameters<typeof createServer>[1]): Promise<string> {
    server = createServer(handler);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    agent = new Agent();
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  }

  it("reads at most maxBodyBytes of the body", async () => {
    const url = await serve((_req, res) => res.end("x".repeat(200_000)));
    const response = await requestThroughLease(url, {
      dispatcher: agent!,
      headers: {},
      signal: new AbortController().signal,
      maxBodyBytes: 65_536,
    });
    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(65_536);
  });

  it("does not follow a redirect", async () => {
    const url = await serve((_req, res) => res.writeHead(302, { location: "/sorry/index" }).end());
    const response = await requestThroughLease(url, {
      dispatcher: agent!,
      headers: {},
      signal: new AbortController().signal,
      maxBodyBytes: 0,
    });
    expect(response.status).toBe(302);
    expect(response.headers.location).toBe("/sorry/index");
  });
});
