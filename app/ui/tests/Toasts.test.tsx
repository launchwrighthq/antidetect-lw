import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TOAST_MS, Toasts } from "../src/ui/Toasts.tsx";

describe("Toasts", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("closes a success toast by itself and keeps an error until it is closed", () => {
    vi.useFakeTimers();
    const closeOk = vi.fn();
    const closeError = vi.fn();
    render(
      <Toasts
        toasts={[
          { key: "ok", tone: "ok", text: "Launched alpha", onClose: closeOk },
          { key: "error", tone: "danger", text: "The proxy rejected the credentials", onClose: closeError },
        ]}
      />,
    );
    expect(screen.getByText("Launched alpha")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(TOAST_MS);
    });
    expect(closeOk).toHaveBeenCalledTimes(1);
    expect(closeError).not.toHaveBeenCalled();
  });

  it("shows no close button on a toast that its owner clears", () => {
    render(<Toasts toasts={[{ key: "offline", tone: "warn", text: "The core service does not answer." }]} />);
    expect(screen.queryByRole("button", { name: "Close message" })).toBeNull();
  });
});
