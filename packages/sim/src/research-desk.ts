/** The desk where a station lets people do research (#465), for the client's offer and the server's
 * check alike. */
import { RESEARCH_DESK, RESEARCH_ROOM } from "@sidereal/content/research";
import { stationPieceRows } from "@sidereal/content/station-things";
import { placeFixture, type PlacedFixture } from "./station-armoury";
import type { CompiledStation } from "./station-structure";

export const RESEARCH_DESK_KIND = "research-desk";
const desks = new WeakMap<CompiledStation, { desk?: PlacedFixture }>();
export function researchDesk(
  station: CompiledStation,
): PlacedFixture | undefined {
  let known = desks.get(station);
  if (!known) {
    const { plan, furnish } = station,
      room = plan.rooms.find(({ id }) => id === RESEARCH_ROOM),
      row = stationPieceRows(furnish, RESEARCH_ROOM).find(
        ({ id }) => id === RESEARCH_DESK,
      )?.row;
    known = {
      desk:
        room && row
          ? placeFixture(
              plan,
              {
                id: RESEARCH_DESK,
                kind: RESEARCH_DESK_KIND,
                room: room.id,
                deck: room.deck,
                wing: room.wing,
                at: [row[1], row[2]],
                rotationDeg: row[4],
              } as Parameters<typeof placeFixture>[1],
              furnish,
            )
          : undefined,
    };
    desks.set(station, known);
  }
  return known.desk;
}
