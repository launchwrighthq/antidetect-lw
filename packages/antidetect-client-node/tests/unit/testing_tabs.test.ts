import { describe, expect, it } from "vitest";
import { AntidetectError, NoSuchTab, NotLaunched } from "../../src/index.ts";
import { FakeSession, FakeTab } from "../../src/testing.ts";

describe("FakeSession tabs", () => {
  it("gives each tab its own page and answers", async () => {
    const fake = new FakeSession();
    fake.page({ text: "first page" });
    fake.answer("evaluate", "first");
    const second = await fake.newTab({ url: "https://x.test/two", window: false });
    second.page({ text: "second page" });
    second.answer("evaluate", "second");
    second.addElement("#a", { value: "kept" });
    expect([await fake.innerText(), await second.innerText()]).toEqual(["first page", "second page"]);
    expect([await fake.evaluate("1"), await second.evaluate("1")]).toEqual(["first", "second"]);
    expect(await fake.locator("#a").count()).toBe(0);
    expect(await second.locator("#a").inputValue()).toBe("kept");
    expect(await second.url()).toBe("https://x.test/two");
  });

  it("records the tab of each tab call and keeps cookies on the session", async () => {
    const fake = new FakeSession();
    const tab = await fake.newTab();
    fake.calls.length = 0;
    await tab.click("e1");
    await tab.loadState();
    await fake.addCookies([{ name: "a", value: "1", url: "https://x.test/" }]);
    expect(fake.calls.slice(0, 2)).toEqual([
      ["click", { ref: "e1", tab: tab.id }],
      ["load_state", { tab: tab.id }],
    ]);
    expect(fake.calls[2]?.[1]).not.toHaveProperty("tab");
    expect((await fake.getCookies()).map((cookie) => cookie.name)).toEqual(["a"]);
  });

  it("keeps no tab in the page state of a tab tool", async () => {
    const fake = new FakeSession();
    const tab = await fake.newTab();
    await tab.setDialogPolicy({ action: "accept", delayMs: [0, 0] });
    expect(tab.dialogPolicy).toEqual({ action: "accept", minDelayMs: 0, maxDelayMs: 0 });
    expect(fake.calls.at(-1)).toEqual(["set_dialog_policy", { ...tab.dialogPolicy, tab: tab.id }]);
  });

  it("refuses a tab call of a closed session with NotLaunched", async () => {
    const fake = new FakeSession();
    const [tab] = await fake.tabs();
    await fake.close();
    await expect(tab!.navigate("https://x.test/")).rejects.toBeInstanceOf(NotLaunched);
  });

  it("moves the default to a new window and keeps the pinned tab", async () => {
    const fake = new FakeSession();
    const background = await fake.newTab({ window: false });
    const windowed = await fake.newTab();
    const infos = (await fake.tabs()).map((tab) => [tab.id, tab.windowId, tab.active, tab.default]);
    expect(infos).toEqual([
      ["tab-1", "window-1", true, false],
      [background.id, "window-1", false, false],
      [windowed.id, "window-2", true, true],
    ]);
    expect(fake.tabId).toBe("tab-1");
    expect(String(windowed)).toBe("FakeTab(tab-3 window=window-2 active=true)");
  });

  it("closes a tab, refuses the last one and throws NoSuchTab for a closed id", async () => {
    const fake = new FakeSession();
    const second = await fake.newTab();
    await second.close();
    expect(fake.calls.at(-1)).toEqual(["close_tab", { tab: second.id }]);
    await expect(second.click("e1")).rejects.toBeInstanceOf(NoSuchTab);
    await expect(fake.tab(second.id)).rejects.toBeInstanceOf(NoSuchTab);
    const error = await (await fake.tab("tab-1")).close().catch((caught: unknown) => caught);
    expect((error as AntidetectError).code).toBe("last_tab");
  });

  it("returns the tab that openPopup opened from expectPopup", async () => {
    const fake = new FakeSession();
    fake.addElement("text=Docs", { text: "Docs" });
    const popup = await fake.expectPopup(async () => {
      await fake.locator("text=Docs").click();
      fake.openPopup("https://x.test/docs");
    });
    expect(popup).toBeInstanceOf(FakeTab);
    expect([popup.windowId, popup.active, popup.default]).toEqual(["window-1", true, true]);
    expect(await popup.url()).toBe("https://x.test/docs");
  });

  it("keeps captchas on their own tab", async () => {
    const fake = new FakeSession();
    const tab = await fake.newTab({ url: "https://example.com/" });
    tab.addCaptcha("arkose", { coveredBy: ["2captcha"] });
    expect(await fake.captchaState()).toEqual([]);
    expect((await tab.captchaState())[0]?.kind).toBe("arkose");
  });

  it("keeps upload bytes by their fake path", async () => {
    const fake = new FakeSession();
    fake.addElement("#file");
    await fake.locator("#file").setInputFiles([{ name: "photo.jpg", data: Buffer.from("jpeg") }]);
    expect(fake.uploads.size).toBe(1);
    const [path, data] = [...fake.uploads][0]!;
    expect(path.endsWith("/photo.jpg")).toBe(true);
    expect(String(data)).toBe("jpeg");
    expect(fake.calls.at(-1)?.[1].paths).toEqual([path]);
  });

  it("takes a hidden file input by its label", async () => {
    const fake = new FakeSession();
    const labelled = fake.addElement("#avatar", { visible: false, box: null, labelBox: { x: 0, y: 0, width: 80, height: 20 } });
    fake.addElement("#bare", { visible: false, box: null });
    await fake.locator("#avatar").setInputFiles([{ name: "a.png", data: Buffer.from("png") }]);
    expect(labelled.files.map((path) => path.split("/").at(-1))).toEqual(["a.png"]);
    const error = await fake.locator("#bare").setInputFiles([{ name: "a.png", data: Buffer.from("png") }]).catch((caught: unknown) => caught);
    expect((error as AntidetectError).code).toBe("invalid_argument");
    expect((error as AntidetectError).message).toContain("pass the locator of the visible control");
  });

  it("restores and clears cookies in the jar", async () => {
    const fake = new FakeSession();
    const saved = [
      { name: "sid", value: "1", url: "https://app.x.test/" },
      { name: "lang", value: "en", domain: ".x.test", path: "/" },
    ];
    expect((await fake.addCookies(saved)).map((result) => result.ok)).toEqual([true, true]);
    expect(new Set((await fake.getCookies({ urls: ["https://app.x.test/"] })).map((cookie) => cookie.name))).toEqual(new Set(["sid", "lang"]));
    expect(await fake.getCookies({ urls: ["https://other.test/"] })).toEqual([]);
    expect(await fake.clearCookies({ domain: "x.test" })).toBe(2);
    expect(fake.cookies).toEqual([]);
  });
});
