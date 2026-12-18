// The captcha image capture for ImageToTextTask (spec 2.7): a screenshot of the
// image box first, the image bytes through a canvas when the tab cannot be shot.

import { describe, expect, it } from "vitest";
import { captureChallengeImage } from "../../src/solvers/solve/imageCapture.ts";
import { challengeOf, ScriptedTab, solverContext } from "./support/solvePage.ts";

const PAGE = "https://www.instagram.com/challenge/";
const BOX = { x: 20, y: 100, width: 200, height: 70 };

// jsdom has no canvas, so the test gives the image a size and the canvas a fixed read.
function imageTab(toDataUrl: string): ScriptedTab {
  const tab = new ScriptedTab('<img src="https://www.instagram.com/captcha/tfbimage/abc" data-box="20,100,200,70">', PAGE);
  tab.read(`(() => {
    Object.defineProperty(HTMLImageElement.prototype, "complete", { get: () => true });
    Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", { get: () => 200 });
    Object.defineProperty(HTMLImageElement.prototype, "naturalHeight", { get: () => 70 });
    HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {} });
    HTMLCanvasElement.prototype.toDataURL = ${toDataUrl};
  })()`);
  return tab;
}

const challenge = challengeOf("image-text", PAGE, { recipe: "facebook-text", box: BOX });

describe("captureChallengeImage", () => {
  it("shoots the image box of the challenge", async () => {
    const tab = imageTab("() => 'data:image/png;base64,Ynl0ZXM='");
    expect(await captureChallengeImage(challenge, solverContext(tab))).toBe("c2hvdA==");
    expect(tab.calls.find((call) => call.method === "screenshot")).toEqual({ method: "screenshot", params: { clip: BOX, tab: "tab-1" } });
  });

  it("reads the image bytes when the tab is hidden", async () => {
    const tab = imageTab("() => 'data:image/png;base64,Ynl0ZXM='");
    tab.screenshotError = "tab_hidden";
    const ctx = solverContext(tab);
    expect(await captureChallengeImage(challenge, ctx)).toBe("Ynl0ZXM=");
    expect(ctx.log.lines.join("\n")).toContain("tab_hidden");
  });

  it("gives image_unreadable when the canvas is tainted", async () => {
    const tab = imageTab("() => { throw new DOMException('tainted', 'SecurityError'); }");
    tab.screenshotError = "out_of_viewport";
    await expect(captureChallengeImage(challenge, solverContext(tab))).rejects.toMatchObject({ code: "image_unreadable" });
  });

  it("lets another engine failure go up", async () => {
    const tab = imageTab("() => 'data:image/png;base64,Ynl0ZXM='");
    tab.screenshotError = "not_launched";
    await expect(captureChallengeImage(challenge, solverContext(tab))).rejects.toMatchObject({ code: "not_launched" });
  });

  it("refuses a challenge with no image box", async () => {
    const tab = imageTab("() => ''");
    await expect(captureChallengeImage(challengeOf("image-text", PAGE), solverContext(tab))).rejects.toMatchObject({ code: "image_unreadable" });
  });
});
