// Leader events to sync actions (window-synchronizer spec 2.5, D5, D11, D15).

import { describe, expect, it } from "vitest";
import type { InputEvent } from "@antidetect/contracts";
import { ActionBuilder } from "../../src/sync/actionBuilder.ts";
import type { SyncAction } from "../../src/sync/syncTypes.ts";
import { descriptor, ev, SUBMIT } from "./syncHarness.ts";

function run(events: InputEvent[], endAt = 100000): SyncAction[] {
  const builder = new ActionBuilder();
  return [...events.flatMap((event) => builder.push(event)), ...builder.tick(endAt)];
}

const kinds = (actions: SyncAction[]) => actions.map((action) => action.kind);

describe("ActionBuilder", () => {
  it("turns a down and up under 5 px into one click with the press target", () => {
    const actions = run([ev.down(1000, 50, 140, SUBMIT), ev.up(1080, 52, 141)]);
    expect(actions).toEqual([{ kind: "click", at: 1000, leaderTab: "L1", button: "left", modifiers: [], target: SUBMIT }]);
  });

  it("holds a click 500 ms for a second click", () => {
    const builder = new ActionBuilder();
    builder.push(ev.down(1000, 50, 140, SUBMIT));
    expect(builder.push(ev.up(1080, 50, 140))).toEqual([]);
    expect(builder.tick(1400)).toEqual([]);
    expect(kinds(builder.tick(1580))).toEqual(["click"]);
  });

  it("turns two clicks within 500 ms into one doubleClick", () => {
    const actions = run([ev.down(1000, 50, 140, SUBMIT), ev.up(1060, 50, 140), ev.down(1250, 51, 140, SUBMIT), ev.up(1300, 51, 140)]);
    expect(kinds(actions)).toEqual(["doubleClick"]);
    expect(actions[0]).toMatchObject({ at: 1000, target: SUBMIT });
  });

  it("keeps two clicks 600 ms apart as two clicks", () => {
    const actions = run([ev.down(1000, 50, 140, SUBMIT), ev.up(1060, 50, 140), ev.down(1700, 50, 140, SUBMIT), ev.up(1760, 50, 140)]);
    expect(kinds(actions)).toEqual(["click", "click"]);
  });

  it("turns a press that moves past 5 px into a drag with the delta", () => {
    const actions = run([ev.down(1000, 100, 100, SUBMIT), ev.move(1050, 104, 101), ev.move(1100, 160, 130), ev.up(1150, 180, 140)]);
    expect(actions).toEqual([{ kind: "drag", at: 1000, leaderTab: "L1", button: "left", target: SUBMIT, deltaX: 80, deltaY: 40 }]);
  });

  it("turns a rest of 600 ms on an element into a hover", () => {
    const builder = new ActionBuilder();
    builder.push({ kind: "rest", seq: 0, at: 1100, tab: "L1", x: 50, y: 140, frameId: "f1", target: SUBMIT });
    expect(builder.tick(1500)).toEqual([]);
    expect(builder.tick(1600)).toEqual([{ kind: "hover", at: 1100, leaderTab: "L1", target: SUBMIT }]);
    expect(builder.tick(5000)).toEqual([]);
  });

  it("closes a text run with Enter and gives the run the focus of the last editable click", () => {
    const field = descriptor();
    const actions = run([
      ev.down(1000, 30, 80, field), ev.up(1050, 30, 80),
      ev.key(2000, "Shift", ""), ev.key(2010, "H", "H", ["Shift"]), ev.keyUp(2050, "H"),
      ev.key(2100, "i", "i"), { kind: "text", seq: 0, at: 2200, tab: "L1", text: "é" },
      ev.key(2300, "Enter", "\r"),
    ]);
    expect(kinds(actions)).toEqual(["click", "text", "key"]);
    expect(actions[1]).toEqual({ kind: "text", at: 2010, leaderTab: "L1", text: "Hié", focus: "click", target: field });
    expect(actions[2]).toEqual({ kind: "key", at: 2300, leaderTab: "L1", key: "Enter", modifiers: [] });
  });

  it("closes a text run after 1 s with no key, and a click closes it too", () => {
    const builder = new ActionBuilder();
    builder.push(ev.key(1000, "a", "a"));
    expect(builder.tick(1900)).toEqual([]);
    expect(kinds(builder.tick(2000))).toEqual(["text"]);
    const clicked = run([ev.key(1000, "a", "b"), ev.down(1200, 50, 140, SUBMIT), ev.up(1250, 50, 140)]);
    expect(kinds(clicked)).toEqual(["text", "click"]);
  });

  it("gives a text run the focus none after a click on a button", () => {
    const actions = run([ev.down(1000, 50, 140, SUBMIT), ev.up(1050, 50, 140), ev.key(1700, "x", "x")]);
    expect(actions[1]).toMatchObject({ kind: "text", focus: "none", target: null });
  });

  it("gives a text run the focus unknown after Tab, a label click, a navigation or no click", () => {
    const field = descriptor();
    const label = descriptor({ role: null, name: null, tag: "label", text: "Email", editable: false });
    const tabbed = run([ev.down(1000, 30, 80, field), ev.up(1050, 30, 80), ev.key(1700, "Tab", "\t"), ev.key(1800, "x", "x")]);
    expect(tabbed[2]).toMatchObject({ kind: "text", focus: "unknown", target: null });
    const labelled = run([ev.down(1000, 30, 80, label), ev.up(1050, 30, 80), ev.key(1700, "x", "x")]);
    expect(labelled[1]).toMatchObject({ kind: "text", focus: "unknown", target: null });
    expect(run([ev.key(1000, "x", "x")])[0]).toMatchObject({ kind: "text", focus: "unknown", target: null });
  });

  it("turns a Control chord and the named keys into key actions", () => {
    const actions = run([ev.key(1000, "Control", "", ["Control"]), ev.key(1010, "a", "a", ["Control"]), ev.key(1100, "Tab", "\t"), ev.key(1200, "ArrowDown", "")]);
    expect(actions).toEqual([
      { kind: "key", at: 1010, leaderTab: "L1", key: "a", modifiers: ["Control"] },
      { kind: "key", at: 1100, leaderTab: "L1", key: "Tab", modifiers: [] },
      { kind: "key", at: 1200, leaderTab: "L1", key: "ArrowDown", modifiers: [] },
    ]);
  });

  it("sums wheels with gaps under 300 ms into one scroll", () => {
    const wheel = (at: number, deltaY: number, target = null as typeof SUBMIT | null) =>
      ({ kind: "wheel", seq: 0, at, tab: "L1", x: 10, y: 10, deltaX: 0, deltaY, frameId: "f1", target }) as InputEvent;
    const actions = run([wheel(1000, 100, SUBMIT), wheel(1200, 120), wheel(1450, 80), wheel(1800, 40)]);
    expect(actions).toEqual([
      { kind: "scroll", at: 1000, leaderTab: "L1", deltaX: 0, deltaY: 300, target: SUBMIT },
      { kind: "scroll", at: 1800, leaderTab: "L1", deltaX: 0, deltaY: 40, target: null },
    ]);
  });

  it("maps navigations to navigate, history and pageNavigation", () => {
    const nav = (at: number, transition: string, initiator: string, url: string) =>
      ({ kind: "navigation", seq: 0, at, tab: "L1", url, transition, initiator }) as InputEvent;
    const actions = run([
      nav(1000, "typed", "browser", "https://a.test/x"),
      nav(2000, "back", "browser", "https://a.test/"),
      nav(3000, "reload", "browser", "https://a.test/"),
      nav(4000, "link", "page", "https://a.test/y"),
      nav(5000, "form", "page", "https://a.test/z"),
    ]);
    expect(actions).toEqual([
      { kind: "navigate", at: 1000, leaderTab: "L1", url: "https://a.test/x" },
      { kind: "history", at: 2000, leaderTab: "L1", url: "https://a.test/", action: "back" },
      { kind: "history", at: 3000, leaderTab: "L1", url: "https://a.test/", action: "reload" },
      { kind: "pageNavigation", at: 4000, leaderTab: "L1", url: "https://a.test/y" },
      { kind: "pageNavigation", at: 5000, leaderTab: "L1", url: "https://a.test/z" },
    ]);
  });

  it("maps tab events to newTab, pageTab and closeTab, and activated to the current tab", () => {
    const tab = (at: number, type: string, tabId: string, cause: string) =>
      ({ kind: "tab", seq: 0, at, tab: tabId, type, windowId: "w1", openerTab: "L1", cause }) as InputEvent;
    const builder = new ActionBuilder();
    const actions = [
      ...builder.push(tab(1000, "opened", "L2", "user")),
      ...builder.push(tab(2000, "opened", "L3", "page")),
      ...builder.push(tab(3000, "activated", "L1", "user")),
      ...builder.push(tab(4000, "closed", "L3", "user")),
    ];
    expect(actions).toEqual([
      { kind: "newTab", at: 1000, leaderTab: "L2", url: null },
      { kind: "pageTab", at: 2000, leaderTab: "L3", openerTab: "L1" },
      { kind: "closeTab", at: 4000, leaderTab: "L3" },
    ]);
    expect(builder.leaderTab).toBe("L1");
  });

  it("gives redacted password keys no key and no text", () => {
    const field = descriptor();
    const redacted = (at: number) => ({ kind: "redacted", seq: 0, at, tab: "L1" }) as InputEvent;
    const actions = run([ev.key(900, "u", "u"), redacted(1000), redacted(1100), redacted(1200), ev.key(1300, "Enter", "\r")]);
    expect(actions).toEqual([
      { kind: "text", at: 900, leaderTab: "L1", text: "u", focus: "unknown", target: null },
      { kind: "redacted", at: 1000, leaderTab: "L1" },
      { kind: "key", at: 1300, leaderTab: "L1", key: "Enter", modifiers: [] },
    ]);
    expect(JSON.stringify(actions)).not.toContain(field.name);
  });

  it("marks a file chooser and a drop as unsupported", () => {
    const actions = run([{ kind: "fileChooser", seq: 0, at: 1000, tab: "L1" }, { kind: "drop", seq: 0, at: 2000, tab: "L1" }]);
    expect(actions).toEqual([
      { kind: "unsupported", at: 1000, leaderTab: "L1", what: "fileChooser" },
      { kind: "unsupported", at: 2000, leaderTab: "L1", what: "drop" },
    ]);
  });
});
