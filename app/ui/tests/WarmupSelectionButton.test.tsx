import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { WarmupSelectionButton } from "../src/screens/WarmupSelectionButton.tsx";

describe("WarmupSelectionButton (warm-up R10)", () => {
  it("opens the dialog with the selected ids in the shown order", () => {
    const onOpen = vi.fn();
    render(<WarmupSelectionButton selectedIds={["p-flagged", "p-shop", "p-pixel"]} onOpen={onOpen} />);

    const button = screen.getByRole("button", { name: "Warm up" });
    expect(button).toHaveClass("btn-secondary");
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(["p-flagged", "p-shop", "p-pixel"]);
  });

  it("stays off with an empty selection", () => {
    const onOpen = vi.fn();
    render(<WarmupSelectionButton selectedIds={[]} onOpen={onOpen} />);

    const button = screen.getByRole("button", { name: "Warm up" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onOpen).not.toHaveBeenCalled();
  });
});
