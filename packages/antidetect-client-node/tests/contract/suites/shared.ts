// The suites that run on both backends. A suite file is named *.spec.ts so that vitest does not run
// it alone, and tools/check-client-conformance.mjs still reads its scenario tags.

import type { BackendSource } from "../backend.ts";
import { captchaSuite } from "./captcha.spec.ts";
import { coreSuite } from "./core.spec.ts";
import { downloadsSuite } from "./downloads.spec.ts";
import { flowSuite } from "./flow.spec.ts";
import { locatorSuite } from "./locator.spec.ts";
import { networkSuite } from "./network.spec.ts";
import { pageSuite } from "./page.spec.ts";
import { proxySuite } from "./proxy.spec.ts";
import { tabSuite } from "./tab.spec.ts";

export function sharedSuites(backend: BackendSource): void {
  coreSuite(backend);
  captchaSuite(backend);
  downloadsSuite(backend);
  flowSuite(backend);
  locatorSuite(backend);
  networkSuite(backend);
  pageSuite(backend);
  proxySuite(backend);
  tabSuite(backend);
}
