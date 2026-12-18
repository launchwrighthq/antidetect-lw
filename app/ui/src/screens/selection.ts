// The multi-select rules of the home grid (bulk-actions spec 2.8, D13). The state is a set of
// profile ids and the anchor, the last clicked tile, which a shift-click ranges from. Every
// function takes the shown ids in the shown order and returns a new state, or the same state
// when nothing changes, so a caller can store the result with no extra render.

export interface Selection {
  ids: ReadonlySet<string>;
  anchor: string | null;
}

export const emptySelection: Selection = { ids: new Set(), anchor: null };

export function toggleSelection(
  selection: Selection,
  id: string,
  shift: boolean,
  shownIds: readonly string[],
): Selection {
  const from = selection.anchor === null ? -1 : shownIds.indexOf(selection.anchor);
  const to = shownIds.indexOf(id);
  if (shift && from >= 0 && to >= 0) {
    const ids = new Set(selection.ids);
    for (const rangeId of shownIds.slice(Math.min(from, to), Math.max(from, to) + 1)) ids.add(rangeId);
    return { ids, anchor: id };
  }
  const ids = new Set(selection.ids);
  if (ids.has(id)) ids.delete(id);
  else ids.add(id);
  return { ids, anchor: id };
}

export function selectAll(shownIds: readonly string[]): Selection {
  return { ids: new Set(shownIds), anchor: null };
}

// Drops the ids that the filter hides or that a poll no longer lists.
export function pruneSelection(selection: Selection, shownIds: readonly string[]): Selection {
  const shown = new Set(shownIds);
  const kept = [...selection.ids].filter((id) => shown.has(id));
  const anchor = selection.anchor !== null && shown.has(selection.anchor) ? selection.anchor : null;
  if (kept.length === selection.ids.size && anchor === selection.anchor) return selection;
  return { ids: new Set(kept), anchor };
}

// The selected profiles in the shown order, the order a bulk proxy assignment pairs by (2.7).
export function selectedInOrder<T extends { id: string }>(selection: Selection, shown: readonly T[]): T[] {
  return shown.filter((item) => selection.ids.has(item.id));
}
