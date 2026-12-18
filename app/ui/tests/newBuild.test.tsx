// The status bar offers a reload when the core serves a newer UI build than the
// one the open window runs.

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, screen } from "@testing-library/react";
import { StatusBar } from "../src/app/StatusBar.tsx";
import { entryScriptOf } from "../src/app/useNewBuild.ts";
import { makeFakeClient } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

const RUNNING = "/assets/index-OLD111.js";

function indexPage(entry: string): string {
  return `<!doctype html><html><head><script type="module" crossorigin src="${entry}"></script></head><body></body></html>`;
}

function runEntry(entry: string) {
  const script = document.createElement("script");
  script.type = "module";
  script.setAttribute("src", entry);
  document.head.append(script);
  return script;
}

async function focusWindow() {
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await Promise.resolve();
    await Promise.resolve();
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.head.querySelectorAll('script[type="module"]').forEach((node) => node.remove());
});

describe("the new build notice", () => {
  it("reads the entry script of an index page", () => {
    expect(entryScriptOf(indexPage("/assets/index-Vr25_Yel.js"))).toBe("/assets/index-Vr25_Yel.js");
    expect(entryScriptOf("<html></html>")).toBeNull();
  });

  it("offers a reload when the served build differs", async () => {
    runEntry(RUNNING);
    const fetchMock = vi.fn(async () => new Response(indexPage("/assets/index-NEW222.js")));
    vi.stubGlobal("fetch", fetchMock);
    renderWithClient(<StatusBar />, makeFakeClient());

    await focusWindow();

    expect(await screen.findByRole("button", { name: /New version ready/ })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.any(URL), { cache: "no-store" });
  });

  it("shows nothing while the served build is the running one", async () => {
    runEntry(RUNNING);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(indexPage(RUNNING))));
    renderWithClient(<StatusBar />, makeFakeClient());

    await focusWindow();

    expect(screen.queryByRole("button", { name: /New version ready/ })).not.toBeInTheDocument();
  });

  it("shows nothing when the core does not answer", async () => {
    runEntry(RUNNING);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    vi.spyOn(console, "debug").mockImplementation(() => undefined);
    renderWithClient(<StatusBar />, makeFakeClient());

    await focusWindow();

    expect(screen.queryByRole("button", { name: /New version ready/ })).not.toBeInTheDocument();
  });
});
