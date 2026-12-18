import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { AssignProxyDialog } from "../src/screens/AssignProxyDialog.tsx";
import type { ProfileSummary } from "../src/api/types.ts";
import { makeFakeClient, sampleProfiles } from "./fakeClient.ts";
import { countryTrigger } from "./pickCountry.ts";
import { renderWithClient } from "./renderWithClient.tsx";

function profiles(count: number): ProfileSummary[] {
  const base = sampleProfiles()[0]!;
  return Array.from({ length: count }, (_, index) => ({
    ...base,
    id: `p-${index + 1}`,
    name: `Shopper-US-0${index + 1}`,
  }));
}

const LINES = [
  "socks5://shopus1:pw1@203.0.113.21:1080",
  "socks5://shopus2:pw2@203.0.113.22:1080",
  "203.0.113.23:8000:shopus3:pw3",
  "203.0.113.24:8000:shopus4:pw4",
  "203.0.113.25:8000:shopus5:pw5",
];

function setup(count = 5, client = makeFakeClient()) {
  const onStarted = vi.fn();
  renderWithClient(<AssignProxyDialog profiles={profiles(count)} onStarted={onStarted} onClose={() => {}} />, client);
  return { client, onStarted };
}

function paste(lines: string[]) {
  fireEvent.change(screen.getByLabelText("Proxy lines"), { target: { value: lines.join("\n") } });
}

function confirmButton() {
  return screen.getByRole("button", { name: /^Assign 5 proxies$/ });
}

describe("AssignProxyDialog", () => {
  it("blocks Confirm in one each mode with 4 lines for 5 profiles and names both counts", () => {
    setup();
    paste(LINES.slice(0, 4));
    expect(screen.getByText(/4 of 5 profiles get a line/)).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
  });

  it("lists the pairs in tile order and sends the lines in one each mode", async () => {
    const { client, onStarted } = setup();
    paste(LINES);
    expect(screen.getByText("5 lines")).toBeInTheDocument();

    const rows = within(screen.getByRole("region", { name: "Who gets which proxy" })).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Shopper-US-01 SOCKS5 203.0.113.21:1080",
      "Shopper-US-02 SOCKS5 203.0.113.22:1080",
      "Shopper-US-03 HTTP 203.0.113.23:8000",
      "Shopper-US-04 HTTP 203.0.113.24:8000",
      "Shopper-US-05 HTTP 203.0.113.25:8000",
    ]);
    expect(screen.queryByText(/pw1|shopus1/, { ignore: "textarea" })).not.toBeInTheDocument();
    expect(screen.queryByText(/One exit serves/)).not.toBeInTheDocument();

    fireEvent.click(confirmButton());
    await waitFor(() => expect(onStarted).toHaveBeenCalled());
    expect(client.startBatch).toHaveBeenCalledWith({
      action: "assignProxy",
      profileIds: ["p-1", "p-2", "p-3", "p-4", "p-5"],
      params: { mode: "each", lines: LINES },
    });
  });

  it("wraps in round robin and warns that one exit serves several profiles", async () => {
    const { client } = setup();
    fireEvent.click(screen.getByRole("radio", { name: "Round robin" }));
    paste(LINES.slice(0, 2));
    expect(screen.getByText(/One exit serves 3 profiles: 203.0.113.21:1080/)).toBeInTheDocument();
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(client.startBatch).toHaveBeenCalledWith(
        expect.objectContaining({ params: { mode: "roundRobin", lines: LINES.slice(0, 2) } }),
      ),
    );
  });

  it("shows the shared-exit warning in shared mode (D21)", async () => {
    const { client } = setup();
    fireEvent.click(screen.getByRole("radio", { name: "One shared" }));
    fireEvent.change(screen.getByLabelText("Proxy line"), { target: { value: "203.0.113.9:8000:u:p" } });
    expect(screen.getByText(/One exit serves 5 profiles: 203.0.113.9:8000/)).toBeInTheDocument();
    expect(screen.getByText(/a cluster that a site can link/)).toBeInTheDocument();
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(client.startBatch).toHaveBeenCalledWith(
        expect.objectContaining({ params: { mode: "shared", line: "203.0.113.9:8000:u:p" } }),
      ),
    );
  });

  it("names a bad line by its number and never shows its text", () => {
    setup();
    paste([LINES[0]!, LINES[1]!, "secretuser:hunter2@bad host", LINES[3]!, LINES[4]!]);
    expect(screen.getByText("Line 3 does not parse.")).toBeInTheDocument();
    expect(screen.queryByText(/hunter2|bad host/, { ignore: "textarea" })).not.toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
  });

  it("applies one password to every imported provider line", async () => {
    const client = makeFakeClient({
      importProviderEndpoints: vi.fn(async () => [
        { provider: "iproyal" as const, type: "HTTP" as const, host: "geo.example.net", port: 12321, username: "c1" },
      ]),
    });
    renderWithClient(<AssignProxyDialog profiles={profiles(1)} onStarted={() => {}} onClose={() => {}} />, client);
    fireEvent.click(screen.getByRole("button", { name: "Import endpoints" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use" }));
    expect((screen.getByLabelText("Proxy lines") as HTMLTextAreaElement).value).toBe("geo.example.net:12321:c1:");
    fireEvent.change(screen.getByLabelText("Password for imported lines"), { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "Assign 1 proxy" }));
    await waitFor(() =>
      expect(client.startBatch).toHaveBeenCalledWith(
        expect.objectContaining({ params: { mode: "each", lines: ["geo.example.net:12321:c1:pw"] } }),
      ),
    );
  });

  it("needs a lease country in provider mode and sends mode none", async () => {
    const { client } = setup();
    fireEvent.click(screen.getByRole("radio", { name: "Provider lease" }));
    expect(screen.getByText("Pick a lease country.")).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Remove proxy" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove proxy from 5" }));
    await waitFor(() =>
      expect(client.startBatch).toHaveBeenCalledWith(expect.objectContaining({ params: { mode: "none" } })),
    );
  });

  it("offers only the lease countries of the chosen provider (programmable proxy R8, A2)", async () => {
    const { client } = setup();
    fireEvent.click(screen.getByRole("radio", { name: "Provider lease" }));

    expect(await screen.findByText("3 countries available from the source.")).toBeInTheDocument();
    expect(client.listProxyCountries).toHaveBeenCalledWith({ provider: "iproyal" });
    fireEvent.click(countryTrigger("Lease country"));
    const options = within(screen.getByRole("listbox", { name: "Countries" })).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["GermanyDE", "United KingdomGB", "United StatesUS"]);

    fireEvent.change(screen.getByLabelText("Lease provider"), { target: { value: "webshare" } });
    await waitFor(() => expect(client.listProxyCountries).toHaveBeenCalledWith({ provider: "webshare" }));
  });

  it("says why it offers every lease country when the provider lists none", async () => {
    const client = makeFakeClient({
      listProxyCountries: vi.fn(async () => ({ countries: null, note: "IPRoyal needs an API token to list countries." })),
    });
    setup(5, client);
    fireEvent.click(screen.getByRole("radio", { name: "Provider lease" }));

    expect(await screen.findByText("IPRoyal needs an API token to list countries. Every country is shown.")).toBeInTheDocument();
  });
});
