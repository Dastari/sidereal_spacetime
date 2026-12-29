/** Crates that a station's tractor beams hold now (issue #490), and sealed ones (#1438). Every rule that
 * opens, moves, takes or puts something on a crate asks here first. No other imports, so that any module can use it. */
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "@sidereal/sim/cargo-containers";

type Jobs = {
  salvageIntake?: {
    by_ship: { filter(id: string): Iterable<{ transfer: string }> };
  };
  crewCarry?: { subjectId: { find(id: string): unknown } };
  shipHoldCrane?: {
    containerId: { find(id: string): unknown };
    shipId: {
      find(id: string):
        | {
            deckId: string;
            x: number;
            y: number;
            width: number;
            height: number;
          }
        | null
        | undefined;
    };
  };
  stationHaul?: { by_container?: { filter(id: string): Iterable<unknown> } };
  stationBeamJob?: {
    containerId?: {
      find(id: string): { containerId: string } | null | undefined;
    };
    by_ship?: {
      filter(shipId: string): Iterable<{
        containerId: string;
        deckId: string;
        sizeClass: string;
        deckX: number;
        deckY: number;
        deckTurns: number;
      }>;
    };
  };
};

export const CRATE_IN_BEAM = "Somebody, a crane or a tractor beam holds this";
/** In the arms of somebody: its rows still say where it stood before (crew-carry.ts). */
export const inSomeonesArms = (db: unknown, subjectId: string) =>
  !!(db as Jobs).crewCarry?.subjectId.find(subjectId);
export const crateInStationBeam = (db: unknown, containerId: string) =>
  inSomeonesArms(db, containerId) ||
  !!(db as Jobs).stationBeamJob?.containerId?.find(containerId) ||
  !!(db as Jobs).shipHoldCrane?.containerId.find(containerId);

export const CRATE_SEALED =
  "This crate is sealed. Give the haul up in the quest list to open it: the deposit is then gone";
/** It belongs to a haul between two stations. It can be moved and lost, but not opened or used. */
export function crateSealed(db: unknown, containerId: string) {
  const rows = (db as Jobs).stationHaul?.by_container?.filter(containerId);
  for (const _ of rows ?? []) return true;
  return false;
}

/** This floor is kept for a crate in the beams: the one it left, or the one it comes to. */
export function placeKeptForBeam(
  db: unknown,
  shipId: string,
  deckId: string,
  at: { x: number; y: number; width: number; height: number },
  checking?: { x: number; y: number },
): boolean {
  for (const route of (db as Jobs).salvageIntake?.by_ship.filter(shipId) ??
    []) {
    if (!route.transfer) continue;
    const floor = JSON.parse(route.transfer).floor;
    if (
      floor?.deckId === deckId &&
      !(checking?.x === floor.x && checking?.y === floor.y) &&
      at.x < floor.x + 1 &&
      at.x + at.width > floor.x &&
      at.y < floor.y + 1 &&
      at.y + at.height > floor.y
    )
      return true;
  }
  const lift = (db as Jobs).shipHoldCrane?.shipId.find(shipId);
  if (
    lift &&
    lift.deckId === deckId &&
    at.x < lift.x + lift.width &&
    at.x + at.width > lift.x &&
    at.y < lift.y + lift.height &&
    at.y + at.height > lift.y
  )
    return true;
  for (const job of (db as Jobs).stationBeamJob?.by_ship?.filter(shipId) ??
    []) {
    const spec = job.deckId === deckId && cargoContainerSpec(job.sizeClass),
      size = spec && cargoFootprintForRotation(spec, job.deckTurns);
    if (
      size &&
      at.x < job.deckX + size.width &&
      at.x + at.width > job.deckX &&
      at.y < job.deckY + size.height &&
      at.y + at.height > job.deckY
    )
      return true;
  }
  return false;
}
