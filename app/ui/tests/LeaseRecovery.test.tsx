// Lease recovery in the UI: the Settings group, the inherited policy fields of the profile editor,
// and the Recovering chip on the tile, the table row, the hover card and the lease panel.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ProfileDetail, ProfileSummary, ProviderProxyInput, ProxyRecord } from "../src/api/types.ts";
import { LeasePanel } from "../src/components/LeasePanel.tsx";
import { HoverCard } from "../src/profileBar/HoverCard.tsx";
import { ProfileEditor } from "../src/screens/ProfileEditor.tsx";
import { ProfileTable, type ProfileTableProps } from "../src/screens/ProfileTable.tsx";
import { ProfileTile } from "../src/screens/ProfileTile.tsx";
import { Settings } from "../src/screens/Settings.tsx";
import { makeFakeClient, sampleGroups, sampleLease, sampleProfiles } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { pickCountry } from "./pickCountry.ts";

const noop = () => undefined;
// 14:32 on the local clock, which clockTime reads.
const NEXT_TRY = new Date(2026, 11, 20, 14, 32).toISOString();
const RECOVERING = "Recovering, next try 14:32";

function recovering(part: Partial<ProfileSummary> = {}): ProfileSummary {
  return { ...sampleProfiles()[0]!, proxyState: "recovering", proxyNextAttemptAt: NEXT_TRY, ...part };
}

describe("Settings, Lease recovery", () => {
  async function open(client = makeFakeClient()) {
    renderWithClient(<Settings />, client);
    await screen.findByRole("heading", { name: "Lease recovery" });
    return client;
  }

  it("shows the switch and both gaps from the settings", async () => {
    await open();

    expect(screen.getByRole("switch", { name: "Recover failed leases" })).toBeChecked();
    expect(screen.getByLabelText("First retry seconds")).toHaveValue(30);
    expect(screen.getByLabelText("Longest retry seconds")).toHaveValue(300);
  });

  it("saves the three fields with Save settings", async () => {
    const client = await open();

    fireEvent.change(screen.getByLabelText("First retry seconds"), { target: { value: "60" } });
    fireEvent.change(screen.getByLabelText("Longest retry seconds"), { target: { value: "900" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    await waitFor(() =>
      expect(client.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ leaseRecovery: true, leaseRecoverySeconds: 60, leaseRecoveryMaxSeconds: 900 }),
      ),
    );
  });

  it("saves Recover at launch, and disables it while recovery is off", async () => {
    const client = await open();

    const atLaunch = screen.getByRole("switch", { name: "Recover at launch" });
    expect(atLaunch).toBeChecked();
    fireEvent.click(atLaunch);
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(client.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ leaseLaunchRecovery: false })));

    fireEvent.click(screen.getByRole("switch", { name: "Recover failed leases" }));
    expect(screen.getByRole("switch", { name: "Recover at launch" })).toBeDisabled();
  });

  it("turns recovery off and disables the gaps", async () => {
    const client = await open();

    fireEvent.click(screen.getByRole("switch", { name: "Recover failed leases" }));
    expect(screen.getByLabelText("First retry seconds")).toBeDisabled();
    expect(screen.getByLabelText("Longest retry seconds")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    await waitFor(() => expect(client.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ leaseRecovery: false })));
  });

  it("blocks the save for a gap out of range", async () => {
    await open();
    const saveButton = screen.getByRole("button", { name: "Save settings" });

    fireEvent.change(screen.getByLabelText("First retry seconds"), { target: { value: "4" } });
    expect(screen.getByText("Use whole seconds from 5 to 3600.")).toBeInTheDocument();
    expect(saveButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText("First retry seconds"), { target: { value: "120" } });
    fireEvent.change(screen.getByLabelText("Longest retry seconds"), { target: { value: "60" } });
    expect(screen.getByText("Use whole seconds from 120 to 3600.")).toBeInTheDocument();
    expect(saveButton).toBeDisabled();
  });
});

