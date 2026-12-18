import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import type { CoreClient } from "../src/api/client.ts";
import { CoreApiError } from "../src/api/client.ts";
import { CookieExportDialog } from "../src/screens/CookieExportDialog.tsx";
import { makeFakeClient, sampleCookieExport, sampleCookieState } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

function renderDialog(client: CoreClient, profileId = "p-shop", onClose = vi.fn()) {
  renderWithClient(<CookieExportDialog profileId={profileId} profileName="Shopper-US-01" onClose={onClose} />, client);
  return onClose;
}

function stubUserAgent(agent: string) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agent);
}

describe("CookieExportDialog (cookie-import-export R23)", () => {
  let clicked: string[];

  beforeEach(() => {
    clicked = [];
    URL.createObjectURL = vi.fn(() => "blob:cookies");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.download);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.__ANTIDETECT_SHELL__;
  });

  it("shows the danger banner before the export button", async () => {
    renderDialog(makeFakeClient());

    const button = await screen.findByRole("button", { name: "Export 214 cookies" });
    const banner = screen.getByRole("alert");
    expect(banner).toHaveTextContent("This file holds sign-in sessions. Anyone with it can sign in");
    expect(banner.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("exports the chosen format and sites, saves the download and names the file", async () => {
    const client = makeFakeClient({
      exportCookies: vi.fn(async () => ({
        ...sampleCookieExport(),
        filename: "Shopper-US-01-cookies-2026-11-23.txt",
        leftOut: { partitioned: 2, unrepresentable: 1, sameSiteLost: 40 },
      })),
    });
    const onClose = renderDialog(client);

    fireEvent.click(await screen.findByRole("radio", { name: /^Netscape cookies.txt/ }));
    fireEvent.change(screen.getByLabelText(/^Only these sites/), {
      target: { value: "mail.example.com, shop.example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Export 214 cookies" }));

    const saved = await screen.findByText(/Saved Shopper-US-01-cookies-2026-11-23.txt as a browser download/);
    expect(saved).toHaveTextContent("2 partitioned cookies left out.");
    expect(saved).toHaveTextContent("1 cookie with a tab or a line break left out.");
    expect(saved).toHaveTextContent("40 cookies lost the SameSite value.");
    expect(client.exportCookies).toHaveBeenCalledWith("p-shop", {
      format: "netscape",
      domains: ["mail.example.com", "shop.example.com"],
    });
    expect(clicked).toEqual(["Shopper-US-01-cookies-2026-11-23.txt"]);

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledWith(false);
  });

  it("in the desktop shell, names the full path the shell saved to (R25)", async () => {
    window.__ANTIDETECT_SHELL__ = { downloadEvent: "antidetect-shell-download" };
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.download);
      const answer = { url: this.href, path: "/home/u/Downloads/Shopper-US-01-cookies-2026-11-23.json", success: true };
      setTimeout(() => window.dispatchEvent(new CustomEvent("antidetect-shell-download", { detail: answer })), 0);
    });
    renderDialog(makeFakeClient());

    fireEvent.click(await screen.findByRole("button", { name: "Export 214 cookies" }));

    expect(await screen.findByText(/^Saved to \/home\/u\/Downloads\/Shopper-US-01-cookies-2026-11-23.json, 214/))
      .toBeInTheDocument();
    expect(clicked).toEqual([sampleCookieExport().filename]);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:cookies");
  });

  it("in the desktop shell, shows the error when the save fails", async () => {
    window.__ANTIDETECT_SHELL__ = { downloadEvent: "antidetect-shell-download" };
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      const answer = { url: this.href, path: null, success: false };
      setTimeout(() => window.dispatchEvent(new CustomEvent("antidetect-shell-download", { detail: answer })), 0);
    });
    renderDialog(makeFakeClient());

    fireEvent.click(await screen.findByRole("button", { name: "Export 214 cookies" }));

    expect(await screen.findByText(/^The desktop app could not save /)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export 214 cookies" })).toBeEnabled();
  });

  it("offers Start hidden on a stopped profile on Linux, and the person starts it", async () => {
    stubUserAgent("Mozilla/5.0 (X11; Linux x86_64) Chrome/141.0");
    let running = false;
    const client = makeFakeClient({
      getCookieState: vi.fn(async () => sampleCookieState(running)),
      launchProfile: vi.fn(async () => {
        running = true;
        return { sessionId: "s-1", display: "hidden" as const, warnings: [], cdp: null };
      }),
    });
    const onClose = renderDialog(client, "p-pixel");

    expect(await screen.findByText("Start the profile to export its cookies.")).toBeInTheDocument();
    expect(client.launchProfile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Start hidden" }));

    expect(await screen.findByRole("button", { name: "Export 214 cookies" })).toBeInTheDocument();
    expect(client.launchProfile).toHaveBeenCalledExactlyOnceWith("p-pixel", "hidden");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it("offers Start where the host has no hidden display", async () => {
    stubUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/141.0");
    const client = makeFakeClient();
    renderDialog(client, "p-pixel");

    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    expect(client.launchProfile).toHaveBeenCalledExactlyOnceWith("p-pixel", undefined);
  });

  it("turns Start hidden into Start when the core has no hidden display", async () => {
    stubUserAgent("Mozilla/5.0 (X11; Linux x86_64) Chrome/141.0");
    const client = makeFakeClient({
      launchProfile: vi.fn(async () => {
        throw new CoreApiError(422, "no kwin_wayland on PATH", "display_unavailable");
      }),
    });
    renderDialog(client, "p-pixel");

    fireEvent.click(await screen.findByRole("button", { name: "Start hidden" }));
    expect(await screen.findByRole("button", { name: "Start" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("no kwin_wayland on PATH");
  });
});
