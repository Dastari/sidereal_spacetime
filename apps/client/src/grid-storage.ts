import type { DbConnection } from "@sidereal/net";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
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
      crate.shipId === shipId &&
      !crate.sealed &&
      plan.onGrid(decks.get(crate.deckId), crate),
  );
}

/** What a placed crate, tank or locker is: its name, where it stands and what it
 * holds, and whether drones, beams and shops reach it there (#1241). */
export function cargoCard(db: DbConnection["db"], placementId: string) {
  const id = placementId.replace(/^cargo:/, ""),
    row = [...db.ownShipCargoContainers.iter()].find((r) => r.id === id);
  if (!row) return;
  const spec = cargoContainerSpec(row.sizeClass),
    plan = shipPlan(db, row.shipId),
    deck = [...db.ownConstructionDecks.iter()].find((d) => d.id === row.deckId),
    room = plan?.roomAt(deck, row),
    freight = spec?.mountKind === "floor" && plan,
    onGrid = freight && plan.onGrid(deck, row);
  return {
    name: row.label,
    ...(spec && {
      schematic: {
        widthM: spec.footprintCellsX,
        depthM: spec.footprintCellsY,
        heightM: spec.heightM,
      },
    }),
    ...(row.sealed
      ? {
          about:
            "It is sealed. Give the haul up in your quest list to open it: the deposit is then gone.",
        }
      : freight &&
        !onGrid && {
          about:
            "Drones, beams and shops only reach storage that stands on a cargo grid.",
        }),
    stats: [
      ...(room ? [{ label: "Room", value: room }] : []),
      ...(spec?.slotCount
        ? [
            {
              label: "Holds",
              value: `${spec.slotCount} slots · ${spec.maxMassKg} kg`,
            },
          ]
        : []),
      ...(freight
        ? [{ label: "Cargo grid", value: onGrid ? "On the grid" : "Not on it" }]
        : []),
    ],
  };
}
