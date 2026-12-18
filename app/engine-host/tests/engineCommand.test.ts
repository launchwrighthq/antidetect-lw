import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  acceptLangArg,
  asciiJson,
  buildRealEngineCommand,
  COMPACT_CONFIG_PREFIX,
  cookieImportArgs,
  extensionPolicyArgs,
  proxyRoutesArgs,
  COMPACT_CONFIG_THRESHOLD,
  deviceConfigSwitchValue,
  engineProxyArgs,
  GOOGLE_DISABLE_FLAGS,
  GOOGLE_SERVICES_OFF_FLAG,
  FORM_FILL_OFF_FLAG,
  HIDE_EXTENSIONS_FLAG,
  hostGpuBackends,
  launchGpuBackend,
  LINUX_VULKAN_ANGLE_FEATURES,
  LOAD_EXTENSION_FLAG,
  REMOVE_EXTENSION_DATA_FLAG,
  windowsCommandLineLength,
  type EngineCommand,
  type RealEngineParams,
  REMOTE_DEBUGGING_PIPE_FLAG,
} from "../src/engineCommand.ts";
import { CommandLineTooLongError, ExtensionPathError, UnsupportedProxyError } from "../src/errors.ts";
import { fakeEngineCommand } from "../src/fakeEngineCommand.ts";
import type { EngineWindow } from "../src/engineWindow.ts";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import type { ProxyConfig } from "@antidetect/contracts";

const TEST_WINDOW: EngineWindow = { title: "demo-shop", color: "#A855F7", size: null, linuxClass: null };

