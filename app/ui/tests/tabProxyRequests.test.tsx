// "Proxy for this tab" in the browser menu (tab-and-domain-proxy spec 2.10): the long poll, the one
// reader across the windows, the dialog over the app, and the raise of the shell window.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "../src/app/App.tsx";
import { raiseAppWindow, showMainPath } from "../src/app/shellWindow.ts";
import { READER_LOCK, REQUEST_RETRY_MS } from "../src/app/useTabProxyRequests.ts";
import { makeFakeClient } from "./fakeClient.ts";
import { boardState, clickSource, fakeProxyRuleCore } from "./fakeProxyRules.ts";

vi.mock(import("../src/app/shellWindow.ts"), async (load) => {
  const actual = await load();
  return { ...actual, raiseAppWindow: vi.fn() };
});

// Web Locks with one holder at a time. jsdom has none.
function fakeLocks() {
  let last: Promise<unknown> = Promise.resolve();
  return {
    request: vi.fn((_name: string, options: { signal: AbortSignal }, run: () => Promise<void>) => {
      const turn = last.then(() => {
        if (options.signal.aborted) throw options.signal.reason;
        return run();
      });
      last = turn.catch(() => undefined);
      return turn;
    }),
  };
}

function app(source: ReturnType<typeof clickSource>) {
  return makeFakeClient({ ...fakeProxyRuleCore(boardState()), readTabProxyRequests: source.read });
}

const waits = (source: ReturnType<typeof clickSource>, reads: number) =>
  waitFor(() => expect(source.read).toHaveBeenCalledTimes(reads));

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(raiseAppWindow).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "locks");
});

describe("Proxy for this tab", () => {
  it("opens the dialog at the tab, passes the token to the shell and reads on", async () => {
    const source = clickSource();
    render(<App client={app(source)} />);
    await waits(source, 2);
    expect(source.read.mock.calls[0]![0]).toEqual({});
    expect(source.read.mock.calls[1]![0]).toEqual({ since: 0, waitMs: 25_000 });

    act(() => source.click({ profileId: "p-shop", tab: "t4", activationToken: "tok-1" }));
    expect(await screen.findByRole("dialog", { name: "Tab proxies: Shopper-US-01" })).toBeInTheDocument();
    expect(await screen.findByRole("group", { name: "Proxy for Search" })).toBeInTheDocument();
    expect(raiseAppWindow).toHaveBeenCalledExactlyOnceWith("tok-1");
    await waits(source, 3);
    expect(source.read.mock.calls[2]![0]).toEqual({ since: 1, waitMs: 25_000 });

    // A second click moves the open dialog to its tab.
    act(() => source.click({ profileId: "p-shop", tab: "t1" }));
    expect(await screen.findByRole("group", { name: "Proxy for Inbox" })).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("opens over the editor and keeps what the person typed there", async () => {
    const source = clickSource();
    render(<App client={app(source)} />);
    fireEvent.click(await screen.findByRole("button", { name: "New profile" }));
    fireEvent.change(await screen.findByLabelText("Profile name"), { target: { value: "draft name" } });
    await waits(source, 2);
    act(() => source.click({ profileId: "p-shop", tab: "t1" }));
    const dialog = await screen.findByRole("dialog", { name: "Tab proxies: Shopper-US-01" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.getByLabelText("Profile name")).toHaveValue("draft name");
  });

  it("has one reader for two windows, and the other window reads after the first one closes", async () => {
    const locks = fakeLocks();
    Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
    const first = clickSource();
    const second = clickSource();
    const one = render(<App client={app(first)} />);
    render(<App client={app(second)} />);
    await waits(first, 2);
    expect(locks.request).toHaveBeenCalledWith(READER_LOCK, expect.anything(), expect.any(Function));
    expect(second.read).not.toHaveBeenCalled();
    one.unmount();
    // The core ends the held read of the closed window when its signal aborts.
    act(() => first.click({ profileId: "p-shop", tab: "t1" }));
    await waits(second, 2);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("reads from the newest cursor again after a failure", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const source = clickSource();
      source.read.mockRejectedValueOnce(new Error("core down"));
      render(<App client={app(source)} />);
      await act(() => vi.advanceTimersByTimeAsync(REQUEST_RETRY_MS + 100));
      await waits(source, 3);
      expect(source.read.mock.calls[1]![0]).toEqual({});
      expect(error).toHaveBeenCalledOnce();
    } finally {
      error.mockRestore();
      vi.useRealTimers();
    }
  });

  it("does not spin on a core that answers each held read at once", async () => {
    const read = vi.fn(async () => ({ events: [], cursor: 3 }));
    render(<App client={makeFakeClient({ readTabProxyRequests: read })} />);
    await screen.findByText("Shopper-US-01");
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("opens from the menu of a running profile", async () => {
    render(<App client={app(clickSource())} />);
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Tab proxies" }));
    expect(await screen.findByRole("dialog", { name: "Tab proxies: Shopper-US-01" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /^Proxy for/ })).not.toBeInTheDocument();
    expect(raiseAppWindow).not.toHaveBeenCalled();
  });
});

describe("the shell window", () => {
  it("puts the token in the path, encoded", () => {
    expect(showMainPath()).toBe("/__antidetect-shell/show-main");
    expect(showMainPath("a/b&c")).toBe("/__antidetect-shell/show-main?token=a%2Fb%26c");
  });

  it("navigates in the shell only", async () => {
    const { raiseAppWindow: raise } = await vi.importActual<typeof import("../src/app/shellWindow.ts")>("../src/app/shellWindow.ts");
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { assign } });
    raise("tok");
    expect(assign).not.toHaveBeenCalled();
    vi.stubGlobal("window", { location: { assign }, __ANTIDETECT_SHELL__: { downloadEvent: "x" } });
    raise("tok");
    expect(assign).toHaveBeenCalledExactlyOnceWith("/__antidetect-shell/show-main?token=tok");
  });
});
