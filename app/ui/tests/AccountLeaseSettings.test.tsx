// The lease settings and the pool use on the Config tab account cards: Assignment, Profiles per
// address, On fault, Recover at launch, Save through PATCH /api/proxy-accounts/:id, and the Pool
// lines.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { CoreApiError, type CoreClient } from "../src/api/client.ts";
import type { ProxyPoolDto } from "../src/api/types.ts";
import { ProxyScreen, type ProxyTab } from "../src/screens/Proxy.tsx";
import { makeFakeClient, samplePool } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { findToast } from "./toastQueries.ts";

function Harness() {
  const [tab, setTab] = useState<ProxyTab>("config");
  return <ProxyScreen tab={tab} onTabChange={setTab} />;
}

async function open(client: CoreClient = makeFakeClient()) {
  renderWithClient(<Harness />, client);
  await screen.findByRole("group", { name: "Webshare Default" });
  return client;
}

const card = (name: string) => screen.getByRole("group", { name });
const save = () => within(card("Webshare Default")).getByRole("button", { name: "Save the lease settings of Default" });

describe("Webshare account lease settings", () => {
  it("shows the effective settings of each Webshare account", async () => {
    await open();

    const fallback = within(card("Webshare Default"));
    expect(fallback.getByLabelText("Assignment of Default")).toHaveValue("random");
    expect(fallback.getByLabelText("Profiles per address of Default")).toHaveValue(1);
    expect(fallback.getByLabelText("On fault of Default")).toHaveValue("next");
    expect(save()).toBeDisabled();

    const team = within(card("Webshare Team B"));
    expect(team.getByLabelText("Assignment of Team B")).toHaveValue("unique");
    expect(team.getByLabelText("Profiles per address of Team B")).toHaveValue(2);
    expect(team.getByLabelText("On fault of Team B")).toHaveValue("same");
  });

  it("has no assignment controls and no pool on the IPRoyal card", async () => {
    await open();

    const iproyal = within(card("IPRoyal Default"));
    expect(iproyal.queryByLabelText(/^Assignment of/)).toBeNull();
    expect(iproyal.queryByLabelText(/^On fault of/)).toBeNull();
    expect(iproyal.queryByRole("group", { name: /^Pool of/ })).toBeNull();
  });

  it("shows Recover at launch on every card, and saves a pick or a return to Inherit", async () => {
    const client = await open();

    const iproyal = within(card("IPRoyal Default"));
    const iproyalLaunch = iproyal.getByLabelText("Recover at launch of Default");
    expect(iproyalLaunch).toHaveValue("inherit");
    fireEvent.change(iproyalLaunch, { target: { value: "off" } });
    fireEvent.click(iproyal.getByRole("button", { name: "Save the lease settings of Default" }));
    await waitFor(() => expect(client.updateProxyAccount).toHaveBeenCalledWith("default-iproyal", { launchRecovery: false }));

    // The save reloads the accounts and draws the cards again, so each try reads the card anew.
    await waitFor(() => {
      const webshare = within(card("Webshare Default"));
      fireEvent.change(webshare.getByLabelText("Recover at launch of Default"), { target: { value: "on" } });
      expect(webshare.getByRole("button", { name: "Save the lease settings of Default" })).toBeEnabled();
    });
    fireEvent.click(within(card("Webshare Default")).getByRole("button", { name: "Save the lease settings of Default" }));
    await waitFor(() => expect(client.updateProxyAccount).toHaveBeenCalledWith("default-webshare", { launchRecovery: true }));
  });

  it("moves On fault to Same address with Unique and saves only the changed fields", async () => {
    const client = await open();

    fireEvent.change(screen.getByLabelText("Assignment of Default"), { target: { value: "unique" } });
    expect(screen.getByLabelText("On fault of Default")).toHaveValue("same");
    fireEvent.click(save());

    await waitFor(() =>
      expect(client.updateProxyAccount).toHaveBeenCalledWith("default-webshare", { assignment: "unique", onFault: "same" }),
    );
    expect(await findToast("Saved the lease settings of Default")).toHaveAttribute("data-tone", "ok");
  });

  it("keeps a picked On fault when the assignment changes", async () => {
    const client = await open();

    fireEvent.change(screen.getByLabelText("On fault of Default"), { target: { value: "same" } });
    fireEvent.change(screen.getByLabelText("Assignment of Default"), { target: { value: "unique" } });
    fireEvent.change(screen.getByLabelText("Assignment of Default"), { target: { value: "random" } });
    expect(screen.getByLabelText("On fault of Default")).toHaveValue("same");
    fireEvent.click(save());

    await waitFor(() => expect(client.updateProxyAccount).toHaveBeenCalledWith("default-webshare", { onFault: "same" }));
  });

  it("refuses a cap outside 1 to 100 and saves a valid one", async () => {
    const client = await open();
    const cap = screen.getByLabelText("Profiles per address of Default");

    fireEvent.change(cap, { target: { value: "0" } });
    expect(screen.getByText("Use a whole number from 1 to 100.")).toBeInTheDocument();
    expect(save()).toBeDisabled();
    fireEvent.change(cap, { target: { value: "101" } });
    expect(save()).toBeDisabled();

    fireEvent.change(cap, { target: { value: "3" } });
    fireEvent.click(save());
    await waitFor(() => expect(client.updateProxyAccount).toHaveBeenCalledWith("default-webshare", { maxProfilesPerAddress: 3 }));
  });

  it("shows the message of a refused save", async () => {
    const client = await open(
      makeFakeClient({
        updateProxyAccount: vi.fn(async () => {
          throw new CoreApiError(422, "assignment unique needs a Webshare account");
        }),
      }),
    );

    fireEvent.change(screen.getByLabelText("Assignment of Default"), { target: { value: "unique" } });
    fireEvent.click(save());

    expect(await within(card("Webshare Default")).findByRole("alert")).toHaveTextContent(
      "assignment unique needs a Webshare account",
    );
    expect(client.updateProxyAccount).toHaveBeenCalledTimes(1);
  });
});

