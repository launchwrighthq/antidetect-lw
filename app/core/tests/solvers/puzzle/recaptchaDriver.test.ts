// The reCAPTCHA grid driver (captcha puzzle mode spec 2.4, 3.3 rows "Static
// grid", "Replaced tiles", "4x4 grid", "Error line", "Block page",
// "Unsupported prompt" and "Screenshot only") against fixture grid frames and
// a scripted answer source.

import { describe, expect, it } from "vitest";
import type { Box } from "@antidetect/contracts";
import { GRID_READ_SCRIPT } from "../../../src/solvers/puzzle/gridReadScript.ts";
import { parseGridRead } from "../../../src/solvers/puzzle/gridRead.ts";
import { driveRecaptchaGrid, RECAPTCHA_TIMING } from "../../../src/solvers/puzzle/recaptchaDriver.ts";
import type { GridReply } from "../../../src/solvers/puzzle/types.ts";
import { steppedClock } from "../vision/fakeHcaptcha.ts";
import { FakeRecaptchaTab, inside, recaptchaChallenge, recaptchaContext, ScriptedGridSource, tiles, unsupported, type Point } from "./fakeRecaptcha.ts";

const PICTURE_READS = ["fetch", "XMLHttpRequest", "toDataURL", "getImageData"];
const ALL_9 = [1, 2, 3, 4, 5, 6, 7, 8, 9];

function setup(replies: GridReply[], fixture?: string) {
  const clock = steppedClock();
  const tab = new FakeRecaptchaTab(clock, fixture);
  const source = new ScriptedGridSource(replies, clock);
  const ctx = recaptchaContext(tab, clock);
  const tally = { cents: 0 };
  const drive = () => driveRecaptchaGrid(recaptchaChallenge(), ctx, source, tally);
  return { clock, tab, source, ctx, tally, drive };
}

const center = (box: Box): Point => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

function expectNear(point: Point, box: Box): void {
  const middle = center(box);
  expect(Math.abs(point.x - middle.x)).toBeLessThanOrEqual(4);
  expect(Math.abs(point.y - middle.y)).toBeLessThanOrEqual(4);
}

function expectNoPictureRead(tab: FakeRecaptchaTab): void {
  const scripts = tab.gridScripts();
  expect(scripts.length).toBeGreaterThan(0);
  for (const script of scripts) for (const name of PICTURE_READS) expect(script).not.toContain(name);
}

const targets = (tab: FakeRecaptchaTab) => tab.clicks().map((click) => click.target);

