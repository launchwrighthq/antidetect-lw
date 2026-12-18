// The private session bus of a hidden display (hidden-display spec 2.2 step 3,
// D8). Its config has the semantics of engine/build/private-bus.conf: no
// servicedir, so it activates no service such as kwalletd6 or a desktop
// portal. It listens on a fixed path in the run folder, so the address is
// known before the daemon starts. On a GPU host bwrap --die-with-parent ends
// the daemon when the host process dies without a stop. On a no-GPU host the
// daemon runs directly, because a container blocks the bwrap user namespace
// (server-no-gpu spec 2.7); the teardown stops it.

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { lastLogLines, waitForPath } from "./childStartup.ts";
import { HiddenDisplayFailedError } from "./errors.ts";
import type { EngineProcessHandle, ProcessSpawner } from "./processSpawner.ts";
import { stopProcess } from "./stopProcess.ts";

export interface PrivateBus {
  address: string;
  process: EngineProcessHandle;
}

export interface PrivateBusDeps {
  bwrap: string;
  dbusDaemon: string;
  // No GPU: run dbus-daemon directly, with no bwrap user namespace.
  software: boolean;
  spawner: ProcessSpawner;
  exists: (path: string) => boolean;
  timeoutMs: number;
  stopGraceMs: number;
}

export function privateBusConfig(socketPath: string): string {
  return [
    "<!DOCTYPE busconfig PUBLIC",
    ' "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"',
    ' "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">',
    "<busconfig>",
    "  <type>session</type>",
    "  <keep_umask/>",
    `  <listen>unix:path=${xmlText(busPathValue(socketPath))}</listen>`,
    "  <auth>EXTERNAL</auth>",
    '  <policy context="default">',
    '    <allow send_destination="*" eavesdrop="true"/>',
    '    <allow eavesdrop="true"/>',
    '    <allow own="*"/>',
    "  </policy>",
    "</busconfig>",
    "",
  ].join("\n");
}

export function busAddress(socketPath: string): string {
  return `unix:path=${busPathValue(socketPath)}`;
}

export async function startPrivateBus(runDir: string, deps: PrivateBusDeps): Promise<PrivateBus> {
  const socketPath = join(runDir, "bus");
  const configPath = join(runDir, "bus.conf");
  const logPath = join(runDir, "bus.log");
  await writeFile(configPath, privateBusConfig(socketPath), { mode: 0o600 });
  const dbusArgs = [`--config-file=${configPath}`, "--nofork", "--nopidfile"];
  const command = deps.software
    ? { file: deps.dbusDaemon, args: dbusArgs }
    : { file: deps.bwrap, args: ["--dev-bind", "/", "/", "--die-with-parent", "--", deps.dbusDaemon, ...dbusArgs] };
  const process = deps.spawner.spawn({ ...command, unsetEnv: ["DBUS_SESSION_BUS_ADDRESS"], logPath });
  const outcome = await waitForPath(socketPath, deps.timeoutMs, process.exited, deps.exists);
  if (outcome === "ready") return { address: busAddress(socketPath), process };
  await stopProcess(process, deps.stopGraceMs);
  const reason = outcome === "exited" ? "exited at start" : `opened no socket in ${deps.timeoutMs} ms`;
  throw new HiddenDisplayFailedError(`the private bus ${reason}:\n${await lastLogLines(logPath)}`);
}

// A D-Bus address value escapes every byte outside [-0-9A-Za-z_/.\*] as %XX.
function busPathValue(path: string): string {
  return [...Buffer.from(path, "utf8")]
    .map((byte) => {
      const char = String.fromCharCode(byte);
      return /[-0-9A-Za-z_/.\\*]/.test(char) ? char : `%${byte.toString(16).padStart(2, "0")}`;
    })
    .join("");
}

function xmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
