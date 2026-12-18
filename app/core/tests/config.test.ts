import { describe, expect, it } from "vitest";
import { resolveConfig } from "../src/config.ts";

// The bind host of the daemon (server-no-gpu spec 2.5, R5). main.ts passes
// ANTIDETECT_HOST here; unset keeps the loopback bind.
describe("resolveConfig host", () => {
  it("binds 0.0.0.0 when host is set, so worker containers reach the daemon", () => {
    expect(resolveConfig({ dataDir: "/data", host: "0.0.0.0" }).host).toBe("0.0.0.0");
  });

  it("binds 127.0.0.1 when host is unset", () => {
    expect(resolveConfig({ dataDir: "/data" }).host).toBe("127.0.0.1");
    expect(resolveConfig({ dataDir: "/data", host: undefined }).host).toBe("127.0.0.1");
  });
});

// The server image bakes the font store outside the data volume (server-no-gpu
// spec D10, R13). main.ts passes ANTIDETECT_FONT_STORE here.
describe("resolveConfig font store", () => {
  it("uses the given font store", () => {
    expect(resolveConfig({ dataDir: "/data", fontStoreDir: "/opt/antidetect/fonts" }).fontStoreDir).toBe(
      "/opt/antidetect/fonts",
    );
  });

  it("falls back to <dataRoot>/fonts when unset or empty", () => {
    expect(resolveConfig({ dataDir: "/data" }).fontStoreDir).toBe("/data/fonts");
    expect(resolveConfig({ dataDir: "/data", fontStoreDir: "" }).fontStoreDir).toBe("/data/fonts");
  });
});
