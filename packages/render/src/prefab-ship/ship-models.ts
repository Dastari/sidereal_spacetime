import { SHIP_LAMPS, shipLampModel } from "@sidereal/content/ship-lamps";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import {
  authoredInteriorComponentPiece,
  TEMPLATE_OBJECT_PIECES,
} from "./authored-template-objects";
import { fixtureModel, fleetModel, fleetUrl } from "./fleet-components";
import { partLookUrl, partsWithLook } from "./part-looks";

/** The models of the machines and the furniture in the plan of a ship, to be asked for together
 * (`fetchAhead`). The view asks for them again, group after group, and has the last word. */
export function shipModelUrls(
  plan: Pick<ShipPrefabDocumentV1, "mounts" | "fixtures">,
): string[] {
  const machines = plan.mounts.flatMap(
      ({ component }) => fleetModel(component) ?? [],
    ),
    furniture = [
      ...(plan.fixtures ?? []).map(
        ({ design }) => TEMPLATE_OBJECT_PIECES[design],
      ),
      // A console has its operator's side from the furniture.
      ...plan.mounts
        .filter(({ component }) => component.startsWith("console."))
        .map(({ component }) =>
          authoredInteriorComponentPiece(component, true),
        ),
    ].flatMap((piece) => fixtureModel(piece) ?? []);
  return [
    ...new Set([
      ...[...machines, ...furniture].map(({ sha256 }) => fleetUrl(sha256)),
      ...machines
        .filter(({ id }) => partsWithLook.has(id))
        .map(({ id }) => partLookUrl(id)),
      ...plan.mounts
        .filter(({ component }) => component in SHIP_LAMPS)
        .map(({ component }) => shipLampModel(component)),
    ]),
  ];
}
