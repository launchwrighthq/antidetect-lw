// The CSV reader of bulk-actions spec 2.9: separators, byte order mark, RFC 4180
// quoting, header checks and the size limits.

import { describe, expect, it } from "vitest";
import { parseCsv } from "../src/csvParse.ts";
import { HttpError } from "../src/errors.ts";

function refusal(run: () => unknown): HttpError {
  try {
    run();
  } catch (error) {
    if (error instanceof HttpError) return error;
    throw error;
  }
  throw new Error("expected an HttpError");
}

describe("CSV separators", () => {
  const comma = 'name,group,notes\nShop-1,Shop US,"Etsy, seller"\nShop-2,,plain\n';

  it("parses a semicolon file with a BOM, CRLF and a quoted cell with a comma like the comma file", () => {
    const semicolon = '\uFEFFName;GROUP;notes\r\nShop-1;Shop US;"Etsy, seller"\r\nShop-2;;plain\r\n';
    expect(parseCsv(semicolon)).toEqual(parseCsv(comma));
    expect(parseCsv(comma).rows[0]!.values).toEqual({ name: "Shop-1", group: "Shop US", notes: "Etsy, seller" });
  });

  it("takes the separator of the header line, so a comma in a semicolon file stays in its cell", () => {
    const table = parseCsv("name;notes\nShop-1;one, two\n");
    expect(table.rows[0]!.values.notes).toBe("one, two");
  });

  it("reads doubled quotes and a line break inside quotes, and numbers rows by file line", () => {
    const table = parseCsv('name,notes\n"Shop ""A""","line one\nline two"\nShop-B,\n\nShop-C,x\n');
    expect(table.rows.map((row) => [row.line, row.values.name])).toEqual([
      [2, 'Shop "A"'],
      [4, "Shop-B"],
      [6, "Shop-C"],
    ]);
    expect(table.rows[0]!.values.notes).toBe("line one\nline two");
  });

  it("counts cells past the last header column", () => {
    expect(parseCsv("name,notes\nShop,a,b\n").rows[0]!.extraCells).toBe(1);
  });
});

describe("Unknown column", () => {
  it("refuses a header with nmae and names the column", () => {
    const error = refusal(() => parseCsv("nmae,group\nShop-1,Shop US\n"));
    expect(error.statusCode).toBe(422);
    expect(error.code).toBe("invalid_params");
    expect(error.message).toContain("nmae");
    expect(error.fields).toEqual({ column: "nmae" });
  });

  it("refuses a file with no name column and an unclosed quote", () => {
    expect(refusal(() => parseCsv("group\nShop US\n")).code).toBe("invalid_params");
    expect(refusal(() => parseCsv('name\n"Shop\n')).message).toContain("line 2");
  });
});

describe("CSV limits", () => {
  it("refuses a body over 2 MiB with 413 csv_too_large", () => {
    const error = refusal(() => parseCsv(`name,notes\n${"x".repeat(3 * 1024 * 1024)}\n`));
    expect([error.statusCode, error.code]).toEqual([413, "csv_too_large"]);
  });

  it("refuses more than 1000 rows with 413 too_many_items", () => {
    const rows = Array.from({ length: 1001 }, (_, index) => `P${index}`).join("\n");
    const error = refusal(() => parseCsv(`name\n${rows}\n`));
    expect([error.statusCode, error.code]).toEqual([413, "too_many_items"]);
    expect(parseCsv(`name\n${rows.split("\n").slice(0, 1000).join("\n")}`).rows).toHaveLength(1000);
  });
});
