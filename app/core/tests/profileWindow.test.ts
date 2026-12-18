import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { sampleDesktopConfig, sampleMobileConfig } from "@antidetect/fake-engine";
import { profileColor } from "@antidetect/contracts";
import { engineWindowArgs } from "@antidetect/engine-host";
import { hiddenScreen, profileWindow, viewportEstimate } from "../src/profileWindow.ts";
import {
  desktopExecArg,
  linuxGroupAppId,
  linuxGroupClass,
  linuxWindowClass,
  removeLinuxWindowIcon,
  writeLinuxWindowIcon,
} from "../src/linuxWindowIcon.ts";

const alpha = { id: "00000000-0000-4000-8000-000000000001", name: "alpha", color: "#A855F7" };
const launcher = { nodePath: "/usr/bin/node", scriptPath: "/opt/antidetect-lw/bin/launch-profile.mjs", coreUrl: "http://127.0.0.1:4765" };

describe("profileWindow", () => {
  it("estimates the desktop page area inside the available screen, below the browser frame", () => {
    const config = sampleDesktopConfig();
    expect(viewportEstimate(config)).toEqual({
      width: config.screen.availWidth,
      height: config.screen.availHeight - 88,
    });
  });

  it("opens a mobile profile in a phone-shaped window", () => {
    const config = sampleMobileConfig();
    const window = profileWindow(alpha, config, null);
    expect(window.size).toEqual({ width: config.screen.width, height: config.screen.availHeight + 88 });
    expect(engineWindowArgs(window)).toContain(`--window-size=${config.screen.width},${config.screen.availHeight + 88}`);
  });

  it("opens a desktop profile at the claimed available screen size, with the name, the color and the class", () => {
    const config = sampleDesktopConfig();
    const window = profileWindow(alpha, config, "antidetect-lw-00000000");
    expect(window.size).toEqual({ width: config.screen.availWidth, height: config.screen.availHeight });
    expect(engineWindowArgs(window)).toEqual([
      "--antidetect-profile-name=alpha",
      "--antidetect-profile-color=#A855F7",
      `--window-size=${config.screen.availWidth},${config.screen.availHeight}`,
      "--class=antidetect-lw-00000000",
    ]);
  });

  it("never opens a desktop window larger than a claimed screen smaller than the monitor", () => {
    const config = sampleDesktopConfig();
    const small = { ...config, screen: { ...config.screen, width: 1512, height: 982, availWidth: 1512, availHeight: 944 } };
    const window = profileWindow(alpha, small, null);
    expect(window.size).toEqual({ width: 1512, height: 944 });
    expect(engineWindowArgs(window)).not.toContain("--start-maximized");
  });

  it("uses the stable automatic color when the profile has none", () => {
    const window = profileWindow({ ...alpha, color: null }, sampleDesktopConfig(), null);
    expect(window.color).toBe(profileColor(alpha.id, null));
  });
});

describe("hiddenScreen (hidden-display spec 2.4, R5)", () => {
  it("gives a desktop device its own screen, which holds the available-size window", () => {
    const config = sampleDesktopConfig();
    expect(hiddenScreen(config, profileWindow(alpha, config, null))).toEqual({ width: 1920, height: 1080 });
  });

  it("grows a mobile screen to the phone-shaped window with its browser frame", () => {
    const config = sampleMobileConfig();
    const window = profileWindow(alpha, config, null);
    expect(window.size).toEqual({ width: 412, height: 1003 });
    expect(hiddenScreen(config, window)).toEqual({ width: 412, height: 1003 });
  });

  it("takes each side from the larger of the screen and the window", () => {
    const config = sampleDesktopConfig();
    const window = { ...profileWindow(alpha, config, null), size: { width: 2000, height: 900 } };
    expect(hiddenScreen(config, window)).toEqual({ width: 2000, height: 1080 });
    expect(hiddenScreen(config, { ...window, size: null })).toEqual({ width: 1920, height: 1080 });
  });
});

describe("the Linux window icon", () => {
  let dir: string | undefined;

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("writes a visible desktop entry that maps the window class to an initials icon, and removes both", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-icon-"));
    const paths = { iconDir: join(dir, "icons"), applicationsDir: join(dir, "applications") };
    const windowClass = await writeLinuxWindowIcon(alpha, paths, launcher);
    expect(windowClass).toBe(linuxWindowClass(alpha.id));

    const entry = await readFile(join(paths.applicationsDir, `${windowClass}.desktop`), "utf8");
    expect(entry).toContain(`StartupWMClass=${windowClass}`);
    // GNOME offers Pin to Dash only for an entry that should_show().
    expect(entry).not.toContain("NoDisplay");
    expect(entry).toContain(
      `Exec=/usr/bin/node /opt/antidetect-lw/bin/launch-profile.mjs ${alpha.id} http://127.0.0.1:4765\n`,
    );
    const svg = await readFile(join(paths.iconDir, `${alpha.id}.svg`), "utf8");
    expect(svg).toContain(">AL</text>");
    expect(svg).toContain("#A855F7");
    expect(svg).toContain("data:image/png;base64,");

    await removeLinuxWindowIcon(alpha.id, paths);
    await expect(stat(join(paths.applicationsDir, `${windowClass}.desktop`))).rejects.toThrow();
  });

  it("gives a group of one its profile's class, and a larger group a hidden entry with the member count", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-icon-"));
    const paths = { iconDir: join(dir, "icons"), applicationsDir: join(dir, "applications") };
    expect(await linuxGroupAppId([alpha.id], paths, launcher)).toBe(linuxWindowClass(alpha.id));

    const ids = (count: number) => Array.from({ length: count }, (_, index) => `profile-${index}`);
    const pair = await linuxGroupAppId(ids(2), paths, launcher);
    expect(pair).toBe("antidetect-lw-profiles-2");
    const entry = await readFile(join(paths.applicationsDir, `${pair}.desktop`), "utf8");
    expect(entry).toContain("\nNoDisplay=true\n");
    expect(entry).toContain(`\nStartupWMClass=${pair}\n`);
    expect(entry).toContain("Exec=/usr/bin/node /opt/antidetect-lw/bin/launch-profile.mjs --profile-bar http://127.0.0.1:4765\n");
    const svg = await readFile(join(paths.iconDir, `${pair}.svg`), "utf8");
    expect(svg).toContain(">2</text>");
    expect(svg).toContain("data:image/png;base64,");

    const many = await linuxGroupAppId(ids(12), paths, launcher);
    expect(many).toBe(linuxGroupClass(10));
    expect(await readFile(join(paths.iconDir, `${many}.svg`), "utf8")).toContain(">9+</text>");
  });

  it("quotes Exec arguments by the Desktop Entry rules", () => {
    expect(desktopExecArg("/usr/bin/node")).toBe("/usr/bin/node");
    expect(desktopExecArg("/home/user/My Apps/launch.mjs")).toBe('"/home/user/My Apps/launch.mjs"');
    expect(desktopExecArg('a"b')).toBe('"a\\\\"b"');
    expect(desktopExecArg("$HOME")).toBe('"\\\\$HOME"');
    expect(desktopExecArg("100%")).toBe('"100%%"');
  });
});
