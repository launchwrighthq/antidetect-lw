// Built-in "DataImpulse sticky, gated" (spec 2026-11-20-proxy-exit-gate 2.6, A2).

export const DATAIMPULSE_STICKY_GATED = String.raw`// One DataImpulse sticky session per lease. A sessid holds one exit IP for about 30 minutes
// (docs.dataimpulse.com/proxies/parameters/session-id), so the lease expires then. The exit
// gate checks each new, renewed or reused exit: IPv4 only, no VPN, proxy, Tor or hosting
// intel flag, and no block from Google or Microsoft. A failed gate or any other fault opens
// a new sessid in the same country. Every request goes through the upstream, nothing DIRECT.
var meta = {
  name: "DataImpulse sticky, gated",
  upstreamHosts: ["gw.dataimpulse.com"],
  secrets: ["dataimpulse.username", "dataimpulse.password"],
  params: { country: "us" },
  gate: { probes: ["ipv4", "intel", "google", "microsoft"] }
};

var SESSION_MINUTES = 30;

function newLease(ctx, country) {
  var cc = String(country || ctx.params.country).toLowerCase();
  return {
    type: "HTTP",
    host: "gw.dataimpulse.com",
    port: 823,
    username: ctx.secret("dataimpulse.username") + "__cr." + cc + ";sessid." + ctx.randomString(8),
    password: ctx.secret("dataimpulse.password"),
    country: cc.toUpperCase(),
    expiresAt: ctx.now() + SESSION_MINUTES * 60 * 1000
  };
}

function acquire(ctx, request) {
  ctx.log("acquire " + (request.country || ctx.params.country));
  return newLease(ctx, request.country);
}

function renew(ctx, lease, fault) {
  ctx.log("renew after " + fault + ", next sessid in " + lease.country);
  return newLease(ctx, lease.country);
}

function FindProxyForURL(url, host) {
  return "PROXY UPSTREAM";
}
`;
