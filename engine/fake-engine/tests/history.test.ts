import { describe, expect, it } from "vitest";
import { launchedOn } from "./support/engine.ts";

// goHistory of window-synchronizer spec 2.6: back, forward and reload of the
// tab's session history, and no_history with no entry to go to.
describe("goHistory", () => {
  it("goes back and forward between committed pages and reloads the current one", () => {
    const engine = launchedOn("https://example.com/one");
    engine.navigate({ url: "https://example.com/two" });
    expect(engine.goHistory({ action: "back" })).toEqual({ url: "https://example.com/one" });
    expect(engine.snapshot().url).toBe("https://example.com/one");
    expect(engine.goHistory({ action: "forward" })).toEqual({ url: "https://example.com/two" });
    const before = engine.readLoadState().navigationCount;
    expect(engine.goHistory({ action: "reload" })).toEqual({ url: "https://example.com/two" });
    expect(engine.readLoadState().navigationCount).toBe(before + 1);
  });

  it("fails each action with no_history on a fresh tab, and forward at the newest entry", () => {
    const engine = launchedOn("");
    for (const action of ["back", "forward", "reload"] as const) {
      expect(() => engine.goHistory({ action })).toThrowError(expect.objectContaining({ code: "no_history" }));
    }
    engine.navigate({ url: "https://example.com/one" });
    expect(() => engine.goHistory({ action: "forward" })).toThrowError(expect.objectContaining({ code: "no_history" }));
    expect(() => engine.goHistory({ action: "back" })).toThrowError(expect.objectContaining({ code: "no_history" }));
  });

  it("a new navigation after back drops the forward entries, and a link click adds an entry", () => {
    const engine = launchedOn("https://example.com/one");
    engine.navigate({ url: "https://example.com/two" });
    engine.goHistory({ action: "back" });
    engine.navigate({ url: "https://example.com/form" });
    expect(() => engine.goHistory({ action: "forward" })).toThrowError(expect.objectContaining({ code: "no_history" }));
    engine.click({ ref: "e14", humanInput: false });
    expect(engine.snapshot().url).toBe("https://example.com/done");
    expect(engine.goHistory({ action: "back" })).toEqual({ url: "https://example.com/form" });
    expect(engine.goHistory({ action: "back" })).toEqual({ url: "https://example.com/one" });
  });

  it("keeps one history per tab", () => {
    const engine = launchedOn("https://example.com/one");
    engine.navigate({ url: "https://example.com/two" });
    const { tab } = engine.newTab({ url: "https://example.com/other" });
    expect(() => engine.goHistory({ action: "back", tab: tab.id })).toThrowError(expect.objectContaining({ code: "no_history" }));
    expect(engine.goHistory({ action: "back", tab: "tab-1" })).toEqual({ url: "https://example.com/one" });
  });
});
