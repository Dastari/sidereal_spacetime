import type {
  DesignPoint,
  DesignRoute,
  SystemsDesign,
} from "@sidereal/sim/ship-systems-design";
import type {
  RouteEdit,
  RoutePlanner,
} from "@sidereal/canvas-ui/systems-design";

export type PlanScope = { actorId: string; shipId: string };
type Archive = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Bend = { axis: 0 | 1; at: number };

// Preserve port exits and the low routing plane of the source illustration.
// A bend perpendicular to a zero-length span would retrace its own tube.
function trunk(route: DesignRoute) {
  const floor = Math.min(...route.points.map((p) => p[2]));
  const first = route.points.findIndex((p) => p[2] === floor);
  let last = route.points.length - 1;
  while (last > first && route.points[last][2] !== floor) last--;
  if (first === last) return;
  return { first, last, a: route.points[first], b: route.points[last] };
}
function allowed(route: DesignRoute, bend: Bend) {
  const span = trunk(route);
  return (
    !!span &&
    (bend.axis === 0 || bend.axis === 1) &&
    Number.isInteger(bend.at * 2) &&
    Math.abs(bend.at) <= 128 &&
    Math.abs(span.a[1 - bend.axis] - span.b[1 - bend.axis]) > 0.0001 &&
    bend.at >= Math.min(span.a[bend.axis], span.b[bend.axis]) - 5 &&
    bend.at <= Math.max(span.a[bend.axis], span.b[bend.axis]) + 5
  );
}
function defaultBend(route: DesignRoute, axis?: 0 | 1): Bend {
  const span = trunk(route);
  if (!span) return { axis: 0, at: 0 };
  const { first, a, b } = span;
  const start = route.points[first + 1];
  const dim =
    axis ?? (a[1] === b[1] ? 1 : a[0] === b[0] ? 0 : start[1] === a[1] ? 0 : 1);
  const initial = axis === undefined ? Math.round(start[dim] * 2) / 2 : NaN;
  return {
    axis: dim,
    at: allowed(route, { axis: dim, at: initial })
      ? initial
      : Math.round(a[dim] + b[dim]) / 2,
  };
}
function path(route: DesignRoute, bend: Bend) {
  const { first, last, a, b } = trunk(route)!;
  const elbow = (p: DesignPoint): DesignPoint =>
    bend.axis === 0 ? [bend.at, p[1], p[2]] : [p[0], bend.at, p[2]];
  const points = [
    ...route.points.slice(0, first + 1),
    elbow(a),
    elbow(b),
    ...route.points.slice(last),
  ];
  return points.filter(
    (p, i) => !i || p.some((v, d) => v !== points[i - 1][d]),
  );
}
function length(points: DesignPoint[]) {
  return points
    .slice(1)
    .reduce(
      (sum, p, i) => sum + Math.hypot(...p.map((v, d) => v - points[i][d])),
      0,
    );
}
export function servicePlan(
  model: SystemsDesign,
  scope: PlanScope | undefined,
  redraw: (id: string) => void,
  storage?: Archive,
): RoutePlanner {
  const key =
    scope && scope.actorId && scope.shipId
      ? JSON.stringify([
          "sidereal.route-plan.v1",
          scope.actorId,
          scope.shipId,
          model.sourceHash,
        ])
      : undefined;
  const routes = new Map(
    model.routes.map((r) => [
      r.id,
      { route: r, original: { ...r }, history: [] as (Bend | undefined)[] },
    ]),
  );
  const bends = new Map<string, Bend>();
  let note = "Session only · Live ship unchanged";
  function apply(id: string, bend?: Bend) {
    const { route, original } = routes.get(id)!;
    route.points = bend ? path(original, bend) : original.points;
    if (bend) bends.set(id, bend);
    else bends.delete(id);
  }
  if (key && storage)
    try {
      const saved = storage.getItem(key);
      note = "Saved on this device · Live ship unchanged";
      if (saved) {
        if (saved.length > 160000) throw Error();
        const entries: unknown = JSON.parse(saved);
        if (!Array.isArray(entries) || entries.length > routes.size)
          throw Error();
        const validated = new Map<string, Bend>();
        for (const row of entries) {
          if (!Array.isArray(row) || row.length !== 3) throw Error();
          const [id, axis, at] = row;
          const item = routes.get(id);
          if (
            !item ||
            validated.has(id) ||
            typeof at !== "number" ||
            !allowed(item.original, { axis, at })
          )
            throw Error();
          validated.set(id, { axis, at });
        }
        for (const [id, bend] of validated) apply(id, bend);
      }
    } catch {
      note = "Local plan unavailable · Using original routes";
    }
  return {
    notice: () => note,
    read(id) {
      const { route, original, history } = routes.get(id)!;
      const bend = bends.get(id) ?? defaultBend(original);
      return {
        axis: bend.axis === 0 ? "X" : "Y",
        coordinate: bend.at,
        length: length(route.points),
        changed: bends.has(id),
        canUndo: history.length > 0,
        canLess: allowed(original, { ...bend, at: bend.at - 0.5 }),
        canMore: allowed(original, { ...bend, at: bend.at + 0.5 }),
        canFlip: allowed(
          original,
          defaultBend(original, bend.axis === 0 ? 1 : 0),
        ),
      };
    },
    edit(id: string, step: RouteEdit) {
      const item = routes.get(id);
      if (!item) return;
      const { original, history } = item;
      const old = bends.get(id),
        bend = old ?? defaultBend(original);
      if (step === "undo") {
        if (!history.length) return;
        apply(id, history.pop());
      } else {
        if (step === "reset" && !old) return;
        const next =
          step === "reset"
            ? undefined
            : step === "flip"
              ? defaultBend(original, bend.axis === 0 ? 1 : 0)
              : { ...bend, at: bend.at + (step === "less" ? -0.5 : 0.5) };
        if (next && !allowed(original, next)) return;
        history.push(old);
        if (history.length > 24) history.shift();
        apply(id, next);
      }
      redraw(id);
      if (key && storage)
        try {
          if (!bends.size) storage.removeItem(key);
          else
            storage.setItem(
              key,
              JSON.stringify(Array.from(bends, ([k, b]) => [k, b.axis, b.at])),
            );
          note = "Saved on this device · Live ship unchanged";
        } catch {
          note = "Could not save · Session only";
        }
    },
  };
}
