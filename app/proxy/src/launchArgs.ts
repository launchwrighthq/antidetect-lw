// Engine launch args that force every byte, DNS and WebRTC, through the proxy
// with no local fallback (spec section 2.5, rules 1 and 2). A single proxy
// server and no DIRECT entry means the engine never falls back to the local
// network. --proxy-bypass-list=<-loopback> routes loopback targets through the
// proxy too. The WebRTC policy stops local and mDNS candidates from leaking.

import type { ProxyConfig } from "@antidetect/contracts";
import { resolveProxyEndpoint, type LocalEndpoint, type ResolvedProxyEndpoint } from "./proxyModel.ts";

// Chrome maps this switch to the webrtc.ip_handling_policy pref
// (chrome_command_line_pref_store.cc). The content switch
// --force-webrtc-ip-handling-policy is read only by content_shell, so Chrome
// ignores it. engine/build/verify-webrtc-policy.sh proves the switch.
export const WEBRTC_FLAG = "--webrtc-ip-handling-policy";

// Every launch path sets WEBRTC_FLAG, so WebRTC never exposes a non-proxied
// interface. The proxy check reports this policy (R31); it is not a live probe.
export function webrtcExitOnlyEnforced(): boolean {
  return true;
}

export interface LaunchArgsInput {
  proxy: ProxyConfig;
  tunnel?: LocalEndpoint;
}

export function proxyLaunchArgs(input: LaunchArgsInput): string[] {
  return endpointLaunchArgs(resolveProxyEndpoint(input.proxy, input.tunnel));
}

export function endpointLaunchArgs(endpoint: ResolvedProxyEndpoint): string[] {
  if (endpoint.proxyServer === null) {
    // A bound tunnel carries traffic and DNS. The engine still restricts WebRTC
    // to the tunnel interface so no other local address leaks.
    return [`${WEBRTC_FLAG}=default_public_interface_only`];
  }
  return [
    `--proxy-server=${endpoint.proxyServer}`,
    "--proxy-bypass-list=<-loopback>",
    `${WEBRTC_FLAG}=disable_non_proxied_udp`,
  ];
}
