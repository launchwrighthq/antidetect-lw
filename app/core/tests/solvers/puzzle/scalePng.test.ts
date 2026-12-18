import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { scalePng } from "../../../src/solvers/puzzle/scalePng.ts";

// A width x height PNG whose left half is black and right half white, opaque.
function halves(width: number, height: number): string {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const value = x < width / 2 ? 0 : 255;
      png.data[at] = value;
      png.data[at + 1] = value;
      png.data[at + 2] = value;
      png.data[at + 3] = 255;
    }
  }
  return PNG.sync.write(png).toString("base64");
}

function pixel(dataBase64: string, x: number, y: number): number[] {
  const png = PNG.sync.read(Buffer.from(dataBase64, "base64"));
  const at = (y * png.width + x) * 4;
  return Array.from(png.data.subarray(at, at + 4));
}

describe("scalePng (puzzle mode spec 2.4)", () => {
  it("scales a 390 x 390 shot to the 300 x 300 picture size and keeps the halves", () => {
    const scaled = scalePng(halves(390, 390), 300, 300);
    expect([scaled.width, scaled.height]).toEqual([300, 300]);
    expect(pixel(scaled.dataBase64, 10, 10)).toEqual([0, 0, 0, 255]);
    expect(pixel(scaled.dataBase64, 290, 290)).toEqual([255, 255, 255, 255]);
  });

  it("averages the source pixels that cover one target pixel", () => {
    const scaled = scalePng(halves(4, 2), 1, 1);
    expect(pixel(scaled.dataBase64, 0, 0)).toEqual([128, 128, 128, 255]);
  });

  it("gives the same picture when the size already matches", () => {
    const shot = halves(8, 8);
    expect(scalePng(shot, 8, 8).dataBase64).toBe(shot);
  });
});
