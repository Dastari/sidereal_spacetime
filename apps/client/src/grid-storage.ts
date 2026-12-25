import type { DbConnection } from "@sidereal/net";
import { cargoLayout } from "./cargo-service-layout";

let planOf: {
  documentJson: string;
  furnishingsJson?: string;
  layout: ReturnType<typeof cargoLayout>;
};
/** The plan of a ship, read once: tooltips and pictures ask for it on every frame. */
export function shipPlan(db: DbConnection["db"], shipId: string) {
  const instance = [...(db.ownConstructionInstances?.iter() ?? [])].find(
    (i) => i.id === shipId,
  );
  if (!instance) return;
  const { documentJson, furnishingsJson } = instance;
  if (
    planOf?.documentJson !== documentJson ||
    planOf.furnishingsJson !== furnishingsJson
  )
    planOf = {
      documentJson,
      furnishingsJson,
      layout: cargoLayout(documentJson, furnishingsJson),
    };
  return planOf.layout;
}

/** A crate of this ship stands on its cargo grid, where beams, drones and shops reach it (#1241). */
export function hasGridStorage(db: DbConnection["db"], shipId: string) {
  const plan = shipPlan(db, shipId);
  if (!plan) return false;
  const decks = new Map(
    [...db.ownConstructionDecks.iter()].map((d) => [d.id, d]),
  );
  return [...db.ownShipCargoContainers.iter()].some(
    (crate) =>
      crate.shipId === shipId && plan.onGrid(decks.get(crate.deckId), crate),
  );
}
