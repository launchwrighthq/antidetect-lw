import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { CoreApiError } from "../src/api/client.ts";
import type { ProxyInput, ProxyRecord } from "../src/api/types.ts";
import { ProxyForm, type ProxyFormProps } from "../src/components/ProxyForm.tsx";
import { makeFakeClient, sampleCheck } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { pickCountry } from "./pickCountry.ts";

const proxy: ProxyInput = { type: "SOCKS5", host: "proxy.example.com", port: 1080 };

const savedRecord: ProxyRecord = {
  id: "px-1",
  type: "SOCKS5",
  host: "proxy.example.com",
  port: 1080,
  username: "user-01",
  provider: null,
  credentialSet: true,
  lastExitIp: null,
  lastExitCountry: null,
  lastLatencyMs: null,
  lastCheckedAt: null,
  source: "static",
  sourceConfig: null,
  lastIntel: null,
};

const savedInput: ProxyInput = {
  type: "SOCKS5",
  host: "proxy.example.com",
  port: 1080,
  username: "user-01",
  provider: null,
};

// A controlled host, so typed and pasted values reach the form the way the
// editor passes them back.
function Controlled(props: Omit<ProxyFormProps, "value" | "onChange"> & { initial: ProxyInput | null; spy?: (value: ProxyInput | null) => void }) {
  const { initial, spy, ...rest } = props;
  const [value, setValue] = useState<ProxyInput | null>(initial);
  return (
    <ProxyForm
      {...rest}
      value={value}
      onChange={(next) => {
        spy?.(next);
        setValue(next);
      }}
    />
  );
}

describe("ProxyForm mode", () => {
  it("switches from No proxy to Proxy with the default fields", () => {
    const onChange = vi.fn();
    renderWithClient(<ProxyForm value={null} onChange={onChange} />, makeFakeClient());

    expect(screen.getByRole("radio", { name: "No proxy" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: "Proxy" }));
    expect(onChange).toHaveBeenCalledWith({ type: "HTTP", host: "", port: 8080 });
  });

  it("removes the proxy and restores it on a switch back", () => {
    const spy = vi.fn();
    renderWithClient(<Controlled initial={proxy} spy={spy} />, makeFakeClient());

    fireEvent.click(screen.getByRole("radio", { name: "No proxy" }));
    expect(spy).toHaveBeenLastCalledWith(null);
    expect(screen.queryByLabelText("Proxy host")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Proxy" }));
    expect(spy).toHaveBeenLastCalledWith(proxy);
  });

  it("offers SSH and WireGuard as disabled types", () => {
    renderWithClient(<ProxyForm value={proxy} onChange={vi.fn()} />, makeFakeClient());

    expect(screen.getByRole("radio", { name: "SOCKS5" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "SSH" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "WireGuard" })).toBeDisabled();
    expect(screen.getByText("SSH and WireGuard are not available yet.")).toBeInTheDocument();
  });
});

describe("ProxyForm paste", () => {
  it("fills the fields from a pasted URL", () => {
    const spy = vi.fn();
    renderWithClient(<Controlled initial={proxy} spy={spy} />, makeFakeClient());

    const paste = screen.getByLabelText("Paste proxy");
    fireEvent.paste(paste, {
      clipboardData: { getData: () => "http://alice:pa%3Ass@203.0.113.9:3128" },
    });

    expect(spy).toHaveBeenLastCalledWith({
      type: "HTTP",
      host: "203.0.113.9",
      port: 3128,
      username: "alice",
      password: "pa:ss",
      provider: null,
    });
    expect(screen.getByLabelText("Proxy host")).toHaveValue("203.0.113.9");
    expect(screen.getByLabelText("Proxy port")).toHaveValue(3128);
    expect(screen.getByLabelText("Proxy username")).toHaveValue("alice");
    expect(screen.getByLabelText("Proxy password")).toHaveValue("pa:ss");
    expect(screen.getByRole("radio", { name: "HTTP" })).toHaveAttribute("aria-checked", "true");
    expect(paste).toHaveValue("");
  });

  it("fills from a typed host:port:user:pass line and keeps the type", () => {
    const spy = vi.fn();
    renderWithClient(<Controlled initial={proxy} spy={spy} />, makeFakeClient());

    fireEvent.change(screen.getByLabelText("Paste proxy"), {
      target: { value: "gw.example.net:9000:bob:secret" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fill" }));

    expect(spy).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "SOCKS5", host: "gw.example.net", port: 9000, username: "bob" }),
    );
  });

  it("names the accepted formats for an unknown line", () => {
    const spy = vi.fn();
    renderWithClient(<Controlled initial={proxy} spy={spy} />, makeFakeClient());

    const paste = screen.getByLabelText("Paste proxy");
    fireEvent.change(paste, { target: { value: "not a proxy" } });
    fireEvent.keyDown(paste, { key: "Enter" });

    expect(screen.getByRole("alert")).toHaveTextContent(/Unknown proxy format.*host:port:user:pass/);
    expect(paste).toHaveAttribute("aria-invalid", "true");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("ProxyForm password", () => {
  it("shows a saved password without reading it back", () => {
    renderWithClient(<ProxyForm value={savedInput} saved={savedRecord} onChange={vi.fn()} />, makeFakeClient());

    expect(screen.getByText("Password saved")).toBeInTheDocument();
    expect(screen.queryByLabelText("Proxy password")).not.toBeInTheDocument();
  });

  it("opens an empty input on Change and drops it on Keep saved", () => {
    const spy = vi.fn();
    renderWithClient(<Controlled initial={savedInput} saved={savedRecord} spy={spy} />, makeFakeClient());

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    const input = screen.getByLabelText("Proxy password") as HTMLInputElement;
    expect(input.type).toBe("password");
    expect(input.value).toBe("");

    fireEvent.change(input, { target: { value: "new-secret" } });
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ password: "new-secret" }));

    fireEvent.click(screen.getByRole("button", { name: "Keep saved" }));
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ password: undefined }));
    expect(screen.getByText("Password saved")).toBeInTheDocument();
  });
});