describe("the reCAPTCHA grid driver", () => {
  it("opens the grid with one checkbox click, clicks the answered 3x3 tile centers, then Verify, and ends solved on the checked anchor", async () => {
    const { tab, source, tally, drive } = setup([tiles([1, 5, 9], 0.25)]);
    tab.gridShown = false;
    tab.onClick = (target) => {
      if (target.kind === "checkbox") tab.gridShown = true;
      if (target.kind === "verify") tab.check();
    };

    expect(await drive()).toBeUndefined();

    expect(targets(tab)).toEqual([{ kind: "checkbox" }, { kind: "tile", tile: 1 }, { kind: "tile", tile: 5 }, { kind: "tile", tile: 9 }, { kind: "verify" }]);
    const clicks = tab.clicks();
    for (const [index, tile] of [1, 5, 9].entries()) expectNear(clicks[index + 1]!.point, tab.tileBoxInPage(tile));
    expectNear(clicks[4]!.point, tab.inPage("#recaptcha-verify-button"));
    expect(source.asks).toHaveLength(1);
    const ask = source.asks[0]!;
    expect(ask).toMatchObject({ picture: "shot-1", width: 386, height: 386, rows: 3, columns: 3, candidates: ALL_9, pageUrl: "https://shop.example/checkout" });
    expect(ask.prompt).toBe("Select all images with traffic lights Click verify once there are none left.");
    expect(ask.tilePictures).toBeUndefined();
    expect(tab.screenshots()).toEqual([{ clip: { x: 207, y: 181, width: 386, height: 386 }, tab: "tab-1" }]);
    expect(tally.cents).toBe(0.25);
    expectNoPictureRead(tab);
  });

  it("asks again with only the replaced tiles and their pictures after they load, and presses Verify after an empty answer", async () => {
    const { tab, source, tally, drive } = setup([tiles([2, 4]), tiles([4]), tiles([])]);
    let swaps = 0;
    tab.onClick = (target) => {
      if (target.kind === "tile") tab.replaceTile(target.tile, `https://www.google.com/recaptcha/api2/payload?p=swap-${(swaps += 1)}`, 2_000);
      if (target.kind === "verify") tab.check();
    };

    expect(await drive()).toBeUndefined();

    expect(source.asks.map((ask) => ask.candidates)).toEqual([ALL_9, [2, 4], [4]]);
    expect(Object.keys(source.asks[1]!.tilePictures ?? {})).toEqual(["2", "4"]);
    expect(Object.keys(source.asks[2]!.tilePictures ?? {})).toEqual(["4"]);
    expect(targets(tab)).toEqual([{ kind: "tile", tile: 2 }, { kind: "tile", tile: 4 }, { kind: "tile", tile: 4 }, { kind: "verify" }]);
    const shots = tab.screenshots();
    expect(shots[1]).toEqual({ clip: { x: 207, y: 181, width: 386, height: 386 }, tab: "tab-1" });
    expect(shots[2]).toEqual({ clip: tab.tileBoxInPage(2), tab: "tab-1" });
    expect(source.asks[1]!.atMs - source.asks[0]!.atMs).toBeGreaterThanOrEqual(2_000);
    expect(tally.cents).toBeCloseTo(0.3);
    expectNoPictureRead(tab);
  });

  it("maps tile 16 of a 4x4 grid to the lower right tile box in page points", async () => {
    const { tab, source, drive } = setup([tiles([16])], "recaptcha-grid-44.html");
    tab.onClick = (target) => {
      if (target.kind === "verify") tab.check();
    };

    expect(await drive()).toBeUndefined();

    expect(source.asks[0]).toMatchObject({ rows: 4, columns: 4, candidates: Array.from({ length: 16 }, (_, index) => index + 1) });
    const lowerRight = tab.tileBoxInPage(16);
    expect(lowerRight).toEqual({ x: 498, y: 472, width: 95, height: 95 });
    const [first] = tab.clicks();
    expect(first!.target).toEqual({ kind: "tile", tile: 16 });
    expect(inside(first!.point, lowerRight)).toBe(true);
    expectNear(first!.point, lowerRight);
    expectNoPictureRead(tab);
  });

  it("runs a next round when an error line shows after Verify", async () => {
    const { tab, source, ctx, drive } = setup([tiles([1]), tiles([3])]);
    let verifies = 0;
    tab.onClick = (target) => {
      if (target.kind !== "verify") return;
      verifies += 1;
      if (verifies === 1) tab.showError("rc-imageselect-error-select-more");
      else tab.check();
    };

    expect(await drive()).toBeUndefined();

    expect(source.asks).toHaveLength(2);
    expect(targets(tab)).toEqual([{ kind: "tile", tile: 1 }, { kind: "verify" }, { kind: "tile", tile: 3 }, { kind: "verify" }]);
    expect(ctx.log.lines.some((line) => line.startsWith("recaptcha grid on shop.example round 2 ask 1"))).toBe(true);
    expectNoPictureRead(tab);
  });

  it("runs a next round on a new picture after Verify", async () => {
    const { tab, source, drive } = setup([tiles([1]), tiles([2])]);
    let verifies = 0;
    tab.onClick = (target) => {
      if (target.kind !== "verify") return;
      verifies += 1;
      if (verifies === 1) tab.newRound("https://www.google.com/recaptcha/api2/payload?p=round-2");
      else tab.check();
    };
    expect(await drive()).toBeUndefined();
    expect(source.asks).toHaveLength(2);
  });

  it("fails with google_blocked on the block page, with no ask and no click", async () => {
    const { tab, source, drive } = setup([], "recaptcha-grid-blocked.html");
    expect(await drive()).toBe("google_blocked");
    expect(source.asks).toEqual([]);
    expect(tab.clicks()).toEqual([]);
    expectNoPictureRead(tab);
  });

  it("clicks reload three times on an unsupported prompt, then fails with unsupported_prompt", async () => {
    const { tab, source, drive } = setup([unsupported(), unsupported(), unsupported()]);
    expect(await drive()).toBe("unsupported_prompt");
    expect(source.asks).toHaveLength(3);
    expect(targets(tab)).toEqual([{ kind: "reload" }, { kind: "reload" }, { kind: "reload" }]);
    for (const click of tab.clicks()) expectNear(click.point, tab.inPage("#recaptcha-reload-button"));
    expectNoPictureRead(tab);
  });

  it("fails with check_failed when the grid closes with an empty field and the page stays for the grace", async () => {
    const { tab, clock, drive } = setup([tiles([1])]);
    let verifyMs = 0;
    tab.onClick = (target) => {
      if (target.kind !== "verify") return;
      verifyMs = clock.now().getTime();
      tab.gridShown = false;
    };
    expect(await drive()).toBe("check_failed");
    expect(clock.now().getTime() - verifyMs).toBeGreaterThanOrEqual(RECAPTCHA_TIMING.closedGraceMs);
  });

  it("counts a page that navigates after Verify as solved", async () => {
    const { tab, drive } = setup([tiles([1])]);
    tab.onClick = (target) => {
      if (target.kind !== "verify") return;
      tab.gridShown = false;
      tab.navigationCount += 1;
      tab.url = "https://shop.example/thanks";
    };
    expect(await drive()).toBeUndefined();
  });

  it("fails with out_of_viewport when the tile table leaves the viewport, with no shot", async () => {
    const { tab, source, drive } = setup([]);
    tab.gridBox = { x: 200, y: 400, width: 400, height: 580 };
    expect(await drive()).toBe("out_of_viewport");
    expect(tab.screenshots()).toEqual([]);
    expect(source.asks).toEqual([]);
  });

  it("stops after 6 rounds with too_many_rounds", async () => {
    const { tab, source, drive } = setup(Array.from({ length: 6 }, () => tiles([1])));
    tab.onClick = (target) => {
      if (target.kind === "verify") tab.showError("rc-imageselect-incorrect-response");
    };
    expect(await drive()).toBe("too_many_rounds");
    expect(source.asks).toHaveLength(RECAPTCHA_TIMING.maxRounds);
  });

  it("fails with answer_timeout when the source answers past the try's answer timeout", async () => {
    const clock = steppedClock();
    const tab = new FakeRecaptchaTab(clock);
    const ctx = recaptchaContext(tab, clock);
    const hang = { answerGrid: () => new Promise<GridReply>(() => undefined) };
    expect(await driveRecaptchaGrid(recaptchaChallenge(), ctx, hang, { cents: 0 })).toBe("answer_timeout");
    expect(clock.elapsedMs()).toBe(ctx.settings.answerTimeoutSeconds * 1000);
    expect(tab.clicks()).toEqual([]);
  });

  it("ends solved at once when the anchor is already checked", async () => {
    const { tab, source, drive } = setup([]);
    tab.check();
    expect(await drive()).toBeUndefined();
    expect(source.asks).toEqual([]);
    expect(tab.clicks()).toEqual([]);
  });
});

describe("the grid read", () => {
  it("holds no request and no picture read", () => {
    for (const name of PICTURE_READS) expect(GRID_READ_SCRIPT).not.toContain(name);
  });

  it("refuses a shown table whose tile count is not rows x columns", () => {
    const box = { x: 0, y: 0, width: 10, height: 10 };
    const read = { blocked: false, rows: 3, columns: 3, table: box, tiles: [{ box, src: "a", selected: false, loaded: true, natural: { width: 100, height: 100 } }], prompt: "p", verify: null, reload: null, errors: [] };
    expect(parseGridRead(read)).toBeUndefined();
    expect(parseGridRead({ ...read, rows: 1, columns: 1 })).toEqual({ ...read, rows: 1, columns: 1 });
  });
});
