import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { profileColor } from "@antidetect/contracts";
import type { ProfileSummary, TileStatus } from "../src/api/types.ts";
import { ProfileTile, type ProfileTileProps } from "../src/screens/ProfileTile.tsx";
import { latestEngine, sampleCdp, sampleGroups, sampleProfiles } from "./fakeClient.ts";
import { boardProfiles, ownerStatus } from "./team/teamFixtures.ts";

const noop = () => undefined;

type TileHandlers = Partial<
  Pick<
    ProfileTileProps,
    "onShow" | "onHide" | "onRaise" | "onExport" | "onBackUp" | "onBackups" | "onLaunch" | "onWarmUp" | "onOpenWarmup" | "onImportCookies" | "onExportCookies"
  >
>;

function renderTile(part: Partial<ProfileSummary>, status: TileStatus = "idle", handlers: TileHandlers | ((id: string) => void) = {}) {
  const profile = { ...sampleProfiles()[1]!, ...part };
  const on: TileHandlers = typeof handlers === "function" ? { onShow: handlers } : handlers;
  render(
    <ProfileTile
      profile={profile}
      status={status}
      selected={false}
      selecting={false}
      onToggle={noop}
      onLaunch={on.onLaunch ?? noop}
      onStop={noop}
      onShow={on.onShow ?? noop}
      onHide={on.onHide ?? noop}
      onRaise={on.onRaise ?? noop}
      onEdit={noop}
      onClone={noop}
      onCheckProxy={noop}
      onSelfTest={noop}
      onTabProxies={noop}
      onImportCookies={on.onImportCookies ?? noop}
      onExportCookies={on.onExportCookies ?? noop}
      onExport={on.onExport ?? noop}
      onBackUp={on.onBackUp ?? noop}
      onBackups={on.onBackups ?? noop}
      onWarmUp={on.onWarmUp ?? noop}
      onOpenWarmup={on.onOpenWarmup ?? noop}
      onDelete={noop}
    />,
  );
}

function chipTexts(): string[] {
  return [...document.querySelectorAll(".tile-chips [data-fit-item]")].map((chip) => chip.textContent ?? "");
}

function renderProps(part: Partial<ProfileTileProps> & { profile: ProfileSummary }) {
  const props: ProfileTileProps = {
    status: "idle",
    selected: false,
    selecting: false,
    onToggle: noop,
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
    onExport: noop,
    onBackUp: noop,
    onBackups: noop,
    onWarmUp: noop,
    onOpenWarmup: noop,
    onDelete: noop,
    ...part,
  };
  render(<ProfileTile {...props} />);
  return screen.getByRole("article");
}

// jsdom has no layout: each box reports the width that the test gives its class.
function stubLayout(widths: { chipBox: number; chip: number; more: number; footBox: number; footButton: number }) {
  class StubObserver {
    observe() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", StubObserver);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("tile-chips")) return widths.chipBox;
    if (this.classList.contains("tile-foot-buttons")) return widths.footBox;
    return 0;
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute("data-fit-more")) return widths.more;
    if (this.classList.contains("tile-foot-item")) return widths.footButton;
    if (this.classList.contains("chip-lines-item")) return widths.chip;
    return 0;
  });
}

function unstubLayout() {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
}

describe("ProfileTile fixed layout (home-layout T1, T3, T4, T6)", () => {
  const long = "Shopper-US-01 with a name of sixty characters for the tile ok";

  it("keeps the full name on one line box with the full name in the title (T1)", () => {
    const tile = renderProps({ profile: { ...sampleProfiles()[0]!, name: long } });
    const name = tile.querySelector(".tile-name")!;
    expect(name).toHaveTextContent(long);
    expect(name).toHaveAttribute("title", long);
    expect(name.parentElement).toHaveClass("tile-title");
    expect(name.parentElement!.children).toHaveLength(2);
  });

  it("gives the device line its own box under the name (T3)", () => {
    const tile = renderProps({ profile: sampleProfiles()[0]! });
    expect(tile.querySelector(".tile-title > .tile-device")).toHaveTextContent("Windows 11, Chrome 141");
  });

  it("puts the locale badge in the slot after the title and before the notes icon (T4)", () => {
    const tile = renderProps({ profile: { ...sampleProfiles()[1]!, name: long, locale: "en-GB", notesPreview: "Note." } });
    const head = [...tile.querySelector(".tile-head")!.children].map((child) => child.className);
    expect(head).toEqual(["tile-mark", "tile-title", "tile-locale", "tile-note"]);
    expect(tile.querySelector(".tile-locale .locale-badge")).not.toBeNull();
  });

  it("keeps the locale slot when the profile has no locale (T4)", () => {
    const tile = renderProps({ profile: { ...sampleProfiles()[1]!, locale: null } });
    expect(tile.querySelector(".tile-locale")).toBeEmptyDOMElement();
  });

  it("puts the select box and the avatar in one slot, with no other slot before the title (T6)", () => {
    const tile = renderProps({ profile: sampleProfiles()[0]!, selecting: true });
    const mark = tile.querySelector(".tile-head > .tile-mark")!;
    expect(mark.querySelector("input.tile-check")).not.toBeNull();
    expect(mark.querySelector(".avatar")).not.toBeNull();
    expect(tile.querySelector(".tile-head > .tile-check")).toBeNull();
    expect(tile).toHaveClass("profile-tile-selecting");
  });
});

