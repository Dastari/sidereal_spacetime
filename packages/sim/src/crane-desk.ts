/** The control desks of the cranes of a station (#1823), for the client's offer and the server's check alike. */
import { stationPieceRows } from "@sidereal/content/station-things";
import { craneReaches } from "./crane";
import { craneOf, craneStore } from "./crane-work";
import { LINE_DESIGNS } from "./factory-line-designs";
import { placeFixture, type PlacedFixture } from "./station-armoury";
import type { CompiledStation } from "./station-structure";

export const CRANE_DESK_KIND = "crane-desk";
export interface CraneDesk {
  craneId: string;
  desk: PlacedFixture;
}
const known = new WeakMap<CompiledStation, readonly CraneDesk[]>();
/** One for each crane whose desk stands in its room. */
export function craneDesks(station: CompiledStation): readonly CraneDesk[] {
  let desks = known.get(station);
  if (!desks) {
    const { plan, furnish } = station;
    desks = (plan.cranes ?? []).flatMap(({ id, room, deck, wing, desk }) => {
      const row = stationPieceRows(furnish, room).find(
        (piece) => piece.id === desk,
      )?.row;
      if (!row) return [];
      const spot = {
        id: desk!,
        kind: CRANE_DESK_KIND,
        room,
        deck,
        wing,
        at: [row[1], row[2]],
        rotationDeg: row[4],
      } as Parameters<typeof placeFixture>[1];
      return [{ craneId: id, desk: placeFixture(plan, spot, furnish) }];
    });
    known.set(station, desks);
  }
  return desks;
}

export interface CraneStoreName {
  /** `<line design>/<store>`, as in the orders. */
  id: string;
  name: string;
  /** The line that it belongs to. */
  line: string;
}
/** The crates that a crane can serve. */
export function craneStores(
  station: CompiledStation,
  craneId: string,
): CraneStoreName[] {
  const crane = craneOf(station.plan, craneId);
  if (!crane) return [];
  return LINE_DESIGNS.filter(
    ({ place }) =>
      "planId" in place &&
      place.planId === station.plan.id &&
      place.room === crane.room,
  ).flatMap((design) =>
    design.crates.flatMap(({ store, name }) => {
      const id = `${design.id}/${store}`,
        found = craneStore(crane, id);
      return found && craneReaches(crane, found.at)
        ? [{ id, name, line: design.name }]
        : [];
    }),
  );
}
