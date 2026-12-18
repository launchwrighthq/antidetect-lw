// The contract suite on FakeSession (client-languages spec 2.6). daemon.daemon.test.ts runs the
// same suites on a daemon with the fake engine.

import { fakeBackend, type Backend } from "./backend.ts";
import { sharedSuites } from "./suites/shared.ts";

const backend: Backend = fakeBackend();

sharedSuites(() => backend);
