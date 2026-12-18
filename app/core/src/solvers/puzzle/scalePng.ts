// Scale an engine screenshot to the natural size of the grid picture (captcha
// puzzle mode spec 2.4). CapSolver reads Google's 300 x 300 grid picture and
// answers an empty type for the 390 x 390 table screenshot; the same shot
// scaled to 300 x 300 reads (probe on Google's demo page, 2026-12-14).
// The scale averages the source pixels that cover each target pixel.

import { PNG } from "pngjs";

export interface ScaledPng {
  dataBase64: string;
  width: number;
  height: number;
}

function averagePixel(source: PNG, x0: number, x1: number, y0: number, y1: number, out: Buffer, at: number): void {
  const sums = [0, 0, 0, 0];
  let weight = 0;
  for (let y = Math.floor(y0); y < Math.ceil(y1); y += 1) {
    const wy = Math.min(y + 1, y1) - Math.max(y, y0);
    for (let x = Math.floor(x0); x < Math.ceil(x1); x += 1) {
      const w = (Math.min(x + 1, x1) - Math.max(x, x0)) * wy;
      const index = (y * source.width + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) sums[channel]! += source.data[index + channel]! * w;
      weight += w;
    }
  }
  for (let channel = 0; channel < 4; channel += 1) out[at + channel] = Math.round(sums[channel]! / weight);
}

/** The PNG scaled to width x height; the same picture when the size already matches. */
export function scalePng(dataBase64: string, width: number, height: number): ScaledPng {
  const source = PNG.sync.read(Buffer.from(dataBase64, "base64"));
  if (source.width === width && source.height === height) return { dataBase64, width, height };
  const target = new PNG({ width, height });
  const sx = source.width / width;
  const sy = source.height / height;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) averagePixel(source, x * sx, (x + 1) * sx, y * sy, (y + 1) * sy, target.data, (y * width + x) * 4);
  }
  return { dataBase64: PNG.sync.write(target).toString("base64"), width, height };
}
