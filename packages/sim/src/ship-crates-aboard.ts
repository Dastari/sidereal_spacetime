/**
 * Crates that stand in a room while the drones change the ship (#986). Nobody moves them but the
 * player, so a room, a wall or a machine cannot come where one stands.
 */
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type { BuildQueueStep } from "./ship-build-queue";
import { editVessel, PLAYER_PROFILE, vesselPieces } from "./vessel-edit";

type Rect = readonly [number, number, number, number];
/** One crate on the main deck, in metres of the plan. */
export interface CrateAboard {
  readonly label: string;
  readonly rect: Rect;
}

/** Where a crate can stand in this design. */
function standsIn(doc: ShipPrefabDocumentV1, catalog: PrefabComponentCatalog) {
  const taken = vesselPieces(doc, catalog)
      .filter((p) => p.kind === "part" || p.kind === "furniture")
      .map((p) => p.rect),
    rooms = doc.rooms.filter((r) => (r.deck ?? 0) === 0).map((r) => r.rect);
  return ([x0, y0, x1, y1]: Rect) =>
    rooms.some((r) => x0 >= r[0] && y0 >= r[1] && x1 <= r[2] && y1 <= r[3]) &&
    !taken.some(
      (r) =>
        x0 < r[2] - 0.01 &&
        x1 > r[0] + 0.01 &&
        y0 < r[3] - 0.01 &&
        y1 > r[1] + 0.01,
    );
}

/** A crate that stood well before and cannot stay with this change, in words for the player. */
export function crateInTheWay(
  crates: readonly CrateAboard[],
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): string | undefined {
  if (!crates.length) return undefined;
  const stood = standsIn(before, catalog),
    still = standsIn(after, catalog),
    crate = crates.find(({ rect }) => stood(rect) && !still(rect));
  return crate && `${crate.label} is in the way. Move it first`;
}

/** The same for the whole work, piece by piece: a room that comes out takes its floor along first. */
export function crateInTheWork(
  crates: readonly CrateAboard[],
  design: ShipPrefabDocumentV1,
  steps: readonly Pick<BuildQueueStep, "commands">[],
  catalog: PrefabComponentCatalog,
): string | undefined {
  if (!crates.length) return undefined;
  let standing = design;
  for (const { commands } of steps) {
    const edit = editVessel(standing, commands, {
      catalog,
      profile: PLAYER_PROFILE,
    });
    if (!edit.ok) return undefined;
    standing = edit.document;
    const problem = crateInTheWay(crates, design, standing, catalog);
    if (problem) return problem;
  }
  return undefined;
}
