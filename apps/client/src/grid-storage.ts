import { isPlayerCargoSizeClass } from "@sidereal/content/cargo-containers";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import { AMMO_CRATE_LABEL, AMMO_CRATE_SIZES } from "@sidereal/sim/ammo-crate";
import { AMMO_MAGAZINE_KIND } from "@sidereal/sim/ship-ammo-store";
import { HOLD_REFUSAL } from "@sidereal/sim/salvage";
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

/** At the helm only the owner knows every placement. Contents and policies
 * are in reach much less often. Leave uncertain decisions to the server. */
export function salvageHold(db: DbConnection["db"], shipId: string) {
  const plan = shipPlan(db, shipId);
  if (!plan?.isPrefab) return;
  const decks = new Map(
    [...db.ownConstructionDecks.iter()].map((d) => [d.id, d]),
  );
  const crates = [...db.ownShipCargoContainers.iter()].filter(
    (c) =>
      c.shipId === shipId &&
      !c.sealed &&
      isPlayerCargoSizeClass(c.sizeClass) &&
      cargoContainerSpec(c.sizeClass)?.freightKind === "dry" &&
      plan.onGrid(decks.get(c.deckId), c),
  );
  if (!crates.length) return { all: HOLD_REFUSAL.missing };
  const reachable = new Set(
    [...db.ownReachableCargoContainers.iter()].map((c) => c.id),
  );
  const racks = new Set(
    [...db.ownReachableCargoSlotPolicies.iter()]
      .filter((p) => p.fixtureKind === AMMO_MAGAZINE_KIND)
      .map((p) => p.containerId),
  );
  // The upgrade labels its magazines. Prefer actual policy whenever in reach.
  const ordinary = crates.filter(
    (c) =>
      !racks.has(c.id) &&
      (reachable.has(c.id) ||
        c.label !== AMMO_CRATE_LABEL ||
        !AMMO_CRATE_SIZES.some((size) => size === c.sizeClass)),
  );
  if (!ordinary.length) return { ore: HOLD_REFUSAL.ammo };
  if (!ordinary.every((c) => reachable.has(c.id))) return;
  const items = [...db.ownReachableCargoItems.iter()];
  let heavy = false;
  for (const c of ordinary) {
    let cells = c.slotCount,
      kg = c.maxMassKg,
      openStack = false;
    for (const item of items) {
      if (item.containerId !== c.id) continue;
      const def = itemDefinitionOf(item);
      if (!def) return;
      cells -= def.width * def.height;
      kg -= def.massKg * item.quantity;
      if (item.quantity < (def.maxStack ?? 1)) openStack = true;
    }
    if (kg <= 1e-8) heavy = true;
    else if (cells > 0 || openStack) return;
  }
  return { ore: heavy ? HOLD_REFUSAL.weight : HOLD_REFUSAL.space };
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
    ...(row.sizeClass === "ship-part-box"
      ? {
          about: onGrid
            ? "Keep this part boxed on the cargo grid. Fit it with Build on this station."
            : "Move this boxed part onto a cargo grid to fit it with Build on this station.",
        }
      : row.sealed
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
      ...(row.sizeClass === "ship-part-box"
        ? [{ label: "Mass", value: row.maxMassKg + " kg" }]
        : spec?.slotCount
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
