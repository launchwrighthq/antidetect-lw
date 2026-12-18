import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ProgressBar, formatBytes } from "../src/ui/ProgressBar.tsx";

describe("ProgressBar", () => {
  it("exposes the value, the bounds and the label to assistive technology", () => {
    render(<ProgressBar value={61} max={143} label="Exporting" />);
    const bar = screen.getByRole("progressbar", { name: "Exporting" });

    expect(bar).toHaveAttribute("aria-valuenow", "61");
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "143");
    expect(bar.querySelector(".progress-fill")).toHaveStyle({ width: `${(61 / 143) * 100}%` });
  });

  it("clamps a value past the maximum and draws an empty bar for a zero maximum", () => {
    const { rerender } = render(<ProgressBar value={200} max={100} label="Backing up" />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");

    rerender(<ProgressBar value={5} max={0} label="Backing up" />);
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "0");
    expect(bar.querySelector(".progress-fill")).toHaveStyle({ width: "0%" });
  });
});

describe("formatBytes", () => {
  it.each([
    [512, "512 B"],
    [58_000, "58 KB"],
    [61_000_000, "61 MB"],
    [1_073_741_824, "1.1 GB"],
  ])("formats %d bytes as %s", (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });
});
