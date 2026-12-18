import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DeleteConfirm } from "../src/screens/DeleteConfirm.tsx";
import { hasOrganisation } from "../src/screens/SelectionBar.tsx";
import { sampleSettings } from "./fakeClient.ts";

const noop = () => undefined;

function names(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `Shopper-US-${String(i + 1).padStart(2, "0")}`);
}

describe("DeleteConfirm Delete without trash (D15)", () => {
  it("shows Delete 12 permanently, disabled until 12 is typed", () => {
    const onConfirm = vi.fn();
    render(<DeleteConfirm names={names(12)} trash={false} onConfirm={onConfirm} onClose={noop} />);

    expect(screen.getByRole("dialog", { name: "Delete 12 profiles?" })).toBeInTheDocument();
    expect(
      screen.getByText("Shopper-US-01, Shopper-US-02, Shopper-US-03, Shopper-US-04, Shopper-US-05 and 7 more."),
    ).toBeInTheDocument();
    expect(screen.getByText("This cannot be undone.")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Delete 12 permanently" });
    expect(button).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Type 12 to confirm"), { target: { value: "11" } });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Type 12 to confirm"), { target: { value: "12" } });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("needs no number for 5 profiles", () => {
    render(<DeleteConfirm names={names(5)} trash={false} onConfirm={noop} onClose={noop} />);

    expect(screen.getByRole("button", { name: "Delete 5 permanently" })).toBeEnabled();
    expect(screen.queryByLabelText(/to confirm/)).not.toBeInTheDocument();
    expect(
      screen.getByText("Shopper-US-01, Shopper-US-02, Shopper-US-03, Shopper-US-04, Shopper-US-05."),
    ).toBeInTheDocument();
  });

  it("reads Move 12 to trash with no number when the settings carry trashRetentionDays", () => {
    const settings = { ...sampleSettings(), trashRetentionDays: 30 };
    render(<DeleteConfirm names={names(12)} trash={hasOrganisation(settings)} onConfirm={noop} onClose={noop} />);

    expect(screen.getByRole("dialog", { name: "Move 12 profiles to the trash?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move 12 to trash" })).toBeEnabled();
    expect(screen.queryByLabelText(/to confirm/)).not.toBeInTheDocument();
  });

  it("finds the trash only in settings that carry trashRetentionDays", () => {
    const { trashRetentionDays: _retention, ...before } = sampleSettings();
    expect(hasOrganisation(sampleSettings())).toBe(true);
    expect(hasOrganisation(before as ReturnType<typeof sampleSettings>)).toBe(false);
  });

  it("closes on Cancel", () => {
    const onClose = vi.fn();
    render(<DeleteConfirm names={names(2)} trash={false} onConfirm={noop} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
  });
});
