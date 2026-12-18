// The contract suite on a core daemon with the fake engine (client-languages spec 2.6, D8), run by
// `pnpm test:daemon`. One daemon serves every test of this file; the daemon-only suites run here.

import { afterAll, beforeAll, describe } from "vitest";
import { daemonBackend, type Backend } from "./backend.ts";
import { daemonTarget, type DaemonTarget } from "./daemon_process.ts";
import { cookieFileSuite } from "./suites/cookie_file.spec.ts";
import { ephemeralDaemonSuite } from "./suites/ephemeral_daemon.spec.ts";
import { sharedSuites } from "./suites/shared.ts";

const START_TIMEOUT_MS = 120000;
const TEST_TIMEOUT_MS = 60000;

let target: DaemonTarget | null = null;
let backend: Backend | null = null;

function started<T>(value: T | null): T {
  if (value === null) throw new Error("the daemon did not start; see the beforeAll error");
  return value;
}

beforeAll(async () => {
  target = await daemonTarget();
  backend = daemonBackend(target);
}, START_TIMEOUT_MS);

afterAll(async () => {
  await target?.stop();
}, START_TIMEOUT_MS);

describe("on the fake-engine daemon", { timeout: TEST_TIMEOUT_MS }, () => {
  sharedSuites(() => started(backend));
  cookieFileSuite(() => started(target));
  ephemeralDaemonSuite(() => started(target));
});
