// Files for setInputFiles: a path, or a name with bytes written to a temp file (python-client
// spec D12). The client and the daemon share the host, so the browser opens the temp file by
// path. A page can read a chosen file at submit time, so the files stay until close(), or until
// the folder object is collected or the process exits when no close() came.

import { rmSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface NamedFile {
  name: string;
  data: Uint8Array;
}

export type FileInput = string | URL | NamedFile;

// Process-local cleanup only: each folder belongs to this process and its host.
const liveRoots = new Set<string>();
const collected = new FinalizationRegistry<string>(removeRoot);
let exitHookSet = false;

export class UploadFolder {
  #root: string | null = null;
  #count = 0;

  async paths(files: readonly FileInput[]): Promise<string[]> {
    if (!Array.isArray(files)) throw new TypeError("files is a list of paths or { name, data } files, not one file");
    const paths: string[] = [];
    for (const file of files) paths.push(await this.#path(file));
    return paths;
  }

  close(): void {
    if (this.#root === null) return;
    collected.unregister(this);
    removeRoot(this.#root);
    this.#root = null;
  }

  async #path(file: FileInput): Promise<string> {
    if (typeof file === "string") return resolve(file);
    if (file instanceof URL) return fileURLToPath(file);
    return this.#write(file.name, file.data);
  }

  async #write(name: string, data: Uint8Array): Promise<string> {
    if (!(data instanceof Uint8Array)) throw new TypeError(`the data of upload ${JSON.stringify(name)} is not a Uint8Array`);
    if (!name || basename(name) !== name || name === "." || name === ".." || name.includes("\0")) {
      throw new TypeError(`upload name ${JSON.stringify(name)} is not a plain file name`);
    }
    const root = this.#root ?? (await this.#makeRoot());
    this.#count += 1;
    // One folder per file keeps the page-visible name and allows two files of one name.
    const folder = join(root, String(this.#count));
    await mkdir(folder);
    const path = join(folder, name);
    await writeFile(path, data);
    return path;
  }

  async #makeRoot(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "antidetect-upload-"));
    this.#root = root;
    liveRoots.add(root);
    collected.register(this, root, this);
    if (!exitHookSet) {
      process.once("exit", () => liveRoots.forEach(removeRoot));
      exitHookSet = true;
    }
    return root;
  }
}

function removeRoot(root: string): void {
  liveRoots.delete(root);
  rmSync(root, { recursive: true, force: true });
}