describe("ProxyForm check", () => {
  it("checks an unchanged saved proxy through the profile endpoint", async () => {
    const client = makeFakeClient();
    renderWithClient(
      <ProxyForm value={savedInput} saved={savedRecord} profileId="p-shop" onChange={vi.fn()} />,
      client,
    );

    fireEvent.click(screen.getByRole("button", { name: "Check proxy" }));

    expect(client.checkProfileProxy).toHaveBeenCalledWith("p-shop");
    expect(client.checkProxy).not.toHaveBeenCalled();
    expect(await screen.findByText("203.0.113.7")).toBeInTheDocument();
  });

  it("checks unsaved edits with the form values", async () => {
    const client = makeFakeClient();
    renderWithClient(
      <Controlled initial={savedInput} saved={savedRecord} profileId="p-shop" />,
      client,
    );

    fireEvent.change(screen.getByLabelText("Proxy port"), { target: { value: "1081" } });
    fireEvent.click(screen.getByRole("button", { name: "Check proxy" }));

    expect(client.checkProfileProxy).not.toHaveBeenCalled();
    expect(client.checkProxy).toHaveBeenCalledWith(expect.objectContaining({ port: 1081 }));
    expect(await screen.findByText("America/New_York")).toBeInTheDocument();
  });

  it("shows exit IP, country code, time zone, latency, DNS and WebRTC", async () => {
    const client = makeFakeClient({ checkProxy: vi.fn(async () => ({ ...sampleCheck(), intel: null })) });
    renderWithClient(<ProxyForm value={proxy} onChange={vi.fn()} />, client);

    fireEvent.click(screen.getByRole("button", { name: "Check proxy" }));

    expect(await screen.findByText("Reachable")).toBeInTheDocument();
    for (const [label, value] of [
      ["Exit IP", "203.0.113.7"],
      ["Country", "US"],
      ["Time zone", "America/New_York"],
      ["Latency", "42 ms"],
      ["DNS through proxy", "yes"],
      ["WebRTC exit only", "yes"],
    ] as const) {
      expect(screen.getByText(label).nextElementSibling).toHaveTextContent(value);
    }
  });

  it("shows the IP details under the check result", async () => {
    renderWithClient(<ProxyForm value={proxy} onChange={vi.fn()} />, makeFakeClient());

    fireEvent.click(screen.getByRole("button", { name: "Check proxy" }));

    expect(await screen.findByLabelText("Exit IP details")).toBeInTheDocument();
    expect(screen.getAllByText("203.0.113.7")).toHaveLength(1);
    expect(screen.getByText("United States")).toBeInTheDocument();
    expect(screen.getByText("Residential")).toHaveAttribute("data-tone", "ok");
    expect(screen.getByText("Proxy, VPN or Tor no")).toHaveAttribute("data-tone", "ok");
    expect(screen.getByText(/Failed: proxycheck.io/)).toBeInTheDocument();
  });

  it("warns when DNS or WebRTC leaks and the time zone differs", async () => {
    const client = makeFakeClient({
      checkProxy: vi.fn(async () => ({
        ...sampleCheck(),
        timezoneMismatch: true,
        dnsThroughProxy: false,
        webrtcExitOnly: false,
      })),
    });
    renderWithClient(<ProxyForm value={proxy} onChange={vi.fn()} />, client);

    fireEvent.click(screen.getByRole("button", { name: "Check proxy" }));

    expect(await screen.findByText("DNS resolves outside the proxy.")).toBeInTheDocument();
    expect(screen.getByText("WebRTC exposes a local address.")).toBeInTheDocument();
    expect(screen.getByText("The exit time zone differs from the profile time zone.")).toBeInTheDocument();
  });

  it("shows an unreachable proxy as an error", async () => {
    const client = makeFakeClient({
      checkProxy: vi.fn(async () => ({ ...sampleCheck(), reachable: false, exitIp: null })),
    });
    renderWithClient(<ProxyForm value={proxy} onChange={vi.fn()} />, client);

    fireEvent.click(screen.getByRole("button", { name: "Check proxy" }));

    expect(await screen.findByText("Unreachable")).toBeInTheDocument();
    expect(screen.getByText(/The proxy did not answer/)).toBeInTheDocument();
    expect(screen.queryByText("Exit IP")).not.toBeInTheDocument();
  });

  it("shows the reason the core gives for a failed check", async () => {
    const reason = "the HTTP proxy gw.example:8080 rejected the credentials (HTTP 407)";
    const client = makeFakeClient({
      checkProxy: vi.fn(async () => ({ ...sampleCheck(), reachable: false, exitIp: null, error: reason })),
    });
    renderWithClient(<ProxyForm value={proxy} onChange={vi.fn()} />, client);

    fireEvent.click(screen.getByRole("button", { name: "Check proxy" }));

    expect(await screen.findByText(reason)).toBeInTheDocument();
  });

  it("shows a failed check request", async () => {
    const client = makeFakeClient({
      checkProfileProxy: vi.fn(async () => {
        throw new CoreApiError(404, "Not Found");
      }),
    });
    renderWithClient(
      <ProxyForm value={savedInput} saved={savedRecord} profileId="p-shop" onChange={vi.fn()} />,
      client,
    );

    fireEvent.click(screen.getByRole("button", { name: "Check proxy" }));

    expect(await screen.findByText("Check failed")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Not Found");
  });
});

describe("ProxyForm provider import and options", () => {
  it("imports a provider endpoint and fills the form", async () => {
    const client = makeFakeClient();
    const onChange = vi.fn();
    renderWithClient(<ProxyForm value={proxy} onChange={onChange} />, client);

    fireEvent.click(screen.getByRole("button", { name: "Import endpoints" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use" }));

    expect(client.importProviderEndpoints).toHaveBeenCalledWith("iproyal");
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ host: "us.iproyal.com", port: 12321, provider: "iproyal" }),
    );
  });

  it("sets the exit country when the editor passes it", () => {
    const onExitCountryChange = vi.fn();
    renderWithClient(
      <ProxyForm value={proxy} onChange={vi.fn()} exitCountry={null} onExitCountryChange={onExitCountryChange} />,
      makeFakeClient(),
    );

    pickCountry("Exit country", "germany");
    expect(onExitCountryChange).toHaveBeenCalledWith("DE");
  });

  it("passes the chosen exit country to the provider import", async () => {
    const client = makeFakeClient();
    renderWithClient(
      <ProxyForm
        value={proxy}
        onChange={vi.fn()}
        exitCountry="DE"
        onExitCountryChange={vi.fn()}
      />,
      client,
    );

    fireEvent.click(screen.getByRole("button", { name: "Import endpoints" }));
    await screen.findByRole("button", { name: "Use" });

    expect(client.importProviderEndpoints).toHaveBeenCalledWith("iproyal", "DE");
  });

  it("hides the country control without the handler", () => {
    renderWithClient(<ProxyForm value={proxy} onChange={vi.fn()} />, makeFakeClient());

    expect(screen.queryByRole("button", { name: /^Exit country: / })).not.toBeInTheDocument();
  });

  it("hides the mode control when the caller has its own", () => {
    renderWithClient(<ProxyForm value={proxy} onChange={vi.fn()} modeControl={false} />, makeFakeClient());

    expect(screen.queryByRole("radiogroup", { name: "Proxy mode" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Proxy host")).toHaveValue(proxy.host);
  });
});
