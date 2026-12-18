// The one toast service of the app window (home-layout spec 2.7): N1 one stack across screens,
// N2 an update in place by key, N3 three toasts with the newest at the bottom, N4 the timers.

import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, useToasts, type ToastApi, type ToastInput } from "../src/ui/ToastProvider.tsx";
import { TOAST_MS } from "../src/ui/Toasts.tsx";
import { toastTexts } from "./toastQueries.ts";

let api: ToastApi;

function Probe() {
  api = useToasts();
  return null;
}

function renderService() {
  render(
    <ToastProvider>
      <Probe />
    </ToastProvider>,
  );
}

function show(toast: ToastInput): string {
  let key = "";
  act(() => {
    key = api.show(toast);
  });
  return key;
}

function wait(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function frame(text: string): HTMLElement {
  return screen.getByText(text).closest<HTMLElement>(".toast")!;
}

describe("ToastProvider", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("N4: closes ok and info after 4 s and keeps warn and danger", () => {
    vi.useFakeTimers();
    renderService();
    const onClose = vi.fn();
    show({ tone: "ok", text: "Saved alpha", onClose });
    show({ tone: "info", text: "Alpha is in the library already." });
    show({ tone: "danger", text: "The proxy rejected the credentials" });

    wait(TOAST_MS - 1);
    expect(toastTexts()).toHaveLength(3);
    wait(1);
    expect(toastTexts()).toEqual(["The proxy rejected the credentials"]);
    expect(onClose).toHaveBeenCalledTimes(1);

    show({ tone: "warn", text: "The core service does not answer.", closable: false });
    wait(TOAST_MS * 10);
    expect(toastTexts()).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Close message" })).toHaveLength(1);
  });

  it("N4: pauses the timer while the pointer or the focus is on the toast", () => {
    vi.useFakeTimers();
    renderService();
    show({ tone: "ok", text: "Moved alpha", action: { label: "Undo", onClick: () => undefined } });

    wait(3000);
    fireEvent.mouseEnter(frame("Moved alpha"));
    wait(TOAST_MS * 2);
    expect(screen.getByText("Moved alpha")).toBeInTheDocument();
    fireEvent.mouseLeave(frame("Moved alpha"));
    wait(999);
    expect(screen.getByText("Moved alpha")).toBeInTheDocument();

    act(() => screen.getByRole("button", { name: "Undo" }).focus());
    wait(TOAST_MS * 2);
    expect(screen.getByText("Moved alpha")).toBeInTheDocument();
    act(() => screen.getByRole("button", { name: "Undo" }).blur());
    wait(1);
    expect(screen.queryByText("Moved alpha")).not.toBeInTheDocument();
  });

  it("N4: resumes the timer when the focused button leaves the toast", () => {
    vi.useFakeTimers();
    renderService();
    const cancel = <button type="button">Cancel</button>;
    show({ key: "batch-1", tone: "info", text: "Launching 2 profiles", hold: true, content: cancel });
    act(() => screen.getByRole("button", { name: "Cancel" }).focus());

    show({ key: "batch-1", tone: "ok", text: "Launched 2 profiles", content: <span>Launched 2 profiles</span> });
    wait(TOAST_MS);
    expect(toastTexts()).toEqual([]);
  });

  it("N4: runs no timer on hold, and starts it when the hold ends", () => {
    vi.useFakeTimers();
    renderService();
    show({ key: "batch-1", tone: "info", text: "Creating 12 profiles", hold: true });
    wait(TOAST_MS * 5);
    expect(screen.getByText("Creating 12 profiles")).toBeInTheDocument();

    show({ key: "batch-1", tone: "ok", text: "Created 12 profiles" });
    wait(TOAST_MS - 1);
    expect(screen.getByText("Created 12 profiles")).toBeInTheDocument();
    wait(1);
    expect(toastTexts()).toEqual([]);
  });

  it("N2: a toast with the key of a shown toast updates it in place, without a remount", () => {
    renderService();
    let mounts = 0;
    function Body({ label }: { label: string }) {
      useEffect(() => {
        mounts += 1;
      }, []);
      return <span>{label}</span>;
    }
    show({ tone: "ok", text: "First" });
    const key = show({ key: "batch-7", tone: "info", text: "Moving 3 profiles", hold: true, content: <Body label="Moving" /> });
    show({ tone: "ok", text: "Last" });
    show({ key, tone: "ok", text: "Moved 3 profiles", content: <Body label="Moved" /> });

    expect(key).toBe("batch-7");
    expect(toastTexts()).toEqual(["First", "Moved", "Last"]);
    expect(screen.getByRole("group", { name: "Moved 3 profiles" })).toBeInTheDocument();
    expect(mounts).toBe(1);
  });

  it("N3: shows at most 3 toasts, newest at the bottom, and drops the oldest ok or info first", () => {
    renderService();
    const dropped = vi.fn();
    show({ tone: "danger", text: "Error one" });
    show({ tone: "ok", text: "Saved one", onClose: dropped });
    show({ tone: "info", text: "Batch", hold: true });
    show({ tone: "ok", text: "Saved two" });

    expect(toastTexts()).toEqual(["Error one", "Batch", "Saved two"]);
    expect(dropped).toHaveBeenCalledTimes(1);

    show({ tone: "warn", text: "Warn one" });
    expect(toastTexts()).toEqual(["Error one", "Batch", "Warn one"]);
    show({ tone: "danger", text: "Error two" });
    expect(toastTexts()).toEqual(["Batch", "Warn one", "Error two"]);
  });

  it("closes a toast by key, and on the close button calls onClose", () => {
    renderService();
    const onClose = vi.fn();
    const key = show({ tone: "danger", text: "Refused", onClose });
    show({ key: "other", tone: "danger", text: "Other" });

    act(() => api.close(key));
    expect(toastTexts()).toEqual(["Other"]);
    expect(onClose).not.toHaveBeenCalled();

    const closing = vi.fn();
    show({ key: "other", tone: "danger", text: "Other", onClose: closing });
    fireEvent.click(screen.getByRole("button", { name: "Close message" }));
    expect(toastTexts()).toEqual([]);
    expect(closing).toHaveBeenCalledTimes(1);
  });

  it("N1: keeps a toast when the screen that showed it goes away", () => {
    function ScreenA() {
      const toasts = useToasts();
      return (
        <button type="button" onClick={() => toasts.show({ tone: "danger", text: "Could not launch alpha" })}>
          Launch
        </button>
      );
    }
    function Shell() {
      const [screenName, setScreenName] = useState<"home" | "settings">("home");
      return (
        <>
          <button type="button" onClick={() => setScreenName("settings")}>
            Settings
          </button>
          {screenName === "home" ? <ScreenA /> : <h1>Settings</h1>}
        </>
      );
    }
    render(
      <ToastProvider>
        <Shell />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Launch" }));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByRole("heading", { name: "Settings" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not launch alpha");
  });

  it("N3: places the stack 12 px over the 28 px status bar", () => {
    const rule = (file: string, selector: string) => {
      const css = readFileSync(new URL(file, import.meta.url), "utf8");
      const start = css.indexOf(`\n${selector} {`);
      return start < 0 ? "" : css.slice(start, css.indexOf("}", start));
    };
    expect(rule("../src/styles.css", ".statusbar")).toMatch(/height: 28px;/);
    expect(rule("../src/ui/kit.css", ".toasts")).toMatch(/bottom: calc\(28px \+ 12px\);/);
  });

  it("refuses useToasts outside a provider", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Probe />)).toThrow("useToasts needs a ToastProvider");
    quiet.mockRestore();
  });
});