describe("ProfileTile chip order and +N (home-layout T5)", () => {
  afterEach(unstubLayout);

  const full: Partial<ProfileSummary> = {
    display: "hidden",
    proxyState: "ok",
    exitCountry: "US",
    proxyLatencyMs: 42,
    engine: { ...latestEngine(), mode: "pinned", major: 156, behindStable: true },
    trustScore: 98,
    cdp: sampleCdp(false),
    warmup: { planId: "plan-7", state: "running", done: 2, total: 5, nextAt: null },
    sync: "leader",
    busyOperation: "backup",
    busyProgress: null,
  };
  const order = [
    "running",
    "US 42 ms",
    "Warming",
    "behind stable",
    "trust 98",
    "CDP open",
    "Hidden",
    "Warm-up 2/5",
    "Leader",
    "Backing up",
    "ads",
    "aged-2y",
    "checkout",
    "wallet",
  ];
  const warming = { id: "warming", name: "Warming", color: "#CA8A04", position: 1, count: 1 };

  it("lists the chips in the order of T5", () => {
    renderProps({ profile: { ...sampleProfiles()[0]!, ...full }, status: "running", statusLabel: warming });
    expect(chipTexts()).toEqual(order);
  });

  it("puts the team group chip after the busy chip and before the tags", () => {
    const profile = { ...boardProfiles().find((entry) => entry.id === "p-3")!, tags: sampleProfiles()[0]!.tags.slice(0, 1) };
    renderProps({ profile, status: profile.tileStatus, team: ownerStatus() });
    expect(chipTexts().slice(0, 1)).toEqual(["stopping on linux-desktop"]);
    expect(chipTexts().slice(-2)).toEqual(["Ads", "ads"]);
  });

  it("shows two lines and one +N chip whose title lists the rest at 280 px", () => {
    // Chips of 110 px in a 243 px box: two per line, and +N takes the place of the fourth.
    stubLayout({ chipBox: 243, chip: 110, more: 30, footBox: 200, footButton: 90 });
    const tile = renderProps({ profile: { ...sampleProfiles()[0]!, ...full }, status: "running", statusLabel: warming });
    const shown = [...tile.querySelectorAll(".tile-chips [data-fit-item]:not([data-fit-out])")].map((chip) => chip.textContent);
    expect(shown).toEqual(order.slice(0, 3));
    const more = tile.querySelector(".tile-chips [data-fit-more]")!;
    expect(more).not.toHaveAttribute("data-fit-out");
    expect(more).toHaveTextContent("+11");
    expect(more.querySelector(".chip")).toHaveAttribute("title", order.slice(3).join(", "));
  });
});

