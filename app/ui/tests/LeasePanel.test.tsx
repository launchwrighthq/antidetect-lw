import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CoreApiError } from "../src/api/client.ts";
import { LeasePanel } from "../src/components/LeasePanel.tsx";
import type { GateReport, LeaseEventDto } from "../src/api/types.ts";
import { makeFakeClient, sampleLease } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

// 1 h 52 min before the sample expiry at 14:02 UTC.
const NOW = Date.parse("2026-11-19T12:10:00Z");

const GATE_AT = new Date(2026, 10, 19, 12, 2).toISOString();

function gateReport(rejected: string | null): GateReport {
  return {
    at: GATE_AT,
    exitIp: "203.0.113.9",
    probes: [
      { name: "ipv4", result: "pass", reason: "IPv4 exit" },
      { name: "intel", result: "pass", reason: "no flag" },
      rejected ? { name: "google", result: "fail", reason: "302 to /sorry/index" } : { name: "google", result: "pass", reason: "200" },
      rejected ? { name: "microsoft", result: "unknown", reason: "timeout after 10 s" } : { name: "microsoft", result: "pass", reason: "200" },
    ],
    rejected,
  };
}

describe("LeasePanel", () => {
  it("renders the lease and its events", async () => {
    renderWithClient(<LeasePanel profileId="p-shop" now={() => NOW} />, makeFakeClient());

    expect(await screen.findByText("203.0.113.9")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("1 h 52 min")).toBeInTheDocument();
    expect(screen.getByText("HTTP geo.iproyal.com:12321")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("expired", { selector: "dd" })).toBeInTheDocument();
    expect(screen.getByText("203.0.113.1 -> 203.0.113.9")).toBeInTheDocument();
    expect(screen.getByText("acquired")).toBeInTheDocument();
  });

  it("calls renew for the profile and shows the new lease", async () => {
    const client = makeFakeClient();
    renderWithClient(<LeasePanel profileId="p-shop" now={() => NOW} />, client);

    fireEvent.click(await screen.findByRole("button", { name: "Renew now" }));

    await waitFor(() => expect(client.renewProxyLease).toHaveBeenCalledWith("p-shop"));
    expect(await screen.findByText("203.0.113.4")).toBeInTheDocument();
  });

  it("says no lease yet when the core stores none", async () => {
    const client = makeFakeClient({ getProxyLease: vi.fn(async () => null), listProxyEvents: vi.fn(async () => []) });
    renderWithClient(<LeasePanel profileId="p-shop" />, client);

    expect(await screen.findByText("No lease yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Renew now" })).toBeEnabled();
  });

  it("shows Failed and the core message when every renewal failed", async () => {
    const client = makeFakeClient({
      renewProxyLease: vi.fn(async () => {
        throw new CoreApiError(502, "Every renewal attempt failed: auth_rejected.");
      }),
    });
    renderWithClient(<LeasePanel profileId="p-shop" now={() => NOW} />, client);

    fireEvent.click(await screen.findByRole("button", { name: "Renew now" }));

    expect(await screen.findByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("Every renewal attempt failed: auth_rejected.")).toBeInTheDocument();
  });

  it("marks a lease past its expiry", async () => {
    renderWithClient(
      <LeasePanel profileId="p-shop" now={() => Date.parse(sampleLease().expiresAt!) + 1000} />,
      makeFakeClient(),
    );

    expect(await screen.findByText("Expired")).toBeInTheDocument();
  });

  it("shows a passed gate with its time under the exit", async () => {
    const client = makeFakeClient({ getProxyLease: vi.fn(async () => ({ ...sampleLease(), gate: gateReport(null) })) });
    renderWithClient(<LeasePanel profileId="p-shop" now={() => NOW} />, client);

    const gate = await screen.findByRole("group", { name: "Gate" });
    expect(within(gate).getByText("passed")).toBeInTheDocument();
    expect(within(gate).getByText("at 12:02, all four probes")).toBeInTheDocument();
  });

  it("shows each failed probe of a failed gate with its reason", async () => {
    const client = makeFakeClient({
      getProxyLease: vi.fn(async () => ({ ...sampleLease(), gate: gateReport("google: 302 to /sorry/index") })),
    });
    renderWithClient(<LeasePanel profileId="p-shop" now={() => NOW} />, client);

    const gate = await screen.findByRole("group", { name: "Gate" });
    expect(within(gate).getByText("failed")).toBeInTheDocument();
    expect(within(gate).getByText("google: 302 to /sorry/index")).toBeInTheDocument();
    expect(within(gate).getByText("microsoft: timeout after 10 s")).toBeInTheDocument();
    expect(within(gate).queryByText(/ipv4/)).not.toBeInTheDocument();
  });

  it("shows no Gate line for a lease with no gate report", async () => {
    renderWithClient(<LeasePanel profileId="p-shop" now={() => NOW} />, makeFakeClient());

    await screen.findByText("203.0.113.9", { selector: "dd" });
    expect(screen.queryByRole("group", { name: "Gate" })).not.toBeInTheDocument();
  });

  it("shows the reputation and exit_changed events with their messages", async () => {
    const events: LeaseEventDto[] = [
      { at: "2026-11-19T12:02:00Z", fault: "reputation", fromExit: "198.51.100.17", toExit: "203.0.113.9", message: "google: 302 to /sorry/index", reason: null },
      { at: "2026-11-19T12:01:00Z", fault: "exit_changed", fromExit: "203.0.113.1", toExit: "198.51.100.17", message: "the reused session came back on 198.51.100.17", reason: "reused" },
    ];
    renderWithClient(<LeasePanel profileId="p-shop" now={() => NOW} />, makeFakeClient({ listProxyEvents: vi.fn(async () => events) }));

    const reputation = (await screen.findByText("reputation")).closest("li")!;
    expect(within(reputation).getByText("198.51.100.17 -> 203.0.113.9")).toBeInTheDocument();
    expect(within(reputation).getByText("google: 302 to /sorry/index")).toBeInTheDocument();
    expect(within(reputation).getByText("reputation")).toHaveAttribute("data-tone", "danger");
    const changed = screen.getByText("exit_changed").closest("li")!;
    expect(within(changed).getByText("203.0.113.1 -> 198.51.100.17")).toBeInTheDocument();
    expect(within(changed).getByText("the reused session came back on 198.51.100.17")).toBeInTheDocument();
  });
});
