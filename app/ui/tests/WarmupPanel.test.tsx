import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { WARMUP_POLL_MS, WarmupPanel } from "../src/screens/WarmupPanel.tsx";
import { makeFakeClient, sampleWarmupEvents, sampleWarmupPlanDetail } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

function renderPanel(client = makeFakeClient(), profileId?: string) {
  const onClose = vi.fn();
  renderWithClient(<WarmupPanel planId="plan-1" profileId={profileId} onClose={onClose} />, client);
  return { client, onClose };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("WarmupPanel (D15)", () => {
  it("shows the progress and counters of each profile", async () => {
    renderPanel();

    const pixel = await screen.findByTestId("warmup-row-p-pixel");
    expect(within(pixel).getByRole("button", { name: "Pixel-7-UK-03" })).toBeInTheDocument();
    const bar = within(pixel).getByRole("progressbar", { name: "Pixel-7-UK-03 sessions" });
    expect(bar).toHaveAttribute("aria-valuenow", "2");
    expect(bar).toHaveAttribute("aria-valuemax", "5");
    expect(within(pixel).getByText("2/5")).toBeInTheDocument();
    expect(within(pixel).getByText("41 min, 17 sites, 212 cookies")).toBeInTheDocument();
    expect(within(pixel).getByText("scheduled")).toBeInTheDocument();

    const flagged = screen.getByTestId("warmup-row-p-flagged");
    expect(within(flagged).getByText("1/5")).toBeInTheDocument();
    expect(within(flagged).getByText("captcha")).toBeInTheDocument();
    expect(within(flagged).getByText("Paused")).toBeInTheDocument();
  });

  it("shows a paused profile in warn tone, and Resume calls the plan with the profile id", async () => {
    const { client } = renderPanel();

    const flagged = await screen.findByTestId("warmup-row-p-flagged");
    expect(flagged).toHaveAttribute("data-tone", "warn");
    expect(within(flagged).getByText("paused").closest(".chip")).toHaveAttribute("data-tone", "warn");
    expect(screen.queryByRole("button", { name: "Resume Pixel-7-UK-03" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Resume Reseller-DE-09" }));

    await waitFor(() => expect(client.resumeWarmupPlan).toHaveBeenCalledWith("plan-1", "p-flagged"));
    await waitFor(() => expect(client.getWarmupPlan).toHaveBeenCalledTimes(2));
  });

  it("pauses and stops one profile, and stops the whole plan", async () => {
    const { client } = renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Pause Pixel-7-UK-03" }));
    await waitFor(() => expect(client.pauseWarmupPlan).toHaveBeenCalledWith("plan-1", "p-pixel"));

    await waitFor(() => expect(screen.getByRole("button", { name: "Stop Pixel-7-UK-03" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Stop Pixel-7-UK-03" }));
    await waitFor(() => expect(client.stopWarmupPlan).toHaveBeenCalledWith("plan-1", "p-pixel"));

    await waitFor(() => expect(screen.getByRole("button", { name: "Stop plan" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Stop plan" }));
    await waitFor(() => expect(client.stopWarmupPlan).toHaveBeenLastCalledWith("plan-1"));
  });

  it("lists the log of the selected profile in time order with time, kind, host, path and detail", async () => {
    const { client } = renderPanel(makeFakeClient(), "p-flagged");

    const log = await screen.findByRole("region", { name: "Log of Reseller-DE-09" });
    await waitFor(() => expect(within(log).getAllByRole("row")).toHaveLength(7));
    expect(client.listWarmupEvents).toHaveBeenCalledWith("plan-1", { profileId: "p-flagged" });

    const kinds = within(log)
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.getAttribute("data-kind"));
    expect(kinds).toEqual(["session_start", "navigate", "cookie_banner", "search", "stop", "session_end"]);

    const search = within(log).getAllByRole("row")[4]!;
    expect(within(search).getByText("www.google.de")).toBeInTheDocument();
    expect(within(search).getByText("/search")).toBeInTheDocument();
    expect(within(search).getByText("wetter berlin")).toBeInTheDocument();
    expect(within(search).getAllByRole("cell")[0]!.textContent).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it("links the screenshot of a stop event", async () => {
    const { client } = renderPanel(makeFakeClient(), "p-flagged");

    const link = await screen.findByRole("link", { name: "View screenshot" });
    expect(link).toHaveAttribute("href", "/api/warmup/events/e-5/screenshot");
    expect(client.warmupScreenshotUrl).toHaveBeenCalledWith("e-5");
    expect(screen.getAllByRole("link", { name: "View screenshot" })).toHaveLength(1);
  });

  it("loads more events by the cursor", async () => {
    const first = sampleWarmupEvents();
    const later = {
      events: [{ ...first.events[0]!, id: "e-7", at: "2026-11-24T10:15:03Z", kind: "navigate" as const, host: "www.zeit.de", path: "/index", detail: null }],
      cursor: null,
    };
    const listWarmupEvents = vi.fn().mockResolvedValueOnce({ ...first, cursor: "c-6" }).mockResolvedValueOnce(later);
    renderPanel(makeFakeClient({ listWarmupEvents }), "p-flagged");

    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));

    expect(await screen.findByText("www.zeit.de")).toBeInTheDocument();
    expect(listWarmupEvents).toHaveBeenLastCalledWith("plan-1", { profileId: "p-flagged", after: "c-6" });
    expect(screen.getByText("wetter berlin")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("selects the first profile by default and switches the log on a row click", async () => {
    const { client } = renderPanel();

    expect(await screen.findByRole("region", { name: "Log of Pixel-7-UK-03" })).toBeInTheDocument();
    expect(client.listWarmupEvents).toHaveBeenCalledWith("plan-1", { profileId: "p-pixel" });

    fireEvent.click(screen.getByRole("button", { name: "Reseller-DE-09" }));

    expect(await screen.findByRole("region", { name: "Log of Reseller-DE-09" })).toBeInTheDocument();
    expect(client.listWarmupEvents).toHaveBeenCalledWith("plan-1", { profileId: "p-flagged" });
  });

  it("shows a missed session as missed (Q1)", async () => {
    const detail = sampleWarmupPlanDetail();
    detail.sessions = detail.sessions.map((session) => (session.id === "s-pixel-3" ? { ...session, state: "missed" as const } : session));
    renderPanel(makeFakeClient({ getWarmupPlan: vi.fn(async () => detail) }), "p-pixel");

    const pixel = await screen.findByTestId("warmup-row-p-pixel");
    expect(within(pixel).getByText("1 missed")).toBeInTheDocument();
    expect(screen.getByText(/Day 3 missed/)).toBeInTheDocument();
  });

  it("reads the plan again every 5 seconds while open", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { client } = renderPanel();
    await screen.findByTestId("warmup-row-p-pixel");
    expect(client.getWarmupPlan).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(WARMUP_POLL_MS);
    });

    expect(WARMUP_POLL_MS).toBe(5000);
    await waitFor(() => expect(client.getWarmupPlan).toHaveBeenCalledTimes(2));
  });

  it("closes from the footer", async () => {
    const { onClose } = renderPanel();
    await screen.findByTestId("warmup-row-p-pixel");
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[1]!);
    expect(onClose).toHaveBeenCalled();
  });
});