describe("ProfileTile foot (home-layout T7)", () => {
  afterEach(unstubLayout);

  function renderTeamHidden(onShow = vi.fn()) {
    const profile = { ...boardProfiles().find((entry) => entry.id === "p-2")!, display: "hidden" as const };
    const tile = renderProps({ profile, status: "running", team: ownerStatus(), onShow });
    return { tile, onShow, profile };
  }

  it("shows the team button and Show in the foot while they fit", () => {
    const { tile } = renderTeamHidden();
    const foot = [...tile.querySelectorAll(".tile-foot-item:not([data-fit-out])")].map((item) => item.textContent);
    expect(foot).toEqual(["Take over", "Show"]);
    fireEvent.click(within(tile).getByRole("button", { name: /^Actions for/ }));
    expect(screen.getAllByRole("menuitem")[0]).toHaveTextContent("Edit");
  });

  it("moves Show into the menu when only the team button fits, and the item raises onShow", () => {
    stubLayout({ chipBox: 243, chip: 40, more: 30, footBox: 100, footButton: 90 });
    const { tile, onShow, profile } = renderTeamHidden();
    const items = [...tile.querySelectorAll(".tile-foot-item")];
    expect(items.map((item) => [item.textContent, item.hasAttribute("data-fit-out")])).toEqual([
      ["Take over", false],
      ["Show", true],
    ]);
    fireEvent.click(within(tile).getByRole("button", { name: `Actions for ${profile.name}` }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent).slice(0, 2)).toEqual(["Show", "Edit"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Show" }));
    expect(onShow).toHaveBeenCalledExactlyOnceWith(profile.id);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

describe("ProfileTile Move to group (home-layout G3)", () => {
  it("moves this one profile to the group picked in the tile menu", () => {
    const onMove = vi.fn();
    const profile = sampleProfiles()[0]!;
    renderProps({ profile, groups: sampleGroups(), currentGroupId: null, onMove });
    fireEvent.click(screen.getByRole("button", { name: `Actions for ${profile.name}` }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to group" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Move to group" })).getByRole("menuitem", { name: "Social" }));
    expect(onMove).toHaveBeenCalledExactlyOnceWith(profile.id, { groupId: "g-social" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

describe("ProfileTile device glyph", () => {
  it("shows a monitor beside the OS line of a desktop profile, and keeps the avatar", () => {
    renderTile({ device: { os: "Windows 11", osShort: "Win11", chromeVersion: "141", formFactor: "desktop" } });
    const glyph = screen.getByRole("img", { name: "Desktop" });
    expect(glyph.closest(".tile-device")).toHaveTextContent("Windows 11");
    expect(document.querySelector(".tile-head .avatar")).not.toBeNull();
  });

  it("shows a phone beside the OS line of a mobile profile", () => {
    renderTile({ device: { os: "Android 15", osShort: "Android", chromeVersion: "141", formFactor: "mobile" } });
    expect(screen.getByRole("img", { name: "Phone" }).closest(".tile-device")).toHaveTextContent("Android 15");
    expect(screen.queryByRole("img", { name: "Desktop" })).toBeNull();
  });
});

describe("ProfileTile proxy chip", () => {
  it("shows the country code and latency of a checked proxy", () => {
    renderTile({ proxyState: "ok", exitCountry: "US", proxyLatencyMs: 182 });
    expect(screen.getByText("US 182 ms")).toHaveAttribute("data-tone", "ok");
  });

  it("keeps the warn tone for a check with a warning", () => {
    renderTile({ proxyState: "warn", exitCountry: "DE", proxyLatencyMs: 95 });
    expect(screen.getByText("DE 95 ms")).toHaveAttribute("data-tone", "warn");
  });

  it("says a proxy is not checked yet", () => {
    renderTile({ proxyState: "unchecked", exitCountry: null, proxyLatencyMs: null });
    expect(screen.getByText("proxy, not checked")).toHaveAttribute("data-tone", "neutral");
  });

  it("shows a failed check in the danger tone", () => {
    renderTile({ proxyState: "fail", exitCountry: "BR", proxyLatencyMs: null });
    expect(screen.getByText("BR proxy failed")).toHaveAttribute("data-tone", "danger");
  });

  it("says no proxy when the profile has none", () => {
    renderTile({ proxyState: "none", exitCountry: null, proxyLatencyMs: null });
    expect(screen.getByText("no proxy")).toBeInTheDocument();
  });
});

describe("ProfileTile hidden display (hidden-display R12)", () => {
  it("raises onRaise from the running chip, and gives a hidden or idle profile a plain chip", () => {
    const onRaise = vi.fn();
    renderTile({ id: "p-front", display: "visible" }, "running", { onRaise });
    fireEvent.click(screen.getByRole("button", { name: /^running, bring the window of/ }));
    expect(onRaise).toHaveBeenCalledExactlyOnceWith("p-front");
    cleanup();

    renderTile({ display: "hidden" }, "running", { onRaise });
    expect(screen.getByText("running").tagName).toBe("SPAN");
    cleanup();
    renderTile({}, "idle", { onRaise });
    expect(screen.getByText("idle").tagName).toBe("SPAN");
  });

  it("shows the Hidden chip and a Show button that raises onShow", () => {
    const onShow = vi.fn();
    renderTile({ id: "p-hidden", display: "hidden" }, "running", onShow);

    expect(screen.getByText("running").closest(".chip")).toHaveAttribute("data-tone", "ok");
    expect(screen.getByText("Hidden")).toHaveAttribute("data-tone", "neutral");
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(onShow).toHaveBeenCalledExactlyOnceWith("p-hidden");
  });

  it("gives a visible running tile neither the chip nor Show", () => {
    renderTile({ display: "visible" }, "running");

    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(screen.queryByText("Hidden")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show" })).not.toBeInTheDocument();
  });

  it("drops the chip and Show while a hidden profile restarts", () => {
    renderTile({ display: "hidden" }, "launching");

    expect(screen.queryByText("Hidden")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show" })).not.toBeInTheDocument();
  });
});

describe("ProfileTile export and backups (profile-backup-transfer R2)", () => {
  it("lists Export, Back up now and Backups between Warm up and Move to trash", () => {
    renderTile({ name: "Pixel-7-UK-03" });
    fireEvent.click(screen.getByRole("button", { name: "Actions for Pixel-7-UK-03" }));

    const items = screen.getAllByRole("menuitem").map((item) => item.textContent);
    expect(items).toEqual(["Edit", "Clone", "Move to group", "Check proxy", "Self-test", "Warm up", "Export", "Back up now", "Backups", "Import cookies", "Export cookies", "Move to trash"]);
  });

  it("raises each new item with the profile id and closes the menu", () => {
    const onExport = vi.fn();
    const onBackUp = vi.fn();
    const onBackups = vi.fn();
    renderTile({ id: "p-x", name: "X" }, "idle", { onExport, onBackUp, onBackups });

    for (const [label, handler] of [
      ["Export", onExport],
      ["Back up now", onBackUp],
      ["Backups", onBackups],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name: "Actions for X" }));
      fireEvent.click(screen.getByRole("menuitem", { name: label }));
      expect(handler).toHaveBeenCalledExactlyOnceWith("p-x");
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    }
  });

  it.each([
    ["backup", "Backing up"],
    ["export", "Exporting"],
    ["restore", "Restoring"],
  ] as const)("shows the neutral %s chip and disables Launch while a job holds the profile", (operation, label) => {
    const onLaunch = vi.fn();
    renderTile({ busyOperation: operation }, "idle", { onLaunch });

    expect(screen.getByText(label)).toHaveAttribute("data-tone", "neutral");
    const launch = screen.getByRole("button", { name: "Launch" });
    expect(launch).toBeDisabled();
    fireEvent.click(launch);
    expect(onLaunch).not.toHaveBeenCalled();
  });

  it("adds the percent done to the busy chip once the job knows its size", () => {
    renderTile({ busyOperation: "backup", busyProgress: 42 });
    expect(screen.getByText("Backing up 42 %")).toHaveAttribute("data-tone", "neutral");
  });

  it("shows no busy chip and an enabled Launch without a job", () => {
    renderTile({ busyOperation: null });

    expect(screen.queryByText(/Backing up|Exporting|Restoring/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Launch" })).toBeEnabled();
  });
});

describe("ProfileTile identity", () => {
  it("shows the initials and a strip in the chosen color", () => {
    renderTile({ name: "Pixel-7-UK-03", color: "#DC2626" });
    const tile = screen.getByRole("article", { name: "Pixel-7-UK-03" });
    expect(tile.querySelector(".avatar")).toHaveTextContent("P7");
    expect(tile).toHaveStyle({ borderLeftColor: "#DC2626" });
  });

  it("uses the automatic palette color when none is chosen", () => {
    renderTile({ id: "p-auto", color: null });
    const tile = screen.getByRole("article");
    expect(tile).toHaveStyle({ borderLeftColor: profileColor("p-auto", null) });
    expect(tile.querySelector(".avatar")).toHaveStyle({ backgroundColor: profileColor("p-auto", null) });
  });
});

describe("ProfileTile locale badge", () => {
  function badge() {
    return screen.getByRole("img", { name: /^English \(United Kingdom\)\./ });
  }

  it("shows the flag and a padlock when the exit country matches the locale", () => {
    renderTile({ locale: "en-GB", proxyState: "ok", exitCountry: "GB" });
    expect(badge()).toHaveAttribute("data-state", "match");
    expect(badge()).toHaveAccessibleName("English (United Kingdom). Proxy matches locale");
    expect(badge().querySelector("svg.flag")).not.toBeNull();
  });

  it("warns when the exit country differs from the locale", () => {
    renderTile({ locale: "en-GB", proxyState: "warn", exitCountry: "us" });
    expect(badge()).toHaveAttribute("data-state", "mismatch");
    expect(badge()).toHaveAttribute("title", "English (United Kingdom). Proxy in US, locale GB");
  });

  it("shows no mark without a proxy", () => {
    renderTile({ locale: "en-GB", proxyState: "none", exitCountry: null });
    expect(badge()).toHaveAttribute("data-state", "no-proxy");
    expect(badge()).toHaveAttribute("title", expect.stringContaining("No proxy"));
  });

  it("shows no mark before a passed check", () => {
    renderTile({ locale: "en-GB", proxyState: "fail", exitCountry: "BR" });
    expect(badge()).toHaveAttribute("data-state", "unchecked");
  });

  it("shows no badge for a locale outside the catalog", () => {
    renderTile({ locale: "en-NZ" });
    // The one image is the device glyph of the phone profile.
    expect(screen.getAllByRole("img").map((img) => img.getAttribute("aria-label"))).toEqual(["Phone"]);
  });

  it("shows no badge when the profile has no locale", () => {
    renderTile({ locale: null, proxyState: "ok", exitCountry: "GB" });
    // The one image is the device glyph of the phone profile.
    expect(screen.getAllByRole("img").map((img) => img.getAttribute("aria-label"))).toEqual(["Phone"]);
  });
});

describe("ProfileTile engine (engine-version-updates R1)", () => {
  it("prints the Chrome major of the next launch for a Latest profile", () => {
    renderTile({ device: { ...sampleProfiles()[1]!.device, os: "Windows", chromeVersion: "158" } });
    expect(screen.getByText("Windows, Chrome 158")).toBeInTheDocument();
    expect(screen.queryByText(/pinned/)).not.toBeInTheDocument();
    expect(screen.queryByText("behind stable")).not.toBeInTheDocument();
  });

  it("says pinned and shows the behind stable chip", () => {
    renderTile({
      device: { ...sampleProfiles()[1]!.device, os: "Windows", chromeVersion: "156" },
      engine: { ...latestEngine(), mode: "pinned", major: 156, behindStable: true },
    });
    expect(screen.getByText("Windows, Chrome 156, pinned")).toBeInTheDocument();
    expect(screen.getByText("behind stable")).toHaveAttribute("data-tone", "warn");
  });
});

describe("ProfileTile cookie menu items (cookie-import-export R21)", () => {
  it("lists Import cookies and Export cookies above Move to trash", () => {
    renderTile({ name: "Shopper-US-01" }, "running");
    fireEvent.click(screen.getByRole("button", { name: "Actions for Shopper-US-01" }));

    const labels = screen.getAllByRole("menuitem").map((item) => item.textContent);
    expect(labels.slice(-3)).toEqual(["Import cookies", "Export cookies", "Move to trash"]);
  });

  it("raises the import and export events with the profile id and closes the menu", () => {
    const onImportCookies = vi.fn();
    const onExportCookies = vi.fn();
    renderTile({ id: "p-idle", name: "Idle" }, "idle", { onImportCookies, onExportCookies });

    fireEvent.click(screen.getByRole("button", { name: "Actions for Idle" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Import cookies" }));
    expect(onImportCookies).toHaveBeenCalledExactlyOnceWith("p-idle");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Actions for Idle" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Export cookies" }));
    expect(onExportCookies).toHaveBeenCalledExactlyOnceWith("p-idle");
  });
});

describe("ProfileTile CDP chip (automation-port R13)", () => {
  it("shows no CDP chip while no endpoint is open", () => {
    renderTile({ cdp: null, display: "visible" }, "running");
    expect(screen.queryByText("CDP open")).toBeNull();
    expect(screen.queryByText("CDP in use")).toBeNull();
  });

  it("shows CDP open right after the trust chip while the endpoint is open", () => {
    renderTile({ cdp: sampleCdp(false), display: "visible", trustScore: null }, "running");
    expect(screen.getByText("CDP open")).toHaveAttribute("data-tone", "warn");
    const chips = chipTexts();
    expect(chips.indexOf("CDP open")).toBe(chips.indexOf("trust n/a") + 1);
    expect(screen.queryByText("CDP in use")).toBeNull();
  });

  it("shows CDP in use while a script holds the endpoint", () => {
    renderTile({ cdp: sampleCdp(true), display: "visible" }, "running");
    expect(screen.getByText("CDP in use")).toHaveAttribute("data-tone", "warn");
    expect(screen.queryByText("CDP open")).toBeNull();
  });
});

describe("ProfileTile warm-up (warm-up D15)", () => {
  it("lists Warm up right after Self-test and raises onWarmUp", () => {
    const onWarmUp = vi.fn();
    renderTile({ id: "p-warm", warmup: null }, "idle", { onWarmUp });

    fireEvent.click(screen.getByRole("button", { name: "Actions for Pixel-7-UK-03" }));
    const labels = screen.getAllByRole("menuitem").map((item) => item.textContent);
    expect(labels).toEqual(["Edit", "Clone", "Move to group", "Check proxy", "Self-test", "Warm up", "Export", "Back up now", "Backups", "Import cookies", "Export cookies", "Move to trash"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Warm up" }));
    expect(onWarmUp).toHaveBeenCalledExactlyOnceWith("p-warm");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("shows the done and total sessions in a neutral chip that opens the panel", () => {
    const onOpenWarmup = vi.fn();
    renderTile({ id: "p-warm", warmup: { planId: "plan-7", state: "scheduled", done: 2, total: 5, nextAt: null } }, "idle", { onOpenWarmup });

    const chip = screen.getByRole("button", { name: "Warm-up 2/5" });
    expect(chip).toHaveAttribute("data-tone", "neutral");
    fireEvent.click(chip);
    expect(onOpenWarmup).toHaveBeenCalledExactlyOnceWith("plan-7", "p-warm");
  });

  it("keeps the chip during a hidden session beside running and Hidden", () => {
    renderTile({ display: "hidden", warmup: { planId: "plan-7", state: "running", done: 2, total: 5, nextAt: null } }, "running");

    expect(screen.getByText("Hidden")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Warm-up 2/5" })).toHaveAttribute("data-tone", "neutral");
  });

  it("tones the chip warn while the profile is paused", () => {
    renderTile({ warmup: { planId: "plan-7", state: "paused", done: 1, total: 5, nextAt: null } });
    expect(screen.getByRole("button", { name: "Warm-up paused 1/5" })).toHaveAttribute("data-tone", "warn");
  });

  it("shows no chip outside a plan or after the plan is done", () => {
    renderTile({ warmup: { planId: "plan-7", state: "done", done: 5, total: 5, nextAt: null } });
    expect(screen.queryByRole("button", { name: /Warm-up/ })).not.toBeInTheDocument();
  });
});

describe("ProfileTile sync chips (window-synchronizer R1)", () => {
  it("shows a neutral Leader chip on the sync leader", () => {
    renderTile({ display: "visible", sync: "leader" }, "running");
    expect(screen.getByText("Leader")).toHaveAttribute("data-tone", "neutral");
    expect(screen.queryByText("Follower")).not.toBeInTheDocument();
  });

  it("shows a neutral Follower chip right after Hidden", () => {
    renderTile({ display: "hidden", sync: "follower", tags: [], warmup: null }, "running");
    expect(chipTexts().slice(-2)).toEqual(["Hidden", "Follower"]);
    expect(screen.getByText("Follower")).toHaveAttribute("data-tone", "neutral");
  });

  it("shows no sync chip outside a sync", () => {
    renderTile({ display: "visible" }, "running");
    expect(screen.queryByText("Leader")).not.toBeInTheDocument();
    expect(screen.queryByText("Follower")).not.toBeInTheDocument();
  });
});

describe("ProfileTile selection (bulk-actions D13)", () => {
  function renderSelectable(selected: boolean, selecting: boolean, onToggle: (id: string, shift: boolean) => void) {
    render(
      <ProfileTile
        profile={sampleProfiles()[0]!}
        status="running"
        selected={selected}
        selecting={selecting}
        onToggle={onToggle}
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
        onExport={noop}
        onBackUp={noop}
        onBackups={noop}
        onImportCookies={noop}
        onExportCookies={noop}
        onDelete={noop}
        onWarmUp={noop}
        onOpenWarmup={noop}
      />,
    );
    return screen.getByRole("article");
  }

  it("raises onToggle from the checkbox, with the shift key", () => {
    const onToggle = vi.fn();
    renderSelectable(false, false, onToggle);
    const box = screen.getByRole("checkbox", { name: "Select Shopper-US-01" });
    expect(box).not.toBeChecked();

    fireEvent.click(box);
    expect(onToggle).toHaveBeenLastCalledWith("p-shop", false);
    fireEvent.click(box, { shiftKey: true });
    expect(onToggle).toHaveBeenLastCalledWith("p-shop", true);
  });

  it("marks a selected tile and keeps the running ring", () => {
    const tile = renderSelectable(true, true, noop);
    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(tile).toHaveClass("profile-tile-selected", "profile-tile-selecting", "profile-tile-running");
  });

  it("leaves an unselected tile unmarked", () => {
    const tile = renderSelectable(false, false, noop);
    expect(tile).not.toHaveClass("profile-tile-selected");
    expect(tile).not.toHaveClass("profile-tile-selecting");
  });
});

describe("ProfileTile organisation (organisation D5, D11)", () => {
  function renderOrganised(part: Partial<ProfileSummary>, onDelete: (id: string) => void = noop) {
    const profile = { ...sampleProfiles()[1]!, ...part };
    render(
      <ProfileTile
        profile={profile}
        status="idle"
        statusLabel={{ id: "warming", name: "Warming", color: "#CA8A04", position: 1, count: 1 }}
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
        onExport={noop}
        onBackUp={noop}
        onBackups={noop}
        onWarmUp={noop}
        onOpenWarmup={noop}
        onImportCookies={noop}
        onExportCookies={noop}
        onDelete={onDelete}
      />,
    );
  }

  it("shows the user status with its color after the live status and proxy chips (T5)", () => {
    renderOrganised({ proxyState: "none" });
    const status = screen.getByText("Warming");
    expect(status).toHaveAttribute("data-dot");
    expect(status.style.getPropertyValue("--chip-dot")).toBe("#CA8A04");
    expect(chipTexts().slice(0, 3)).toEqual(["idle", "no proxy", "Warming"]);
  });

  it("puts every tag chip last in the chip area, with no +N while all fit", () => {
    renderOrganised({ tags: sampleProfiles()[0]!.tags });
    expect(chipTexts().slice(-4)).toEqual(["ads", "aged-2y", "checkout", "wallet"]);
    expect(screen.getByRole("article").querySelector("[data-fit-more]")).toHaveAttribute("data-fit-out");
  });

  it("shows no tag chip for a profile with no tags", () => {
    renderOrganised({ tags: [], warmup: null });
    expect(chipTexts().at(-1)).toBe("trust 95");
  });

  it("shows the notes icon with the first line as its title, only when the profile has notes", () => {
    renderOrganised({ notesPreview: "Checkout test profile." });
    expect(screen.getByRole("img", { name: "Notes" })).toHaveAttribute("title", "Checkout test profile.");
  });

  it("shows no notes icon without notes", () => {
    renderOrganised({ notesPreview: null, locale: null });
    expect(screen.queryByRole("img", { name: "Notes" })).not.toBeInTheDocument();
  });

  it("moves to the trash from the menu with no confirm", () => {
    const onDelete = vi.fn();
    renderOrganised({ id: "p-x", name: "X" }, onDelete);
    fireEvent.click(screen.getByRole("button", { name: "Actions for X" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    expect(onDelete).toHaveBeenCalledExactlyOnceWith("p-x");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("opens the menu up when the tile sits at the bottom of the window", () => {
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect");
    rect.mockReturnValue({ top: 700, bottom: 730 } as DOMRect);
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(400);
    renderOrganised({ id: "p-x", name: "X" });
    fireEvent.click(screen.getByRole("button", { name: "Actions for X" }));
    expect(screen.getByRole("menu")).toHaveClass("menu-up");
    expect(screen.getByRole("menu")).toHaveStyle({ maxHeight: "688px" });
    vi.restoreAllMocks();
  });

  it("opens the menu down when it fits below the tile", () => {
    renderOrganised({ id: "p-x", name: "X" });
    fireEvent.click(screen.getByRole("button", { name: "Actions for X" }));
    expect(screen.getByRole("menu")).not.toHaveClass("menu-up");
  });
});
