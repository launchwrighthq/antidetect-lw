// The search action of spec 2.6.1 (D7, R4). The robot types a list term into
// the search field of the list's search engine, presses Enter, reads the
// result page and clicks only a result whose host is a site of the plan lists.

import type { SnapshotElement } from "@antidetect/contracts";
import { keptLinks, pickLink } from "./linkRules.ts";
import type { PageLink, Viewport } from "./linkRead.ts";
import type { RobotEvent } from "./browsingLoop.ts";
import type { RobotTools } from "./robotTools.ts";
import type { SeededRandom } from "./seededRandom.ts";

const SEARCH_FIELD_ROLES: ReadonlySet<string> = new Set(["combobox", "searchbox", "textbox"]);

// What the search needs from the browsing loop. open and awaitNavigation run
// the stop rules and the cookie banner; read dwells and scrolls on a page.
export interface SearchSteps {
  tools: RobotTools;
  random: SeededRandom;
  record(event: RobotEvent): void;
  open(url: string): Promise<string>;
  awaitNavigation(navigationCountBefore: number, requestedUrl: string): Promise<string | null>;
  read(url: string): Promise<void>;
  clickLink(link: PageLink): Promise<string | null>;
}

export interface SearchRequest {
  searchEngine: string;
  term: string;
  // The hosts of every site of the plan lists.
  listHosts: readonly string[];
  denyPhrases: readonly string[];
}

export type SearchOutcome = { kind: "result"; url: string } | { kind: "no_result" } | { kind: "no_field" };

// The editable search field nearest the top of the viewport.
export function searchField(elements: readonly SnapshotElement[], viewport?: Viewport): SnapshotElement | undefined {
  const fields = elements.filter(
    (element) =>
      element.editable &&
      SEARCH_FIELD_ROLES.has(element.role) &&
      element.box.width > 0 &&
      element.box.height > 0 &&
      element.box.y >= 0 &&
      (viewport === undefined || element.box.y < viewport.height),
  );
  return fields.sort((a, b) => a.box.y - b.box.y)[0];
}

export async function runSearch(steps: SearchSteps, request: SearchRequest): Promise<SearchOutcome> {
  const { tools } = steps;
  const enginePage = await steps.open(request.searchEngine);
  const field = searchField((await tools.snapshot()).elements);
  if (field === undefined) return { kind: "no_field" };
  const before = (await tools.loadState()).navigationCount;
  await tools.type(field.ref, request.term);
  await tools.pressEnter(field.ref);
  steps.record({ kind: "search", url: enginePage, detail: request.term });
  const resultPage = (await steps.awaitNavigation(before, enginePage)) ?? (await tools.loadState()).url;
  await steps.read(resultPage);
  const read = await tools.readLinks();
  const kept = keptLinks(read.links, { hosts: request.listHosts, pageUrl: read.url, viewport: read.viewport, denyPhrases: request.denyPhrases });
  if (kept.length === 0) return { kind: "no_result" };
  const landed = await steps.clickLink(pickLink(kept, steps.random, read.viewport));
  return landed === null ? { kind: "no_result" } : { kind: "result", url: landed };
}
