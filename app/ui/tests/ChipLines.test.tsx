import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { ChipLines, fitCount, type ChipLineItem } from "../src/ui/ChipLines.tsx";
import { Chip } from "../src/ui/layout.tsx";

function items(...labels: string[]): ChipLineItem[] {
  return labels.map((label) => ({ key: label, label, node: <Chip>{label}</Chip> }));
}

describe("fitCount (home-layout T5, T7)", () => {
  it("shows every item when all fit in the lines", () => {
    expect(fitCount([100, 100, 100, 100], 210, 6, 2, 30)).toBe(4);
  });

  it("leaves room for the more item after the last shown one", () => {
    // Two 100 px items per 210 px line. On line 2 the more item takes the place of the fourth.
    expect(fitCount([100, 100, 100, 100, 100], 210, 6, 2, 30)).toBe(3);
  });

  it("counts the gap between two items on a line", () => {
    expect(fitCount([100, 100], 200, 0, 1, null)).toBe(2);
    expect(fitCount([100, 100], 200, 6, 1, null)).toBe(1);
  });

  it("gives an item wider than the line a line alone", () => {
    expect(fitCount([500, 50, 50], 200, 6, 2, 30)).toBe(3);
    expect(fitCount([500, 500, 50], 200, 6, 2, 30)).toBe(1);
  });

  it("fills one line with no more item, for the foot buttons", () => {
    expect(fitCount([90, 90, 90], 200, 8, 1, null)).toBe(2);
    expect(fitCount([90, 90, 90], 80, 8, 1, null)).toBe(1);
  });

  it("shows nothing for no items", () => {
    expect(fitCount([], 200, 6, 2, 30)).toBe(0);
  });
});

describe("ChipLines", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("shows every chip and keeps the +N chip out where no ResizeObserver exists", () => {
    const { container } = render(<ChipLines items={items("a", "b", "c")} />);
    expect(container.querySelectorAll("[data-fit-item]:not([data-fit-out])")).toHaveLength(3);
    const more = container.querySelector("[data-fit-more]")!;
    expect(more).toHaveAttribute("data-fit-out");
    expect(more).toHaveAttribute("aria-hidden", "true");
  });

  it("hides the chips that do not fit and lists them in order in the +N title", () => {
    const observed: Element[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe(element: Element) {
          observed.push(element);
        }
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("chip-lines") ? 200 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-fit-more") ? 30 : 90;
    });

    const { container } = render(<ChipLines items={items("live", "proxy", "trust", "ads", "wallet")} />);
    const shown = [...container.querySelectorAll("[data-fit-item]:not([data-fit-out])")].map((chip) => chip.textContent);
    expect(shown).toEqual(["live", "proxy", "trust"]);
    const more = container.querySelector("[data-fit-more]")!;
    expect(more).not.toHaveAttribute("data-fit-out");
    expect(more).toHaveTextContent("+2");
    expect(more.querySelector(".chip")).toHaveAttribute("title", "ads, wallet");
    expect(observed).toEqual([container.querySelector(".chip-lines")]);
  });
});
