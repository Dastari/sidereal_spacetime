/** Crates that a station's tractor beams hold now (issue #490). Every rule that opens, moves, takes or
 * puts something on a crate asks here first. No other imports, so that any module can use it. */
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "@sidereal/sim/cargo-containers";

type Jobs = {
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

export const CRATE_IN_BEAM = "The station's beams hold this crate";
export const crateInStationBeam = (db: unknown, containerId: string) =>
  !!(db as Jobs).stationBeamJob?.containerId?.find(containerId);

/** This floor is kept for a crate in the beams: the one it left, or the one it comes to. */
export function placeKeptForBeam(
  db: unknown,
  shipId: string,
  deckId: string,
  at: { x: number; y: number; width: number; height: number },
): boolean {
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
