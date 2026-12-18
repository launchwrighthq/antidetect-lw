// The private font set of a launch (hardware-leaks spec 2.4, D4, D5): the OS key
// map, the operator font store manifest, the selected files, the switch JSON and,
// on a Linux host, the private fontconfig file. A temporary store stands in for
// ~/.antidetect-lw/fonts; the font files are empty placeholders.

import { lstat, mkdir, mkdtemp, readFile, readlink, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DeviceConfig } from "@antidetect/contracts";
import type { EngineHost, EngineLaunchOptions } from "@antidetect/engine-host";
import { sampleDesktopConfig, sampleMobileConfig } from "@antidetect/fake-engine";
import type { BrowserProfile, ProfileStore } from "@antidetect/profiles";
import {
  createSessionManager,
  fontStoreKeyFor,
  fontStoreKeys,
  launchFontSet,
  osKeyFor,
  readFontManifest,
  type DeviceDb,
} from "../src/index.ts";

function withPlatform(config: DeviceConfig, platform: string, platformVersion: string): DeviceConfig {
  const userAgentData = { ...config.navigator.userAgentData, platform, platformVersion };
  return { ...config, navigator: { ...config.navigator, userAgentData } };
}

describe("osKeyFor", () => {
  const desktop = sampleDesktopConfig();
  it.each([
    ["Windows", "10.0.0", "windows-10"],
    ["Windows", "1.0.0", "windows-10"],
    ["Windows", "0.3.0", null],
    ["Windows", "12.9.0", null],
    ["Windows", "13.0.0", "windows-11"],
    ["Windows", "19.0.0", "windows-11"],
    ["macOS", "12.7.6", "macos-12"],
    ["macOS", "15.6.1", "macos-15"],
    ["macOS", "26.0.0", null],
    ["Linux", "", "ubuntu-24.04"],
    ["Android", "11.0.0", "android-11"],
    ["Android", "16.0.0", "android-16"],
    ["Android", "10.0.0", null],
    ["iOS", "18.0.0", null],
  ])("maps %s %s to %s", (platform, version, key) => {
    expect(osKeyFor(withPlatform(desktop, platform, version))).toBe(key);
  });
});

describe("fontStoreKeyFor", () => {
  it("gives a vendor Android key the font folder of its Android version", () => {
    const phone = withPlatform(sampleMobileConfig(), "Android", "14.0.0");
    const samsung = {
      ...phone,
      navigator: { ...phone.navigator, userAgentData: { ...phone.navigator.userAgentData, model: "SM-S921B" } },
    };
    expect(osKeyFor(samsung)).toBe("android-14-samsung");
    expect(fontStoreKeyFor(samsung)).toBe("android-14");
  });

  it("keeps every other key", () => {
    expect(fontStoreKeyFor(withPlatform(sampleDesktopConfig(), "Windows", "19.0.0"))).toBe("windows-11");
  });
});