describe("Webshare account pool", () => {
  it("shows one line per country for an account with a key", async () => {
    const client = await open();

    const pool = within(screen.getByRole("group", { name: "Pool of Default" }));
    expect(await pool.findByText("DE: 4 addresses, 4 held, 0 free")).toBeInTheDocument();
    expect(pool.getByText("US: 20 addresses, 12 held, 8 free")).toBeInTheDocument();
    expect(client.getProxyPool).toHaveBeenCalledWith("default-webshare");
  });

  it("reads no pool for an account with no API key", async () => {
    const client = await open();

    const pool = within(screen.getByRole("group", { name: "Pool of Team B" }));
    expect(await pool.findByText("Set the API key to read the pool.")).toBeInTheDocument();
    expect(client.getProxyPool).not.toHaveBeenCalledWith("acc-team-b");
  });

  it("shows the loading line while the pool loads", async () => {
    let finish: (pool: ProxyPoolDto) => void = () => undefined;
    await open(
      makeFakeClient({
        getProxyPool: vi.fn(() => new Promise<ProxyPoolDto>((resolve) => (finish = resolve))),
      }),
    );

    const pool = within(screen.getByRole("group", { name: "Pool of Default" }));
    expect(pool.getByText("Loading the pool")).toBeInTheDocument();
    expect(pool.getByRole("button", { name: "Refresh the pool of Default" })).toBeDisabled();
    finish(samplePool("default-webshare"));
    expect(await pool.findByText("US: 20 addresses, 12 held, 8 free")).toBeInTheDocument();
  });

  it("shows the server message of a provider fault and reads again on Refresh", async () => {
    const getProxyPool = vi
      .fn<(id: string) => Promise<ProxyPoolDto>>()
      .mockRejectedValueOnce(new CoreApiError(502, "webshare Default: HTTP 503 from the proxy list"))
      .mockImplementation(async (id: string) => samplePool(id));
    await open(makeFakeClient({ getProxyPool }));

    const pool = within(screen.getByRole("group", { name: "Pool of Default" }));
    expect(await pool.findByRole("alert")).toHaveTextContent(
      "Could not read the pool: webshare Default: HTTP 503 from the proxy list",
    );
    fireEvent.click(pool.getByRole("button", { name: "Refresh the pool of Default" }));

    expect(await pool.findByText("US: 20 addresses, 12 held, 8 free")).toBeInTheDocument();
    expect(getProxyPool).toHaveBeenCalledTimes(2);
  });
});