describe("buildRealEngineCommand", () => {
  it("passes the isolated user-data-dir and the automation socket", () => {
    const command = buildRealEngineCommand("/opt/antidetect/engine", {
      userDataDir: "/data/profiles/p1",
      socketPath: "/run/antidetect/p1.sock",
      proxy: null,
      deviceConfig: sampleDesktopConfig(),
      googleServices: false,
      hideExtensions: false,
      extraArgs: [],
      window: TEST_WINDOW,
    });
    expect(command.file).toBe("/opt/antidetect/engine");
    expect(command.args).toContain("--user-data-dir=/data/profiles/p1");
    expect(command.args).toContain("--antidetect-ipc-socket=/run/antidetect/p1.sock");
    expect(command.args).not.toContain("--proxy-server");
  });

  it("gives two engine binaries the same switch list (engine-version-updates R3)", () => {
    const params = {
      userDataDir: "/data/profiles/p1",
      socketPath: "/run/antidetect/p1.sock",
      proxy: { type: "HTTP", host: "proxy.example", port: 3128 } as ProxyConfig,
      deviceConfig: sampleDesktopConfig(),
      googleServices: false,
      hideExtensions: true,
      extraArgs: ["--no-sandbox"],
      window: TEST_WINDOW,
      platform: "linux" as const,
    };
    const older = buildRealEngineCommand("/data/engines/141.0.7390.54/chrome", params);
    const newer = buildRealEngineCommand("/data/engines/152.0.7977.54/chrome", params);
    expect(older.file).not.toBe(newer.file);
    expect(newer.args).toEqual(older.args);
    expect(newer.env).toEqual(older.env);
  });

  it("reopens the last session at every start with no restore prompt and no start URL", () => {
    const command = buildRealEngineCommand("/opt/antidetect/engine", {
      userDataDir: "/data/profiles/p1",
      socketPath: "/run/antidetect/p1.sock",
      proxy: null,
      deviceConfig: sampleDesktopConfig(),
      googleServices: true,
      hideExtensions: false,
      window: TEST_WINDOW,
      extraArgs: [],
    });
    expect(command.args).toContain("--restore-last-session");
    expect(command.args).toContain("--hide-crash-restore-bubble");
    expect(command.args.some((arg) => !arg.startsWith("--"))).toBe(false);
  });

  it("disables the field-trial testing config so the network fingerprint matches stable Chrome", () => {
    const command = buildRealEngineCommand("/opt/antidetect/engine", {
      userDataDir: "/data/profiles/p1",
      socketPath: "/run/antidetect/p1.sock",
      proxy: null,
      deviceConfig: sampleDesktopConfig(),
      googleServices: true,
      hideExtensions: false,
      extraArgs: [],
      window: TEST_WINDOW,
    });
    expect(command.args).toContain("--disable-field-trial-config");
  });

  it("passes the launched navigator.languages as the Accept-Language list", () => {
    const base = sampleDesktopConfig();
    const deviceConfig = { ...base, navigator: { ...base.navigator, languages: ["de-DE", "de", "en-US", "en"] } };
    const command = buildRealEngineCommand("/opt/antidetect/engine", {
      userDataDir: "/data/profiles/p1",
      socketPath: "/run/antidetect/p1.sock",
      proxy: null,
      deviceConfig,
      googleServices: true,
      hideExtensions: false,
      extraArgs: [],
      window: TEST_WINDOW,
    });
    expect(command.args.filter((arg) => arg.startsWith("--accept-lang="))).toEqual([
      "--accept-lang=de-DE,de,en-US,en",
    ]);
  });

  it("adds no --accept-lang for an empty language list", () => {
    expect(acceptLangArg([])).toBeNull();
    expect(acceptLangArg(["en-GB", "en"])).toBe("--accept-lang=en-GB,en");
  });

  it("carries the device config on the --antidetect-device-config switch", () => {
    const deviceConfig = sampleDesktopConfig();
    const command = buildRealEngineCommand("/opt/antidetect/engine", {
      userDataDir: "/data/profiles/p1",
      socketPath: "/run/antidetect/p1.sock",
      proxy: null,
      deviceConfig,
      googleServices: false,
      hideExtensions: false,
      extraArgs: [],
      window: TEST_WINDOW,
    });
    const switchArg = command.args.find((arg) => arg.startsWith("--antidetect-device-config="));
    expect(switchArg).toBeDefined();
    const json = switchArg!.slice("--antidetect-device-config=".length);
    expect(JSON.parse(json)).toEqual(deviceConfig);
  });

  // A Mandarin voice name of Chrome on Windows, and an astral emoji.
  const CHINESE_VOICE = "Google 國語（臺灣）";
  const EMOJI = "\u{1F600}";

  it("sends the device config as pure ASCII with non-ASCII characters escaped", () => {
    const deviceConfig = {
      ...sampleDesktopConfig(),
      voices: [{ name: `${CHINESE_VOICE} ${EMOJI}`, lang: "zh-TW", localService: false, default: false, voiceURI: CHINESE_VOICE }],
    };
    const value = deviceConfigSwitchValue(deviceConfig);
    expect(value).toMatch(/^[\x20-\x7e]*$/);
    expect(value).toContain("\\u570b\\u8a9e");
    expect(value).toContain("\\ud83d\\ude00");
    expect(JSON.parse(value)).toEqual(deviceConfig);
  });

  it("escapes each UTF-16 unit, so the escaped JSON parses to the same string", () => {
    expect(asciiJson({ v: `a${EMOJI}é` })).toBe('{"v":"a\\ud83d\\ude00\\u00e9"}');
  });

  it("sends a config above the threshold as z: and the base64 of its gzip", () => {
    const voices = Array.from({ length: 400 }, (_, i) => ({
      name: `${CHINESE_VOICE} ${i}`,
      lang: "zh-TW",
      localService: true,
      default: i === 0,
      voiceURI: `${CHINESE_VOICE} ${i}`,
    }));
    const deviceConfig = { ...sampleDesktopConfig(), voices };
    expect(asciiJson(deviceConfig).length).toBeGreaterThan(COMPACT_CONFIG_THRESHOLD);
    const value = deviceConfigSwitchValue(deviceConfig);
    expect(value.startsWith(COMPACT_CONFIG_PREFIX)).toBe(true);
    expect(value).toMatch(/^z:[A-Za-z0-9+/]+=*$/);
    const json = gunzipSync(Buffer.from(value.slice(COMPACT_CONFIG_PREFIX.length), "base64")).toString("ascii");
    expect(json).toBe(asciiJson(deviceConfig));
    expect(JSON.parse(json)).toEqual(deviceConfig);
    expect(value.length).toBeLessThan(json.length / 4);
  });

  it("adds a proxy-server flag when a proxy is set", () => {
    const command = buildRealEngineCommand("/opt/antidetect/engine", {
      userDataDir: "/data/p2",
      socketPath: "/run/p2.sock",
      proxy: { type: "SOCKS5", host: "192.0.2.2", port: 1080 },
      deviceConfig: sampleDesktopConfig(),
      googleServices: false,
      hideExtensions: false,
      extraArgs: [],
      window: TEST_WINDOW,
    });
    expect(command.args).toContain("--proxy-server=socks5://192.0.2.2:1080");
    expect(command.args).toContain("--proxy-bypass-list=<-loopback>");
    expect(command.args).toContain("--webrtc-ip-handling-policy=disable_non_proxied_udp");
  });

  it("adds no leak guard without a proxy", () => {
    const command = buildRealEngineCommand("/opt/antidetect/engine", {
      userDataDir: "/data/p2",
      socketPath: "/run/p2.sock",
      proxy: null,
      deviceConfig: sampleDesktopConfig(),
      googleServices: false,
      hideExtensions: false,
      extraArgs: [],
      window: TEST_WINDOW,
    });
    expect(command.args.some((arg) => arg.startsWith("--proxy-"))).toBe(false);
    expect(command.args.some((arg) => arg.startsWith("--webrtc-ip-handling-policy"))).toBe(false);
  });

  it("adds the Google-disable flags when Google services are off, and none when on", () => {
    const off = buildRealEngineCommand("/opt/antidetect/engine", {
      userDataDir: "/data/p3",
      socketPath: "/run/p3.sock",
      proxy: null,
      deviceConfig: sampleDesktopConfig(),
      googleServices: false,
      hideExtensions: false,
      extraArgs: [],
      window: TEST_WINDOW,
    });
    for (const flag of GOOGLE_DISABLE_FLAGS) expect(off.args).toContain(flag);
    expect(off.args).toContain("--disable-sync");
    expect(off.args).toContain("--disable-background-networking");
    expect(off.args).toContain("--disable-domain-reliability");
    expect(off.args).toContain(
      "--disable-features=OptimizationHints,NetworkTimeServiceQuerying,AimEnabled,AutofillServerCommunication," +
        "NtpOneGoogleBar,NtpMiddleSlotPromo,ZeroSuggestPrefetching,ZeroSuggestPrefetchingOnSRP,ZeroSuggestPrefetchingOnWeb," +
        "PreconnectToSearch",
    );
    expect(off.args).toContain(GOOGLE_SERVICES_OFF_FLAG);

    const on = buildRealEngineCommand("/opt/antidetect/engine", {
      userDataDir: "/data/p3",
      socketPath: "/run/p3.sock",
      proxy: null,
      deviceConfig: sampleDesktopConfig(),
      googleServices: true,
      hideExtensions: false,
      extraArgs: [],
      window: TEST_WINDOW,
    });
    for (const flag of GOOGLE_DISABLE_FLAGS) expect(on.args).not.toContain(flag);
    expect(on.args.some((arg) => arg.startsWith("--disable-features="))).toBe(false);
  });

  it("blocks no host when Google services are off, so Gmail and Google sign-in keep working", () => {
    const off = buildRealEngineCommand("/opt/antidetect/engine", {
      userDataDir: "/data/p4",
      socketPath: "/run/p4.sock",
      proxy: null,
      deviceConfig: sampleDesktopConfig(),
      googleServices: false,
      hideExtensions: false,
      extraArgs: [],
      window: TEST_WINDOW,
    });
    expect(off.args.some((arg) => arg.startsWith("--host-resolver-rules="))).toBe(false);
    expect(off.args).toContain("--disable-sync");
  });

  it("adds the hide-extensions switch only when the profile hides extensions", () => {
    const params = {
      userDataDir: "/data/p5",
      socketPath: "/run/p5.sock",
      proxy: null,
      deviceConfig: sampleDesktopConfig(),
      googleServices: false,
      extraArgs: [],
      window: TEST_WINDOW,
    };
    const hidden = buildRealEngineCommand("/opt/antidetect/engine", { ...params, hideExtensions: true });
    expect(hidden.args).toContain(HIDE_EXTENSIONS_FLAG);
    expect(HIDE_EXTENSIONS_FLAG).toBe("--antidetect-hide-extensions");

    const shown = buildRealEngineCommand("/opt/antidetect/engine", { ...params, hideExtensions: false });
    expect(shown.args).not.toContain(HIDE_EXTENSIONS_FLAG);

    const noFill = buildRealEngineCommand("/opt/antidetect/engine", { ...params, hideExtensions: false, formFill: false });
    expect(noFill.args).toContain(FORM_FILL_OFF_FLAG);
    expect(FORM_FILL_OFF_FLAG).toBe("--antidetect-form-fill-off");
    for (const formFill of [true, undefined]) {
      const fill = buildRealEngineCommand("/opt/antidetect/engine", { ...params, hideExtensions: false, formFill });
      expect(fill.args).not.toContain(FORM_FILL_OFF_FLAG);
    }
  });

  it("appends the host's extra engine arguments last", () => {
    const command = buildRealEngineCommand("/opt/antidetect/engine", {
      userDataDir: "/data/p6",
      socketPath: "/run/p6.sock",
      proxy: { type: "HTTP", host: "h", port: 8080 },
      deviceConfig: sampleDesktopConfig(),
      googleServices: true,
      hideExtensions: false,
      extraArgs: ["--no-sandbox", "--password-store=basic"],
      window: TEST_WINDOW,
    });
    expect(command.args.slice(-2)).toEqual(["--no-sandbox", "--password-store=basic"]);
  });

  it("passes the font set switch and sets FONTCONFIG_FILE for the engine process only", () => {
    const base = {
      userDataDir: "/data/profiles/p7",
      socketPath: "/run/p7.sock",
      proxy: null,
      deviceConfig: sampleDesktopConfig(),
      googleServices: true,
      hideExtensions: false,
      extraArgs: [],
      window: TEST_WINDOW,
    };
    const linux = buildRealEngineCommand("/opt/engine", {
      ...base,
      fontSet: { path: "/data/profiles/p7/antidetect-font-set.json", env: { FONTCONFIG_FILE: "/data/profiles/p7/fonts.conf" } },
    });
    expect(linux.args).toContain("--antidetect-font-set=/data/profiles/p7/antidetect-font-set.json");
    expect(linux.env).toEqual({ FONTCONFIG_FILE: "/data/profiles/p7/fonts.conf" });

    const windows = buildRealEngineCommand("/opt/engine", {
      ...base,
      fontSet: { path: "C:\\antidetect-lw\\p7\\antidetect-font-set.json", env: {} },
    });
    expect(windows.args).toContain("--antidetect-font-set=C:\\antidetect-lw\\p7\\antidetect-font-set.json");
    expect(windows.env).toBeUndefined();

    const none = buildRealEngineCommand("/opt/engine", base);
    expect(none.args.some((arg) => arg.startsWith("--antidetect-font-set"))).toBe(false);
    expect(none.env).toBeUndefined();
  });

  describe("ANGLE on Vulkan with a webgpu block on Linux", () => {
    const webgpu = { info: { vendor: "apple", architecture: "metal-3", device: "", description: "" }, features: [], limits: {} };
    const base = {
      userDataDir: "/data/p8",
      socketPath: "/run/p8.sock",
      proxy: null,
      googleServices: true,
      hideExtensions: false,
      extraArgs: [],
      window: TEST_WINDOW,
    };
    const features = (args: readonly string[]) => args.filter((arg) => arg.startsWith("--enable-features="));

    it("adds the features on Linux when the config claims a WebGPU adapter", () => {
      const command = buildRealEngineCommand("/opt/engine", { ...base, deviceConfig: { ...sampleDesktopConfig(), webgpu }, platform: "linux" });
      expect(features(command.args)).toEqual([`--enable-features=${LINUX_VULKAN_ANGLE_FEATURES}`]);
    });

    it("adds nothing without a webgpu block, where the engine leaves Vulkan off", () => {
      const config = { ...sampleDesktopConfig() };
      delete config.webgpu;
      const command = buildRealEngineCommand("/opt/engine", { ...base, deviceConfig: config, platform: "linux" });
      expect(features(command.args)).toEqual([]);
    });

    it("adds nothing on Windows and macOS", () => {
      for (const platform of ["win32", "darwin"] as const) {
        const command = buildRealEngineCommand("/opt/engine", { ...base, deviceConfig: { ...sampleDesktopConfig(), webgpu }, platform });
        expect(features(command.args)).toEqual([]);
      }
    });

    it("merges into an --enable-features copy from the host arguments", () => {
      const command = buildRealEngineCommand("/opt/engine", {
        ...base,
        extraArgs: ["--enable-features=Foo"],
        deviceConfig: { ...sampleDesktopConfig(), webgpu },
        platform: "linux",
      });
      expect(features(command.args)).toEqual([`--enable-features=Foo,${LINUX_VULKAN_ANGLE_FEATURES}`]);
    });

    it("adds the Vulkan driver filter only to a launch on the vulkan backend", () => {
      const vulkanEnv = { VK_LOADER_DRIVERS_SELECT: "*intel*" };
      const fontSet = { path: "/data/p8/fonts.json", env: { FONTCONFIG_FILE: "/data/p8/fonts.conf" } };
      const vulkan = buildRealEngineCommand("/opt/engine", {
        ...base,
        fontSet,
        vulkanEnv,
        deviceConfig: { ...sampleDesktopConfig(), webgpu },
        platform: "linux",
      });
      expect(vulkan.env).toEqual({ ...fontSet.env, ...vulkanEnv });
      const config = { ...sampleDesktopConfig() };
      delete config.webgpu;
      expect(buildRealEngineCommand("/opt/engine", { ...base, vulkanEnv, deviceConfig: config, platform: "linux" }).env).toBeUndefined();
      const windows = { ...base, vulkanEnv, deviceConfig: { ...sampleDesktopConfig(), webgpu }, platform: "win32" as const };
      expect(buildRealEngineCommand("/opt/engine", windows).env).toBeUndefined();
    });

    it("names the backend that the host probe records for each launch", () => {
      expect(hostGpuBackends("linux")).toEqual(["default", "vulkan"]);
      expect(launchGpuBackend("linux", true)).toBe("vulkan");
      expect(launchGpuBackend("linux", false)).toBe("default");
      for (const platform of ["win32", "darwin"] as const) {
        expect(hostGpuBackends(platform)).toEqual(["default"]);
        expect(launchGpuBackend(platform, true)).toBe("default");
      }
    });
  });
});

