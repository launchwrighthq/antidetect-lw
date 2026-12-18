// A sync refuses script input on its profiles (window-synchronizer spec 1.4,
// D14): the CDP input and navigation methods get sync_active, read methods pass,
// and a profile outside the sync passes everything.

import { describe, expect, it } from "vitest";
import { cdpSyncGuard } from "../src/index.ts";

const REFUSED = [
  "Input.dispatchMouseEvent",
  "Input.dispatchKeyEvent",
  "Input.dispatchTouchEvent",
  "Input.dispatchDragEvent",
  "Input.insertText",
  "Input.imeSetComposition",
  "Input.emulateTouchFromMouseEvent",
  "Input.synthesizeScrollGesture",
  "Input.synthesizeTapGesture",
  "Input.synthesizePinchGesture",
  "DOM.setFileInputFiles",
  "Page.navigate",
  "Page.reload",
  "Page.navigateToHistoryEntry",
  "Target.createTarget",
  "Target.closeTarget",
  "Page.close",
  "Page.handleJavaScriptDialog",
];

const READS = ["Runtime.evaluate", "Runtime.enable", "Page.getFrameTree", "Page.getNavigationHistory", "DOM.getDocument", "Page.captureScreenshot", "Target.setAutoAttach"];

const inSync = (profileId: string) => (profileId === "follower" ? { leaderName: "Main window" } : undefined);

describe("cdpSyncGuard", () => {
  it.each(REFUSED)("refuses %s on a sync profile with sync_active and the leader's name", (method) => {
    const answer = cdpSyncGuard("follower", inSync)({ id: 1, method, sessionId: "s1" });
    const { error } = answer as { error: { code: number; message: string } };
    expect(error.code).toBe(-32000);
    expect(error.message).toContain(method);
    expect(error.message).toContain("sync_active");
    expect(error.message).toContain("Main window");
    expect(error.message).toContain("Stop the sync");
  });

  it.each(READS)("passes the read method %s on a sync profile", (method) => {
    expect(cdpSyncGuard("follower", inSync)({ id: 1, method })).toBeNull();
  });

  it("passes every method of a profile outside the sync", () => {
    for (const method of REFUSED) expect(cdpSyncGuard("other", inSync)({ id: 1, method })).toBeNull();
  });

  it("asks the guard at each call, so a stopped sync lets input through", () => {
    let running = true;
    const intercept = cdpSyncGuard("p1", () => (running ? { leaderName: "L" } : undefined));
    expect(intercept({ id: 1, method: "Page.navigate" })).not.toBeNull();
    running = false;
    expect(intercept({ id: 2, method: "Page.navigate" })).toBeNull();
  });
});
