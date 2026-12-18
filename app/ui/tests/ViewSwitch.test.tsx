import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ViewSwitch } from "../src/ui/ViewSwitch.tsx";

describe("ViewSwitch (home-layout V1)", () => {
  it("presses the button of the current view", () => {
    render(<ViewSwitch view="grid" onChange={() => undefined} />);
    expect(screen.getByRole("button", { name: "Grid view" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Table view" })).toHaveAttribute("aria-pressed", "false");
  });

  it("gives the clicked view to onChange", () => {
    const onChange = vi.fn();
    render(<ViewSwitch view="table" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Grid view" }));
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    expect(onChange.mock.calls).toEqual([["grid"], ["table"]]);
  });
});
