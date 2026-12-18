import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveFile, SHELL_ANSWER_TIMEOUT_MS } from "../src/app/saveFile.ts";

const EVENT = "antidetect-shell-download";

function answer(detail: { url: string; path: string | null; success: boolean }) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail }));
}

describe("saveFile (cookie-import-export 2.10, R25)", () => {
  let clicked: { href: string; download: string }[];

  beforeEach(() => {
    clicked = [];
    URL.createObjectURL = vi.fn(() => "blob:http://127.0.0.1:4765/5f1c");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.href, download: this.download });
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete window.__ANTIDETECT_SHELL__;
  });

  it("in a browser, clicks the download and has no path", async () => {
    await expect(saveFile(new Blob(["[]"]), "a.json")).resolves.toEqual({ filename: "a.json", path: null });
    expect(clicked).toEqual([{ href: "blob:http://127.0.0.1:4765/5f1c", download: "a.json" }]);
  });

  it("in the shell, waits for the answer of its own download and ignores others", async () => {
    window.__ANTIDETECT_SHELL__ = { downloadEvent: EVENT };
    const saved = saveFile(new Blob(["[]"]), "a.json");

    answer({ url: "http://127.0.0.1:4765/api/activity.csv", path: "/home/u/Downloads/activity.csv", success: true });
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    answer({ url: "blob:http://127.0.0.1:4765/5f1c", path: "/home/u/Downloads/a (1).json", success: true });

    await expect(saved).resolves.toEqual({ filename: "a.json", path: "/home/u/Downloads/a (1).json" });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:http://127.0.0.1:4765/5f1c");
  });

  it("in the shell, fails when no answer comes", async () => {
    vi.useFakeTimers();
    window.__ANTIDETECT_SHELL__ = { downloadEvent: EVENT };
    const saved = saveFile(new Blob(["[]"]), "a.json");
    const outcome = expect(saved).rejects.toThrow("The desktop app did not say where it saved a.json.");

    vi.advanceTimersByTime(SHELL_ANSWER_TIMEOUT_MS);

    await outcome;
    expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
  });
});
