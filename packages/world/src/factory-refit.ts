/** Production lines stay aboard while their ship is changed (#1486). */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { buildRooms, inBox } from "@sidereal/sim/factory-build";
import type { LineAboard } from "@sidereal/sim/ship-build-quote";
import type { ShipLock } from "@sidereal/sim/ship-refit-locks";
import { linesAfter } from "@sidereal/sim/factory-refit";
import { LINE_ABOARD } from "./factory-floor-space";
import { closeMachineBoxes, middleOf, settleLine } from "./factory-lines";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Kept = { id: string; shift: readonly [number, number] }[];

const stands = (room: string) =>
  `A production line stands in ${room}. Leave this room as it is, or take the line away first`;

/** The rooms that a line needs as they are, for the ship builder. */
export function locksOfLines(
  db: Context["db"],
  shipId: string,
  design: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): ShipLock[] {
  const lines = [...db.factoryLine.by_instance.filter(shipId)].map(middleOf);
  if (!lines.length) return [];
  return buildRooms(design, catalog)
    .filter((room) => lines.some(({ x, y }) => inBox(room, x, y)))
    .map(({ id, name }) => ({ room: id, inside: true, why: stands(name) }));
}

/** The lines themselves, for its picture. */
export const linesAboard = (db: Context["db"], shipId: string): LineAboard[] =>
  [...db.factoryLine.by_instance.filter(shipId)].flatMap(
    ({ id, designId, name, x, y, layoutJson }) => {
      const run = db.factoryRun.lineId.find(id);
      if (!run) return [];
      const { stateJson, stockJson } = run;
      return {
        ...{ id, designId, name, x, y, layoutJson, stateJson, stockJson },
        savedMicros: run.savedMicros.toString(),
      };
    },
  );

/** The lines of a ship and how far each moves with the new design, or a refusal
 * that names the room which would change around one. */
export function linesInDesign(
  ctx: Context,
  shipId: string,
  design: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): Kept {
  const lines = [...ctx.db.factoryLine.by_instance.filter(shipId)];
  if (!lines.length) return [];
  const found = linesAfter(
    { doc: design, catalog },
    { doc: after, catalog },
    lines.map((line) => ({ id: line.id, ...middleOf(line) })),
  );
  if ("changed" in found)
    throw new SenderError(
      found.changed
        ? stands(found.changed)
        : LINE_ABOARD[0]!.toUpperCase() + LINE_ABOARD.slice(1),
    );
  return found.kept.map(({ line, shift }) => ({ id: line.id, shift }));
}

/** Before the ship is taken apart. */
export function settleLines(ctx: Context, lines: Kept) {
  for (const { id } of lines) {
    if (!settleLine(ctx, id)) throw new SenderError("This line cannot go on");
    closeMachineBoxes(ctx, ctx.db.factoryLine.id.find(id)!, true);
  }
}

/** The lines stand in the changed ship. Returns the containers of their crates. */
export function moveLines(ctx: Context, shipId: string, lines: Kept): string[] {
  const { db } = ctx;
  const { revision } = db.constructionInstance.id.find(shipId)!;
  return lines.flatMap(({ id, shift: [dx, dy] }) => {
    const line = db.factoryLine.id.find(id)!;
    db.factoryLine.id.update({ ...line, x: line.x + dx, y: line.y + dy });
    const crates = [...db.factoryStore.by_line.filter(id)].map(
      (store) => store.containerId,
    );
    for (const crate of crates) {
      const box = db.inventoryContainer.id.find(crate)!;
      db.inventoryContainer.id.update({
        ...box,
        localX: box.localX + dx,
        localY: box.localY + dy,
      });
      for (const scope of [...db.inventoryContainerScope.by_root.filter(crate)])
        db.inventoryContainerScope.containerId.update({
          ...scope,
          instanceRevision: revision,
          accessX: scope.accessX + dx,
          accessY: scope.accessY + dy,
          revision: scope.revision + 1n,
        });
    }
    // Asks for its power again, from the ship as it is now.
    settleLine(ctx, id, () => {});
    return crates;
  });
}
