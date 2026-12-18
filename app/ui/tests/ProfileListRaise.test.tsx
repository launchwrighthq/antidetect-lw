// The running badge of the home screen (one-window-in-engine 2.4, A2): the main window asks the
// shell for an activation token, then the core brings the profile window with its bar to the front.

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { ACTIVATION_TOKEN_PATH, askActivationToken } from "../src/app/shellWindow.ts";
import { makeFakeClient } from "./fakeClient.ts";
import { HomeHarness } from "./HomeHarness.tsx";
import { renderWithClient } from "./renderWithClient.tsx";
import { findToast } from "./toastQueries.ts";

vi.mock(import("../src/app/shellWindow.ts"), async (load) => {
  const actual = await load();
  return { ...actual, askActivationToken: vi.fn() };
});

afterEach(() => {
  vi.mocked(askActivationToken).mockClear();
  vi.unstubAllGlobals();
});

const noop = () => undefined;

function renderHome(client = makeFakeClient()) {
  renderWithClient(
    <HomeHarness
      onNewProfile={noop}
      onImport={noop}
      onImportCsv={noop}
      onCreateSeveral={noop}
      onEditProfile={noop}
      onCheckProxy={noop}
      onSelfTest={noop}
      onTabProxies={noop}
      onExport={noop}
      onBackups={noop}
      onWarmUp={noop}
      onWarmUpSelection={noop}
      onOpenWarmup={noop}
    />,
    client,
  );
  return client;
}

async function clickBadge() {
  const tile = await screen.findByLabelText("Shopper-US-01");
  fireEvent.click(within(tile).getByRole("button", { name: "running, bring the window of Shopper-US-01 to the front" }));
}

describe("ProfileList running badge (A2)", () => {
  it("asks the shell for a token, then asks the core to raise the profile", async () => {
    const client = renderHome();
    await clickBadge();
    expect(client.raiseProfile).toHaveBeenCalledExactlyOnceWith("p-shop");
    expect(askActivationToken).toHaveBeenCalledTimes(1);
    expect(vi.mocked(askActivationToken).mock.invocationCallOrder[0]!).toBeLessThan(
      vi.mocked(client.raiseProfile).mock.invocationCallOrder[0]!,
    );
  });

  it("warns when the desktop kept the window behind", async () => {
    renderHome(makeFakeClient({ raiseProfile: vi.fn(async (id: string) => ({ id, raised: false })) }));
    await clickBadge();
    expect(await findToast("The desktop did not bring the window of Shopper-US-01 to the front")).toBeInTheDocument();
  });
});

describe("askActivationToken", () => {
  it("navigates to the token path in the shell only", async () => {
    const actual = await vi.importActual<typeof import("../src/app/shellWindow.ts")>("../src/app/shellWindow.ts");
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { assign } });
    actual.askActivationToken();
    expect(assign).not.toHaveBeenCalled();
    vi.stubGlobal("window", { location: { assign }, __ANTIDETECT_SHELL__: { downloadEvent: "x" } });
    actual.askActivationToken();
    expect(assign).toHaveBeenCalledExactlyOnceWith(ACTIVATION_TOKEN_PATH);
    expect(ACTIVATION_TOKEN_PATH).toBe("/__antidetect-shell/activation-token");
  });
});
