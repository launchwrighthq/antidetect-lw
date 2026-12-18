// The CSV preview and the createFromCsv planner (bulk-actions spec 2.9, D8). The
// batch parses the CSV text again, so the preview and the run cannot disagree.
// The stored params hold no CSV text and no proxy line (R1).

import { unprocessable } from "./errors.ts";
import type { BatchDeps, BatchPlan, PlannedItem } from "./batchPlan.ts";
import { CreateExecutor } from "./createItem.ts";
import { parseCsv, type CsvTable } from "./csvParse.ts";
import { checkCsvRows, type CheckedRow, type CsvPreviewRow } from "./csvRows.ts";
import { dealDepsFor, DeviceDealer, shortfallWarning, type DeviceDealDeps } from "./deviceDeal.ts";

export interface CsvPreview {
  columns: string[];
  rows: CsvPreviewRow[];
  counts: { rows: number; valid: number; invalid: number; warnings: number };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readCsv(body: unknown): string {
  if (!isRecord(body) || typeof body.csv !== "string") {
    throw unprocessable("send the CSV text as the string field csv", { code: "invalid_params" });
  }
  return body.csv;
}

async function checkedCsv(deps: BatchDeps, csv: string): Promise<{ table: CsvTable; rows: CheckedRow[]; devices: DeviceDealDeps }> {
  const table = parseCsv(csv);
  const devices = await dealDepsFor(deps.ctx);
  const profiles = await deps.ctx.profiles.list();
  const groups = await deps.api.listGroups();
  const rows = checkCsvRows(table, {
    existingNames: new Set(profiles.map((profile) => profile.name)),
    groupNames: new Set(groups.map((group) => group.name.toLowerCase())),
    devices,
    hasOrganisation: deps.organisation !== undefined,
    hasCookieImport: deps.cookies !== undefined,
  });
  return { table, rows, devices };
}

export async function previewCsv(deps: BatchDeps, body: unknown): Promise<CsvPreview> {
  const { table, rows } = await checkedCsv(deps, readCsv(body));
  const invalid = rows.filter((row) => row.preview.errors.length > 0).length;
  return {
    columns: table.columns,
    rows: rows.map((row) => row.preview),
    counts: {
      rows: rows.length,
      valid: rows.length - invalid,
      invalid,
      warnings: rows.reduce((sum, row) => sum + row.preview.warnings.length, 0),
    },
  };
}

export async function planCreateFromCsv(deps: BatchDeps, params: unknown): Promise<BatchPlan> {
  const csv = readCsv(params);
  const skipInvalid = isRecord(params) && params.skipInvalid === true;
  const { table, rows, devices } = await checkedCsv(deps, csv);
  const invalid = rows.filter((row) => row.preview.errors.length > 0);
  if (invalid.length > 0 && !skipInvalid) {
    throw unprocessable(`${invalid.length} of ${rows.length} rows are invalid; fix them or start the batch with skipInvalid`, {
      code: "invalid_rows",
      fields: { rows: invalid.map(({ preview }) => ({ row: preview.row, name: preview.name, errors: preview.errors })) },
    });
  }
  const dealer = new DeviceDealer(devices, true);
  const executor = new CreateExecutor(deps);
  return {
    items: rows.map((row) => (row.preview.errors.length > 0 ? skippedRow(row) : createRow(row, dealer, executor))),
    storedParams: { skipInvalid, rows: rows.length, columns: table.columns },
  };
}

function skippedRow({ preview }: CheckedRow): PlannedItem {
  const message = preview.errors.map((error) => error.message).join("; ");
  return {
    profileId: null,
    row: preview.row,
    label: preview.name || `row ${preview.row}`,
    proxyLabel: preview.proxy,
    skip: { code: "invalid_row", message },
    run: () => Promise.reject(new Error(`row ${preview.row} is invalid and does not run: ${message}`)),
  };
}

// The device is dealt at plan time, in row order (D10).
function createRow(row: CheckedRow, dealer: DeviceDealer, executor: CreateExecutor): PlannedItem {
  const { preview } = row;
  const device = dealer.deal(row.rule ?? { kind: "random" });
  const warning = device.shortfalls.length > 0 ? shortfallWarning(device.deviceProfileId, device.shortfalls) : null;
  return {
    profileId: null,
    row: preview.row,
    label: preview.name,
    proxyLabel: preview.proxy,
    run: () =>
      executor.run({
        name: preview.name,
        deviceProfileId: device.deviceProfileId,
        groupName: preview.group?.name ?? null,
        groupId: null,
        notes: row.notes,
        proxy: row.proxy,
        locale: preview.locale,
        tags: row.tags,
        startPages: row.startPages,
        cookiesFile: row.cookiesFile,
        warning,
      }),
  };
}