describe("Profile editor, inherited policy fields", () => {
  const webshareRecord: ProxyRecord = {
    id: "px-3",
    type: "HTTP",
    host: "p.webshare.io",
    port: 80,
    username: null,
    provider: null,
    credentialSet: false,
    lastExitIp: null,
    lastExitCountry: null,
    lastLatencyMs: null,
    lastCheckedAt: null,
    lastIntel: null,
    source: "provider",
    sourceConfig: {
      provider: "webshare",
      account: "team-b",
      country: "US",
      policy: { onLaunch: "reuse", leadSeconds: 60, maxAttempts: 3, recoveryMaxSeconds: 600 },
    },
  };

  async function openProxy(proxy: ProxyRecord | null) {
    const base = makeFakeClient();
    const client = proxy
      ? makeFakeClient({ getProfile: vi.fn(async (id: string): Promise<ProfileDetail> => ({ ...(await base.getProfile(id)), proxy })) })
      : base;
    const onSaved = vi.fn();
    renderWithClient(<ProfileEditor profileId="p-shop" onSaved={onSaved} onCancel={vi.fn()} />, client);
    fireEvent.click(await screen.findByRole("button", { name: "Proxy" }));
    return { client, onSaved };
  }

  it("names the core and the account values with their level", async () => {
    await openProxy(webshareRecord);

    expect(await screen.findByPlaceholderText("30 (core setting)")).toHaveValue(null);
    expect(screen.getByLabelText("Longest retry seconds")).toHaveValue(600);
    expect(screen.getByLabelText("Longest retry seconds")).toHaveAttribute("placeholder", "300 (core setting)");
    const recovery = screen.getByLabelText("Lease recovery");
    expect(recovery).toHaveValue("");
    expect(within(recovery).getByRole("option", { name: "On (core setting)" })).toBeInTheDocument();
    const onFault = screen.getByLabelText("Lease on fault");
    expect(onFault).toHaveValue("");
    expect(await within(onFault).findByRole("option", { name: "Same address (account setting)" })).toBeInTheDocument();
  });

  it("saves only the fields the profile sets", async () => {
    const { client, onSaved } = await openProxy(webshareRecord);

    await screen.findByPlaceholderText("30 (core setting)");
    fireEvent.change(screen.getByLabelText("First retry seconds"), { target: { value: "45" } });
    fireEvent.change(screen.getByLabelText("Longest retry seconds"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Lease on fault"), { target: { value: "next" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const proxy = vi.mocked(client.updateProfile).mock.calls.at(-1)![1].proxy;
    expect(proxy).toEqual({
      source: "provider",
      provider: "webshare",
      account: "team-b",
      country: "US",
      policy: { onLaunch: "reuse", recoverySeconds: 45, onFault: "next" },
      gate: null,
    });
  });

  it("sends no new policy field for a profile that sets none", async () => {
    const { client, onSaved } = await openProxy(null);

    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Proxy source" })).getByRole("radio", { name: "Provider" }));
    fireEvent.change(screen.getByLabelText("Lease provider"), { target: { value: "webshare" } });
    pickCountry("Lease country", "DE");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const proxy = vi.mocked(client.updateProfile).mock.calls.at(-1)![1].proxy;
    expect(proxy).toMatchObject({ source: "provider", policy: { onLaunch: "reuse" } });
    expect(Object.keys((proxy as ProviderProxyInput).policy ?? {})).toEqual(["onLaunch"]);
  });

  it("names the inherited Recover at launch, and saves a profile value", async () => {
    const { client, onSaved } = await openProxy(webshareRecord);

    const atLaunch = screen.getByLabelText("Lease recovery at launch");
    expect(atLaunch).toHaveValue("");
    expect(await within(atLaunch).findByRole("option", { name: "On (core setting)" })).toBeInTheDocument();
    fireEvent.change(atLaunch, { target: { value: "off" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const proxy = vi.mocked(client.updateProfile).mock.calls.at(-1)![1].proxy as ProviderProxyInput;
    expect(proxy.policy).toMatchObject({ launchRecovery: false });
  });

  it("blocks the save for a longest retry under the first retry", async () => {
    await openProxy(webshareRecord);

    await screen.findByPlaceholderText("30 (core setting)");
    fireEvent.change(screen.getByLabelText("First retry seconds"), { target: { value: "900" } });

    expect(screen.getByText(/Longest retry: Use whole seconds from 900 to 3600/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });
});

describe("Recovering chip", () => {
  it("shows the next try time on the tile in the warn tone", () => {
    render(
      <ProfileTile
        profile={recovering()}
        status="running"
        selected={false}
        selecting={false}
        onToggle={noop}
        onLaunch={noop}
        onStop={noop}
        onShow={noop}
        onHide={noop}
        onRaise={noop}
        onEdit={noop}
        onClone={noop}
        onCheckProxy={noop}
        onSelfTest={noop}
        onTabProxies={noop}
        onImportCookies={noop}
        onExportCookies={noop}
        onExport={noop}
        onBackUp={noop}
        onBackups={noop}
        onWarmUp={noop}
        onOpenWarmup={noop}
        onDelete={noop}
      />,
    );

    expect(screen.getByText(RECOVERING)).toHaveAttribute("data-tone", "warn");
  });

  it("reads Recovering alone when the core sends no next try time", () => {
    render(
      <HoverCard profile={recovering({ proxyNextAttemptAt: undefined })} position={1} />,
    );

    expect(screen.getByText("Recovering")).toBeInTheDocument();
  });

  it("shows the chip in the Proxy column of the table", () => {
    const props: ProfileTableProps = {
      onLaunch: noop,
      onStop: noop,
      onShow: noop,
      onHide: noop,
      onRaise: noop,
      onEdit: noop,
      onClone: noop,
      onCheckProxy: noop,
      onSelfTest: noop,
      onTabProxies: noop,
      onImportCookies: noop,
      onExportCookies: noop,
      onWarmUp: noop,
      onOpenWarmup: noop,
      onExport: noop,
      onBackUp: noop,
      onBackups: noop,
      onDelete: noop,
      onMove: noop,
      profiles: [recovering()],
      selectedIds: new Set(),
      selecting: false,
      groups: sampleGroups(),
      currentGroupId: null,
      sort: "recent",
      onSort: noop,
      onToggle: noop,
      onToggleAll: noop,
      optimistic: {},
    };
    render(<ProfileTable {...props} />);

    expect(screen.getByText(RECOVERING)).toHaveAttribute("data-tone", "warn");
  });

  it("shows the next try time in the Proxy row of the hover card", () => {
    render(<HoverCard profile={recovering()} position={2} />);

    expect(screen.getByText("Proxy").nextElementSibling).toHaveTextContent(RECOVERING);
  });

  it("marks a recovering lease in the lease panel", async () => {
    const client = makeFakeClient({
      getProxyLease: vi.fn(async () => ({ ...sampleLease(), recovering: true, recoveringSince: NEXT_TRY, nextAttemptAt: NEXT_TRY })),
    });
    renderWithClient(<LeasePanel profileId="p-shop" now={() => Date.parse("2026-11-19T12:30:00Z")} />, client);

    expect(await screen.findByText(RECOVERING)).toHaveAttribute("data-tone", "warn");
  });
});