describe("engineProxyArgs", () => {
  it("maps http, https and socks5 to a proxy-server flag with both leak guards", () => {
    for (const [type, scheme] of [["HTTP", "http"], ["HTTPS", "https"], ["SOCKS5", "socks5"]] as const) {
      expect(engineProxyArgs({ type, host: "h", port: 8080 })).toEqual([
        `--proxy-server=${scheme}://h:8080`,
        "--proxy-bypass-list=<-loopback>",
        "--webrtc-ip-handling-policy=disable_non_proxied_udp",
      ]);
    }
  });

  it("refuses SSH and WireGuard, which need a local tunnel first", () => {
    const ssh: ProxyConfig = { type: "SSH", host: "h", port: 22 };
    const wireguard: ProxyConfig = { type: "WIREGUARD", host: "h", port: 51820 };
    expect(() => engineProxyArgs(ssh)).toThrow(UnsupportedProxyError);
    expect(() => engineProxyArgs(wireguard)).toThrow(UnsupportedProxyError);
  });
});

describe("buildRealEngineCommand for a hidden launch (R4)", () => {
  const webgpu = { info: { vendor: "intel", architecture: "xe-lpg", device: "", description: "" }, features: [], limits: {} };
  const hiddenDisplay = {
    waylandDisplay: "/run/user/1000/antidetect-hidden-ab12",
    busAddress: "unix:path=/run/user/1000/antidetect-lw/hidden-ab12/bus",
  };
  const base = {
    userDataDir: "/data/profiles/p1",
    socketPath: "/run/user/1000/antidetect-lw/p1.sock",
    proxy: null,
    googleServices: false,
    hideExtensions: true,
    window: { ...TEST_WINDOW, size: { width: 1920, height: 1040 } },
    extraArgs: ["--no-sandbox", "--ozone-platform=x11"],
    platform: "linux" as const,
    vulkanEnv: { VK_LOADER_DRIVERS_SELECT: "*intel*" },
  };

  for (const backend of ["default", "vulkan"] as const) {
    it(`keeps every visible switch and runs on the private Wayland socket, ${backend} backend`, () => {
      const config = sampleDesktopConfig();
      if (backend === "vulkan") config.webgpu = webgpu;
      else delete config.webgpu;
      const visible = buildRealEngineCommand("/opt/engine", { ...base, deviceConfig: config });
      const hidden = buildRealEngineCommand("/opt/engine", { ...base, deviceConfig: config, hiddenDisplay });

      expect(hidden.args).toEqual([
        ...visible.args.filter((arg) => arg !== "--ozone-platform=x11"),
        "--ozone-platform=wayland",
      ]);
      expect(hidden.args.filter((arg) => arg.startsWith("--ozone-platform="))).toEqual(["--ozone-platform=wayland"]);
      expect(hidden.env).toEqual({
        ...visible.env,
        WAYLAND_DISPLAY: "/run/user/1000/antidetect-hidden-ab12",
        DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/antidetect-lw/hidden-ab12/bus",
      });
      expect(hidden.unsetEnv).toEqual(expect.arrayContaining(["DISPLAY", "XAUTHORITY", "WAYLAND_SOCKET"]));
      expect(visible.unsetEnv).toBeUndefined();
    });
  }

  it("passes an absolute WAYLAND_DISPLAY, so Chrome cannot fall back to wayland-0", () => {
    const command = buildRealEngineCommand("/opt/engine", { ...base, deviceConfig: sampleDesktopConfig(), hiddenDisplay });
    expect(command.env!.WAYLAND_DISPLAY!.startsWith("/")).toBe(true);
  });

  it("adds the software WebGL switches for a no-GPU hidden launch, and a GPU launch keeps them off (R3)", () => {
    const config = sampleDesktopConfig();
    const software = buildRealEngineCommand("/opt/engine", { ...base, deviceConfig: config, hiddenDisplay: { ...hiddenDisplay, software: true } });
    const gpu = buildRealEngineCommand("/opt/engine", { ...base, deviceConfig: config, hiddenDisplay });
    expect(software.args).toContain("--disable-gpu");
    expect(software.args).toContain("--enable-unsafe-swiftshader");
    expect(software.args.filter((arg) => arg.startsWith("--ozone-platform="))).toEqual(["--ozone-platform=wayland"]);
    expect(gpu.args).not.toContain("--disable-gpu");
    expect(gpu.args).not.toContain("--enable-unsafe-swiftshader");
  });

  it("keeps the default backend in software even with a webgpu config (spec 2.3)", () => {
    const config = sampleDesktopConfig();
    config.webgpu = webgpu;
    const software = buildRealEngineCommand("/opt/engine", { ...base, deviceConfig: config, hiddenDisplay: { ...hiddenDisplay, software: true } });
    expect(software.args.join(" ")).not.toContain("VulkanFromANGLE");
  });
});

