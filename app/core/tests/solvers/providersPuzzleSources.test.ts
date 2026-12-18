// The puzzle answer sources of the paid services against the fake provider
// (captcha puzzle mode spec 2.5, 2.6, 3.3 "Source requests", "Point to tile").

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GridAsk, PointAsk } from "../../src/solvers/puzzle/types.ts";
import { createPostJson } from "../../src/solvers/providers/postJson.ts";
import { ProviderError } from "../../src/solvers/providers/providerErrors.ts";
import { createProviderGridSource, createProviderPointSource, tileAtPoint } from "../../src/solvers/providers/puzzleSources.ts";
import { providerEntry } from "../../src/solvers/providers/registry.ts";
import { atFake, fakeSolverContext, PROCESSING, providerError, ready, startFakeProvider, type FakeProvider } from "./fakeProvider.ts";

const KEY = "test-key";
const http = createPostJson();

function gridAsk(extra: Partial<GridAsk> = {}): GridAsk {
  return {
    picture: "cm91bmQ=",
    width: 300,
    height: 300,
    rows: 3,
    columns: 3,
    prompt: "Select all images with traffic lights",
    candidates: [1, 2, 3, 4, 5, 6, 7, 8, 9],
    pageUrl: "https://www.google.com/recaptcha/api2/demo",
    siteKey: "site-key-1",
    ...extra,
  };
}

const POINT_ASK: PointAsk = {
  picture: "ZnJhbWU=",
  width: 400,
  height: 600,
  instruction: "Follow the instruction at the top of the image. Click each object it asks for.",
  pageUrl: "https://accounts.hcaptcha.com/demo",
};

/** A createTask reply that answers at once, as CapSolver does for a classification task. */
function readyAtOnce(solution: Record<string, unknown>) {
  return { body: { errorId: 0, status: "ready", solution, taskId: "cap-1" } };
}

let fake: FakeProvider;

beforeEach(async () => {
  fake = await startFakeProvider();
});

afterEach(async () => {
  await fake.close();
});

function createdTasks(): Record<string, unknown>[] {
  return fake.requestsTo("/createTask").map((request) => request.body.task as Record<string, unknown>);
}

function gridSource(id: "capsolver" | "2captcha" | "anticaptcha") {
  const source = createProviderGridSource(atFake(providerEntry(id), fake), KEY, http);
  if (!source) throw new Error(`${id} has no grid source`);
  return source;
}

function pointSource(id: "2captcha" | "anticaptcha") {
  const source = createProviderPointSource(atFake(providerEntry(id), fake), KEY, http);
  if (!source) throw new Error(`${id} has no point source`);
  return source;
}

describe("CapSolver ReCaptchaV2Classification", () => {
  it("sends the round picture with the question code and maps 0-based objects to tiles", async () => {
    fake.reply("/createTask", readyAtOnce({ type: "multi", objects: [0, 4, 8], size: 3 }));
    const reply = await gridSource("capsolver").answerGrid(gridAsk({ candidates: [1, 2, 3, 4, 5, 6, 7, 8] }), fakeSolverContext());

    expect(createdTasks()).toEqual([
      {
        type: "ReCaptchaV2Classification",
        image: "cm91bmQ=",
        question: "/m/015qff",
        websiteURL: "https://www.google.com/recaptcha/api2/demo",
        websiteKey: "site-key-1",
      },
    ]);
    expect(fake.requestsTo("/getTaskResult")).toEqual([]);
    expect(reply).toEqual({ status: "tiles", tiles: [1, 5], costCents: 0.04 });
  });

  it("sends each replaced tile alone on a follow-up ask and keeps the tiles with an object", async () => {
    fake.reply("/createTask", readyAtOnce({ type: "single", hasObject: true, size: 1 }), readyAtOnce({ type: "single", hasObject: false, size: 1 }));
    const ask = gridAsk({ candidates: [2, 7], tilePictures: { 2: "dGlsZTI=", 7: "dGlsZTc=" } });
    const reply = await gridSource("capsolver").answerGrid(ask, fakeSolverContext());

    expect(createdTasks().map((task) => task.image)).toEqual(["dGlsZTI=", "dGlsZTc="]);
    expect(reply).toEqual({ status: "tiles", tiles: [2], costCents: 0.08 });
  });

  it("answers unsupported for a prompt outside the label table and sends no request", async () => {
    const reply = await gridSource("capsolver").answerGrid(gridAsk({ prompt: "Select all images with vehicles" }), fakeSolverContext());

    expect(reply).toEqual({ status: "unsupported", costCents: 0 });
    expect(fake.requests).toEqual([]);
  });

  it("answers unsupported when CapSolver cannot read the picture", async () => {
    fake.reply("/createTask", readyAtOnce({ type: "", size: 0, hasObject: false }));
    const reply = await gridSource("capsolver").answerGrid(gridAsk(), fakeSolverContext());
    expect(reply.status).toBe("unsupported");
  });

  it("refuses an answer for a grid size the page does not show", async () => {
    fake.reply("/createTask", readyAtOnce({ type: "multi", objects: [0], size: 4 }));

    await expect(gridSource("capsolver").answerGrid(gridAsk(), fakeSolverContext())).rejects.toMatchObject({ code: "answer_incomplete" });
  });
});

