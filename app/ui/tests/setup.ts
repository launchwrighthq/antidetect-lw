// Vitest setup for the UI tests. It loads the jest-dom matchers and unmounts
// every render after a test, because the shared config runs with globals off so
// testing-library registers no automatic cleanup.

import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

afterEach(() => {
  cleanup();
});
