/**
 * No crate may ever shut anybody in or out. People may set a crate down nearly where they like, for
 * they can lift it again. One that the game sets down closes no door and no passage, and one that
 * stands behind an outer door is passed by whoever comes in.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import {
  canOccupyDeck,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import type { EvaEntry } from "@sidereal/sim/eva";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { prefabSeats } from "@sidereal/sim/prefab-seats";
import {
  constructionCollision,
  constructionProtectedOpenings,
} from "./construction-doors";
import { furnishingState } from "./ship-furnishings-tables";
import { shipPrefabBinding } from "./ship-logic";

type ReadContext = Pick<ReducerCtx<InferSchema<typeof world>>, "db">;
type Instance = NonNullable<
  ReturnType<ReadContext["db"]["constructionInstance"]["id"]["find"]>
>;
type P = readonly [number, number];
type Line = { id: string; a: [number, number]; b: [number, number] };

const BODY_M = 0.3;
/** Half the width of the way through a door that stays free. */
const WAY_HALF_M = 0.4;
/** So far before and behind an inner door nothing falls. */
const DOOR_ROOM_M = 0.7;
const CELL_M = 0.2;
/** The floor around a crate that is looked at. */
const AROUND_M = 5;
/** A corner behind a crate that is not deeper than this is no place that anybody goes to. */
const NOOK_M = 0.75;

/** The floor right behind an outer door, where people step in, as a wall that no crate overlaps. */
export const entryStandingRoom = ({
  id,
  hatch,
  inside,
  normal,
}: Pick<EvaEntry, "id" | "hatch" | "inside" | "normal">) => ({
  id: `entry:${id}`,
  a: [hatch[0], hatch[1]] as [number, number],
  b: [
    inside[0] - normal[0] * WAY_HALF_M,
    inside[1] - normal[1] * WAY_HALF_M,
  ] as [number, number],
  halfWidthM: WAY_HALF_M,
});

const toLine = ([x, y]: P, { a, b }: Pick<Line, "a" | "b">) => {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    t = ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1),
    k = Math.max(0, Math.min(1, t));
  return Math.hypot(x - a[0] - k * dx, y - a[1] - k * dy);
};
/** The boxes of crates always stand along the ship. */
const toBox = ([x, y]: P, [x0, y0, x1, y1]: readonly number[]) =>
  Math.hypot(Math.max(x0! - x, 0, x - x1!), Math.max(y0! - y, 0, y - y1!));
const without = (frame: DeckCollisionFrame, gone: (id: string) => boolean) => ({
  ...frame,
  obstacles: frame.obstacles.filter(({ id }) => !gone(id)),
  segments: frame.segments.filter(({ id }) => !gone(id)),
});
const around = ([i, j]: P) =>
  [
    [i + 1, j],
    [i - 1, j],
    [i, j + 1],
    [i, j - 1],
  ] as const;

/** Whether a crate with this outline leaves every way of a deck open. Shut doors count as ways. */
export function waysAround(
  ctx: ReadContext,
  instance: Instance,
  deckId: string,
  crateId: string,
  extraIgnoreIds: readonly string[] = [],
) {
  const own = `ship-cargo:${crateId}`;
  const extra = extraIgnoreIds.length ? new Set(extraIgnoreIds) : undefined;
  return keepsWays(
    without(
      constructionCollision(ctx, instance, deckId),
      (id) => id === own || id.startsWith(`${own}:`) || !!extra?.has(id),
    ),
    constructionProtectedOpenings(instance, deckId, true),
    placesOf(ctx, instance, deckId),
  );
}
/** Where people get up from the helm, a seat or a bed, and stand before a switch: with a crate there
 * they could not get out of the seat. */