describe("buildRealEngineCommand with extensions (D1, R1, R22)", () => {
  const base = {
    userDataDir: "/data/profiles/p1",
    socketPath: "/run/p1.sock",
    proxy: null,
    deviceConfig: sampleDesktopConfig(),
    googleServices: false,
    hideExtensions: true,
    window: TEST_WINDOW,
    extraArgs: ["--no-sandbox"],
    platform: "linux" as const,
  };
  const folderA = "/data/extensions/aaaabbbbccccddddeeeeffffgggghhhh/1.2.0";
  const folderP = "/data/extensions/ppppoooonnnnmmmmllllkkkkjjjjiiii/0.9.1";

  it("an empty list adds no --load-extension and no purge switch", () => {
    const command = buildRealEngineCommand("/opt/engine", { ...base, extensions: [], removeExtensionData: [] });
    expect(command.args.some((arg) => arg.startsWith(LOAD_EXTENSION_FLAG))).toBe(false);
    expect(command.args.some((arg) => arg.startsWith(REMOVE_EXTENSION_DATA_FLAG))).toBe(false);
    expect(command.args).toEqual(buildRealEngineCommand("/opt/engine", base).args);
  });

  it("two folders give one switch with both paths in order, before the host arguments", () => {
    const command = buildRealEngineCommand("/opt/engine", { ...base, extensions: [folderA, folderP] });
    const switches = command.args.filter((arg) => arg.startsWith(LOAD_EXTENSION_FLAG));
    expect(switches).toEqual([`--load-extension=${folderA},${folderP}`]);
    expect(command.args.indexOf(switches[0]!)).toBeLessThan(command.args.indexOf("--no-sandbox"));
  });

  it("ids add one --antidetect-remove-extension-data switch", () => {
    const ids = ["aaaabbbbccccddddeeeeffffgggghhhh", "ppppoooonnnnmmmmllllkkkkjjjjiiii"];
    const command = buildRealEngineCommand("/opt/engine", { ...base, removeExtensionData: ids });
    expect(command.args.filter((arg) => arg.startsWith(REMOVE_EXTENSION_DATA_FLAG))).toEqual([
      `--antidetect-remove-extension-data=${ids.join(",")}`,
    ]);
  });

  it("a folder with a comma fails and names the path", () => {
    const bad = "/data/ext,ra/aaaabbbbccccddddeeeeffffgggghhhh/1.0.0";
    const build = () => buildRealEngineCommand("/opt/engine", { ...base, extensions: [folderA, bad] });
    expect(build).toThrow(ExtensionPathError);
    expect(build).toThrow(bad);
  });

  it("on Windows, a command line over 32767 characters fails and names the extension count", () => {
    const folders = Array.from({ length: 400 }, (_, index) => `C:\\Users\\user\\AppData\\Local\\antidetect-lw\\extensions\\${"a".repeat(32)}\\${index}.0.0`);
    const build = () => buildRealEngineCommand("C:\\antidetect-lw\\engine\\chrome.exe", { ...base, platform: "win32", extensions: folders });
    expect(build).toThrow(CommandLineTooLongError);
    expect(build).toThrow(/400 extensions/);
    expect(() =>
      buildRealEngineCommand("C:\\antidetect-lw\\engine\\chrome.exe", { ...base, platform: "win32", extensions: folders.slice(0, 20) }),
    ).not.toThrow();
    expect(() => buildRealEngineCommand("/opt/engine", { ...base, extensions: folders })).not.toThrow();
  });

  it("a profile with no extensions launches with the recorded argument list of before the change (R22)", () => {
    const fixture = JSON.parse(readFileSync(new URL("./fixtures/real-engine-command-no-extensions.json", import.meta.url), "utf8")) as {
      enginePath: string;
      params: RealEngineParams;
      command: EngineCommand;
    };
    expect(buildRealEngineCommand(fixture.enginePath, fixture.params)).toEqual(fixture.command);
    expect(buildRealEngineCommand(fixture.enginePath, { ...fixture.params, extensions: [], removeExtensionData: [] })).toEqual(
      fixture.command,
    );
  });
});

