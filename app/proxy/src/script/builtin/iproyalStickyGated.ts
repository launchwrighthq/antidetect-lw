// Built-in "IPRoyal sticky, gated" (spec 2026-11-20-proxy-exit-gate 2.6, D5).

export const IPROYAL_STICKY_GATED = String.raw`// One IPRoyal sticky session per lease, 24 hours by default. The exit gate checks each
// new, renewed or reused exit: IPv4 only, no VPN, proxy, Tor or hosting intel flag, and
// no block from Google or Microsoft. A failed gate or any other fault opens a new session
// in the same country. Every request goes through the upstream, nothing DIRECT.
var meta = {
  name: "IPRoyal sticky, gated",
  upstreamHosts: ["geo.iproyal.com"],
  secrets: ["iproyal.username", "iproyal.password"],
  params: { country: "us", lifetimeMinutes: 1440 },
  gate: { probes: ["ipv4", "intel", "google", "microsoft"] }
};

function lifetimeParam(minutes) {
  return minutes % 60 === 0 ? (minutes / 60) + "h" : minutes + "m";
}

function newLease(ctx, country) {
  var minutes = Number(ctx.params.lifetimeMinutes);
  var cc = String(country || ctx.params.country).toLowerCase();
  return {
    type: "HTTP",
    host: "geo.iproyal.com",
    port: 12321,
    username: ctx.secret("iproyal.username"),
    password: ctx.secret("iproyal.password") + "_country-" + cc + "_session-" + ctx.randomString(8) +
      "_lifetime-" + lifetimeParam(minutes),
    country: cc.toUpperCase(),
    expiresAt: ctx.now() + minutes * 60 * 1000
  };
}

function acquire(ctx, request) {
  ctx.log("acquire " + (request.country || ctx.params.country));
  return newLease(ctx, request.country);
}

function renew(ctx, lease, fault) {
  ctx.log("renew after " + fault + ", next session in " + lease.country);
  return newLease(ctx, lease.country);
}

function FindProxyForURL(url, host) {
  return "PROXY UPSTREAM";
}
`;
