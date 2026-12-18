import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CoreApiError } from "../src/api/client.ts";
import type { WarmupPlanRequest, WarmupVerdict } from "../src/api/types.ts";
import { WARMUP_THEMES } from "../src/api/types.ts";
import { WarmupDialog } from "../src/screens/WarmupDialog.tsx";
import { makeFakeClient } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

const noop = () => undefined;

const geoRefusal: WarmupVerdict = {
  profileId: "p-shop",
  ok: false,
  code: "geo_mismatch",
  message: "Exit country DE does not match locale country US. Change the proxy or the locale.",
  localeCountry: "US",
  exitCountry: "DE",
};

function renderDialog(client = makeFakeClient(), profileIds = ["p-pixel", "p-shop"], onStarted = vi.fn()) {
  renderWithClient(<WarmupDialog profileIds={profileIds} onClose={noop} onStarted={onStarted} />, client);
  return { client, onStarted };
}

function startButton() {
  return screen.getByRole("button", { name: "Start warm-up" });
}

function lastCheckBody(client: ReturnType<typeof makeFakeClient>): WarmupPlanRequest {
  const calls = vi.mocked(client.checkWarmup).mock.calls;
  return calls[calls.length - 1]![0];
}

describe("WarmupDialog (warm-up D15)", () => {
  it("lists the profiles in the given order with the locale and exit of the check", async () => {
    renderDialog(makeFakeClient(), ["p-shop", "p-pixel"]);

    expect(await screen.findByRole("dialog", { name: "Warm up 2 profiles" })).toBeInTheDocument();
    const rows = await screen.findAllByRole("group", { name: /Shopper-US-01|Pixel-7-UK-03/ });
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual(["Shopper-US-01", "Pixel-7-UK-03"]);
    await waitFor(() => expect(within(rows[1]!).getByText("Ready")).toBeInTheDocument());
    expect(within(rows[1]!).getByLabelText("Locale GB")).toBeInTheDocument();
    expect(within(rows[1]!).getByLabelText("Exit GB")).toBeInTheDocument();
    await waitFor(() => expect(startButton()).toBeEnabled());
  });

  it("keeps Start off and shows the refusal line while one profile fails a gate", async () => {
    const client = makeFakeClient({
      checkWarmup: vi.fn(async (body: WarmupPlanRequest) => ({
        profiles: body.profileIds.map((profileId): WarmupVerdict =>
          profileId === "p-shop" ? geoRefusal : { profileId, ok: true, localeCountry: "GB", exitCountry: "GB" },
        ),
      })),
    });
    renderDialog(client);

    const row = await screen.findByRole("group", { name: "Shopper-US-01" });
    await waitFor(() => expect(within(row).getByText("Refused")).toHaveAttribute("data-tone", "danger"));
    expect(within(row).getByText(geoRefusal.message!)).toHaveClass("field-error");
    expect(within(row).getByLabelText("Exit DE")).toBeInTheDocument();
    expect(startButton()).toBeDisabled();
  });

  it("names the gate when a refusal carries no message", async () => {
    const client = makeFakeClient({
      checkWarmup: vi.fn(async () => ({ profiles: [{ profileId: "p-pixel", ok: false, code: "no_proxy" as const, localeCountry: "GB", exitCountry: null }] })),
    });
    renderDialog(client, ["p-pixel"]);

    expect(await screen.findByText("The profile has no proxy. Add a proxy of the locale country.")).toBeInTheDocument();
    expect(startButton()).toBeDisabled();
  });

  it("sends the draft in the create body and reports the started plan", async () => {
    const { client, onStarted } = renderDialog(makeFakeClient(), ["p-pixel"]);
    await screen.findByRole("group", { name: "Pixel-7-UK-03" });

    fireEvent.change(screen.getByLabelText("User list"), { target: { value: "ul-uk-news" } });
    fireEvent.click(screen.getByRole("button", { name: "food" }));
    fireEvent.click(screen.getByRole("switch", { name: "Add global sites" }));
    fireEvent.change(screen.getByLabelText(/^Minutes a day/), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText(/^Days/), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "10:00" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "20:00" } });
    fireEvent.click(screen.getByRole("radio", { name: "Tomorrow" }));
    fireEvent.click(screen.getByRole("switch", { name: "Search on a search engine" }));
    fireEvent.click(screen.getByRole("switch", { name: "Watch a video" }));
    fireEvent.click(screen.getByRole("radio", { name: "Reject" }));
    fireEvent.click(screen.getByRole("radio", { name: "Visible" }));
    expect(screen.getByText("3 sessions of about 30 min per profile, between 10:00 and 20:00 in the profile's time zone.")).toBeInTheDocument();

    await waitFor(() => expect(startButton()).toBeEnabled());
    fireEvent.click(startButton());

    const expected: WarmupPlanRequest = {
      profileIds: ["p-pixel"],
      siteListIds: ["ul-uk-news"],
      global: false,
      themes: WARMUP_THEMES.filter((theme) => theme !== "food"),
      minutesPerDay: 30,
      days: 3,
      window: { start: "10:00", end: "20:00" },
      startNow: false,
      display: "visible",
      cookieBanners: "reject",
      search: false,
      video: true,
    };
    await waitFor(() => expect(client.createWarmupPlan).toHaveBeenCalledExactlyOnceWith(expected));
    expect(lastCheckBody(client)).toEqual(expected);
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith(expect.objectContaining({ id: "plan-new", profileIds: ["p-pixel"] })));
  });

  it("offers only the user lists of the profiles' country", async () => {
    renderDialog(makeFakeClient(), ["p-pixel"]);
    const select = await screen.findByLabelText("User list");

    const options = within(select).getAllByRole("option").map((option) => option.textContent);
    expect(options).toEqual(["None", "UK news (GB, 3 sites)"]);
  });

  it("says which profiles watch no video when their lists hold no video site", async () => {
    renderDialog(makeFakeClient(), ["p-pixel"]);
    await screen.findByRole("group", { name: "Pixel-7-UK-03" });
    const hint = "Pixel-7-UK-03: no site list holds a video site, so the robot watches no video.";

    fireEvent.click(screen.getByRole("switch", { name: "Watch a video" }));
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Add global sites" }));
    expect(screen.getByText(hint)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Add global sites" }));
    fireEvent.click(screen.getByRole("button", { name: "video" }));
    expect(screen.getByText(hint)).toBeInTheDocument();
  });

  it("re-runs the check when the draft changes", async () => {
    const { client } = renderDialog(makeFakeClient(), ["p-pixel"]);
    await waitFor(() => expect(client.checkWarmup).toHaveBeenCalledTimes(1));
    expect(lastCheckBody(client).display).toBe("hidden");

    fireEvent.click(await screen.findByRole("radio", { name: "Visible" }));
    await waitFor(() => expect(client.checkWarmup).toHaveBeenCalledTimes(2));
    expect(lastCheckBody(client).display).toBe("visible");
  });

  it("keeps Start off and names the field while the draft fails validation", async () => {
    const { client } = renderDialog(makeFakeClient(), ["p-pixel"]);
    await waitFor(() => expect(startButton()).toBeEnabled());

    fireEvent.change(screen.getByLabelText(/^Minutes a day/), { target: { value: "200" } });
    expect(screen.getByText("minutesPerDay must be a whole number from 5 to 120")).toBeInTheDocument();
    expect(startButton()).toBeDisabled();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(client.checkWarmup).toHaveBeenCalledTimes(1);
  });

  it("shows a 422 profiles_refused reply as refusal lines", async () => {
    const client = makeFakeClient({
      createWarmupPlan: vi.fn(async () => {
        throw new CoreApiError(422, "2 profiles are refused", "profiles_refused", {
          profiles: [{ profileId: "p-pixel", ok: true, localeCountry: "GB", exitCountry: "GB" }, geoRefusal],
        });
      }),
    });
    const { onStarted } = renderDialog(client);
    await waitFor(() => expect(startButton()).toBeEnabled());

    fireEvent.click(startButton());
    expect(await screen.findByText(geoRefusal.message!)).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Shopper-US-01" })).getByText("Refused")).toBeInTheDocument();
    expect(startButton()).toBeDisabled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("shows another create failure in a banner", async () => {
    const client = makeFakeClient({
      createWarmupPlan: vi.fn(async () => {
        throw new CoreApiError(500, "internal error");
      }),
    });
    renderDialog(client, ["p-pixel"]);
    await waitFor(() => expect(startButton()).toBeEnabled());

    fireEvent.click(startButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("The plan was not created: internal error");
  });
});

describe("How warm-up works (proxy screen spec 2.9, D9)", () => {
  async function openHelp() {
    renderDialog();
    await screen.findByRole("dialog", { name: "Warm up 2 profiles" });
    fireEvent.click(screen.getByRole("button", { name: "How warm-up works" }));
    return screen.getByRole("dialog", { name: "How warm-up works" });
  }

  it("opens the five paragraphs: what the robot does, hidden display, proxy of the locale country", async () => {
    const help = await openHelp();

    const entry = within(help).getByTestId("help-warmup");
    expect(entry.querySelectorAll("p")).toHaveLength(5);
    const text = entry.textContent ?? "";
    expect(text).toMatch(/browses ordinary sites/);
    expect(text).toMatch(/hidden display by default/);
    expect(text).toMatch(/proxy whose exit is in the country of its locale/);
  });

  it("names what the robot never does", async () => {
    const help = await openHelp();

    const text = within(help).getByTestId("help-warmup").textContent ?? "";
    for (const never of ["signs in", "posts", "buys", "solves or clicks a captcha", "clicks an ad", "downloads a file"]) {
      expect(text).toContain(never);
    }
    expect(text).toMatch(/never signs in/);
  });

  it("tells the reader that the solvers try a captcha first", async () => {
    const help = await openHelp();

    expect(within(help).getByTestId("help-warmup").textContent).toMatch(/solvers of the Solvers tab try the captcha first/);
  });

  it("closes on Escape and leaves the warm-up dialog open", async () => {
    await openHelp();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog", { name: "How warm-up works" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Warm up 2 profiles" })).toBeInTheDocument();
  });
});