describe("windowsCommandLineLength", () => {
  it("counts each argument as libuv quotes it, joined by spaces", () => {
    expect(windowsCommandLineLength("a.exe", ["--x=1"])).toBe("a.exe --x=1".length);
    expect(windowsCommandLineLength("a.exe", ["two words", ""])).toBe('a.exe "two words" ""'.length);
    expect(windowsCommandLineLength("a.exe", ['{"k":"v"}'])).toBe('a.exe "{\\"k\\":\\"v\\"}"'.length);
    expect(windowsCommandLineLength("a.exe", ["C:\\dir with space\\"])).toBe('a.exe "C:\\dir with space\\\\"'.length);
  });
});

describe("the startup cookie import switch (cookie-import spec 2.5)", () => {
  const params = {
    userDataDir: "/data/profiles/p1",
    socketPath: "/run/antidetect/p1.sock",
    proxy: null,
    googleServices: true,
    hideExtensions: false,
    window: TEST_WINDOW,
    extraArgs: [],
  };

  it("passes the handoff file to the real engine only when one is named", () => {
    const withImport = buildRealEngineCommand("/opt/engine", { ...params, deviceConfig: sampleDesktopConfig(), cookieImportPath: "/run/antidetect/p1-cookies.json" });
    const without = buildRealEngineCommand("/opt/engine", { ...params, deviceConfig: sampleDesktopConfig() });
    expect(withImport.args).toContain("--antidetect-cookie-import=/run/antidetect/p1-cookies.json");
    expect(without.args.some((arg) => arg.startsWith("--antidetect-cookie-import"))).toBe(false);
  });

  it("passes the same switch to the fake engine", () => {
    expect(fakeEngineCommand("/run/p1.sock", cookieImportArgs("/run/p1-cookies.json")).args.slice(1)).toEqual([
      "--socket",
      "/run/p1.sock",
      "--antidetect-cookie-import=/run/p1-cookies.json",
    ]);
    expect(fakeEngineCommand("/run/p1.sock").args.slice(1)).toEqual(["--socket", "/run/p1.sock"]);
  });
});