describe("2Captcha GridTask", () => {
  it("sends rows, columns, the prompt as comment and no imgType, and keeps 1-based candidates", async () => {
    fake.reply("/getTaskResult", PROCESSING, ready({ click: [1, 3, 9] }));
    const reply = await gridSource("2captcha").answerGrid(gridAsk({ candidates: [1, 2, 3] }), fakeSolverContext());

    expect(createdTasks()).toEqual([
      { type: "GridTask", body: "cm91bmQ=", rows: 3, columns: 3, comment: "Select all images with traffic lights", canNoAnswer: 1 },
    ]);
    expect(createdTasks()[0]).not.toHaveProperty("imgType");
    expect(reply).toEqual({ status: "tiles", tiles: [1, 3], costCents: 0 });
  });

  it("refuses a tile index outside the grid", async () => {
    fake.reply("/getTaskResult", ready({ click: [10] }));

    await expect(gridSource("2captcha").answerGrid(gridAsk(), fakeSolverContext())).rejects.toMatchObject({ code: "answer_incomplete" });
  });
});

describe("Anti-Captcha ImageToCoordinatesTask grid", () => {
  it("sends mode points and maps a point inside tile 5 of a 3x3 picture to tile 5", async () => {
    fake.reply("/getTaskResult", ready({ coordinates: [[150, 150], [310, 20]] }));
    const reply = await gridSource("anticaptcha").answerGrid(gridAsk(), fakeSolverContext());

    expect(createdTasks()).toEqual([
      {
        type: "ImageToCoordinatesTask",
        body: "cm91bmQ=",
        comment: "Select all images with traffic lights",
        mode: "points",
        websiteURL: "https://www.google.com/recaptcha/api2/demo",
      },
    ]);
    expect(reply).toEqual({ status: "tiles", tiles: [5], costCents: 0.2 });
  });

  it("maps points by tile boxes on a 4x4 picture", () => {
    const grid = { width: 400, height: 400, rows: 4, columns: 4 };
    expect(tileAtPoint({ x: 0, y: 0 }, grid)).toBe(1);
    expect(tileAtPoint({ x: 99.9, y: 100 }, grid)).toBe(5);
    expect(tileAtPoint({ x: 399, y: 399 }, grid)).toBe(16);
    expect(tileAtPoint({ x: 400, y: 10 }, grid)).toBeUndefined();
  });
});

describe("point sources", () => {
  it("2Captcha sends CoordinatesTask with the instruction and reads { x, y } points", async () => {
    fake.reply("/getTaskResult", ready({ coordinates: [{ x: 358, y: 268 }, { x: 10, y: 20 }] }));
    const reply = await pointSource("2captcha").answerPoints(POINT_ASK, fakeSolverContext());

    expect(createdTasks()).toEqual([{ type: "CoordinatesTask", body: "ZnJhbWU=", comment: POINT_ASK.instruction }]);
    expect(reply).toEqual({ points: [{ x: 358, y: 268 }, { x: 10, y: 20 }], costCents: 0.11 });
  });

  it("Anti-Captcha sends ImageToCoordinatesTask with mode points and reads [x, y] points", async () => {
    fake.reply("/getTaskResult", ready({ coordinates: [[17, 48], [76, 93]] }));
    const reply = await pointSource("anticaptcha").answerPoints(POINT_ASK, fakeSolverContext());

    expect(createdTasks()).toEqual([
      { type: "ImageToCoordinatesTask", body: "ZnJhbWU=", comment: POINT_ASK.instruction, mode: "points", websiteURL: "https://accounts.hcaptcha.com/demo" },
    ]);
    expect(reply).toEqual({ points: [{ x: 17, y: 48 }, { x: 76, y: 93 }], costCents: 0.2 });
  });

  it("refuses a coordinate that is not a point", async () => {
    fake.reply("/getTaskResult", ready({ coordinates: [["a", 1]] }));

    await expect(pointSource("anticaptcha").answerPoints(POINT_ASK, fakeSolverContext())).rejects.toMatchObject({ code: "answer_incomplete" });
  });
});

describe("errors and coverage", () => {
  it("throws ProviderError with the provider's error code", async () => {
    fake.reply("/createTask", providerError("ERROR_ZERO_BALANCE"));
    const error = await gridSource("2captcha").answerGrid(gridAsk(), fakeSolverContext()).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ code: "ERROR_ZERO_BALANCE" });
  });

  it("gives Capzy no grid and no point source, and CapSolver no point source", () => {
    expect(createProviderGridSource(providerEntry("capzy"), KEY, http)).toBeUndefined();
    expect(createProviderPointSource(providerEntry("capzy"), KEY, http)).toBeUndefined();
    expect(createProviderPointSource(providerEntry("capsolver"), KEY, http)).toBeUndefined();
  });
});
