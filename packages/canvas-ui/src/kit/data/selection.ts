/** How rows respond to a click or Space.
 * - `multi`: each click toggles one row.
 * - `range`: a click picks one row, Shift extends from the last one.
 * - `check`: rows carry a check box; clicking the row only moves the cursor. */
export type SelectionMode = "none" | "single" | "multi" | "range" | "check";
export type Selection = ReadonlySet<string>;

export interface SelectionPick {
  readonly mode: SelectionMode;
  readonly selected: Selection;
  readonly index: number;
  /** The row a Shift range starts from. */
  readonly anchor: number;
  readonly keyAt: (index: number) => string;
  /** Skipped by a range, for example a disabled row or a group heading. */
  readonly skip?: (index: number) => boolean;
  readonly shift?: boolean;
  /** Add or remove this row and keep the others: Space, a check box, a tap. */
  readonly toggle?: boolean;
}

/** The selection after picking one row. Returns the same set when unchanged. */
export function pickSelection(pick: SelectionPick): Selection {
  const { mode, selected, index, anchor, keyAt } = pick;
  if (mode === "none") return selected;
  const key = keyAt(index);
  if (mode === "single")
    return selected.size === 1 && selected.has(key)
      ? pick.toggle
        ? new Set()
        : selected
      : new Set([key]);
  if (pick.shift && anchor >= 0) {
    const next = new Set(mode === "range" && !pick.toggle ? [] : selected);
    for (
      let i = Math.min(anchor, index), end = Math.max(anchor, index);
      i <= end;
      i++
    )
      if (!pick.skip?.(i)) next.add(keyAt(i));
    return next;
  }
  if (mode === "range" && !pick.toggle)
    return selected.size === 1 && selected.has(key) ? selected : new Set([key]);
  const next = new Set(selected);
  if (!next.delete(key)) next.add(key);
  return next;
}

/** State of a "select all" box over `keys`. */
export function selectionState(
  selected: Selection,
  keys: Iterable<string>,
): boolean | "mixed" {
  let some = false,
    all = true,
    any = false;
  for (const key of keys) {
    any = true;
    if (selected.has(key)) some = true;
    else all = false;
    if (some && !all) return "mixed";
  }
  return any && all;
}
