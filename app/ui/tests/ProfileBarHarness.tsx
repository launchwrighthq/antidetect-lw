// Shared setup of the profile bar tests: profiles with the fields a tab reads, a fake client that
// serves a fixed bar state, a spy for the requests to the engine, and the layout stubs that jsdom
// lacks.

import { vi } from "vitest";
import { screen } from "@testing-library/react";
import type { ProfileBarPopKind, ProfileBarState } from "@antidetect/contracts";
import type { CoreClient } from "../src/api/client.ts";
import type { ProfileSummary } from "../src/api/types.ts";
import { ProfileBar } from "../src/profileBar/ProfileBar.tsx";
import { ProfileBarPop } from "../src/profileBar/ProfileBarPop.tsx";
import { makeFakeClient, sampleCdp, sampleProfileBar, sampleProfiles } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

export function barProfile(id: string, name: string, part: Partial<ProfileSummary> = {}): ProfileSummary {
  return { ...sampleProfiles()[0]!, id, name, tags: [], notesPreview: null, ...part };
}

export const RUNNING: ProfileSummary[] = [
  barProfile("p-a", "shopper-gb-01", { exitCountry: "GB", groupName: "Mail", proxyLatencyMs: 1104 }),
  barProfile("p-b", "shopper-pl-02", { exitCountry: "PL" }),
  barProfile("p-c", "store-admin", { exitCountry: "GB", cdp: sampleCdp(true) }),
];

function barClient(bar: Partial<ProfileBarState>, profiles: ProfileSummary[], overrides: Partial<CoreClient>) {
  const state = sampleProfileBar({
    tabs: profiles.filter((profile) => profile.tileStatus !== "idle").map((profile) => ({ id: profile.id, state: "running" as const })),
    activeId: profiles[0]?.id ?? null,
    ...bar,
  });
  const client = makeFakeClient({
    getProfileBar: vi.fn(async () => state),
    listProfiles: vi.fn(async () => profiles),
    ...overrides,
  });
  return { client, state };
}

export function renderBar(
  bar: Partial<ProfileBarState>,
  profiles: ProfileSummary[] = RUNNING,
  overrides: Partial<CoreClient> = {},
  host: string | null = null,
) {
  const { client, state } = barClient(bar, profiles, overrides);
  const openEngine = vi.fn();
  renderWithClient(<ProfileBar host={host} openEngine={openEngine} />, client);
  return { client, openEngine, state };
}

// The pop page that the engine bubble loads for `kind`, with `tab` for a hover card.
export function renderPop(
  kind: ProfileBarPopKind,
  bar: Partial<ProfileBarState> = {},
  profiles: ProfileSummary[] = RUNNING,
  overrides: Partial<CoreClient> = {},
  tab: string | null = null,
) {
  const { client, state } = barClient(bar, profiles, overrides);
  const openEngine = vi.fn();
  renderWithClient(<ProfileBarPop kind={kind} tab={tab} openEngine={openEngine} />, client);
  return { client, openEngine, state };
}

// The paths the page sent to the engine, in order.
export function enginePaths(openEngine: ReturnType<typeof vi.fn>): string[] {
  return openEngine.mock.calls.map(([path]) => path as string);
}

// The tab box of a profile: the element that holds its tab button and its cross.
export async function findTab(name: string): Promise<HTMLElement> {
  const button = await screen.findByRole("tab", { name });
  return button.closest(".pbar-tab") as HTMLElement;
}

// jsdom has no layout: the tab zone reports `zoneWidth`.
export function stubLayout(zoneWidth: number) {
  class StubObserver {
    observe() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", StubObserver);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("pbar-zone") ? zoneWidth : 0;
  });
}

// Every element reports `rect` as its box.
export function stubBox(rect: DOMRect) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(rect);
}

// The boxes of a tab strip: the tab list starts at `start` px along the strip, and each tab is
// `size` px long with the 4 px gap after it. Across the strip every box is 30 px from 4 px.
export const STRIP = { start: 40, size: 200, slot: 204 };
export const COLUMN = { start: 50, size: 30, slot: 34 };

export function stubStrip(vertical: boolean) {
  const { start, size, slot } = vertical ? COLUMN : STRIP;
  const box = (offset: number, length: number) =>
    vertical ? new DOMRect(4, start + offset, 30, length) : new DOMRect(start + offset, 4, length, 30);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("pbar-tablist")) return box(0, this.children.length * slot - 4);
    const place = this.parentElement?.classList.contains("pbar-tab-place") ? this.parentElement : this;
    const index = Array.from(place.parentElement?.children ?? []).indexOf(place);
    return box(index * slot, size);
  });
}

// jsdom has no pointer capture.
export function stubPointerCapture() {
  const captured = new Set<number>();
  Object.assign(HTMLElement.prototype, {
    setPointerCapture: (id: number) => captured.add(id),
    hasPointerCapture: (id: number) => captured.has(id),
    releasePointerCapture: (id: number) => captured.delete(id),
  });
}

export function unstubLayout() {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
}
