// The armed file slot of agent-control spec 2.6. armFileChooser fills it, a
// click that opens a chooser consumes or refuses it, and fileChooserOutcome
// reads and clears it. The fake engine resolves at once: it has no real wait.

import { statSync } from "node:fs";
import { basename } from "node:path";
import type { FileChooserOutcome, UploadedFile } from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";
import type { FileChooserModel } from "./pageModel.ts";

type Slot =
  | { state: "armed"; files: UploadedFile[] }
  | { state: "consumed"; files: UploadedFile[] }
  | { state: "refused"; code: string };

// Names and sizes of real files on disk. A path that is not a regular file
// throws not_a_file with the path.
export function readUploadedFiles(paths: string[]): UploadedFile[] {
  return paths.map((path) => {
    let stats;
    try {
      stats = statSync(path);
    } catch (err) {
      throw new EngineRpcError("not_a_file", `cannot stat ${path}: ${(err as Error).message}`);
    }
    if (!stats.isFile()) throw new EngineRpcError("not_a_file", `${path} is not a regular file`);
    return { name: basename(path), size: stats.size };
  });
}

export class FileChooserSlot {
  private slot: Slot | null = null;

  arm(paths: string[]): void {
    this.slot = { state: "armed", files: readUploadedFiles(paths) };
  }

  // The page opened a chooser. With no armed slot the person gets the normal
  // dialog, which the fake engine models as no change. Returns true when the
  // slot answered the chooser.
  answer(chooser: FileChooserModel): boolean {
    if (this.slot?.state !== "armed") return false;
    const { files } = this.slot;
    if (!chooser.multiple && files.length > 1) {
      this.slot = { state: "refused", code: "multiple_not_allowed" };
      return true;
    }
    chooser.files = files.map((file) => ({ ...file }));
    this.slot = { state: "consumed", files };
    return true;
  }

  outcome(): FileChooserOutcome {
    const slot = this.slot;
    this.slot = null;
    if (slot === null || slot.state === "armed") return { state: "expired" };
    if (slot.state === "refused") return { state: "refused", code: slot.code };
    return { state: "consumed", files: slot.files };
  }

  clear(): void {
    this.slot = null;
  }
}