describe("the operator font store", () => {
  let dir: string;
  let store: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-fonts-"));
    store = join(dir, "fonts");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function addOs(osKey: string, files: Array<{ file: string; families: string[] }>): Promise<string> {
    const osDir = join(store, osKey);
    await mkdir(osDir, { recursive: true });
    for (const entry of files) {
      if (!entry.file.includes("/")) await writeFile(join(osDir, entry.file), "");
    }
    const manifest = {
      osKey,
      sourceHost: "windows-desktop",
      sourceOsVersion: "Windows 11 Pro 26200",
      collectedAt: "2026-11-20T00:00:00Z",
      license: "Microsoft, vendor license",
      files,
    };
    await writeFile(join(osDir, "manifest.json"), JSON.stringify(manifest));
    return osDir;
  }

  function windowsDevice(): DeviceConfig {
    return {
      ...withPlatform(sampleDesktopConfig(), "Windows", "15.0.0"),
      fonts: ["Arial", "Calibri", "Segoe UI"],
      emojiFamily: "Segoe UI Emoji",
      genericFonts: { sansSerif: "Arial", serif: "Times New Roman", monospace: "Consolas", systemUi: "Segoe UI" },
    };
  }

  const WINDOWS_FILES = [
    { file: "arial.ttf", families: ["Arial"] },
    { file: "calibri.ttf", families: ["Calibri"] },
    { file: "segoeui.ttf", families: ["Segoe UI"] },
    { file: "seguiemj.ttf", families: ["Segoe UI Emoji"] },
    { file: "times.ttf", families: ["Times New Roman"] },
    { file: "consola.ttf", families: ["Consolas"] },
    { file: "comic.ttf", families: ["Comic Sans MS"] },
    { file: "cambria.ttc", families: ["Cambria", "Cambria Math"] },
  ];

  it("lists the OS keys whose folder holds a manifest, and none for a missing store", async () => {
    expect(await fontStoreKeys(store)).toEqual([]);
    await addOs("windows-11", WINDOWS_FILES);
    await mkdir(join(store, "macos-15"), { recursive: true });
    expect(await fontStoreKeys(store)).toEqual(["windows-11"]);
  });

  it("refuses a manifest with a path in a file name, naming the manifest and the fix", async () => {
    await addOs("windows-11", [{ file: "../../etc/passwd", families: ["Arial"] }]);
    await expect(readFontManifest(store, "windows-11")).rejects.toThrow(
      /windows-11\/manifest\.json is invalid: file "\.\.\/\.\.\/etc\/passwd" is not a plain file name.*collect-os-fonts\.sh/,
    );
  });

  it("writes the switch JSON with the listed, emoji and generic files only, and a Linux fonts.conf", async () => {
    const osDir = await addOs("windows-11", WINDOWS_FILES);
    const userDataDir = join(dir, "profiles", "p1");

    const fontSet = await launchFontSet(windowsDevice(), userDataDir, { storeDir: store, platform: "linux" });

    expect(fontSet).not.toBeNull();
    const json = JSON.parse(await readFile(fontSet!.path, "utf8"));
    expect(fontSet!.path).toBe(join(userDataDir, "antidetect-font-set.json"));
    expect(json.osKey).toBe("windows-11");
    expect(json.families).toEqual(["Arial", "Calibri", "Segoe UI"]);
    expect(json.files).toEqual(
      ["arial.ttf", "calibri.ttf", "segoeui.ttf", "seguiemj.ttf", "times.ttf", "consola.ttf"].map((file) => join(osDir, file)),
    );

    const confPath = join(userDataDir, "fonts.conf");
    expect(fontSet!.env).toEqual({ FONTCONFIG_FILE: confPath });
    const conf = await readFile(confPath, "utf8");
    const linkDir = join(userDataDir, "antidetect-fonts");
    expect(conf).toContain(`<dir>${linkDir}</dir>`);
    expect(conf).toContain(`<cachedir>${join(userDataDir, "antidetect-fontconfig-cache")}</cachedir>`);
    expect(conf).not.toMatch(/<include|\/usr\/share\/fonts|\/etc\/fonts/);
    expect(conf).toContain('<alias binding="same"><family>sans-serif</family><prefer><family>Arial</family></prefer></alias>');
    expect(conf).toContain("<family>system-ui</family><prefer><family>Segoe UI</family>");
    expect(conf).toContain('<alias binding="same"><family>sans</family><prefer><family>Segoe UI</family></prefer></alias>');
    // A strong alias of a name Skia does not treat as a fallback shows a page a font.
    expect(conf).not.toMatch(/<family>(mono|sans serif)<\/family>/);
    expect(conf).toContain("<family>emoji</family><prefer><family>Segoe UI Emoji</family>");
    expect(conf).toContain('<edit name="hintstyle" mode="assign"><const>hintslight</const></edit>');

    const links = (await readdir(linkDir)).sort();
    expect(links).toEqual(["arial.ttf", "calibri.ttf", "consola.ttf", "segoeui.ttf", "seguiemj.ttf", "times.ttf"]);
    expect((await lstat(join(linkDir, "arial.ttf"))).isSymbolicLink()).toBe(true);
    expect(await readlink(join(linkDir, "arial.ttf"))).toBe(join(osDir, "arial.ttf"));
  });

  it("appends the UI face weakly to a named lookup of the window UI, before the aliases, and not to a Skia lookup", async () => {
    await addOs("windows-11", WINDOWS_FILES);
    const userDataDir = join(dir, "profiles", "p10");

    await launchFontSet(windowsDevice(), userDataDir, { storeDir: store, platform: "linux" });

    const conf = await readFile(join(userDataDir, "fonts.conf"), "utf8");
    const rule =
      '<match target="pattern"><test qual="any" name="family" compare="not_eq"><string>no-family</string></test>' +
      '<test qual="all" name="fontwrapper" compare="not_eq"><string>SFNT</string></test>' +
      '<edit name="family" mode="append_last" binding="weak"><string>Segoe UI</string></edit></match>';
    expect(conf).toContain(rule);
    expect(conf).not.toContain("<string></string>");
    expect(conf.indexOf(rule)).toBeLessThan(conf.indexOf("<alias"));
  });

  it("binds each desktop interface family to the UI face, so a Skia lookup of the window UI finds it", async () => {
    await addOs("windows-11", WINDOWS_FILES);
    const userDataDir = join(dir, "profiles", "p12");

    await launchFontSet(windowsDevice(), userDataDir, { storeDir: store, platform: "linux" });

    const conf = await readFile(join(userDataDir, "fonts.conf"), "utf8");
    for (const family of ["Ubuntu Sans", "Adwaita Sans", "Noto Sans", "Cantarell", "DejaVu Sans"]) {
      expect(conf).toContain(`<alias binding="same"><family>${family}</family><prefer><family>Segoe UI</family></prefer></alias>`);
    }
  });

  it("leaves a desktop family alone when the device set lists it", async () => {
    await addOs("windows-11", WINDOWS_FILES);
    const userDataDir = join(dir, "profiles", "p13");
    const device = windowsDevice();

    await launchFontSet({ ...device, fonts: [...device.fonts, "Noto Sans"] }, userDataDir, { storeDir: store, platform: "linux" });

    const conf = await readFile(join(userDataDir, "fonts.conf"), "utf8");
    expect(conf).not.toContain("<family>Noto Sans</family><prefer>");
    expect(conf).toContain("<family>Ubuntu Sans</family><prefer><family>Segoe UI</family>");
  });

  it("appends no UI face for a device without generic fonts", async () => {
    await addOs("windows-11", WINDOWS_FILES);
    const userDataDir = join(dir, "profiles", "p11");
    await launchFontSet({ ...windowsDevice(), genericFonts: undefined }, userDataDir, { storeDir: store, platform: "linux" });
    expect(await readFile(join(userDataDir, "fonts.conf"), "utf8")).not.toContain("fontwrapper");
  });

  it("replaces the links of an earlier launch when the device changes", async () => {
    await addOs("windows-11", WINDOWS_FILES);
    const userDataDir = join(dir, "profiles", "p2");
    await launchFontSet(windowsDevice(), userDataDir, { storeDir: store, platform: "linux" });
    await launchFontSet({ ...windowsDevice(), fonts: ["Comic Sans MS"], emojiFamily: undefined, genericFonts: undefined }, userDataDir, {
      storeDir: store,
      platform: "linux",
    });
    expect(await readdir(join(userDataDir, "antidetect-fonts"))).toEqual(["comic.ttf"]);
  });

  it("binds a listed family with no file to the stand-in family of the manifest", async () => {
    const osDir = join(store, "ubuntu-24.04");
    await mkdir(osDir, { recursive: true });
    await writeFile(join(osDir, "LiberationSans-Regular.ttf"), "");
    await writeFile(join(osDir, "Ubuntu-R.ttf"), "");
    await writeFile(
      join(osDir, "manifest.json"),
      JSON.stringify({
        osKey: "ubuntu-24.04",
        aliases: { Arial: "Liberation Sans", "MS Gothic": "Noto Sans CJK JP" },
        files: [
          { file: "LiberationSans-Regular.ttf", families: ["Liberation Sans"] },
          { file: "Ubuntu-R.ttf", families: ["Ubuntu"] },
        ],
      }),
    );
    const linux: DeviceConfig = { ...withPlatform(sampleDesktopConfig(), "Linux", ""), fonts: ["Arial"] };
    const userDataDir = join(dir, "profiles", "p8");

    const fontSet = await launchFontSet(linux, userDataDir, { storeDir: store, platform: "linux" });

    expect(JSON.parse(await readFile(fontSet!.path, "utf8")).files).toEqual([join(osDir, "LiberationSans-Regular.ttf")]);
    const conf = await readFile(join(userDataDir, "fonts.conf"), "utf8");
    expect(conf).toContain("<family>Arial</family><prefer><family>Liberation Sans</family>");
    expect(conf).not.toContain("MS Gothic");
  });

  it("turns an Android style alias into its family at the style weight and width, and orders emoji fallback", async () => {
    const osDir = join(store, "android-14");
    await mkdir(osDir, { recursive: true });
    const files = [
      { file: "Roboto-Regular.ttf", families: ["Roboto", "arial"] },
      { file: "NotoColorEmoji.ttf", families: ["Noto Color Emoji"] },
      { file: "NotoColorEmojiFlags.ttf", families: ["Noto Color Emoji Flags"] },
      { file: "NotoSansSymbols-Regular-Subsetted2.ttf", families: ["Noto Sans Symbols"] },
      { file: "NotoSansSymbols-Regular-Subsetted.ttf", families: ["Noto Sans Symbols"] },
    ];
    for (const { file } of files) await writeFile(join(osDir, file), "");
    await writeFile(
      join(osDir, "manifest.json"),
      JSON.stringify({
        osKey: "android-14",
        aliases: { "sans-serif-thin": "Roboto Thin", "sans-serif-condensed": "Roboto Condensed", arial: "sans-serif" },
        styles: {
          "Roboto Thin": { family: "Roboto", weight: 100, width: 100 },
          "Roboto Condensed": { family: "Roboto", width: 75 },
        },
        emojiFallback: [
          { file: "NotoColorEmoji.ttf", lang: "und-Zsye", family: "Noto Color Emoji" },
          { file: "NotoColorEmojiFlags.ttf", lang: "und-Zsye", family: "Noto Color Emoji Flags" },
          { file: "NotoSansSymbols-Regular-Subsetted2.ttf", lang: "und-Zsym", family: "Noto Sans Symbols" },
        ],
        files,
      }),
    );
    const phone: DeviceConfig = {
      ...withPlatform(sampleMobileConfig(), "Android", "14.0.0"),
      fonts: ["arial", "sans-serif-thin"],
      emojiFamily: "Noto Color Emoji",
      genericFonts: undefined,
    };
    const userDataDir = join(dir, "profiles", "p9");

    const fontSet = await launchFontSet(phone, userDataDir, { storeDir: store, platform: "linux" });

    expect(JSON.parse(await readFile(fontSet!.path, "utf8")).files).toEqual(
      ["Roboto-Regular.ttf", "NotoColorEmoji.ttf", "NotoColorEmojiFlags.ttf", "NotoSansSymbols-Regular-Subsetted2.ttf"].map(
        (file) => join(osDir, file),
      ),
    );
    const conf = await readFile(join(userDataDir, "fonts.conf"), "utf8");
    expect(conf).toContain("<family>sans-serif-thin</family><prefer><family>Roboto Thin</family>");
    expect(conf).toContain(
      '<match target="pattern"><test name="family"><string>Roboto Thin</string></test>' +
        '<edit name="family" mode="assign" binding="same"><string>Roboto</string></edit>' +
        '<edit name="weight" mode="assign"><int>0</int></edit><edit name="width" mode="assign"><int>100</int></edit></match>',
    );
    expect(conf).not.toContain("Roboto Condensed");
    expect(conf).toContain(
      '<match target="pattern"><edit name="family" mode="append_last" binding="weak">' +
        "<string>Noto Color Emoji Flags</string><string>Noto Sans Symbols</string></edit></match>",
    );
  });

  it("refuses a manifest style with no family, naming the style", async () => {
    await addOs("android-14", []);
    const path = join(store, "android-14", "manifest.json");
    const manifest = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...manifest, styles: { "Roboto Thin": { weight: 100 } } }));
    await expect(readFontManifest(store, "android-14")).rejects.toThrow(/style "Roboto Thin" needs a family/);
  });

  it("writes no fonts.conf and sets no variable off Linux", async () => {
    await addOs("windows-11", WINDOWS_FILES);
    const userDataDir = join(dir, "profiles", "p3");
    const fontSet = await launchFontSet(windowsDevice(), userDataDir, { storeDir: store, platform: "win32" });
    expect(fontSet!.env).toEqual({});
    expect(await readdir(userDataDir)).toEqual(["antidetect-font-set.json"]);
  });

  it("gives no font set when the store lacks the OS key or the device has none", async () => {
    await addOs("windows-11", WINDOWS_FILES);
    const host = { storeDir: store, platform: "linux" as const };
    expect(await launchFontSet(sampleMobileConfig(), join(dir, "p4"), host)).toBeNull();
    expect(await launchFontSet(withPlatform(sampleDesktopConfig(), "iOS", "18.0.0"), join(dir, "p5"), host)).toBeNull();
  });

  it("fails the launch with the file name when a listed file is gone", async () => {
    const osDir = await addOs("windows-11", WINDOWS_FILES);
    await rm(join(osDir, "calibri.ttf"));
    await expect(
      launchFontSet(windowsDevice(), join(dir, "p6"), { storeDir: store, platform: "linux" }),
    ).rejects.toThrow(/calibri\.ttf is listed in its manifest but cannot be read.*collect-os-fonts\.sh/);
  });

  it("passes the font set of the bound device to the engine host at launch", async () => {
    await addOs("windows-11", WINDOWS_FILES);
    const profile: BrowserProfile = {
      id: "p7",
      name: "P7",
      status: "new",
      deviceProfileId: "dev",
      userDataDir: join(dir, "profiles", "p7"),
      seeds: { canvas: "c", audio: "a", webgl: "w", rects: "r" },
      createdAt: new Date().toISOString(),
    };
    let captured: EngineLaunchOptions | undefined;
    const engineHost: EngineHost = {
      launch: async (options) => {
        captured = options;
        return {
          sessionId: "s7",
          socketPath: options.socketPath,
          pid: 7,
          client: { call: async () => ({}), close: async () => {} } as never,
          exited: new Promise(() => {}),
          close: async () => {},
          cdp: null,
        };
      },
    };
    const deviceDb: DeviceDb = { getConfig: () => windowsDevice(), getRow: () => null, listRows: () => [], close: () => {} };
    const sessions = createSessionManager({
      engineHost,
      profiles: { get: async () => profile, update: async () => profile } as unknown as ProfileStore,
      deviceDb,
      proxyConfigFor: () => Promise.resolve(null),
      fontSetFor: (config, userDataDir) => launchFontSet(config, userDataDir, { storeDir: store, platform: "linux" }),
    });

    await sessions.launch("p7");

    expect(captured?.fontSet?.path).toBe(join(profile.userDataDir, "antidetect-font-set.json"));
    expect(captured?.fontSet?.env.FONTCONFIG_FILE).toBe(join(profile.userDataDir, "fonts.conf"));
  });
});