function placesOf(
  { db }: ReadContext,
  instance: Instance,
  deckId: string,
): P[] {
  const binding = shipPrefabBinding(db, instance.id);
  if (!binding || deckId !== instance.spawnDeckId) return [];
  const { doc, catalog, logic } = binding,
    helm = prefabFlightModel(doc, catalog).station;
  return [
    ...(helm ? [prefabPilotPose(helm).approach] : []),
    ...prefabSeats(
      doc,
      catalog,
      furnishingState(db, instance.id).overrides,
    ).map((s) => [s.approachX, s.approachY] as const),
    ...(logic?.panels ?? [])
      .filter((p) => p.side === "interior")
      .map((p) => [p.front[0], p.front[1]] as const),
  ];
}
export function keepsWays(
  floor: DeckCollisionFrame,
  doors: readonly Line[],
  places: readonly P[] = [],
) {
  const shut = new Set(doors.map(({ id }) => id)),
    frame = without(floor, (id) => shut.has(id)),
    ways: Line[] = doors.map(({ id, a, b }) => {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
        n = [
          (-(b[1] - a[1]) / l) * DOOR_ROOM_M,
          ((b[0] - a[0]) / l) * DOOR_ROOM_M,
        ] as const,
        m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const;
      return {
        id,
        a: [m[0] - n[0], m[1] - n[1]],
        b: [m[0] + n[0], m[1] + n[1]],
      };
    });
  for (const [x, y] of places) ways.push({ id: "place", a: [x, y], b: [x, y] });
  const seen = new Map<string, boolean>(),
    at = ([i, j]: P): P => [i * CELL_M, j * CELL_M],
    free = (cell: P) => {
      const key = cell.join();
      let ok = seen.get(key);
      if (ok === undefined) {
        const [x, y] = at(cell);
        ok = canOccupyDeck(
          frame,
          { shipId: frame.shipId, deckId: frame.deckId, position: [x, y] },
          BODY_M,
        );
        seen.set(key, ok);
      }
      return ok;
    };
  return (polygonM: readonly P[]) => {
    const xs = polygonM.map(([x]) => x),
      ys = polygonM.map(([, y]) => y),
      box = [
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs),
        Math.max(...ys),
      ];
    // The way through a door, as a row of points that is denser than any crate is small.
    for (const { a, b } of ways)
      for (let k = 0; k <= 8; k++)
        if (
          toBox(
            [a[0] + ((b[0] - a[0]) * k) / 8, a[1] + ((b[1] - a[1]) * k) / 8],
            box,
          ) < WAY_HALF_M
        )
          return false;
    const near = (cell: P) => toBox(at(cell), box) <= AROUND_M,
      left = (cell: P) => toBox(at(cell), box) >= BODY_M,
      /** All that hangs together with this cell. */
      reach = (start: P, ok: (cell: P) => boolean, done: Set<string>) => {
        const out: P[] = [start];
        done.add(start.join());
        for (const cell of out)
          for (const next of around(cell))
            if (
              !done.has(next.join()) &&
              near(next) &&
              ok(next) &&
              free(next)
            ) {
              done.add(next.join());
              out.push(next);
            }
        return out;
      },
      goesOn = (cells: readonly P[]) =>
        cells.some((cell) => {
          const p = at(cell);
          return (
            toBox(p, box) > NOOK_M ||
            ways.some((way) => toLine(p, way) < WAY_HALF_M)
          );
        });
    const before = new Set<string>();
    for (
      let i = Math.floor((box[0]! - 1) / CELL_M);
      i <= (box[2]! + 1) / CELL_M;
      i++
    )
      for (
        let j = Math.floor((box[1]! - 1) / CELL_M);
        j <= (box[3]! + 1) / CELL_M;
        j++
      ) {
        if (before.has(`${i},${j}`) || !free([i, j])) continue;
        // What hung together has to do so when the crate stands.
        const whole = reach([i, j], () => true, before),
          after = new Set<string>();
        let parts = 0;
        for (const cell of whole)
          if (
            left(cell) &&
            !after.has(cell.join()) &&
            goesOn(reach(cell, left, after)) &&
            ++parts > 1
          )
            return false;
      }
    return true;
  };
}

/** Somebody comes in at `point`, and only crates are in the way: the nearest free floor from which
 * they can go on. Undefined: something else is in the way, or nothing is. */
export function floorPastCrates(
  ctx: ReadContext,
  instance: Instance,
  deckId: string,
  point: P,
): [number, number] | undefined {
  const frame = constructionCollision(ctx, instance, deckId),
    bare = without(frame, (id) => id.startsWith("ship-cargo:")),
    stands = (on: DeckCollisionFrame, [x, y]: P) =>
      canOccupyDeck(
        on,
        { shipId: on.shipId, deckId: on.deckId, position: [x, y] },
        BODY_M,
      ),
    at = ([i, j]: P): [number, number] => [
      point[0] + i * CELL_M,
      point[1] + j * CELL_M,
    ];
  if (stands(frame, point) || !stands(bare, point)) return;
  // All floor behind the door as if there were no crates, the nearest first.
  const cells: P[] = [[0, 0]],
    done = new Set(["0,0"]),
    free = new Map<string, P>();
  for (const cell of cells)
    for (const next of around(cell)) {
      const key = next.join(),
        p = at(next);
      if (
        done.has(key) ||
        Math.hypot(p[0] - point[0], p[1] - point[1]) > AROUND_M ||
        !stands(bare, p)
      )
        continue;
      done.add(key);
      cells.push(next);
      if (stands(frame, p)) free.set(key, next);
    }
  // Not into a gap beside the crate, but where the most floor hangs together.
  let best: P[] = [];
  for (const first of free.values()) {
    const part = [first];
    free.delete(first.join());
    for (const cell of part)
      for (const next of around(cell))
        if (free.delete(next.join())) part.push(next);
    if (part.length > best.length) best = part;
  }
  return best[0] && at(best[0]);
}
