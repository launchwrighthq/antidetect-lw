// A core launch writes a desktop entry under XDG_DATA_HOME/applications (app/core/src/linuxWindowIcon.ts).
// Each test worker of every package gets its own folder, so a test core never adds entries to the
// person's application menu. A test that stubs XDG_DATA_HOME itself still wins.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.XDG_DATA_HOME = mkdtempSync(join(tmpdir(), "antidetect-core-xdg-"));
