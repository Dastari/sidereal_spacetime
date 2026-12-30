import { SHIP_LAMPS, shipLampModel } from "@sidereal/content/ship-lamps";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import {
  authoredInteriorComponentPiece,
  TEMPLATE_OBJECT_PIECES,
} from "./authored-template-objects";
import {
  fixtureModel,
  fleetBytes,
  fleetModel,
  fleetUrl,
} from "./fleet-components";
import { partLookUrl, partsWithLook } from "./part-looks";

function shipModelPins(
  plan: Pick<ShipPrefabDocumentV1, "mounts" | "fixtures">,
) {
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
  return { machines, furniture };
}

/** Fetch and verify pinned fleet bytes off the main thread while on the roster
 * or during the departure beam so world startup hits warm verified RAM buffers. */
export function warmShipModelPins(
  plan: Pick<ShipPrefabDocumentV1, "mounts" | "fixtures">,
) {
  const { machines, furniture } = shipModelPins(plan);
  const seen = new Set<string>();
  for (const pin of [...machines, ...furniture]) {
    if (seen.has(pin.sha256)) continue;
    seen.add(pin.sha256);
    void fleetBytes(pin.sha256, pin.bytes).catch(() => {});
  }
}

/** Non-fleet models (looks and lamps) for `fetchAhead` when fleet bytes are
 * already being fetched and SHA-256 verified by `warmShipModelPins`. */
export function shipNonFleetModelUrls(
  plan: Pick<ShipPrefabDocumentV1, "mounts" | "fixtures">,
): string[] {
  const { machines } = shipModelPins(plan);
  return [
    ...new Set([
      ...machines
        .filter(({ id }) => partsWithLook.has(id))
        .map(({ id }) => partLookUrl(id)),
      ...plan.mounts
        .filter(({ component }) => component in SHIP_LAMPS)
        .map(({ component }) => shipLampModel(component)),
    ]),
  ];
}

/** The models of the machines and the furniture in the plan of a ship, to be asked for together
 * (`fetchAhead`). The view asks for them again, group after group, and has the last word. */
export function shipModelUrls(
  plan: Pick<ShipPrefabDocumentV1, "mounts" | "fixtures">,
): string[] {
  const { machines, furniture } = shipModelPins(plan);
  return [
    ...new Set([
      ...[...machines, ...furniture].map(({ sha256 }) => fleetUrl(sha256)),
      ...shipNonFleetModelUrls(plan),
    ]),
  ];
}