describe("the extension policy switch (extension-settings spec 2.7)", () => {
  const params = {
    userDataDir: "/data/profiles/p1",
    socketPath: "/run/antidetect/p1.sock",
    proxy: null,
    googleServices: true,
    hideExtensions: false,
    window: TEST_WINDOW,
    extraArgs: [],
  };

  it("passes the policy file to the real engine only when one is named", () => {
    const withPolicy = buildRealEngineCommand("/opt/engine", {
      ...params,
      deviceConfig: sampleDesktopConfig(),
      extensionPolicyPath: "/data/profiles/p1/extension-policy.json",
    });
    const without = buildRealEngineCommand("/opt/engine", { ...params, deviceConfig: sampleDesktopConfig() });
    expect(withPolicy.args).toContain("--antidetect-extension-policy=/data/profiles/p1/extension-policy.json");
    expect(without.args.some((arg) => arg.startsWith("--antidetect-extension-policy"))).toBe(false);
    expect(extensionPolicyArgs(undefined)).toEqual([]);
  });
});

describe("the proxy routes switch (tab-and-domain-proxy spec 2.4)", () => {
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/real-engine-command-no-extensions.json", import.meta.url), "utf8")) as {
    enginePath: string;
    params: RealEngineParams;
    command: EngineCommand;
  };
  const proxyRoutesPath = "/run/antidetect/p1-routes.json";

  it("adds one switch and changes no other argument, and a profile with no rule keeps the recorded list (R5)", () => {
    const command = buildRealEngineCommand(fixture.enginePath, { ...fixture.params, proxyRoutesPath });
    const added = `--antidetect-proxy-routes=${proxyRoutesPath}`;
    expect(command.args).toContain(added);
    expect({ ...command, args: command.args.filter((arg) => arg !== added) }).toEqual(fixture.command);
    expect(buildRealEngineCommand(fixture.enginePath, { ...fixture.params, proxyRoutesPath: undefined })).toEqual(fixture.command);
    expect(proxyRoutesArgs(undefined)).toEqual([]);
  });

  it("gives a headless run no routes", () => {
    const headless = { ...fixture.params, headless: true as const };
    expect(buildRealEngineCommand(fixture.enginePath, { ...headless, proxyRoutesPath })).toEqual(
      buildRealEngineCommand(fixture.enginePath, headless),
    );
  });
});

