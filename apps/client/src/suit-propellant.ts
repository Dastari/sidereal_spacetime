import type { DbConnection } from "@sidereal/net";
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";

export const REFILL_SUIT_PROPELLANT = "refill-suit-propellant";

/**
 * The right-click card of a suit propellant tank, or undefined for any other selection. The
 * manifest row only names the fixture. Stock and reach come from the server's reachable view.
 */
export function suitPropellantSource(
  db: DbConnection["db"],
  placementId: string | undefined,
) {
  if (!placementId?.startsWith("cargo:")) return;
  const id = placementId.slice(6);
  const placed = [...db.ownShipCargoContainers.iter()].find((r) => r.id === id);
  if (placed?.sizeClass !== "suit-propellant-tank") return;
  const tank = [...db.ownReachableCargoContainers.iter()].find(
    (r) => r.id === id && r.kind === "liquid",
  );
  const suit = [...db.ownEvaSuit.iter()][0];
  const full =
    !!suit && suit.propellantKg >= EVA_SUIT_RESOURCES.maxPropellantKg - 1e-6;
  const empty = !!tank && tank.amountLitres <= 1e-6;
  return {
    name: placed.label,
    tank,
    suit,
    stats: [
      ...(tank
        ? [
            {
              label: "Stock",
              value: `${tank.amountLitres.toFixed(1)} / ${tank.capacityLitres} L`,
            },
          ]
        : []),
      ...(suit
        ? [
            {
              label: "Suit",
              value: `${suit.propellantKg.toFixed(1)} / ${EVA_SUIT_RESOURCES.maxPropellantKg} kg`,
            },
          ]
        : []),
    ],
    action: {
      id: REFILL_SUIT_PROPELLANT,
      label: empty
        ? "Propellant tank empty"
        : full
          ? "Suit propellant full"
          : "Refill suit propellant",
      enabled: !!tank && !!suit && !full && !empty,
    },
  };
}

/** Sends the revisions the player saw. The server decides the amount. */
export function refillSuitPropellant(
  connection: DbConnection,
  placementId: string | undefined,
  operationId: string,
) {
  const source = suitPropellantSource(connection.db, placementId);
  if (!source?.tank || !source.suit)
    throw Error("Move closer to the propellant tank.");
  return connection.reducers.refillSuitPropellant({
    containerId: source.tank.id,
    expectedContainerRevision: source.tank.revision,
    expectedSuitRevision: source.suit.revision,
    operationId,
  });
}
