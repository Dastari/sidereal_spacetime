import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { addBill, shipMaterials } from "@sidereal/content/ship-materials";
import { vesselPieces, type VesselPiece } from "./vessel-edit";

type Bill = Record<string, number>;

/** What a shipyard does to turn one design into another (#985). Pure: the window shows what the
 * server will do. */
export interface ShipOrder {
  goesIn: VesselPiece[];
  comesOut: VesselPiece[];
  /** The same thing at another place, never paid for again. */
  moves: { from: VesselPiece; to: VesselPiece }[];
  stays: number;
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
