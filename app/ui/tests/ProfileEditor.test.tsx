import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { profileColor } from "@antidetect/contracts";
import { ProfileEditor } from "../src/screens/ProfileEditor.tsx";
import { CoreApiError } from "../src/api/client.ts";
import type { ProfileDetail, ProfileEngine } from "../src/api/types.ts";
import { latestEngine, makeFakeClient, sampleCdp, sampleHealth, sampleSettings } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

describe("ProfileEditor create mode", () => {
  it("keeps Save disabled until a name is set", async () => {
    renderWithClient(
      <ProfileEditor profileId={null} onSaved={vi.fn()} onCancel={vi.fn()} />,
      makeFakeClient(),
    );

    const save = await screen.findByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "   " } });
    expect(save).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "Acme-US-10" } });
    expect(save).toBeEnabled();
  });

  it("creates a profile from a name only, without a device", async () => {
    const client = makeFakeClient();
    const onSaved = vi.fn();
    renderWithClient(
      <ProfileEditor profileId={null} onSaved={onSaved} onCancel={vi.fn()} />,
      client,
    );

    fireEvent.change(await screen.findByLabelText("Profile name"), {
      target: { value: "Acme-US-11" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const request = vi.mocked(client.createProfile).mock.calls[0]![0];
    expect(request.name).toBe("Acme-US-11");
    expect(request).not.toHaveProperty("deviceProfileId");
  });

  it("says a random device is assigned when none is picked", async () => {
    renderWithClient(
      <ProfileEditor profileId={null} onSaved={vi.fn()} onCancel={vi.fn()} />,
      makeFakeClient(),
    );

    await screen.findByRole("heading", { name: "New profile" });
    fireEvent.click(screen.getByRole("button", { name: "Device & platform" }));

    expect(screen.getByText("No device picked. Save assigns a random real device.")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Dell XPS 15" }));
    expect(screen.queryByText(/No device picked/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Use a random device" }));
    expect(screen.getByText(/No device picked/)).toBeInTheDocument();
  });

  it.each([
    ["random-mobile", "mobile"],
    ["random-desktop", "desktop"],
  ] as const)("names the kind of the new profile device setting %s", async (newProfileDevice, kind) => {
    const client = makeFakeClient({
      getSettings: vi.fn(async () => ({ ...sampleSettings(), newProfileDevice })),
    });
    renderWithClient(<ProfileEditor profileId={null} onSaved={vi.fn()} onCancel={vi.fn()} />, client);

    await screen.findByRole("heading", { name: "New profile" });
    fireEvent.click(screen.getByRole("button", { name: "Device & platform" }));

    expect(screen.getByText(`No device picked. Save assigns a random ${kind} device.`)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Dell XPS 15" }));
    fireEvent.click(screen.getByRole("button", { name: `Use a random ${kind} device` }));
    expect(screen.getByText(`No device picked. Save assigns a random ${kind} device.`)).toBeInTheDocument();
  });

  it("picks a hardware preset and creates the profile with its options", async () => {
    const client = makeFakeClient();
    const onSaved = vi.fn();
    renderWithClient(
      <ProfileEditor profileId={null} onSaved={onSaved} onCancel={vi.fn()} />,
      client,
    );

    await screen.findByText("New profile");
    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "Acme-US-10" } });

    fireEvent.click(screen.getByRole("button", { name: "Device & platform" }));
    fireEvent.click(await screen.findByRole("button", { name: "Dell XPS 15" }));

    const save = screen.getByRole("button", { name: "Save" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    expect(client.createProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Acme-US-10",
        deviceProfileId: "dev-win",
        options: expect.objectContaining({ hardwarePresetId: "preset-xps", googleServices: false }),
      }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("overrides a preset surface through Advanced and saves it", async () => {
    const client = makeFakeClient();
    const onSaved = vi.fn();
    renderWithClient(
      <ProfileEditor profileId={null} onSaved={onSaved} onCancel={vi.fn()} />,
      client,
    );

    await screen.findByText("New profile");
    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "Acme-US-10" } });
    fireEvent.click(screen.getByRole("button", { name: "Device & platform" }));
    fireEvent.click(await screen.findByRole("button", { name: "Dell XPS 15" }));

    fireEvent.click(screen.getByText("Advanced"));
    fireEvent.click(screen.getByRole("radio", { name: "ARM64" }));
    fireEvent.change(screen.getByLabelText("GPU vendor"), { target: { value: "Custom GPU Co." } });

    const save = screen.getByRole("button", { name: "Save" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    expect(client.createProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          advancedOverrides: expect.objectContaining({
            cpuArchitecture: "arm",
            webglUnmaskedVendor: "Custom GPU Co.",
          }),
        }),
      }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("defaults Google services off and flips the toggle", async () => {
    renderWithClient(
      <ProfileEditor profileId={null} onSaved={vi.fn()} onCancel={vi.fn()} />,
      makeFakeClient(),
    );

    const toggle = await screen.findByRole("switch", { name: "Google services" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
  });

  it("defaults Hide extensions on and saves the flipped value", async () => {
    const client = makeFakeClient();
    renderWithClient(
      <ProfileEditor profileId={null} onSaved={vi.fn()} onCancel={vi.fn()} />,
      client,
    );

    const toggle = await screen.findByRole("switch", { name: "Hide extensions" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "false");

    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "Wallet-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Device & platform" }));
    fireEvent.click(await screen.findByRole("button", { name: "Dell XPS 15" }));
    const save = screen.getByRole("button", { name: "Save" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    expect(client.createProfile).toHaveBeenCalledWith(
      expect.objectContaining({ options: expect.objectContaining({ hideExtensions: false }) }),
    );
  });

  it("defaults form fill on, names the next launch and saves the flipped value (R11)", async () => {
    const client = makeFakeClient();
    renderWithClient(<ProfileEditor profileId="p-shop" onSaved={vi.fn()} onCancel={vi.fn()} />, client);

    const toggle = await screen.findByRole("switch", { name: "Save and fill passwords and forms" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/A change applies at the next launch\./)).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "false");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(client.updateProfile).toHaveBeenCalledWith(
        "p-shop",
        expect.objectContaining({ options: expect.objectContaining({ formFill: false }) }),
      ),
    );
  });

  it("shows form fill off for a profile that saved it off", async () => {
    const client = makeFakeClient();
    const base = await client.getProfile("p-shop");
    client.getProfile = vi.fn(async () => ({ ...base, options: { ...base.options, formFill: false } }));
    renderWithClient(<ProfileEditor profileId="p-shop" onSaved={vi.fn()} onCancel={vi.fn()} />, client);

    const toggle = await screen.findByRole("switch", { name: "Save and fill passwords and forms" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
  });

  it("keeps agents off by default and disables the connectors", async () => {
    renderWithClient(
      <ProfileEditor profileId={null} onSaved={vi.fn()} onCancel={vi.fn()} />,
      makeFakeClient(),
    );

    await screen.findByText("New profile");
    fireEvent.click(screen.getByRole("button", { name: "Automation" }));

    const allow = await screen.findByRole("switch", { name: "Allow agents" });
    expect(allow).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("switch", { name: "Playwright MCP" })).toBeDisabled();
  });
});

describe("ProfileEditor edit mode", () => {
  it("loads the profile, fixes the device and saves an update", async () => {
    const client = makeFakeClient();
    const onSaved = vi.fn();
    renderWithClient(
      <ProfileEditor profileId="p-shop" onSaved={onSaved} onCancel={vi.fn()} />,
      client,
    );

    expect(await screen.findByDisplayValue("Shopper-US-01")).toBeInTheDocument();
    expect(client.getProfile).toHaveBeenCalledWith("p-shop");

    fireEvent.click(screen.getByRole("button", { name: "Device & platform" }));
    expect(await screen.findByText(/bound device is fixed/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pick device" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Identity" }));
    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "Shopper-US-01b" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(client.updateProfile).toHaveBeenCalledWith(
      "p-shop",
      expect.objectContaining({ name: "Shopper-US-01b", status: "active" }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });
});

describe("ProfileEditor Playwright and Puppeteer access (automation-port R3, R12, R16)", () => {
  async function openAutomation(client: ReturnType<typeof makeFakeClient>) {
    renderWithClient(<ProfileEditor profileId="p-shop" onSaved={vi.fn()} onCancel={vi.fn()} />, client);
    expect(await screen.findByDisplayValue("Shopper-US-01")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Automation" }));
  }

  it("renders the section under Connectors and saves automation.cdp.enabled true", async () => {
    const client = makeFakeClient();
    await openAutomation(client);

    const headings = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(headings.indexOf("Extensions")).toBe(headings.indexOf("Connectors") + 1);
    expect(headings.indexOf("Captchas")).toBe(headings.indexOf("Extensions") + 1);
    expect(headings.indexOf("Playwright and Puppeteer")).toBe(headings.indexOf("Captchas") + 1);

    fireEvent.click(screen.getByRole("switch", { name: "Open a CDP endpoint at launch" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(client.updateProfile).toHaveBeenCalledWith(
      "p-shop",
      expect.objectContaining({
        options: expect.objectContaining({
          automation: expect.objectContaining({ cdp: { enabled: true, humanInput: true } }),
        }),
      }),
    );
  });

  it("shows the endpoint of a running launch from the profile detail", async () => {
    const cdp = sampleCdp(true);
    const client = makeFakeClient();
    const base = await client.getProfile("p-shop");
    const options = { ...base.options, automation: { ...base.options.automation, cdp: { enabled: true, humanInput: true } } };
    client.getProfile = vi.fn(async () => ({ ...base, options, cdp }));
    await openAutomation(client);

    expect(screen.getByText(cdp.wsEndpoint)).toBeInTheDocument();
    expect(screen.getByText("CDP in use")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
  });

  it("says the fake engine has no endpoint when health reports the fake engine", async () => {
    const client = makeFakeClient({ getHealth: vi.fn(async () => sampleHealth("fake")) });
    await openAutomation(client);
    fireEvent.click(screen.getByRole("switch", { name: "Open a CDP endpoint at launch" }));
    expect(screen.getByText("The fake engine has no CDP endpoint.")).toBeInTheDocument();
  });
});

describe("ProfileEditor extension automation (extension-automation D17, R4)", () => {
  async function openAutomation(client: ReturnType<typeof makeFakeClient>) {
    renderWithClient(<ProfileEditor profileId="p-shop" onSaved={vi.fn()} onCancel={vi.fn()} />, client);
    expect(await screen.findByDisplayValue("Shopper-US-01")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Automation" }));
  }

  it("saves automation.extensions true", async () => {
    const client = makeFakeClient();
    await openAutomation(client);
    fireEvent.click(screen.getByRole("switch", { name: "Let agents drive extensions" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(client.updateProfile).toHaveBeenCalled());
    expect(client.updateProfile).toHaveBeenCalledWith(
      "p-shop",
      expect.objectContaining({
        options: expect.objectContaining({ automation: expect.objectContaining({ extensions: true }) }),
      }),
    );
  });

  it("shows the engine hint when the profile detail reports a missing engine method", async () => {
    const client = makeFakeClient();
    const base = await client.getProfile("p-shop");
    client.getProfile = vi.fn(async () => ({ ...base, extensionAutomationEngine: "missing" as const }));
    await openAutomation(client);
    expect(screen.getByText(/This engine has no extension automation\. Update the engine\./)).toBeInTheDocument();
  });
});

describe("ProfileEditor identity color", () => {
  async function openEdit(client = makeFakeClient()) {
    const onSaved = vi.fn();
    const { container } = renderWithClient(
      <ProfileEditor profileId="p-shop" onSaved={onSaved} onCancel={vi.fn()} />,
      client,
    );
    await screen.findByDisplayValue("Shopper-US-01");
    const avatar = () => container.querySelector(".page-head .avatar");
    return { client, onSaved, avatar };
  }

  it("shows the avatar in the header and follows the name and a palette pick", async () => {
    const { client, onSaved, avatar } = await openEdit();
    expect(avatar()).toHaveTextContent("SU");
    expect(avatar()).toHaveStyle({ backgroundColor: "#4FD1A5" });

    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "alpha" } });
    fireEvent.click(screen.getByRole("button", { name: "Color #DC2626" }));
    expect(avatar()).toHaveTextContent("AL");
    expect(avatar()).toHaveStyle({ backgroundColor: "#DC2626" });
    expect(screen.getByRole("button", { name: "Color #DC2626" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(client.updateProfile).toHaveBeenCalledWith(
      "p-shop",
      expect.objectContaining({ color: "#DC2626" }),
    );
  });

  it("clears the color back to the automatic one and saves null", async () => {
    const { client, onSaved, avatar } = await openEdit();

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByText("Automatic")).toBeInTheDocument();
    expect(avatar()).toHaveStyle({ backgroundColor: profileColor("p-shop", null) });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(client.updateProfile).toHaveBeenCalledWith(
      "p-shop",
      expect.objectContaining({ color: null }),
    );
  });
});

describe("ProfileEditor proxy group", () => {
  async function openProxy(client = makeFakeClient(), profileId: string | null = "p-shop") {
    const onSaved = vi.fn();
    renderWithClient(
      <ProfileEditor profileId={profileId} onSaved={onSaved} onCancel={vi.fn()} />,
      client,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Proxy" }));
    return { client, onSaved };
  }

  function lastUpdate(client: ReturnType<typeof makeFakeClient>) {
    return vi.mocked(client.updateProfile).mock.calls.at(-1)![1];
  }

  it("saves an edited proxy without a password, so the stored one stays", async () => {
    const { client, onSaved } = await openProxy();

    expect(screen.getByText("Password saved")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Proxy port"), { target: { value: "1081" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const request = lastUpdate(client);
    expect(request.proxy).toEqual({
      type: "SOCKS5",
      host: "proxy.example.com",
      port: 1081,
      username: "user-01",
      provider: "iproyal",
    });
    expect(request.proxy).not.toHaveProperty("password");
    expect(request.timezoneOverride).toBeNull();
  });

  it("fills the fields from a paste and saves the new password", async () => {
    const { client, onSaved } = await openProxy();

    fireEvent.paste(screen.getByLabelText("Paste proxy"), {
      clipboardData: { getData: () => "198.51.100.4:8000:carol:p%40ss" },
    });
    expect(screen.getByLabelText("Proxy host")).toHaveValue("198.51.100.4");
    expect(screen.getByLabelText("Proxy port")).toHaveValue(8000);
    expect(screen.getByLabelText("Proxy username")).toHaveValue("carol");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(lastUpdate(client).proxy).toEqual(
      expect.objectContaining({ host: "198.51.100.4", port: 8000, username: "carol", password: "p%40ss" }),
    );
  });

  it("removes the proxy with the mode control", async () => {
    const { client, onSaved } = await openProxy();

    fireEvent.click(screen.getByRole("radio", { name: "No proxy" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(lastUpdate(client).proxy).toBeNull();
  });

  it("checks the saved proxy and shows the exit IP", async () => {
    const { client } = await openProxy();

    fireEvent.click(screen.getByRole("button", { name: "Check proxy" }));

    expect(client.checkProfileProxy).toHaveBeenCalledWith("p-shop");
    expect(await screen.findByText("203.0.113.7")).toBeInTheDocument();
  });

  it("asks for a host before a new proxy can be saved", async () => {
    await openProxy(makeFakeClient(), null);

    fireEvent.click(screen.getByRole("radio", { name: "Proxy" }));
    expect(screen.getByText(/Proxy host: Enter the proxy host/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Proxy host"), { target: { value: "bad_host" } });
    expect(screen.getByText("Use a hostname or an IPv4 address.")).toBeInTheDocument();
  });
});

// p-shop with the given engine state; the fake engines are 158, 156, 150 (no data) and 141.
function clientWithEngine(engine: Partial<ProfileEngine>) {
  const client = makeFakeClient();
  const read = client.getProfile;
  client.getProfile = vi.fn(async (id: string): Promise<ProfileDetail> => ({
    ...(await read(id)),
    engine: { ...latestEngine(), ...engine },
  }));
  return client;
}

async function openDeviceGroup(client: ReturnType<typeof makeFakeClient>) {
  renderWithClient(<ProfileEditor profileId="p-shop" onSaved={vi.fn()} onCancel={vi.fn()} />, client);
  await screen.findByDisplayValue("Shopper-US-01");
  fireEvent.click(screen.getByRole("button", { name: "Device & platform" }));
  return (await screen.findByLabelText("Chrome version")) as HTMLSelectElement;
}

function option(select: HTMLSelectElement, label: string): HTMLOptionElement {
  const found = Array.from(select.options).find((entry) => entry.textContent === label);
  if (!found) throw new Error(`no option ${label}: ${Array.from(select.options, (entry) => entry.textContent).join(", ")}`);
  return found;
}

describe("ProfileEditor Chrome version (engine-version-updates D12, D13)", () => {
  it("lists Latest and each usable major and disables a major older than the data", async () => {
    const select = await openDeviceGroup(clientWithEngine({ dataVersion: "156.0.8078.79" }));

    expect(select.value).toBe("latest");
    expect(Array.from(select.options, (entry) => entry.textContent)).toEqual([
      "Latest (Chrome 158)",
      "Chrome 158",
      "Chrome 156",
      "Chrome 141 (profile data is newer)",
    ]);
    expect(option(select, "Chrome 141 (profile data is newer)").disabled).toBe(true);
    expect(option(select, "Chrome 156").disabled).toBe(false);
    expect(screen.getByText("Latest moves to each new Chrome at the next launch.")).toBeInTheDocument();
  });

  it("saves a pin as a top-level engineMajor and shows the forward-only note", async () => {
    const client = clientWithEngine({ mode: "pinned", major: 156, dataVersion: "156.0.8078.79" });
    const select = await openDeviceGroup(client);

    expect(select.value).toBe("156");
    expect(screen.queryByText(/moves this profile's data/)).not.toBeInTheDocument();

    fireEvent.change(select, { target: { value: "158" } });
    expect(screen.getByText("Pinned. This profile stays on Chrome 158.")).toBeInTheDocument();
    expect(screen.getByText("The next launch moves this profile's data to Chrome 158.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(client.updateProfile).toHaveBeenCalledWith("p-shop", expect.objectContaining({ engineMajor: 158 })),
    );
  });

  it("leaves engineMajor out of a save that does not change the pick", async () => {
    const client = clientWithEngine({ mode: "pinned", major: 156 });
    await openDeviceGroup(client);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(client.updateProfile).toHaveBeenCalled());
    expect(vi.mocked(client.updateProfile).mock.calls[0]![1]).not.toHaveProperty("engineMajor");
  });

  it("shows the snapshot line and restores it", async () => {
    const client = clientWithEngine({
      dataVersion: "158.0.8127.36",
      snapshot: { version: "156.0.8078.79", takenAt: "2026-11-24T08:00:00Z" },
    });
    const select = await openDeviceGroup(client);

    expect(screen.getByText("Snapshot from Chrome 156")).toBeInTheDocument();
    expect(screen.getByText("Taken 2026-11-24 before the first Chrome 158 launch. Kept 30 days.")).toBeInTheDocument();
    expect(option(select, "Chrome 156 (profile data is newer)").disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Restore" }));

    await waitFor(() => expect(client.restoreEngineSnapshot).toHaveBeenCalledWith("p-shop"));
    expect(await screen.findByText(/The profile now pins Chrome 156\./)).toBeInTheDocument();
    expect(select.value).toBe("156");
    expect(screen.queryByText("Snapshot from Chrome 156")).not.toBeInTheDocument();
  });

  it("shows a refused restore in the danger banner", async () => {
    const client = clientWithEngine({ snapshot: { version: "141.0.7390.54", takenAt: "2026-11-24T08:00:00Z" } });
    client.restoreEngineSnapshot = vi.fn(async () => {
      throw new CoreApiError(409, "Stop the profile before a restore", "profile_running");
    });
    await openDeviceGroup(client);

    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Stop the profile before a restore");
  });

  it("has no Chrome version row for a new profile", async () => {
    renderWithClient(<ProfileEditor profileId={null} onSaved={vi.fn()} onCancel={vi.fn()} />, makeFakeClient());
    await screen.findByRole("heading", { name: "New profile" });
    fireEvent.click(screen.getByRole("button", { name: "Device & platform" }));
    expect(screen.queryByLabelText("Chrome version")).not.toBeInTheDocument();
  });
});

describe("ProfileEditor organisation fields (organisation 2.12)", () => {
  function renderCreate(client = makeFakeClient()) {
    const onSaved = vi.fn();
    renderWithClient(<ProfileEditor profileId={null} onSaved={onSaved} onCancel={vi.fn()} />, client);
    return { client, onSaved };
  }

  it("shows the status select of the user list in create mode with position 0 chosen", async () => {
    const { client, onSaved } = renderCreate();
    const status = (await screen.findByLabelText("Profile status")) as HTMLSelectElement;
    expect([...status.options].map((option) => option.text)).toEqual(["New", "Warming", "Active", "Flagged", "Retired"]);
    expect(status).toHaveValue("new");

    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "Acme-US-12" } });
    fireEvent.change(status, { target: { value: "warming" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(client.createProfile).toHaveBeenCalledWith(expect.objectContaining({ status: "warming", tagIds: [] }));
  });

  it("adds an existing tag, creates a new one on Enter and removes a chip", async () => {
    const { client, onSaved } = renderCreate();
    fireEvent.change(await screen.findByLabelText("Profile name"), { target: { value: "Acme-US-13" } });
    const input = screen.getByRole("combobox", { name: "Add tag" });

    fireEvent.change(input, { target: { value: "AGED" } });
    expect(screen.getByRole("option", { name: "aged-2y" })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("button", { name: "Remove tag aged-2y" })).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "warm" } });
    expect(screen.getByRole("option", { name: 'Create tag "warm"' })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(client.createTag).toHaveBeenCalledWith({ name: "warm" });
    expect(await screen.findByRole("button", { name: "Remove tag warm" })).toBeInTheDocument();
    expect(input).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: "Remove tag aged-2y" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(client.createProfile).toHaveBeenCalledWith(expect.objectContaining({ tagIds: ["t-new-1"] }));
  });

  it("picks an existing tag on Enter when the name matches, without creating it", async () => {
    const { client } = renderCreate();
    const input = await screen.findByRole("combobox", { name: "Add tag" });
    fireEvent.change(input, { target: { value: "ADS" } });
    expect(screen.queryByRole("option", { name: /Create tag/ })).not.toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(client.createTag).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Remove tag ads" })).toBeInTheDocument();
  });

  it("loads the tags of a profile and saves them as tagIds", async () => {
    const client = makeFakeClient();
    renderWithClient(<ProfileEditor profileId="p-pixel" onSaved={vi.fn()} onCancel={vi.fn()} />, client);
    expect(await screen.findByRole("button", { name: "Remove tag ads" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(client.updateProfile).toHaveBeenCalledWith("p-pixel", expect.objectContaining({ tagIds: ["t-ads"], status: "warming" }));
  });

  it("counts the note characters and refuses a note over 10,000", async () => {
    renderCreate();
    fireEvent.change(await screen.findByLabelText("Profile name"), { target: { value: "Acme-US-14" } });
    expect(screen.getByText("Do not keep passwords here.")).toBeInTheDocument();
    expect(screen.getByText("0 / 10,000")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Profile notes"), { target: { value: "Test profile notes." } });
    expect(screen.getByText("19 / 10,000")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Profile notes"), { target: { value: "x".repeat(10_001) } });
    expect(screen.getByText("10,001 / 10,000")).toHaveAttribute("data-over");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByText("Notes can hold 10,000 characters at most.")).toBeInTheDocument();
  });

  it("adds and removes start pages and saves the filled ones in order", async () => {
    const { client, onSaved } = renderCreate();
    fireEvent.change(await screen.findByLabelText("Profile name"), { target: { value: "Acme-US-15" } });
    expect(
      screen.getByText("These pages open in new tabs each time the profile starts. A page that is already open is not opened again."),
    ).toBeInTheDocument();

    const add = screen.getByRole("button", { name: "Add start page" });
    fireEvent.click(add);
    fireEvent.click(add);
    fireEvent.click(add);
    fireEvent.change(screen.getByLabelText("Start page 1"), { target: { value: "https://shop.example.com/orders" } });
    fireEvent.change(screen.getByLabelText("Start page 2"), { target: { value: "example.com" } });
    fireEvent.change(screen.getByLabelText("Start page 3"), { target: { value: "docs.example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove start page 2" }));
    expect(screen.getByLabelText("Start page 2")).toHaveValue("docs.example.org");
    fireEvent.click(add);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const request = vi.mocked(client.createProfile).mock.calls[0]![0];
    expect(request.options?.startPages).toEqual(["https://shop.example.com/orders", "docs.example.org"]);
  });

  it("stops at 10 start pages", async () => {
    renderCreate();
    const add = await screen.findByRole("button", { name: "Add start page" });
    for (let index = 0; index < 10; index += 1) fireEvent.click(add);
    expect(screen.getAllByLabelText(/^Start page \d+$/)).toHaveLength(10);
    expect(add).toBeDisabled();
  });
});
