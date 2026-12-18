import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CSV_COLUMNS, CSV_MAX_BYTES } from "@antidetect/contracts";
import type { CsvPreview, CsvPreviewRow } from "../src/api/types.ts";
import { CsvImportDialog } from "../src/screens/CsvImportDialog.tsx";
import { makeFakeClient } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

const CSV = "name,group,proxy,locale,tags\nShopper-US-07,Shop US,203.0.113.8:8000,en-US,\n";

function row(overrides: Partial<CsvPreviewRow>): CsvPreviewRow {
  return {
    row: 2,
    name: "Shopper-US-07",
    group: { name: "Shop US", isNew: false },
    locale: "en-US",
    device: { id: "dev-win", label: "Windows laptop", filter: null, matches: null, shortfalls: [] },
    proxy: "HTTP 203.0.113.8:8000",
    errors: [],
    warnings: [],
    ...overrides,
  };
}

function preview(): CsvPreview {
  return {
    rows: [
      row({ row: 2 }),
      row({
        row: 3,
        name: "Shopper-US-08",
        group: { name: "Shop CA", isNew: true },
        device: { id: null, label: null, filter: "os=Windows", matches: 14, shortfalls: [] },
        warnings: [{ column: "proxy", code: "shared_exit", message: "Row 2 uses the same exit 203.0.113.8:8000." }],
      }),
      row({
        row: 4,
        name: "Shopper-US-09",
        locale: "en-UK",
        errors: [{ column: "locale", code: "unknown_locale", message: "en-UK is unknown." }],
      }),
      row({
        row: 5,
        name: "Shopper-US-10",
        errors: [
          {
            column: "tags",
            code: "needs_profile_organisation",
            message: "The tags column needs profile organisation, which is not installed.",
          },
        ],
      }),
    ],
  };
}

function setup(previewResult: CsvPreview = preview()) {
  const client = makeFakeClient({ previewCsv: vi.fn(async () => previewResult) });
  const onStarted = vi.fn();
  renderWithClient(<CsvImportDialog onStarted={onStarted} onCancel={() => undefined} />, client);
  return { client, onStarted };
}

async function pickAndPreview(text = CSV) {
  const file = new File([text], "shop-us-batch.csv", { type: "text/csv" });
  fireEvent.change(screen.getByLabelText("CSV file"), { target: { files: [file] } });
  const previewButton = screen.getByRole("button", { name: "Preview" });
  await waitFor(() => expect(previewButton).toBeEnabled());
  fireEvent.click(previewButton);
  await screen.findByRole("table");
}

describe("CsvImportDialog", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows row errors and the shared exit warning, and blocks Create until Skip invalid is on", async () => {
    const { client, onStarted } = setup();
    await pickAndPreview();

    expect(client.previewCsv).toHaveBeenCalledWith(CSV);
    expect(screen.getByText("locale: en-UK is unknown.")).toBeInTheDocument();
    expect(screen.getByText("proxy: Row 2 uses the same exit 203.0.113.8:8000.")).toBeInTheDocument();
    expect(screen.getByText("shared exit")).toBeInTheDocument();
    expect(screen.getByText("Shop CA (new)")).toBeInTheDocument();
    expect(screen.getByText("filter os=Windows: 14 matches")).toBeInTheDocument();
    expect(screen.getByText("2 with errors")).toBeInTheDocument();

    const create = screen.getByRole("button", { name: "Create 2 valid rows" });
    expect(create).toBeDisabled();
    fireEvent.click(screen.getByRole("switch", { name: "Skip invalid rows" }));
    expect(create).toBeEnabled();

    fireEvent.click(create);
    await waitFor(() => expect(onStarted).toHaveBeenCalled());
    expect(client.startBatch).toHaveBeenCalledWith({
      action: "createFromCsv",
      params: { csv: CSV, skipInvalid: true },
    });
  });

  it("shows the needs_profile_organisation error of the tags column", async () => {
    setup();
    await pickAndPreview();

    const table = screen.getByRole("table");
    expect(
      within(table).getByText("tags: The tags column needs profile organisation, which is not installed."),
    ).toBeInTheDocument();
  });

  it("enables Create at once when every row is valid", async () => {
    const { client } = setup({ rows: [row({ row: 2 })] });
    await pickAndPreview();

    expect(screen.queryByRole("switch", { name: "Skip invalid rows" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create 1 valid row" }));
    await waitFor(() =>
      expect(client.startBatch).toHaveBeenCalledWith({
        action: "createFromCsv",
        params: { csv: CSV, skipInvalid: false },
      }),
    );
  });

  it("copies the header of every CSV column", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    setup();

    expect(screen.getByText(CSV_COLUMNS.join(","))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy header" }));

    await screen.findByText("Header copied.");
    expect(writeText).toHaveBeenCalledWith(
      "name,group,device,proxy,locale,start_pages,tags,notes,cookies_file",
    );
  });

  it("refuses a file over the size limit before the preview", async () => {
    const { client } = setup();
    const file = new File(["x".repeat(CSV_MAX_BYTES + 1)], "big.csv", { type: "text/csv" });

    fireEvent.change(screen.getByLabelText("CSV file"), { target: { files: [file] } });

    expect(await screen.findByRole("alert")).toHaveTextContent("The limit is 2 MB.");
    expect(screen.getByRole("button", { name: "Preview" })).toBeDisabled();
    expect(client.previewCsv).not.toHaveBeenCalled();
  });
});
