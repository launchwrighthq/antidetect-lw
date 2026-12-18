import { describe, expect, it } from "vitest";
import { placeMenu } from "../src/ui/menuPlacement.ts";

const bounds = { top: 0, bottom: 600 };

describe("placeMenu", () => {
  it("opens down when the menu fits below the anchor", () => {
    expect(placeMenu({ top: 100, bottom: 130 }, 300, bounds)).toEqual({ side: "down", maxHeight: 458 });
  });

  it("opens up when the menu does not fit below and the room above is larger", () => {
    expect(placeMenu({ top: 540, bottom: 570 }, 300, bounds)).toEqual({ side: "up", maxHeight: 528 });
  });

  it("stays down, with the height of the room, when the room below is the larger one", () => {
    expect(placeMenu({ top: 100, bottom: 130 }, 900, bounds)).toEqual({ side: "down", maxHeight: 458 });
  });

  it("measures the room above from the top of the bounds", () => {
    expect(placeMenu({ top: 540, bottom: 570 }, 300, { top: 200, bottom: 600 })).toEqual({ side: "up", maxHeight: 328 });
  });
});
