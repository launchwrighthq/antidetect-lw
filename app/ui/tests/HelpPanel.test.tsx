import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { HelpPanel } from "../src/app/HelpPanel.tsx";

describe("HelpPanel Solvers entry (captcha-solvers 3.2, R5)", () => {
  it("says what the tab does and what a provider receives", () => {
    render(<HelpPanel topic="solvers" />);

    const entry = screen.getByTestId("help-solvers");
    expect(within(entry).getByRole("heading", { name: "Captcha solvers" })).toBeInTheDocument();
    const text = entry.textContent ?? "";
    expect(text).toMatch(/tries the\s+solvers from the top of the order/);
    expect(text).toMatch(/needs no key and\s+costs nothing/);
    expect(text).toMatch(/A provider receives the page URL, the site key and captcha images\./);
    expect(text).toMatch(/proxy login and the user agent/);
  });
});

describe("HelpPanel Proxies entry (tab-and-domain-proxy 3.2, R8)", () => {
  it("says the order, the subdomains and the shared cookies of tabs", () => {
    render(<HelpPanel topic="proxies" />);

    const text = (screen.getByTestId("help-proxies").textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain("the domain proxy, then the tab proxy, then the profile proxy");
    expect(text).toContain("A domain covers itself and its subdomains, in every tab.");
    expect(text).toContain("Tabs of a profile share cookies and the device.");
    expect(text).toContain("it never falls back to another proxy or to a direct connection");
  });
});
