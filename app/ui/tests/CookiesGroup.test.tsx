import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CookiesGroup } from "../src/screens/editor/CookiesGroup.tsx";
import { ProfileEditor } from "../src/screens/ProfileEditor.tsx";
import { makeFakeClient, sampleCookieState } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

describe("CookiesGroup (cookie-import-export R21)", () => {
  it("shows the count, the top sites and the three actions of a running profile", async () => {
    renderWithClient(<CookiesGroup profileId="p-shop" profileName="Shopper-US-01" />, makeFakeClient());

    expect(await screen.findByText("214 cookies")).toBeInTheDocument();
    const sites = screen.getByRole("list", { name: "Top sites" });
    expect(within(sites).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "mail.example.com48",
      "google.com31",
      "shop.example.com22",
    ]);
    expect(screen.getByRole("button", { name: "Import" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Delete all cookies" })).toBeInTheDocument();
    expect(screen.getByText("Last import: 212 written, 1 refused, 1 evicted, 8 left out.")).toBeInTheDocument();
  });

  it("asks inside a dialog before it deletes all cookies", async () => {
    const client = makeFakeClient();
    renderWithClient(<CookiesGroup profileId="p-shop" profileName="Shopper-US-01" />, client);

    fireEvent.click(await screen.findByRole("button", { name: "Delete all cookies" }));
    const dialog = screen.getByRole("dialog", { name: "Delete all cookies?" });
    expect(client.clearCookies).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete all cookies" }));
    await waitFor(() => expect(client.clearCookies).toHaveBeenCalledExactlyOnceWith("p-shop"));
  });

  it("shows the start note, the queued import and its cancel on a stopped profile", async () => {
    let pending = true;
    const client = makeFakeClient({
      getCookieState: vi.fn(async () => sampleCookieState(false, pending)),
      cancelPendingCookieImport: vi.fn(async () => {
        pending = false;
      }),
    });
    renderWithClient(<CookiesGroup profileId="p-pixel" profileName="Pixel-7-UK-03" />, client);

    expect(await screen.findByText("Start the profile to see its cookies.")).toBeInTheDocument();
    expect(screen.getByText("214 cookies wait for the next start.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Delete all cookies" })).not.toBeInTheDocument();
    expect(screen.getByText(/^Last import:/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel queued import" }));
    await waitFor(() => expect(screen.queryByText("214 cookies wait for the next start.")).not.toBeInTheDocument());
    expect(client.cancelPendingCookieImport).toHaveBeenCalledExactlyOnceWith("p-pixel");
  });

  it("opens the import dialog from the group", async () => {
    renderWithClient(<CookiesGroup profileId="p-shop" profileName="Shopper-US-01" />, makeFakeClient());

    fireEvent.click(await screen.findByRole("button", { name: "Import" }));
    expect(screen.getByRole("dialog", { name: "Import cookies into Shopper-US-01" })).toBeInTheDocument();
  });
});

describe("ProfileEditor Cookies group", () => {
  function navLabels() {
    const nav = screen.getByRole("navigation", { name: "Editor sections" });
    return within(nav).getAllByRole("button").map((item) => item.textContent);
  }

  it("puts Cookies after Automation and Extensions for a saved profile", async () => {
    renderWithClient(<ProfileEditor profileId="p-shop" onSaved={vi.fn()} onCancel={vi.fn()} />, makeFakeClient());

    await screen.findByRole("navigation", { name: "Editor sections" });
    expect(navLabels()).toEqual(["Identity", "Device & platform", "Proxy", "Automation", "Extensions", "Cookies", "Self-test"]);
    fireEvent.click(screen.getByRole("button", { name: "Cookies" }));
    expect(await screen.findByText("214 cookies")).toBeInTheDocument();
  });

  it("leaves Cookies out of a new profile", async () => {
    renderWithClient(<ProfileEditor profileId={null} onSaved={vi.fn()} onCancel={vi.fn()} />, makeFakeClient());

    await screen.findByRole("navigation", { name: "Editor sections" });
    expect(navLabels()).not.toContain("Cookies");
  });
});
