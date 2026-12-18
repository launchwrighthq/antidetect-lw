import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CoreApiError } from "../src/api/client.ts";
import { WarmupSites } from "../src/screens/WarmupSites.tsx";
import { makeFakeClient, sampleSiteLists } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { findToast } from "./toastQueries.ts";

function renderSites(client = makeFakeClient()) {
  const onConcurrencyChange = vi.fn();
  renderWithClient(<WarmupSites concurrency={2} onConcurrencyChange={onConcurrencyChange} />, client);
  return { client, onConcurrencyChange };
}

// The site lists fold under their summary row; this opens the table.
async function openLists(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: "Show site lists" }));
  return screen.getByRole("table", { name: "Site lists" });
}

function listRow(table: HTMLElement, name: string): HTMLElement {
  return within(table).getByText(name, { selector: ".site-list-label" }).closest("tr") as HTMLElement;
}

function paste(target: HTMLElement, text: string) {
  fireEvent.paste(target, { clipboardData: { getData: () => text } });
}

describe("WarmupSites", () => {
  it("folds the site lists under a summary row with New list beside it", async () => {
    renderSites();

    expect(await screen.findByText("4 built-in lists and 2 of yours. Built-in lists cannot change.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New list" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show site lists" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("table", { name: "Site lists" })).not.toBeInTheDocument();

    await openLists();
    expect(screen.getByRole("button", { name: "Hide site lists" })).toHaveAttribute("aria-expanded", "true");
  });

  it("shows built-in lists read-only and user lists first with Edit and Delete", async () => {
    renderSites();
    const table = await openLists();

    const names = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.querySelector(".site-list-label")?.textContent);
    expect(names).toEqual(["UK news", "German shops", "Global", "Germany", "United Kingdom", "United States"]);

    const germany = within(listRow(table, "Germany"));
    expect(germany.getByText("24")).toBeInTheDocument();
    expect(germany.getByText("5")).toBeInTheDocument();
    expect(germany.getByText("20 Nov 2026")).toBeInTheDocument();
    expect(germany.getByText("built-in")).toBeInTheDocument();
    expect(germany.getByRole("button", { name: "View Germany" })).toBeInTheDocument();
    expect(germany.queryByRole("button", { name: "Edit Germany" })).not.toBeInTheDocument();
    expect(germany.queryByRole("button", { name: "Delete Germany" })).not.toBeInTheDocument();
    expect(within(table).getAllByText("built-in")).toHaveLength(4);

    const uk = within(listRow(table, "UK news"));
    expect(uk.getByText("United Kingdom")).toBeInTheDocument();
    expect(uk.getByText("3")).toBeInTheDocument();
    expect(uk.getByText("not checked")).toBeInTheDocument();
    expect(uk.getByRole("button", { name: "Edit UK news" })).toBeInTheDocument();
    expect(uk.getByRole("button", { name: "Delete UK news" })).toBeInTheDocument();
  });

  it("M1: warns on a list entry with a login wall on three sessions in a row", async () => {
    const client = makeFakeClient();
    const lists = sampleSiteLists().map((list) =>
      list.id === "ul-uk-news" ? { ...list, loginWalls: [{ url: "https://www.thetimes.co.uk/", sessions: 3 }] } : list,
    );
    vi.mocked(client.listWarmupSiteLists).mockResolvedValue(lists);
    renderSites(client);

    const warning = await screen.findByText("www.thetimes.co.uk gave a login wall in 3 warm-up sessions in a row. The robot leaves it each time.");
    expect(warning.closest(".banner")).toHaveAttribute("data-tone", "warn");
    expect(screen.getAllByText(/gave a login wall/)).toHaveLength(1);
  });

  it("opens a built-in list read-only", async () => {
    const { client } = renderSites();
    await openLists();

    fireEvent.click(screen.getByRole("button", { name: "View Germany" }));

    const dialog = await screen.findByRole("dialog");
    expect(client.getWarmupSiteList).toHaveBeenCalledWith("builtin:DE");
    expect(within(dialog).queryByRole("button", { name: "Save list" })).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Sites, one URL per line")).toHaveAttribute("readonly");
  });

  it("creates a user list with a theme per paste", async () => {
    const { client } = renderSites();

    fireEvent.click(await screen.findByRole("button", { name: "New list" }));
    const dialog = screen.getByRole("dialog", { name: "New site list" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "My DE shops" } });
    fireEvent.change(within(dialog).getByLabelText(/^Country/), { target: { value: "DE" } });
    expect(within(dialog).getByRole("option", { name: "Global" })).toBeInTheDocument();

    const theme = within(dialog).getByLabelText(/^Theme of pasted sites/);
    const sites = within(dialog).getByLabelText("Sites, one URL per line");
    fireEvent.change(theme, { target: { value: "shopping" } });
    paste(sites, "https://www.otto.de/\nhttps://www.zalando.de/\n");
    fireEvent.change(theme, { target: { value: "news" } });
    paste(sites, "https://www.spiegel.de/");
    fireEvent.change(within(dialog).getByLabelText(/^Search terms, optional/), { target: { value: "laufschuhe test\n\nkaffeemaschine angebot" } });

    fireEvent.click(within(dialog).getByRole("button", { name: "Save list" }));

    await waitFor(() =>
      expect(client.createWarmupSiteList).toHaveBeenCalledWith({
        name: "My DE shops",
        country: "DE",
        sites: [
          { url: "https://www.otto.de/", theme: "shopping" },
          { url: "https://www.zalando.de/", theme: "shopping" },
          { url: "https://www.spiegel.de/", theme: "news" },
        ],
        searchTerms: ["laufschuhe test", "kaffeemaschine angebot"],
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(client.listWarmupSiteLists).toHaveBeenCalledTimes(2);
    expect(await findToast("Created site list My DE shops")).toHaveAttribute("data-tone", "ok");
  });

  it("edits a user list and keeps the theme of each site", async () => {
    const { client } = renderSites();
    await openLists();

    fireEvent.click(screen.getByRole("button", { name: "Edit UK news" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit site list" });
    expect(client.getWarmupSiteList).toHaveBeenCalledWith("ul-uk-news");
    const name = within(dialog).getByLabelText("Name");
    expect(name).toHaveValue("UK news");
    fireEvent.change(name, { target: { value: "UK headlines" } });
    fireEvent.change(within(dialog).getByLabelText(/^Theme of pasted sites/), { target: { value: "weather" } });

    fireEvent.click(within(dialog).getByRole("button", { name: "Save list" }));

    await waitFor(() =>
      expect(client.updateWarmupSiteList).toHaveBeenCalledWith("ul-uk-news", {
        name: "UK headlines",
        country: "GB",
        sites: [
          { url: "https://www.bbc.co.uk/news", theme: "news" },
          { url: "https://www.theguardian.com/uk", theme: "news" },
          { url: "https://news.sky.com/", theme: "news" },
        ],
      }),
    );
    expect(await findToast("Saved site list UK headlines")).toHaveAttribute("data-tone", "ok");
  });

  it("deletes a user list after a confirm", async () => {
    const { client } = renderSites();
    await openLists();

    fireEvent.click(screen.getByRole("button", { name: "Delete UK news" }));
    expect(client.deleteWarmupSiteList).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));

    await waitFor(() => expect(client.deleteWarmupSiteList).toHaveBeenCalledWith("ul-uk-news"));
    await waitFor(() => expect(client.listWarmupSiteLists).toHaveBeenCalledTimes(2));
    expect(await findToast("Deleted site list UK news")).toHaveAttribute("data-tone", "ok");
  });

  it("shows the 409 in_use refusal of a delete as a message", async () => {
    const deleteWarmupSiteList = vi.fn(async () => {
      throw new CoreApiError(409, "site list ul-uk-news is in use by an active plan");
    });
    renderSites(makeFakeClient({ deleteWarmupSiteList }));
    await openLists();

    fireEvent.click(screen.getByRole("button", { name: "Delete UK news" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));

    expect(await findToast("Could not delete UK news: site list ul-uk-news is in use by an active plan")).toHaveAttribute(
      "data-tone",
      "danger",
    );
  });

  it("shows the 422 invalid_site_list message and keeps the editor open", async () => {
    const createWarmupSiteList = vi.fn(async () => {
      throw new CoreApiError(422, "sites[0].url must be an http or https URL");
    });
    renderSites(makeFakeClient({ createWarmupSiteList }));

    fireEvent.click(await screen.findByRole("button", { name: "New list" }));
    const dialog = screen.getByRole("dialog", { name: "New site list" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Bad" } });
    fireEvent.change(within(dialog).getByLabelText("Sites, one URL per line"), { target: { value: "ftp://example.org/" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save list" }));

    expect(await within(dialog).findByText("sites[0].url must be an http or https URL")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "New site list" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Save list" })).toBeEnabled();
  });

  it("reports a new sessions-at-once value from 1 to 4", async () => {
    const { onConcurrencyChange } = renderSites();

    const select = await screen.findByLabelText("Warm-up sessions at once");
    expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual(["1", "2", "3", "4"]);
    fireEvent.change(select, { target: { value: "3" } });

    expect(onConcurrencyChange).toHaveBeenCalledWith(3);
  });
});
