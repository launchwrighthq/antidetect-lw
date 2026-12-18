// The host probe flags (hardware-leaks spec 2.9): the probe measures what a
// headful profile launch of the same binary gets. On Linux it probes each ANGLE
// backend of a launch with the switches that the launch of that backend has.

import { describe, expect, it } from "vitest";
import { GOOGLE_DISABLE_FLAGS, LINUX_VULKAN_ANGLE_FEATURES } from "@antidetect/engine-host";
import { PassThrough } from "node:stream";
import { appendToSwitchList, cdpSession, hostProbeArgs } from "../src/hostProbe.ts";

const switchList = (args: string[], name: string) => args.filter((arg) => arg.startsWith(`--${name}=`));

describe("hostProbeArgs", () => {
  it("probes the default Linux backend on GL ES, with no switch that a launch without webgpu lacks", () => {
    const args = hostProbeArgs("linux");
    expect(args).toContain("--headless=new");
    expect(args).toContain("--use-angle=gl-egl");
    expect(switchList(args, "enable-features")).toEqual([]);
    expect(switchList(args, "disable-dawn-features")).toEqual([]);
    expect(args).not.toContain("--enable-unsafe-webgpu");
  });

  it("probes the vulkan Linux backend with the launch switches and the engine WebGPU switches", () => {
    const args = hostProbeArgs("linux", [], "vulkan");
    expect(args).toContain("--headless=new");
    expect(args).toContain("--use-angle=vulkan");
    expect(args).toContain("--disable-vulkan-surface");
    expect(args).not.toContain("--use-angle=gl-egl");
    expect(switchList(args, "enable-features")).toEqual([`--enable-features=WebGPUService,Vulkan,${LINUX_VULKAN_ANGLE_FEATURES}`]);
    expect(switchList(args, "disable-dawn-features")).toEqual(["--disable-dawn-features=adapter_blocklist"]);
  });

  it("gives a headful probe in X the launch switches and no headless GPU switch", () => {
    const args = hostProbeArgs("linux", [], "vulkan", "headful");
    expect(args).not.toContain("--headless=new");
    expect(args).toContain("--ozone-platform=x11");
    expect(args.some((arg) => arg.startsWith("--use-angle=") || arg === "--disable-vulkan-surface")).toBe(false);
    expect(switchList(args, "enable-features")).toEqual([`--enable-features=WebGPUService,Vulkan,${LINUX_VULKAN_ANGLE_FEATURES}`]);
  });

  it("adds no GPU switch on Windows and macOS, where a launch adds none", () => {
    for (const platform of ["win32", "darwin"] as const) {
      const args = hostProbeArgs(platform, ["--no-sandbox"]);
      expect(args.filter((arg) => /angle|features|webgpu|vulkan/i.test(arg) && !GOOGLE_DISABLE_FLAGS.includes(arg))).toEqual([]);
      expect(args.at(-1)).toBe("--no-sandbox");
    }
  });

  it("launches every probe with the Google-off flags, so the probe sends nothing to Google (app spec D44)", () => {
    for (const platform of ["linux", "win32", "darwin"] as const) {
      for (const mode of ["headless", "headful"] as const) {
        const args = hostProbeArgs(platform, [], "default", mode);
        for (const flag of GOOGLE_DISABLE_FLAGS) expect(args).toContain(flag);
      }
    }
    expect(hostProbeArgs("linux", [], "vulkan")).toContain("--antidetect-google-services-off");
  });

  it("merges the backend switches into the engineArgs copies, as the engine does", () => {
    const engineArgs = ["--enable-features=Foo", "--use-angle=swiftshader"];
    expect(switchList(hostProbeArgs("linux", engineArgs), "enable-features")).toEqual(["--enable-features=Foo"]);
    const args = hostProbeArgs("linux", engineArgs, "vulkan");
    expect(switchList(args, "enable-features")).toEqual([
      `--enable-features=Foo,WebGPUService,Vulkan,${LINUX_VULKAN_ANGLE_FEATURES}`,
    ]);
    // An operator ANGLE choice in engineArgs reaches the launch, so it wins in the probe too.
    expect(args.indexOf("--use-angle=swiftshader")).toBeGreaterThan(args.indexOf("--use-angle=vulkan"));
  });
});

describe("appendToSwitchList", () => {
  it("keeps one copy built from the last copy, as base::CommandLine does", () => {
    expect(appendToSwitchList(["--a", "--x=1", "--x=2"], "x", "3")).toEqual(["--a", "--x=2,3"]);
    expect(appendToSwitchList(["--a"], "x", "3")).toEqual(["--a", "--x=3"]);
  });
});

describe("the host probe channel", () => {
  it("fails its open requests on a pipe error and does not throw it", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const cdp = cdpSession(input, output);
    const pending = cdp.send("Browser.getVersion");
    output.emit("error", Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }));
    await expect(pending).rejects.toThrow(/the host probe pipe failed: read ECONNRESET/);
    input.emit("error", new Error("write EPIPE"));
  });
});
