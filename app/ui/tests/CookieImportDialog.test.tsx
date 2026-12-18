import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import type { CoreClient } from "../src/api/client.ts";
import { CoreApiError } from "../src/api/client.ts";
import { CookieImportDialog } from "../src/screens/CookieImportDialog.tsx";
import { makeFakeClient, sampleCookieState } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

function cookieFile(): File {
  return new File(['[{"name":"sid","value":"x","domain":".example.com"}]'], "shopper-us.json", { type: "application/json" });
}

function renderDialog(client: CoreClient, profileId = "p-shop", onClose = vi.fn()) {
  renderWithClient(<CookieImportDialog profileId={profileId} profileName="Shopper-US-01" onClose={onClose} />, client);
  return onClose;
}

async function pickAndCheck(file = cookieFile()) {
  fireEvent.change(screen.getByLabelText(/^Cookie file/), { target: { files: [file] } });
  fireEvent.click(screen.getByRole("button", { name: "Check file" }));
  await screen.findByText(/cookies ready, from/);
}

describe("CookieImportDialog (cookie-import-export R22)", () => {
  it("runs pick, preview and result on a running profile", async () => {
    const client = makeFakeClient();
    const onClose = renderDialog(client);

    expect(screen.getByText("JSON or Netscape cookies.txt, up to 4 MB.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Merge with the current cookies" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Check file" })).toBeDisabled();
    expect(screen.getByText("No file chosen")).toBeInTheDocument();

    const file = cookieFile();
    fireEvent.change(screen.getByLabelText(/^Cookie file/), { target: { files: [file] } });
    expect(screen.getByText("shopper-us.json")).toBeInTheDocument();
    await pickAndCheck(file);
    expect(client.importCookies).toHaveBeenLastCalledWith("p-shop", file, { format: "auto", mode: "merge", dryRun: true });
    expect(screen.getByText("214 cookies ready, from 2 sites")).toBeInTheDocument();
    expect(screen.getByText("214 ready")).toHaveAttribute("data-tone", "ok");
    expect(screen.getByText("6 expired")).toBeInTheDocument();
    expect(screen.getByText("2 too large")).toBeInTheDocument();
    expect(screen.getByText("107 cookies are for .de sites. The proxy last exited in US.")).toBeInTheDocument();
    expect(screen.queryByText(/The profile is stopped/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Import 214 cookies" }));
    await screen.findByText("212 written, 1 refused, 1 evicted, 8 left out.");
    expect(client.importCookies).toHaveBeenLastCalledWith("p-shop", file, { format: "auto", mode: "merge", dryRun: false });
    expect(screen.getByRole("dialog")).toHaveAttribute("data-width", "wide");

    // Problems only by default: refused, evicted and the 8 skipped rows, no written row.
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(1 + 10);
    expect(within(table).getByText("EXCLUDE_INVALID_DOMAIN")).toBeInTheDocument();
    expect(within(table).getByText("refused")).toHaveAttribute("data-tone", "danger");
    expect(within(table).getByText("dropped by the cookie store")).toBeInTheDocument();
    expect(within(table).queryByText("written")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", { name: "Show problems only" }));
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(1 + 222);

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it("says Queue on a stopped profile and shows the queued state", async () => {
    const client = makeFakeClient();
    renderDialog(client, "p-pixel");

    await pickAndCheck();
    expect(
      await screen.findByText("The profile is stopped. The cookies go in at its next start, before any page loads."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Queue 214 cookies" }));

    expect(await screen.findByText(/214 cookies wait for the next start/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("says that a new import replaces a queued one", async () => {
    const client = makeFakeClient({ getCookieState: vi.fn(async () => sampleCookieState(false, true)) });
    renderDialog(client, "p-pixel");

    await pickAndCheck();
    expect(await screen.findByText(/A queued import of 214 cookies waits for the next start/)).toBeInTheDocument();
  });

  it("asks once more inside the dialog before a replace", async () => {
    const client = makeFakeClient();
    renderDialog(client);

    fireEvent.click(screen.getByRole("radio", { name: /^Replace all cookies/ }));
    await pickAndCheck();
    fireEvent.click(screen.getByRole("button", { name: "Import 214 cookies" }));

    const confirm = screen.getByRole("group", { name: "Confirm replace" });
    expect(client.importCookies).toHaveBeenCalledTimes(1);
    fireEvent.click(within(confirm).getByRole("button", { name: "Replace all cookies" }));
    await screen.findByText(/written/);
    expect(client.importCookies).toHaveBeenLastCalledWith("p-shop", expect.any(File), {
      format: "auto",
      mode: "replace",
      dryRun: false,
    });
  });

  it("shows the core refusal of a file", async () => {
    const client = makeFakeClient({
      importCookies: vi.fn(async () => {
        throw new CoreApiError(400, "the file is neither JSON nor Netscape (line 1)", "invalid_cookie_file");
      }),
    });
    renderDialog(client);

    fireEvent.change(screen.getByLabelText(/^Cookie file/), { target: { files: [cookieFile()] } });
    fireEvent.click(screen.getByRole("button", { name: "Check file" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("the file is neither JSON nor Netscape (line 1)");
  });
});
