// The CSV text of a profile import (bulk-actions spec 2.9). UTF-8 with or
// without a byte order mark, header first, RFC 4180 quoting. The first comma or
// semicolon outside quotes on the header line sets the separator of the file.
// Column names are case-insensitive. An unknown column refuses the file.

import { BATCH_MAX_ITEMS, CSV_COLUMNS, CSV_MAX_BYTES, type CsvColumn } from "@antidetect/contracts";
import { HttpError, unprocessable } from "./errors.ts";

export interface CsvRecord {
  // The file line the record starts on. The header is line 1.
  line: number;
  cells: string[];
}

export interface CsvRow {
  line: number;
  values: Partial<Record<CsvColumn, string>>;
  // Cells past the last header column.
  extraCells: number;
}

export interface CsvTable {
  columns: CsvColumn[];
  rows: CsvRow[];
}

const KNOWN = new Set<string>(CSV_COLUMNS);

export function assertCsvSize(text: string): void {
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > CSV_MAX_BYTES) {
    throw new HttpError(413, `the CSV file is ${bytes} bytes; the limit is ${CSV_MAX_BYTES} bytes (2 MiB)`, {
      code: "csv_too_large",
      fields: { bytes, limit: CSV_MAX_BYTES },
    });
  }
}

export function parseCsv(text: string): CsvTable {
  assertCsvSize(text);
  const body = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const records = splitRecords(body, separatorOf(body)).filter((record) => record.cells.some((cell) => cell.trim() !== ""));
  const [header, ...data] = records;
  if (!header) throw unprocessable("the CSV file is empty; the first line must be the header", { code: "invalid_params" });
  const columns = headerColumns(header.cells);
  if (data.length > BATCH_MAX_ITEMS) {
    throw new HttpError(413, `the CSV file has ${data.length} rows; one batch takes ${BATCH_MAX_ITEMS} at most`, {
      code: "too_many_items",
      fields: { count: data.length, limit: BATCH_MAX_ITEMS },
    });
  }
  return { columns, rows: data.map((record) => toRow(record, columns)) };
}

function headerColumns(cells: string[]): CsvColumn[] {
  const columns: CsvColumn[] = [];
  for (const cell of cells) {
    const name = cell.trim().toLowerCase();
    if (!KNOWN.has(name)) {
      throw unprocessable(`Unknown column "${cell.trim()}". The columns are: ${CSV_COLUMNS.join(", ")}`, {
        code: "invalid_params",
        fields: { column: cell.trim() },
      });
    }
    if (columns.includes(name as CsvColumn)) {
      throw unprocessable(`the column "${name}" appears twice in the header`, { code: "invalid_params", fields: { column: name } });
    }
    columns.push(name as CsvColumn);
  }
  if (!columns.includes("name")) {
    throw unprocessable('the CSV header has no "name" column; every row needs a name', { code: "invalid_params", fields: { column: "name" } });
  }
  return columns;
}

function toRow(record: CsvRecord, columns: CsvColumn[]): CsvRow {
  const values: Partial<Record<CsvColumn, string>> = {};
  columns.forEach((column, index) => {
    values[column] = (record.cells[index] ?? "").trim();
  });
  const extra = record.cells.slice(columns.length).filter((cell) => cell.trim() !== "").length;
  return { line: record.line, values, extraCells: extra };
}

// The first comma or semicolon outside quotes on the first line. None: comma.
function separatorOf(text: string): "," | ";" {
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "," || char === ";")) return char;
    else if (!quoted && (char === "\n" || char === "\r")) break;
  }
  return ",";
}

// RFC 4180: a quoted cell may hold the separator, a line break and "" for a quote.
function splitRecords(text: string, separator: string): CsvRecord[] {
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let start = 1;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index++;
      } else if (char === '"') quoted = false;
      else {
        if (char === "\n") line++;
        cell += char;
      }
    } else if (char === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (char === separator) {
      cells.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      cells.push(cell);
      records.push({ line: start, cells });
      cells = [];
      cell = "";
      line++;
      start = line;
    } else cell += char;
  }
  if (quoted) {
    throw unprocessable(`the quoted cell that starts on line ${start} has no closing quote`, { code: "invalid_params", fields: { line: start } });
  }
  if (cell !== "" || cells.length > 0) {
    cells.push(cell);
    records.push({ line: start, cells });
  }
  return records;
}
