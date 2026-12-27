/** The one free ship of an account whose material counts, and the ones that keep theirs (#988). */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import {
  addBill,
  SHIP_MATERIAL_PRICE,
  shipMaterials,
} from "@sidereal/content/ship-materials";
import { shipPart } from "@sidereal/content/ship-part-items";
import { settleShipIssue } from "@sidereal/sim/ship-issue";
import type world from "./index";
import { shipPrefabBinding } from "./ship-logic";

type Context = Pick<ReducerCtx<InferSchema<typeof world>>, "db">;
type Bill = Record<string, number>;

/** What a further free ship keeps ready for its next change (#988); nothing for any other ship. */
export function keptWithShip(
  { db }: Pick<ViewCtx<InferSchema<typeof world>>, "db">,
  shipId: string,
): Bill {
  const row = db.shipIssue?.shipId.find(shipId);
  return row ? JSON.parse(row.keptJson) : {};
}
const materialOf = (ship: ReturnType<typeof shipPrefabBinding>) => {
  const { built, parts } = shipMaterials(ship!.doc, ship!.catalog);
  return addBill({ ...built }, parts);
};
/** The account has a ship already: this one gives no material away. */
export function noteShipIssue({ db }: Context, shipId: string) {
  db.shipIssue.insert({
    shipId,
    issuedJson: JSON.stringify(materialOf(shipPrefabBinding(db, shipId))),
    keptJson: "{}",
  });
}
/** Takes from what lies ready for this ship, as far as it goes. */
export function takeKept({ db }: Context, shipId: string, bill: Bill): Bill {
  const row = db.shipIssue?.shipId.find(shipId);
  if (!row || row.keptJson === "{}") return {};
  const kept: Bill = JSON.parse(row.keptJson),
    taken: Bill = {};
  for (const [id, n] of Object.entries(bill)) {
    const take = Math.min(n, kept[id] ?? 0);
    if (take > 0) addBill(taken, { [id]: take });
  }
  if (!Object.keys(taken).length) return taken;
  addBill(kept, taken, -1);
  db.shipIssue.shipId.update({ ...row, keptJson: JSON.stringify(kept) });
  return taken;
}
/** What the owner gets of `back`, once the ship is changed. The rest stays with the ship. */
export function ownersPart(
  { db }: Context,
  shipId: string,
  back: Readonly<Bill>,
  /** Set aside for the rest of the work. */
  reserved: Readonly<Bill> = {},
): Bill {
  const row = db.shipIssue?.shipId.find(shipId);
  if (!row) return { ...back };
  // Ammunition and the like is no material of a ship.
  const goods = Object.entries(back),
    ofShip = ([id]: [string, number]) =>
      id in SHIP_MATERIAL_PRICE || !!shipPart(id);
  const settled = settleShipIssue(
    { issued: JSON.parse(row.issuedJson), kept: JSON.parse(row.keptJson) },
    {
      built: materialOf(shipPrefabBinding(db, shipId)),
      reserved,
      back: Object.fromEntries(goods.filter(ofShip)),
    },
  );
  const issuedJson = JSON.stringify(settled.issued),
    keptJson = JSON.stringify(settled.kept);
  if (issuedJson !== row.issuedJson || keptJson !== row.keptJson)
    db.shipIssue.shipId.update({ ...row, issuedJson, keptJson });
  return {
    ...Object.fromEntries(goods.filter((g) => !ofShip(g))),
    ...settled.back,
  };
}
