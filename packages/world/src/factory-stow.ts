/** Room for a production line in a hold: the crates that stand there move to
 * free ground of the cargo grids, each stack as it is (#565). */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { prefabCargoGrids } from "@sidereal/content/ship-prefab";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
  findStackedCargoAbove,
} from "@sidereal/sim/cargo-containers";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import { shiftCargoContainers } from "./cargo-containers";
import { constructionCollision } from "./construction-doors";
import { shipPrefabBinding } from "./ship-logic";
import { CREW_RADIUS_M, usableNow } from "./ship-stores-fit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type InstanceRow = NonNullable<
  ReturnType<Context["db"]["constructionInstance"]["id"]["find"]>
>;
type Rect = { x0: number; y0: number; x1: number; y1: number };

const crates = (ctx: Pick<Context, "db">, shipId: string, deckId: string) =>
  [...ctx.db.shipCargoContainer.by_ship.filter(shipId)].filter(
    (row) => row.deckId === deckId,
  );
/** Crates whose middle is on this ground, in metres of the ship, and those that
 * stand on them. */
export function cargoOnGround(
  ctx: Pick<Context, "db">,
  shipId: string,
  deckId: string,
  { x0, y0, x1, y1 }: Rect,
) {
  const all = crates(ctx, shipId, deckId);
  const ids = new Set<string>();
  for (const { id } of all) {
    const at = ctx.db.inventoryContainer.id.find(id);
    if (!at || at.localX < x0 || at.localX > x1) continue;
    if (at.localY < y0 || at.localY > y1) continue;
    for (const above of [id, ...findStackedCargoAbove(id, all)]) ids.add(above);
  }
  return all.filter(({ id }) => ids.has(id));
}

/** Move these crates somewhere else, or fail as a whole. It tries many places,
 * which takes over a second: for operators only. Nothing that could be
 * reached before is out of reach after it. */
export function stowCrates(
  ctx: Context,
  instance: InstanceRow,
  deckId: string,
  ids: readonly string[],
  /** Places of the new line where a person must be able to stand. */
  access: readonly (readonly [number, number])[],
) {
  const { db } = ctx;
  const doc = shipPrefabBinding(db, instance.id)?.doc;
  const deck = db.constructionDeck.id.find(deckId);
  if (!ids.length || !doc || !deck) return;
  const grids = prefabCargoGrids(doc, Math.round(deck.elevation / 3));
  const ground = crates(ctx, instance.id, deckId).filter(
    ({ id, baseZM }) => ids.includes(id) && !baseZM,
  );
  const sizeOf = (row: (typeof ground)[number]) =>
    cargoFootprintForRotation(
      cargoContainerSpec(row.sizeClass)!,
      row.quarterTurns,
    )!;
  const area = (row: (typeof ground)[number]) => {
    const { width, height } = sizeOf(row);
    return width * height;
  };
  // The widest ones first, they are the hardest to place.
  ground.sort((a, b) => area(b) - area(a) || (a.id < b.id ? -1 : 1));
  const usable = usableNow(ctx, instance, deckId);
  const moving = new Set(ids.map((id) => `cargo:${id}`));
  for (const base of ground) {
    const all = crates(ctx, instance.id, deckId);
    const above = findStackedCargoAbove(base.id, all);
    const stack = all.filter(({ id }) => id === base.id || above.includes(id));
    const { width, height } = sizeOf(base);
    const spots: [number, number][] = [];
    for (const { rect } of grids)
      for (let x = rect[0]; x <= rect[2] - width; x += 0.5)
        for (let y = rect[1]; y <= rect[3] - height; y += 0.5)
          if (x !== base.x || y !== base.y) spots.push([x, y]);
    // Against the hull, so that the way through the hold stays open; then near.
    const inward = ([, y]: [number, number]) => -Math.abs(y + height / 2);
    const far = ([x, y]: [number, number]) =>
      Math.hypot(x - base.x, y - base.y);
    spots.sort((a, b) => inward(a) - inward(b) || far(a) - far(b));
    const old = stack.map(({ id }) => ({
      container: db.inventoryContainer.id.find(id),
      scope: db.inventoryContainerScope.containerId.find(id),
    }));
    const placed = spots.some(([x, y]) => {
      try {
        shiftCargoContainers(ctx, stack, [x - base.x, y - base.y]);
        const frame = constructionCollision(ctx, instance, deckId);
        const at = { shipId: instance.id, deckId };
        const now = access.every(([x, y]) =>
          canOccupyDeck(frame, { ...at, position: [x, y] }, CREW_RADIUS_M),
        )
          ? usableNow(ctx, instance, deckId)
          : new Set<string>();
        moving.delete(`cargo:${base.id}`);
        if (
          now.has(`cargo:${base.id}`) &&
          [...usable].every((id) => now.has(id) || moving.has(id))
        )
          return true;
      } catch (error) {
        if (!(error instanceof SenderError)) throw error;
      }
      for (const row of stack) db.shipCargoContainer.id.update(row);
      for (const { container, scope } of old) {
        if (container) db.inventoryContainer.id.update(container);
        if (scope) db.inventoryContainerScope.containerId.update(scope);
      }
      return false;
    });
    if (!placed)
      throw new SenderError(
        "No room for the crates that stand there: move them away first",
      );
  }
}
