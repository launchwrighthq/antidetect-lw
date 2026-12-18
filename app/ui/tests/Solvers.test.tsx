import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ProviderId } from "@antidetect/contracts";
import { CoreApiError } from "../src/api/client.ts";
import { App } from "../src/app/App.tsx";
import { Solvers } from "../src/screens/Solvers.tsx";
import { hostLines } from "../src/screens/solvers/HostListDialog.tsx";
import { fakeSolverCore, fakeSolverState, makeFakeClient, type FakeSolverState } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { findToast, toastTexts } from "./toastQueries.ts";

async function renderSolvers(state: FakeSolverState = fakeSolverState()) {
  const client = makeFakeClient(fakeSolverCore(state));
  renderWithClient(<Solvers />, client);
  await screen.findByRole("heading", { name: "Captcha solvers", level: 1 });
  return client;
}

function section(title: string): HTMLElement {
  return screen.getByRole("heading", { name: title, level: 2 }).closest("section")!;
}

// The name and mode chip of a row, such as "CapSolver Puzzle".
function entryText(item: HTMLElement): string {
  const title = item.querySelector(".solver-name .solver-title")!;
  return `${title.querySelector(".setting-label")!.textContent} ${title.querySelector(".chip")!.textContent}`;
}

function rowNames(): string[] {
  const list = screen.getByRole("list", { name: "Solver order" });
  return within(list).getAllByRole("listitem").map(entryText);
}

function solverRow(entry: string): HTMLElement {
  const list = screen.getByRole("list", { name: "Solver order" });
  return within(list)
    .getAllByRole("listitem")
    .find((item) => entryText(item) === entry)!;
}

const DEFAULT_ROWS = [
  "Built-in Puzzle",
  "Claude vision Puzzle",
  "OpenAI vision Puzzle",
  "CapSolver Puzzle",
  "2Captcha Puzzle",
  "Anti-Captcha Puzzle",
  "CapSolver Token",
  "Capzy Token",
  "2Captcha Token",
  "Anti-Captcha Token",
];

describe("Solvers place (captcha-solvers 2.10, R1)", () => {
  it("sits between Extensions and Sync and opens the tab", async () => {
    render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");
    const nav = screen.getByRole("navigation", { name: "Main" });
    fireEvent.click(within(nav).getByRole("button", { name: "Solvers" }));
    expect(await screen.findByRole("heading", { name: "Captcha solvers", level: 1 })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "Solvers" })).toHaveAttribute("aria-current", "page");
  });
});

