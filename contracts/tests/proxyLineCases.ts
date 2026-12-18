// One line per format of ACCEPTED_FORMATS with the fields that parseProxy gives.
// The contracts test, the core test and the UI paste-field parity test share it.

import type { ParsedProxy } from "../src/proxyLine.ts";

export const PROXY_LINE_CASES: Array<{ line: string; expected: ParsedProxy }> = [
  {
    line: "http://alice:s3cret@proxy.example.com:8080",
    expected: { type: "HTTP", host: "proxy.example.com", port: 8080, username: "alice", password: "s3cret" },
  },
  {
    line: "https://gw.example.net:443",
    expected: { type: "HTTPS", host: "gw.example.net", port: 443 },
  },
  {
    line: "socks5://u7:pw7@203.0.113.7:1080",
    expected: { type: "SOCKS5", host: "203.0.113.7", port: 1080, username: "u7", password: "pw7" },
  },
  {
    line: "SOCKS5H://10.0.0.5:1080",
    expected: { type: "SOCKS5", host: "10.0.0.5", port: 1080 },
  },
  {
    line: "http://user%40corp:pa%3As%40word@1.2.3.4:3128",
    expected: { type: "HTTP", host: "1.2.3.4", port: 3128, username: "user@corp", password: "pa:s@word" },
  },
  {
    line: "203.0.113.7:3128",
    expected: { host: "203.0.113.7", port: 3128 },
  },
  {
    line: "  Proxy.Example.COM:80  ",
    expected: { host: "proxy.example.com", port: 80 },
  },
  {
    line: "[2001:db8::1]:1080",
    expected: { host: "[2001:db8::1]", port: 1080 },
  },
  {
    line: "203.0.113.8:8000:u8:pw8",
    expected: { host: "203.0.113.8", port: 8000, username: "u8", password: "pw8" },
  },
  {
    line: "us.iproyal.com:12321:pool:a:b:c",
    expected: { host: "us.iproyal.com", port: 12321, username: "pool", password: "a:b:c" },
  },
  {
    line: "alice:p@ss:word@proxy.example.com:9000",
    expected: { host: "proxy.example.com", port: 9000, username: "alice", password: "p@ss:word" },
  },
];
