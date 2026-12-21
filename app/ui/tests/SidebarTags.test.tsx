// The tag list of the sidebar: the first 20 tags, Show more and Show fewer, the active filter tags
// past the 20, and the saved state.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { ProfileFilters } from "../src/app/ProfileFilters.tsx";
import { loadTagsExpanded, SIDEBAR_TAGS_KEY } from "../src/app/sidebarTags.ts";
import type { TagRecord } from "../src/api/types.ts";
import { emptyHomeQuery, type HomeQuery } from "../src/screens/profileFilter.ts";
import type { ProfileLookups } from "../src/app/useProfilesNav.ts";

function makeTags(count: number): TagRecord[] {
  return Array.from({ length: count }, (_, index) => {
    const n = String(index + 1).padStart(2, "0");
    return { id: `tag-${n}`, name: `tag ${n}`, color: "#3b82f6", count: 1 };
  });
}

function lookups(tags: TagRecord[]): ProfileLookups {
  return {
    groups: [],
    statuses: [],
    tags,
    facets: {
      all: 0,
      running: 0,
      hidden: 0,
      trash: 0,
      groups: [],
      tags: [],
      statuses: [],
      countries: [],
      formFactors: { desktop: 0, mobile: 0 },
    },
  };
}

function renderFilters(tags: TagRecord[], query: HomeQuery = emptyHomeQuery) {
  const onFilter = vi.fn();
  const view = render(
    <ProfileFilters
      query={query}
      lookups={lookups(tags)}
      homeView="profiles"
      pinned={false}
      onFilter={onFilter}
      onTrash={vi.fn()}
      onCreateGroup={vi.fn()}
      onSetDefault={vi.fn()}
      onRenameGroup={vi.fn(async () => undefined)}
      onDeleteGroup={vi.fn()}
    />,
  );
  return { ...view, onFilter };
}

const tagSection = () => within(screen.getByRole("group", { name: "Tags" }));
const tagRows = () => tagSection().getAllByRole("button", { name: /^tag \d\d/ });

beforeEach(() => window.localStorage.clear());

describe("sidebar tag list", () => {
  it("shows 20 of 34 tags and Show 14 more, then every tag and Show fewer", () => {
    renderFilters(makeTags(34));

    expect(tagRows()).toHaveLength(20);
    const more = tagSection().getByRole("button", { name: "Show 14 more" });
    expect(more).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(more);
    expect(tagRows()).toHaveLength(34);
    const fewer = tagSection().getByRole("button", { name: "Show fewer" });
    expect(fewer).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(fewer);
    expect(tagRows()).toHaveLength(20);
    expect(tagSection().getByRole("button", { name: "Show 14 more" })).toBeInTheDocument();
  });

  it("shows every tag and no button with 20 tags", () => {
    renderFilters(makeTags(20));

    expect(tagRows()).toHaveLength(20);
    expect(tagSection().queryByRole("button", { name: /^Show/ })).not.toBeInTheDocument();
  });

  it("keeps an active filter tag past the 20 in view under a line and leaves it out of the count", () => {
    const { container, onFilter } = renderFilters(makeTags(34), { ...emptyHomeQuery, tags: ["tag-30"] });

    expect(tagRows()).toHaveLength(21);
    const active = tagSection().getByRole("button", { name: "tag 30 1" });
    expect(active).toHaveAttribute("aria-current", "true");
    const line = container.querySelector(".side-divider");
    expect(line).not.toBeNull();
    expect(line!.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tagSection().getByRole("button", { name: "Show 13 more" })).toBeInTheDocument();

    fireEvent.click(active);
    expect(onFilter).toHaveBeenCalledWith(expect.objectContaining({ tags: [] }));

    fireEvent.click(tagSection().getByRole("button", { name: "Show 13 more" }));
    expect(tagRows()).toHaveLength(34);
    expect(container.querySelector(".side-divider")).toBeNull();
  });

  it("keeps the state across a remount", () => {
    const first = renderFilters(makeTags(34));
    fireEvent.click(tagSection().getByRole("button", { name: "Show 14 more" }));
    expect(JSON.parse(window.localStorage.getItem(SIDEBAR_TAGS_KEY)!)).toEqual({ expanded: true });
    first.unmount();

    renderFilters(makeTags(34));
    expect(tagRows()).toHaveLength(34);
    expect(tagSection().getByRole("button", { name: "Show fewer" })).toBeInTheDocument();
  });

  it("reads a damaged or missing value, and storage that throws, as collapsed", () => {
    window.localStorage.setItem(SIDEBAR_TAGS_KEY, "{not json");
    renderFilters(makeTags(34));
    expect(tagRows()).toHaveLength(20);

    expect(loadTagsExpanded(() => window.localStorage)).toBe(false);
    window.localStorage.setItem(SIDEBAR_TAGS_KEY, JSON.stringify({ expanded: "yes" }));
    expect(loadTagsExpanded(() => window.localStorage)).toBe(false);
    window.localStorage.removeItem(SIDEBAR_TAGS_KEY);
    expect(loadTagsExpanded(() => window.localStorage)).toBe(false);
    expect(
      loadTagsExpanded(() => {
        throw new Error("storage is off");
      }),
    ).toBe(false);
  });
});