describe("Solvers header", () => {
  it("shows the master switch on and today's line with no cap", async () => {
    await renderSolvers();
    expect(screen.getByRole("switch", { name: "Solve captchas automatically" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Today: 3 solved, 1 failed, 2 paid, about $0.01.")).toBeInTheDocument();
  });

  it("names the cap in the paid count", async () => {
    const state = fakeSolverState();
    state.settings.paidSolvesPerDay = 100;
    await renderSolvers(state);
    expect(screen.getByText("Today: 3 solved, 1 failed, 2 paid of 100, about $0.01.")).toBeInTheDocument();
  });

  it("turns solving off and saves enabled false", async () => {
    const client = await renderSolvers();
    fireEvent.click(screen.getByRole("switch", { name: "Solve captchas automatically" }));
    expect(client.updateSolverSettings).toHaveBeenCalledWith({ enabled: false });
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Solve captchas automatically" })).toHaveAttribute("aria-checked", "false"),
    );
    expect(await findToast("Saved the solver settings")).toHaveAttribute("data-tone", "ok");
  });

  it("N2: shows one settings toast for a run of switch clicks", async () => {
    await renderSolvers();
    fireEvent.click(screen.getByRole("switch", { name: "Solve captchas automatically" }));
    await findToast("Saved the solver settings");
    fireEvent.click(screen.getByRole("switch", { name: "Solve captchas automatically" }));
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Solve captchas automatically" })).toHaveAttribute("aria-checked", "true"),
    );
    expect(toastTexts()).toEqual(["Saved the solver settings"]);
  });

  it("shows a refused settings write as a danger toast", async () => {
    const client = makeFakeClient({
      ...fakeSolverCore(),
      updateSolverSettings: vi.fn(async () => {
        throw new CoreApiError(500, "The settings file is read-only.");
      }),
    });
    renderWithClient(<Solvers />, client);
    fireEvent.click(await screen.findByRole("switch", { name: "Solve captchas automatically" }));
    expect(await findToast("The settings file is read-only.")).toHaveAttribute("data-tone", "danger");
  });

  it("names a running profile that gets no watcher", async () => {
    await renderSolvers(fakeSolverState({ noEndpointProfileIds: ["p-pixel"] }));
    expect(screen.getByRole("status")).toHaveTextContent("No captcha watcher runs for Pixel-7-UK-03.");
  });
});

describe("Solvers solver order (puzzle mode spec 2.9, D10)", () => {
  it("lists the ten entries with mode chips, key state and balance", async () => {
    await renderSolvers();
    expect(rowNames()).toEqual(DEFAULT_ROWS);

    const builtin = solverRow("Built-in Puzzle");
    expect(within(builtin).getByText("Puzzle")).toHaveAttribute("data-tone", "ok");
    expect(within(builtin).getByText("No key needed")).toBeInTheDocument();
    expect(within(builtin).getByRole("button", { name: "Set key for Built-in" })).toBeDisabled();
    expect(within(builtin).getByRole("button", { name: "Test Built-in" })).toBeDisabled();
    expect(within(builtin).getByText("Turnstile")).toBeInTheDocument();
    expect(within(builtin).getByText("Cloudflare challenge")).toBeInTheDocument();
    expect(within(solverRow("Capzy Token")).getByText("Token")).toHaveAttribute("data-tone", "neutral");

    for (const entry of ["CapSolver Puzzle", "CapSolver Token"]) {
      const row = solverRow(entry);
      expect(within(row).getByText("Key set")).toHaveAttribute("data-tone", "ok");
      expect(row).toHaveTextContent("Balance $10.00");
      expect(within(row).getByRole("button", { name: "Set key for CapSolver" })).toBeEnabled();
    }
    const puzzleKinds = solverRow("CapSolver Puzzle").querySelector(".solver-kinds")!;
    expect(puzzleKinds).toHaveTextContent(/^reCAPTCHA v2$/);
    expect(within(solverRow("CapSolver Token")).getByText("Image text")).toBeInTheDocument();

    const capzy = solverRow("Capzy Token");
    expect(within(capzy).getByText("No key")).toHaveAttribute("data-tone", "warn");
    expect(within(capzy).getByText("Set a key to read the balance")).toBeInTheDocument();
    expect(builtin.querySelector(".solver-grip")).not.toBeNull();
  });

  it("moves CapSolver puzzle up and saves the chain with both CapSolver pairs", async () => {
    const client = await renderSolvers();
    expect(within(solverRow("Built-in Puzzle")).getByRole("button", { name: "Move Built-in up" })).toBeDisabled();
    expect(within(solverRow("Anti-Captcha Token")).getByRole("button", { name: "Move Anti-Captcha token down" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Move CapSolver puzzle up" }));
    const moved = [DEFAULT_ROWS[0], DEFAULT_ROWS[1], "CapSolver Puzzle", "OpenAI vision Puzzle", ...DEFAULT_ROWS.slice(4)];
    await waitFor(() => expect(rowNames()).toEqual(moved));
    expect(client.updateSolverSettings).toHaveBeenLastCalledWith({
      chain: [
        { id: "builtin", mode: "puzzle", enabled: true },
        { id: "claude-vision", mode: "puzzle", enabled: true },
        { id: "capsolver", mode: "puzzle", enabled: true },
        { id: "openai-vision", mode: "puzzle", enabled: true },
        { id: "2captcha", mode: "puzzle", enabled: true },
        { id: "anticaptcha", mode: "puzzle", enabled: true },
        { id: "capsolver", mode: "token", enabled: true },
        { id: "capzy", mode: "token", enabled: true },
        { id: "2captcha", mode: "token", enabled: true },
        { id: "anticaptcha", mode: "token", enabled: true },
      ],
    });

    fireEvent.click(screen.getByRole("button", { name: "Move Capzy down" }));
    await waitFor(() => expect(rowNames().slice(6)).toEqual(["CapSolver Token", "2Captcha Token", "Capzy Token", "Anti-Captcha Token"]));
  });

  it("drags a row to a new place", async () => {
    await renderSolvers();
    const dataTransfer = { effectAllowed: "", setData: vi.fn() };
    fireEvent.dragStart(solverRow("Anti-Captcha Token"), { dataTransfer });
    fireEvent.dragOver(solverRow("Built-in Puzzle"), { dataTransfer });
    fireEvent.drop(solverRow("Built-in Puzzle"), { dataTransfer });
    await waitFor(() => expect(rowNames()).toEqual(["Anti-Captcha Token", ...DEFAULT_ROWS.slice(0, 9)]));
    expect(dataTransfer.setData).toHaveBeenCalledWith("text/plain", "anticaptcha:token");
  });

  it("turns one CapSolver entry off and leaves the other on", async () => {
    const client = await renderSolvers();
    fireEvent.click(screen.getByRole("switch", { name: "Use CapSolver token" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Use CapSolver token" })).toHaveAttribute("aria-checked", "false"));
    expect(screen.getByRole("switch", { name: "Use CapSolver puzzle" })).toHaveAttribute("aria-checked", "true");
    const call = vi.mocked(client.updateSolverSettings).mock.calls.at(-1)![0];
    expect(call.chain!.filter((entry) => entry.id === "capsolver")).toEqual([
      { id: "capsolver", mode: "puzzle", enabled: true },
      { id: "capsolver", mode: "token", enabled: false },
    ]);
    expect(call.chain!.filter((entry) => !entry.enabled)).toHaveLength(1);
    expect(rowNames()).toEqual(DEFAULT_ROWS);
  });

  it("Test on one CapSolver row shows the balance on both rows, or the provider error code", async () => {
    const state = fakeSolverState({ balances: { capsolver: 7.5 } });
    const client = await renderSolvers(state);
    fireEvent.click(within(solverRow("CapSolver Token")).getByRole("button", { name: "Test CapSolver" }));
    expect(await within(solverRow("CapSolver Token")).findByText("$7.50")).toBeInTheDocument();
    expect(within(solverRow("CapSolver Puzzle")).getByText("$7.50")).toBeInTheDocument();
    expect(client.testSolver).toHaveBeenCalledTimes(1);
    expect(client.testSolver).toHaveBeenCalledWith("capsolver");

    fireEvent.click(screen.getByRole("button", { name: "Test Capzy" }));
    expect(await within(solverRow("Capzy Token")).findByText("ERROR_KEY_DENIED_ACCESS")).toBeInTheDocument();
  });

  it("saves the proxy switch", async () => {
    const client = await renderSolvers();
    const proxy = within(section("Solver order")).getByRole("switch", { name: "Solve through the profile's proxy" });
    expect(proxy).toHaveAttribute("aria-checked", "true");
    fireEvent.click(proxy);
    expect(client.updateSolverSettings).toHaveBeenCalledWith({ solveThroughProxy: false });
  });
});

describe("Solvers vision rows (vision-captcha-solver 2.7, D1, D7)", () => {
  it("shows each vision row like a provider row with the hCaptcha chip", async () => {
    await renderSolvers();
    for (const label of ["Claude vision", "OpenAI vision"]) {
      const row = solverRow(`${label} Puzzle`);
      expect(within(row).getByText("hCaptcha")).toBeInTheDocument();
      expect(within(row).getByText("reCAPTCHA v2")).toBeInTheDocument();
      expect(within(row).getByText("No key")).toHaveAttribute("data-tone", "warn");
      expect(within(row).getByText("Set a key to use it")).toBeInTheDocument();
      expect(within(row).getByRole("button", { name: `Set key for ${label}` })).toBeEnabled();
      expect(within(row).getByRole("button", { name: `Test ${label}` })).toBeEnabled();
      expect(within(row).getByRole("switch", { name: `Use ${label}` })).toHaveAttribute("aria-checked", "true");
    }
  });

  it("shows Key works after a Test that answers no balance", async () => {
    const client = await renderSolvers(fakeSolverState({ keys: new Set<ProviderId>(["capsolver", "claude-vision"]) }));
    const row = solverRow("Claude vision Puzzle");
    expect(within(row).getByText("Key set")).toHaveAttribute("data-tone", "ok");
    expect(within(row).getByText("Press Test to check the key")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Test Claude vision" }));
    expect(await within(solverRow("Claude vision Puzzle")).findByText("Key works")).toHaveAttribute("data-tone", "ok");
    expect(client.testSolver).toHaveBeenCalledWith("claude-vision");
    expect(solverRow("Claude vision Puzzle")).not.toHaveTextContent("Balance");
  });

  it("shows the vendor error code after a failed Test", async () => {
    await renderSolvers();
    fireEvent.click(screen.getByRole("button", { name: "Test OpenAI vision" }));
    const code = await within(solverRow("OpenAI vision Puzzle")).findByText("ERROR_KEY_DENIED_ACCESS");
    expect(code).toHaveAttribute("title", "The key is not valid.");
    expect(solverRow("OpenAI vision Puzzle")).not.toHaveTextContent("Key works");
  });

  it("saves a vision key through the Set key dialog", async () => {
    const client = await renderSolvers();
    fireEvent.click(screen.getByRole("button", { name: "Set key for OpenAI vision" }));
    const dialog = screen.getByRole("dialog", { name: "Set key for OpenAI vision" });
    fireEvent.change(within(dialog).getByLabelText(/^API key/), { target: { value: "sk-fake-key" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(client.setSolverKey).toHaveBeenCalledWith("openai-vision", "sk-fake-key");
    expect(await within(solverRow("OpenAI vision Puzzle")).findByText("Key set")).toBeInTheDocument();
  });
});

describe("Solvers Set key dialog (D8)", () => {
  it("opens with one empty password field and saves the key", async () => {
    const client = await renderSolvers();
    fireEvent.click(screen.getByRole("button", { name: "Set key for Capzy" }));

    const dialog = screen.getByRole("dialog", { name: "Set key for Capzy" });
    const field = within(dialog).getByLabelText(/^API key/);
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveValue("");
    expect(within(dialog).getByText("The key is stored on this computer and never shown again.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Remove key" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.change(field, { target: { value: "  CAP-KEY-123  " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(client.setSolverKey).toHaveBeenCalledWith("capzy", "CAP-KEY-123");
    expect(await within(solverRow("Capzy Token")).findByText("Key set")).toBeInTheDocument();
    expect(await findToast("Saved the key for Capzy")).toHaveAttribute("data-tone", "ok");
  });

  it("never shows the old key and removes a set key", async () => {
    const client = await renderSolvers();
    fireEvent.click(within(solverRow("CapSolver Puzzle")).getByRole("button", { name: "Set key for CapSolver" }));
    const dialog = screen.getByRole("dialog", { name: "Set key for CapSolver" });
    expect(within(dialog).getByLabelText(/^API key/)).toHaveValue("");

    fireEvent.click(within(dialog).getByRole("button", { name: "Remove key" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(client.deleteSolverKey).toHaveBeenCalledWith("capsolver");
    expect(await within(solverRow("CapSolver Puzzle")).findByText("No key")).toBeInTheDocument();
    expect(within(solverRow("CapSolver Token")).getByText("No key")).toBeInTheDocument();
    expect(await findToast("Removed the key for CapSolver")).toHaveAttribute("data-tone", "ok");
  });

  it("shows a refused save in the dialog", async () => {
    const client = makeFakeClient({
      ...fakeSolverCore(),
      setSolverKey: vi.fn(async () => {
        throw new CoreApiError(503, "The secret store is locked.");
      }),
    });
    renderWithClient(<Solvers />, client);
    fireEvent.click(await screen.findByRole("button", { name: "Set key for Capzy" }));
    const dialog = screen.getByRole("dialog", { name: "Set key for Capzy" });
    fireEvent.change(within(dialog).getByLabelText(/^API key/), { target: { value: "k" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("The secret store is locked.");
  });
});

describe("Solvers captcha types (D7)", () => {
  it("shows one switch per kind with the solvers that cover it", async () => {
    await renderSolvers();
    const types = section("Captcha types");
    expect(within(types).getAllByRole("switch")).toHaveLength(10);
    expect(within(types).getByText("Built-in, CapSolver, Capzy, 2Captcha, Anti-Captcha.")).toBeInTheDocument();
    expect(within(types).getByText("2Captcha, Anti-Captcha.")).toBeInTheDocument();
    // A service with a puzzle and a token entry is named once.
    expect(
      within(types).getByText("Built-in, Claude vision, OpenAI vision, CapSolver, 2Captcha, Anti-Captcha, Capzy. Checkbox, invisible, Enterprise."),
    ).toBeInTheDocument();
    expect(within(types).getByText("CapSolver, Capzy, 2Captcha, Anti-Captcha. On pages of a site recipe.")).toBeInTheDocument();
    expect(within(types).getAllByText("No solver yet")).toHaveLength(4);
    const hcaptcha = within(types).getByRole("switch", { name: "hCaptcha" }).closest(".setting-row")!;
    expect(hcaptcha).toHaveTextContent("Claude vision, OpenAI vision, 2Captcha, Anti-Captcha.");
    expect(hcaptcha).not.toHaveTextContent("No solver yet");
    const geetest = within(types).getByRole("switch", { name: "GeeTest" }).closest(".setting-row")!;
    expect(geetest).toHaveTextContent("Detected and logged.");
    expect(geetest).toHaveTextContent("No solver yet");
  });

  it("turns one kind off and sends only that kind", async () => {
    const client = await renderSolvers();
    fireEvent.click(within(section("Captcha types")).getByRole("switch", { name: "Turnstile" }));
    expect(client.updateSolverSettings).toHaveBeenCalledWith({ kinds: { turnstile: false } });
    await waitFor(() =>
      expect(within(section("Captcha types")).getByRole("switch", { name: "Turnstile" })).toHaveAttribute("aria-checked", "false"),
    );
  });
});

describe("Solvers attempts and timing (2.2)", () => {
  it("shows each value with its range", async () => {
    await renderSolvers();
    const timing = section("Attempts and timing");
    expect(within(timing).getByLabelText("Attempts per solver")).toHaveValue("2");
    expect(within(timing).getByLabelText("Attempts per captcha")).toHaveValue("4");
    expect(within(timing).getByLabelText("Answer timeout")).toHaveValue("120");
    expect(within(timing).getByLabelText("Delay before solving, from")).toHaveValue("1.5");
    expect(within(timing).getByLabelText("Delay before solving, to")).toHaveValue("4");
    expect(within(timing).getByLabelText("Wait between attempts")).toHaveValue("3");
    expect(within(timing).getByLabelText("Paid solves per day")).toHaveValue("");
    expect(within(timing).getByLabelText("Paid solves per day")).toHaveAttribute("placeholder", "No limit");
    expect(within(timing).getByLabelText("Retry a failed page after")).toHaveValue("10");
    expect(within(timing).getByText("1 to 5. Tries of one solver on one captcha.")).toBeInTheDocument();
    expect(within(timing).getByText("30 to 300 s. Wait for a provider answer.")).toBeInTheDocument();
    expect(within(timing).getByText("0 to 100000. Empty is no limit. 0 turns paid solving off.")).toBeInTheDocument();
    expect(within(timing).getByRole("switch", { name: "Submit image captchas" })).toHaveAttribute("aria-checked", "true");
  });

  it("refuses a value outside the range and sends nothing", async () => {
    const client = await renderSolvers();
    const field = within(section("Attempts and timing")).getByLabelText("Attempts per solver");
    fireEvent.change(field, { target: { value: "9" } });
    fireEvent.blur(field);
    expect(await screen.findByText("Enter a whole number from 1 to 5.")).toBeInTheDocument();
    await waitFor(() => expect(field).toHaveAttribute("aria-invalid", "true"));
    expect(client.updateSolverSettings).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: "3" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(client.updateSolverSettings).toHaveBeenCalledWith({ attemptsPerSolver: 3 });
    await waitFor(() => expect(screen.queryByText("Enter a whole number from 1 to 5.")).toBeNull());
  });

  it("refuses a first delay greater than the second", async () => {
    const client = await renderSolvers();
    const from = within(section("Attempts and timing")).getByLabelText("Delay before solving, from");
    fireEvent.change(from, { target: { value: "6" } });
    fireEvent.blur(from);
    expect(await screen.findByText("The first delay must not be greater than the second.")).toBeInTheDocument();
    expect(client.updateSolverSettings).not.toHaveBeenCalled();
  });

  it("sets a daily cap and clears it back to no limit (A4)", async () => {
    const client = await renderSolvers();
    const cap = within(section("Attempts and timing")).getByLabelText("Paid solves per day");
    fireEvent.change(cap, { target: { value: "100" } });
    fireEvent.blur(cap);
    expect(client.updateSolverSettings).toHaveBeenCalledWith({ paidSolvesPerDay: 100 });
    expect(await screen.findByText("Today: 3 solved, 1 failed, 2 paid of 100, about $0.01.")).toBeInTheDocument();

    fireEvent.change(cap, { target: { value: "" } });
    fireEvent.blur(cap);
    expect(client.updateSolverSettings).toHaveBeenLastCalledWith({ paidSolvesPerDay: null });
    expect(await screen.findByText("Today: 3 solved, 1 failed, 2 paid, about $0.01.")).toBeInTheDocument();
  });

  it("shows a refusal of the core on the field it names (R3)", async () => {
    const client = makeFakeClient({
      ...fakeSolverCore(),
      updateSolverSettings: vi.fn(async () => {
        throw new CoreApiError(400, "answerTimeoutSeconds must be a whole number from 30 to 300; got 31.5", "invalid_solver_setting", {
          field: "answerTimeoutSeconds",
        });
      }),
    });
    renderWithClient(<Solvers />, client);
    const field = await screen.findByLabelText("Answer timeout");
    fireEvent.change(field, { target: { value: "60" } });
    fireEvent.blur(field);
    expect(await screen.findByText(/answerTimeoutSeconds must be a whole number/)).toHaveClass("field-error");
    expect(field).toHaveAttribute("aria-invalid", "true");
  });
});

describe("Solvers sites", () => {
  it("edits the excluded hosts and keeps only the host of a pasted address", async () => {
    const client = await renderSolvers();
    const sites = section("Sites");
    expect(within(sites).getByText("0 sites")).toBeInTheDocument();
    fireEvent.click(within(sites).getByRole("button", { name: "Edit list" }));

    const dialog = screen.getByRole("dialog", { name: "Never solve on these sites" });
    fireEvent.change(within(dialog).getByLabelText(/^Sites, one host per line/), {
      target: { value: "https://www.PayPal.com/signin\n\naccounts.google.com" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save list" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(client.updateSolverSettings).toHaveBeenCalledWith({ excludedHosts: ["www.paypal.com", "accounts.google.com"] });
    const table = within(section("Sites")).getByRole("table", { name: "Never solve on these sites" });
    expect(within(table).getByText("www.paypal.com")).toBeInTheDocument();
    expect(within(section("Sites")).getByText("2 sites")).toBeInTheDocument();

    fireEvent.click(within(table).getByRole("button", { name: "Remove www.paypal.com" }));
    expect(client.updateSolverSettings).toHaveBeenLastCalledWith({ excludedHosts: ["accounts.google.com"] });
    await waitFor(() => expect(within(section("Sites")).getByText("1 site")).toBeInTheDocument());
  });

  it("shows a refused host in the dialog", async () => {
    await renderSolvers();
    fireEvent.click(within(section("Sites")).getByRole("button", { name: "Edit list" }));
    const dialog = screen.getByRole("dialog", { name: "Never solve on these sites" });
    fireEvent.change(within(dialog).getByLabelText(/^Sites, one host per line/), { target: { value: "bad host!" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save list" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("is not a host such as example.com");
  });

  it("reads hosts from lines", () => {
    expect(hostLines(" Example.com \nhttp://a.b.c:8080/x?y\n\nwww.x.org#top")).toEqual(["example.com", "a.b.c", "www.x.org"]);
  });
});

describe("Solvers recent solves", () => {
  it("lists the newest attempts with profile, site, kind, solver, outcome and duration", async () => {
    await renderSolvers();
    const table = within(section("Recent solves")).getByRole("table", { name: "Recent solves" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toHaveTextContent("Shopper-US-01");
    expect(rows[0]).toHaveTextContent("shop.example.com");
    expect(rows[0]).toHaveTextContent("Image text");
    expect(rows[0]).toHaveTextContent("CapSolver");
    expect(within(rows[0]!).getByText("solved")).toHaveAttribute("data-tone", "ok");
    expect(rows[0]).toHaveTextContent("12.0 s");
    expect(rows[1]).toHaveTextContent("Pixel-7-UK-03");
    expect(rows[1]).toHaveTextContent("None");
    expect(within(rows[1]!).getByText("no solver")).toBeInTheDocument();
    expect(within(rows[4]!).getByText("failed")).toHaveAttribute("title", "ERROR_TASK_TIMEOUT");
  });

  it("asks the core for the last 50 rows", async () => {
    const client = await renderSolvers();
    expect(client.listSolverEvents).toHaveBeenCalledWith({ limit: 50 });
  });

  it("shows an empty state with no rows", async () => {
    await renderSolvers(fakeSolverState({ events: [] }));
    expect(within(section("Recent solves")).getByText("No captcha seen yet.")).toBeInTheDocument();
  });
});

describe("Solvers help (R5)", () => {
  it("says what a provider receives", async () => {
    await renderSolvers();
    const text = screen.getByTestId("help-solvers").textContent ?? "";
    for (const part of ["page URL", "site key", "captcha images", "proxy login", "user agent", "never receives cookies"]) {
      expect(text).toContain(part);
    }
  });

  it("names the vision vendors and says only the challenge image goes to them (vision 2.7)", async () => {
    await renderSolvers();
    const text = screen.getByTestId("help-solvers").textContent ?? "";
    for (const part of ["Claude vision", "OpenAI vision", "Anthropic API key", "OpenAI API key", "Only the challenge image goes to Anthropic or OpenAI"]) {
      expect(text).toContain(part);
    }
  });
});
