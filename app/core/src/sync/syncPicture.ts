// The picture of a follower on the Sync screen (window-synchronizer spec 2.9, D13): a
// screenshot of its mapped tab, at most 320 px wide, as PNG. The engine has no scale
// parameter, so a wider shot is decoded and box-averaged here with node:zlib.
// The decoder reads the shapes an engine screenshot has: 8-bit, not interlaced, grey or RGB,
// with or without alpha. Another shape fails with a message that names it.

import { deflateSync, inflateSync } from "node:zlib";
import type { TabId } from "@antidetect/contracts";
import type { EngineController } from "@antidetect/mcp";

export const PICTURE_MAX_WIDTH = 320;

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

interface Raster {
  width: number;
  height: number;
  channels: number;
  colorType: number;
  pixels: Buffer;
}

export async function followerPicture(controller: EngineController, tab: TabId | undefined): Promise<Buffer> {
  const shot = await controller.call("screenshot", tab === undefined ? {} : { tab });
  return scalePngToWidth(Buffer.from(shot.dataBase64, "base64"), PICTURE_MAX_WIDTH);
}

export function scalePngToWidth(png: Buffer, maxWidth: number): Buffer {
  const chunks = readChunks(png);
  if (chunks.header.readUInt32BE(0) <= maxWidth) return png;
  return encodePng(boxScale(decodePng(chunks.header, chunks.idat), maxWidth));
}

function readChunks(png: Buffer): { header: Buffer; idat: Buffer[] } {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error("the screenshot is not a PNG");
  const idat: Buffer[] = [];
  let header: Buffer | undefined;
  for (let at = 8; at + 8 <= png.length; ) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") header = data;
    if (type === "IDAT") idat.push(data);
    at += 12 + length;
  }
  if (!header || header.length < 13) throw new Error("the screenshot PNG has no IHDR chunk");
  return { header, idat };
}

function decodePng(header: Buffer, idat: Buffer[]): Raster {
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const [depth, colorType, , , interlace] = [header[8], header[9], header[10], header[11], header[12]];
  const channels = CHANNELS[colorType ?? -1];
  if (depth !== 8 || channels === undefined || interlace !== 0) {
    throw new Error(`the screenshot PNG has depth ${depth}, color type ${colorType}, interlace ${interlace}; only 8-bit non-interlaced grey or RGB is read`);
  }
  return { width, height, channels, colorType: colorType!, pixels: unfilter(inflateSync(Buffer.concat(idat)), width, height, channels) };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function unfilter(data: Buffer, width: number, height: number, bpp: number): Buffer {
  const stride = width * bpp;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = data[y * (stride + 1)];
    const row = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x += 1) {
      const raw = data[row + x]!;
      const left = x >= bpp ? out[y * stride + x - bpp]! : 0;
      const up = y > 0 ? out[(y - 1) * stride + x]! : 0;
      const upLeft = y > 0 && x >= bpp ? out[(y - 1) * stride + x - bpp]! : 0;
      const predictor = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter ?? -1];
      if (predictor === undefined) throw new Error(`the screenshot PNG has unknown filter ${filter} on row ${y}`);
      out[y * stride + x] = (raw + predictor) & 0xff;
    }
  }
  return out;
}

// Each output pixel is the mean of the source pixels its box covers.
function boxScale(source: Raster, width: number): Raster {
  const height = Math.max(1, Math.round((source.height * width) / source.width));
  const { channels } = source;
  const pixels = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.floor((y * source.height) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * source.height) / height));
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor((x * source.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * source.width) / width));
      for (let c = 0; c < channels; c += 1) {
        let sum = 0;
        for (let sy = y0; sy < y1; sy += 1) {
          for (let sx = x0; sx < x1; sx += 1) sum += source.pixels[(sy * source.width + sx) * channels + c]!;
        }
        pixels[(y * width + x) * channels + c] = Math.round(sum / ((y1 - y0) * (x1 - x0)));
      }
    }
  }
  return { ...source, width, height, pixels };
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(raster: Raster): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(raster.width, 0);
  header.writeUInt32BE(raster.height, 4);
  header[8] = 8;
  header[9] = raster.colorType;
  const stride = raster.width * raster.channels;
  const rows = Buffer.alloc((stride + 1) * raster.height);
  for (let y = 0; y < raster.height; y += 1) raster.pixels.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
