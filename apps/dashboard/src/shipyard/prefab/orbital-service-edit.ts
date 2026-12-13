export type ServiceMode = "orbit" | "draw" | "erase";
export type ServicePoint = readonly [number, number];
export interface ServiceGrid {
  slots: ReadonlySet<string>;
  automatic: ReadonlySet<string>;
}
type Edits = ReadonlyMap<string, boolean>;
type History = { past: Edits[]; present: Edits; future: Edits[] };
type Action =
  | { type: "undo" | "redo" | "automatic" }
  | { type: "clear"; grid: ServiceGrid }
  | { type: "draw" | "erase"; grid: ServiceGrid; stroke: ReadonlySet<string> };

export const initialRoute: History = {
  past: [],
  present: new Map(),
  future: [],
};
export function routeHistory(
  histories: ReadonlyMap<string, History>,
  { id, action }: { id: string; action: Action },
) {
  const { past, present, future } = histories.get(id) ?? initialRoute;
  const update = (history: History) => new Map(histories).set(id, history);
  if (action.type === "undo") {
    if (!past.length) return histories;
    return update({
      past: past.slice(0, -1),
      present: past[past.length - 1],
      future: [...future, present],
    });
  }
  if (action.type === "redo") {
    if (!future.length) return histories;
    return update({
      past: [...past, present],
      present: future[future.length - 1],
      future: future.slice(0, -1),
    });
  }
  const next = new Map<string, boolean>();
  if (action.type === "clear") {
    for (const cell of action.grid.automatic) next.set(cell, false);
  } else if ("stroke" in action) {
    for (const [key, value] of present) next.set(key, value);
    const draw = action.type === "draw";
    for (const cell of action.stroke) {
      if (!action.grid.slots.has(cell)) continue;
      if ((present.get(cell) ?? action.grid.automatic.has(cell)) === draw)
        continue;
      if (!draw && !action.grid.automatic.has(cell)) next.delete(cell);
      else next.set(cell, draw);
    }
  }
  if (
    next.size === present.size &&
    [...next].every(([k, v]) => present.get(k) === v)
  )
    return histories;
  return update({
    past: [...past.slice(-49), present],
    present: next,
    future: [],
  });
}

/** Fill skipped pointer samples with cardinal steps. Stop at the edge of the
 * available floor even if a single move crosses the entire gap. */
export function extendRoute(
  stroke: Set<string>,
  slots: ReadonlySet<string>,
  [x, y]: ServicePoint,
  [endX, endY]: ServicePoint,
): ServicePoint {
  stroke.add(x + "," + y);
  while (x !== endX || y !== endY) {
    const dx = endX - x,
      dy = endY - y;
    const nx = x + Math.sign(dx),
      ny = y + Math.sign(dy);
    const horizontal = dx && slots.has(nx + "," + y);
    const vertical = dy && slots.has(x + "," + ny);
    if (horizontal && (!vertical || Math.abs(dx) >= Math.abs(dy))) x = nx;
    else if (vertical) y = ny;
    else break;
    stroke.add(x + "," + y);
  }
  return [x, y];
}