describe("buildRealEngineCommand and the CDP switch (automation-port R1, R3)", () => {
  function command(cdp: boolean | undefined, extraArgs: readonly string[] = []) {
    return buildRealEngineCommand("/opt/antidetect/engine", {
      userDataDir: "/data/profiles/p1",
      socketPath: "/run/antidetect/p1.sock",
      proxy: null,
      deviceConfig: sampleDesktopConfig(),
      googleServices: true,
      hideExtensions: false,
      window: TEST_WINDOW,
      extraArgs,
      ...(cdp === undefined ? {} : { cdp }),
    });
  }

  const devtoolsArgs = (args: readonly string[]) => args.filter((arg) => arg.startsWith("--remote-debugging-"));

  it("adds no DevTools switch and no pipe with the switch off", () => {
    for (const off of [false, undefined]) {
      const built = command(off);
      expect(devtoolsArgs(built.args)).toEqual([]);
      expect(built.cdpPipe).toBeUndefined();
    }
  });

  it("adds --remote-debugging-pipe and asks the spawner for the pipe with the switch on", () => {
    const built = command(true);
    expect(devtoolsArgs(built.args)).toEqual([REMOTE_DEBUGGING_PIPE_FLAG]);
    expect(REMOTE_DEBUGGING_PIPE_FLAG).toBe("--remote-debugging-pipe");
    expect(built.cdpPipe).toBe(true);
  });

  it("never passes a --remote-debugging-port from the host arguments", () => {
    const extra = ["--no-sandbox", "--remote-debugging-port=9222", "--remote-debugging-address=127.0.0.1"];
    expect(devtoolsArgs(command(false, extra).args)).toEqual([]);
    expect(devtoolsArgs(command(true, extra).args)).toEqual([REMOTE_DEBUGGING_PIPE_FLAG]);
    expect(command(false, extra).args).toContain("--no-sandbox");
  });

  it("keeps the pipe on a hidden launch", () => {
    const built = buildRealEngineCommand("/opt/antidetect/engine", {
      userDataDir: "/data/profiles/p1",
      socketPath: "/run/antidetect/p1.sock",
      proxy: null,
      deviceConfig: sampleDesktopConfig(),
      googleServices: true,
      hideExtensions: false,
      window: TEST_WINDOW,
      extraArgs: [],
      hiddenDisplay: { waylandDisplay: "/run/user/1000/antidetect-hidden-1", busAddress: "unix:path=/x/bus" },
      cdp: true,
    });
    expect(built.args).toContain(REMOTE_DEBUGGING_PIPE_FLAG);
    expect(built.cdpPipe).toBe(true);
  });
});
