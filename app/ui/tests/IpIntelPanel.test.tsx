import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { IpIntelDetails } from "../src/components/IpIntelPanel.tsx";
import type { IpIntel } from "../src/api/types.ts";
import { sampleIntel } from "./fakeClient.ts";

function renderIntel(part: Partial<IpIntel>, showIp = true) {
  const { container } = render(<IpIntelDetails intel={{ ...sampleIntel(), ...part }} showIp={showIp} />);
  return container;
}

function valueOf(label: string) {
  return screen.getByText(label).nextElementSibling;
}

describe("IpIntelDetails", () => {
  it("shows the place, the network and a flag for the exit country", () => {
    const container = renderIntel({});

    expect(screen.getByText("United States")).toBeInTheDocument();
    expect(container.querySelector("svg.flag")).not.toBeNull();
    expect(valueOf("Exit IP")).toHaveTextContent("203.0.113.7");
    expect(valueOf("Region")).toHaveTextContent("New York");
    expect(valueOf("City")).toHaveTextContent("Brooklyn");
    expect(valueOf("ISP")).toHaveTextContent("Example Cable LLC");
    expect(valueOf("Organization")).toHaveTextContent("Example Cable");
    expect(valueOf("ASN")).toHaveTextContent("AS64500");
    expect(valueOf("Coordinates")).toHaveTextContent("40.6501, -73.9496");
  });

  it("leaves the coordinates out when no lookup gave them", () => {
    renderIntel({ geo: undefined });
    expect(screen.queryByText("Coordinates")).not.toBeInTheDocument();
  });

  it("gives the connection type its tone", () => {
    renderIntel({ connection: "residential" });
    expect(screen.getByText("Residential")).toHaveAttribute("data-tone", "ok");
  });

  it.each([
    ["mobile", "Mobile", "ok"],
    ["datacenter", "Data center", "warn"],
    ["unknown", "Connection unknown", "neutral"],
  ] as const)("shows a %s exit as %s in the %s tone", (connection, label, tone) => {
    renderIntel({ connection });
    expect(screen.getByText(label)).toHaveAttribute("data-tone", tone);
  });

  it("shows the proxy and hosting flags of the free lookups as no, yes or unknown", () => {
    renderIntel({ proxy: false, hosting: null });

    expect(screen.getByText("Proxy, VPN or Tor no")).toHaveAttribute("data-tone", "ok");
    expect(screen.getByText("Hosting unknown")).toHaveAttribute("data-tone", "neutral");
    expect(screen.queryByText(/^VPN /)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Tor /)).not.toBeInTheDocument();
  });

  it("warns on a set flag and shows VPN and Tor when a lookup answered them", () => {
    renderIntel({ proxy: true, hosting: true, vpn: true, tor: false });

    expect(screen.getByText("Proxy, VPN or Tor yes")).toHaveAttribute("data-tone", "warn");
    expect(screen.getByText("Hosting yes")).toHaveAttribute("data-tone", "warn");
    expect(screen.getByText("VPN yes")).toHaveAttribute("data-tone", "warn");
    expect(screen.getByText("Tor no")).toHaveAttribute("data-tone", "ok");
  });

  it("gives a Tor exit the danger tone", () => {
    renderIntel({ tor: true });
    expect(screen.getByText("Tor yes")).toHaveAttribute("data-tone", "danger");
  });

  it("lists the lookups that answered and the ones that failed", () => {
    renderIntel({});

    expect(screen.getByText("Answered: ip-api.com, ipwho.is.")).toBeInTheDocument();
    expect(screen.getByText(/Failed: proxycheck.io \(rate limited\)\./)).toBeInTheDocument();
  });

  it("says when no lookup answered and the fields are unknown", () => {
    renderIntel({
      country: null,
      region: null,
      city: null,
      isp: null,
      org: null,
      asn: null,
      sources: [
        { name: "ip-api.com", ok: false, note: "timeout" },
        { name: "ipwho.is", ok: false },
      ],
    });

    expect(screen.getByText("Country unknown")).toBeInTheDocument();
    expect(valueOf("ISP")).toHaveTextContent("unknown");
    expect(screen.getByText("Answered: none.")).toBeInTheDocument();
    expect(screen.getByText(/Failed: ip-api.com \(timeout\), ipwho.is\./)).toBeInTheDocument();
  });

  it("leaves the exit IP out inside a check result that shows it", () => {
    renderIntel({}, false);
    expect(screen.queryByText("Exit IP")).not.toBeInTheDocument();
  });
});
