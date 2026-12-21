// The one opener of the bar bubbles: it sends the kind, the host, the tab and the box of the
// pressed element, and the close path.

import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { ENGINE_POP_CLOSE_PATH, ENGINE_POP_PATH } from "@antidetect/contracts";
import { useBarPop } from "../src/profileBar/useBarPop.ts";

function elementAt(left: number, top: number, width: number, height: number): Element {
  const element = document.createElement("button");
  element.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) });
  return element;
}

describe("useBarPop", () => {
  it("opens a menu at the box of the pressed element and closes it", () => {
    const openEngine = vi.fn();
    const { result } = renderHook(() => useBarPop(openEngine));

    result.current.open("menu", elementAt(160.4, 860.6, 32, 32), "p-1");
    const opened = new URL(openEngine.mock.calls[0]![0] as string, "http://bar.test");
    expect(opened.pathname).toBe(ENGINE_POP_PATH);
    expect(Object.fromEntries(opened.searchParams)).toEqual({ kind: "menu", host: "p-1", x: "160", y: "861", w: "32", h: "32" });

    result.current.close();
    expect(openEngine).toHaveBeenLastCalledWith(ENGINE_POP_CLOSE_PATH);
  });

  it("names the profile of a hover card", () => {
    const openEngine = vi.fn();
    const { result } = renderHook(() => useBarPop(openEngine));

    result.current.open("card", elementAt(0, 40, 200, 36), "p-1", "p-2");
    const opened = new URL(openEngine.mock.calls[0]![0] as string, "http://bar.test");
    expect(opened.searchParams.get("kind")).toBe("card");
    expect(opened.searchParams.get("tab")).toBe("p-2");
  });

  it("keeps one opener across renders and uses the newest engine function", () => {
    const first = vi.fn();
    const second = vi.fn();
    const { result, rerender } = renderHook(({ open }) => useBarPop(open), { initialProps: { open: first } });
    const pop = result.current;
    rerender({ open: second });

    expect(result.current).toBe(pop);
    result.current.close();
    expect(second).toHaveBeenCalledWith(ENGINE_POP_CLOSE_PATH);
    expect(first).not.toHaveBeenCalled();
  });
});
