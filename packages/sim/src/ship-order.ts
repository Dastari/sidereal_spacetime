import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { addBill, shipMaterials } from "@sidereal/content/ship-materials";
import {
  vesselPieces,
  type VesselCommand,
  type VesselPiece,
} from "./vessel-edit";

type Bill = Record<string, number>;

/** What a shipyard does to turn one design into another (#985). Pure: the window shows what the
 * server will do. */
export interface ShipOrder {
  goesIn: VesselPiece[];
  comesOut: VesselPiece[];
  /** The same thing at another place, never paid for again. */
  moves: { from: VesselPiece; to: VesselPiece }[];
  stays: number;
  /** Pieces that got another ID on the way, such as one taken out and put in again. They are the
   * same thing, with all that is in it. */
  renamed: { from: string; to: string }[];
  /** Material of walls, floors, furniture and paint that is needed on top, and that is left over. */
  needs: Bill;
  left: Bill;
}

const samePlace = (a: VesselPiece, b: VesselPiece) =>
  a.at[0] === b.at[0] &&
  a.at[1] === b.at[1] &&
  a.turn === b.turn &&
  a.on === b.on;

export function shipOrder(
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): ShipOrder {
  const old = new Map(vesselPieces(before, catalog).map((p) => [p.id, p]));
  const order: ShipOrder = {
    goesIn: [],
    comesOut: [],
    moves: [],
    stays: 0,
    renamed: [],
    needs: {},
    left: {},
  };
  const fresh: VesselPiece[] = [];
  for (const to of vesselPieces(after, catalog)) {
    const from = old.get(to.id);
    if (from?.what !== to.what) {
      fresh.push(to);
      continue;
    }
    old.delete(to.id);
    if (samePlace(from, to)) order.stays++;
    else order.moves.push({ from, to });
  }
  // One that was taken out is used again before the yard gets a new one.
  for (const to of fresh) {
    const from = [...old.values()].find((p) => p.what === to.what);
    if (!from) {
      order.goesIn.push(to);
      continue;
    }
    old.delete(from.id);
    order.renamed.push({ from: from.id, to: to.id });
    if (samePlace(from, to)) order.stays++;
    else order.moves.push({ from, to });
  }
  order.comesOut = [...old.values()];
  const change = addBill(
    { ...shipMaterials(after, catalog).built },
    shipMaterials(before, catalog).built,
    -1,
  );
  for (const [id, n] of Object.entries(change))
    if (n > 0) order.needs[id] = n;
    else order.left[id] = -n;
  return order;
}

/** The shortest way from one design to the other, for the server. All that somebody tried in
 * between is not told, so many steps still fit into one order. */
export function orderCommands(
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): VesselCommand[] {
  const old = new Map(vesselPieces(before, catalog).map((p) => [p.id, p]));
  const now = vesselPieces(after, catalog);
  const kept = new Set(now.map((p) => p.id));
  const commands: VesselCommand[] = [];
  const later: VesselCommand[] = [];
  const spot = (p: VesselPiece) => ({
    at: p.at,
    ...(p.turn && p.kind !== "roof" ? { turn: p.turn } : {}),
    ...(p.on === undefined ? {} : { on: p.on }),
  });
  const gone = [...old.values()].filter((p) => !kept.has(p.id));
  for (const to of now) {
    const from = old.get(to.id);
    if (from) {
      if (!samePlace(from, to))
        commands.push({ do: "move", id: to.id, ...spot(to) });
      continue;
    }
    // What belongs to the hull can only make room for another one.
    const out = gone.findIndex(
      (p) => p.kind === to.kind && samePlace(p, to) && p.kind !== "furniture",
    );
    if (out >= 0)
      commands.push({
        do: "replace",
        id: gone.splice(out, 1)[0]!.id,
        newId: to.id,
        what: to.what,
      });
    else later.push({ do: "place", id: to.id, what: to.what, ...spot(to) });
  }
  // Hull tile additions run before new exterior pieces; removals run after pieces leave those tiles (#940).
  const hullOf = (doc: ShipPrefabDocumentV1) =>
    doc.volumes.find((v) => v.kind === "hull" && v.deck === 0)?.tiles ?? [];
  const beforeCells = new Set(hullOf(before).map((t) => `${t.x},${t.y}`));
  const afterCells = new Set(hullOf(after).map((t) => `${t.x},${t.y}`));
  const hullAdds: VesselCommand[] = hullOf(after)
    .filter((t) => !beforeCells.has(`${t.x},${t.y}`))
    .map((t): VesselCommand => ({ do: "hull-add", cell: [t.x, t.y] }));
  const hullRemovals: VesselCommand[] = hullOf(before)
    .filter((t) => !afterCells.has(`${t.x},${t.y}`))
    .map((t): VesselCommand => ({ do: "hull-remove", cell: [t.x, t.y] }));
  // The chair goes before its helm, which would take it along, and a bunk last: people wake beside
  // one, so another has to stand there first.
  const isBunk = (p: VesselPiece) => (catalog.get(p.what)?.berths ?? 0) > 0;
  const remove = (pieces: VesselPiece[]) =>
    pieces.map(({ id }): VesselCommand => ({ do: "remove", id }));
  return [
    ...hullAdds,
    ...remove(gone.filter((p) => p.kind === "furniture")),
    ...remove(gone.filter((p) => p.kind !== "furniture" && !isBunk(p))),
    ...commands,
    ...later,
    ...remove(gone.filter(isBunk)),
    ...hullRemovals,
  ];
}
