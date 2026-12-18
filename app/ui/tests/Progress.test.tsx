import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Progress } from "../src/ui/Progress.tsx";

function fill(bar: HTMLElement): HTMLElement {
  return bar.querySelector('[data-part="fill"]') as HTMLElement;
}

describe("Progress", () => {
  it("is a named progressbar with its values and a fill share", () => {
    render(<Progress value={2} max={5} label="Sessions" />);

    const bar = screen.getByRole("progressbar", { name: "Sessions" });
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "5");
    expect(bar).toHaveAttribute("aria-valuenow", "2");
    expect(bar).toHaveAttribute("aria-valuetext", "2 of 5");
    expect(bar.style.height).toBe("6px");
    expect(bar.style.background).toBe("var(--sunken)");
    expect(fill(bar).style.background).toBe("var(--accent)");
    expect(fill(bar).style.width).toBe("40%");
  });

  it("clamps a value outside the range and handles a zero max", () => {
    const { rerender } = render(<Progress value={9} max={5} label="Over" />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "5");
    expect(fill(screen.getByRole("progressbar")).style.width).toBe("100%");

    rerender(<Progress value={3} max={0} label="Empty" />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
    expect(fill(screen.getByRole("progressbar")).style.width).toBe("0%");
  });
});
