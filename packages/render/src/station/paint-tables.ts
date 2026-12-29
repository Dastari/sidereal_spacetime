/**
 * Shared pure paint tables for stations plus section/circuit row lookup.
 */
import type { StationPlan, StationRoom } from "@sidereal/content/station-plan";
import { stationCircuits } from "@sidereal/sim/station-failing-power";
import { stationSections } from "@sidereal/sim/station-sections";
import { stationKitFaction } from "../station-kit/paints";
import {
  STATION_PALETTE_ROWS as ROWS,
  STATION_TABLE_BLOCKS,
} from "./geometry-core";
import { roomPaints, stationPaletteRow } from "./paint-tables-core";

export {
  GLOWING_SLOTS,
  STATION_OUTSIDE_ROW,
  STATION_TABLE_BLOCK_BYTES,
  buildStationPaintTables,
  markStationLamps,
  roomPaints,
  stationPaletteRow,
  stationWingRow,
  type StationPaintTables,
} from "./paint-tables-core";

/** Block of the paint table for a power section; 0 for one that has none. */
export function sectionBlock(plan: StationPlan, section?: string) {
  const at = [...(stationSections(plan)?.sections.keys() ?? [])].findIndex(
    (id) => id === section,
  );
  return at + 1 < STATION_TABLE_BLOCKS ? at + 1 : 0;
}

/** Blocks after those of the sections, for lamp circuits that sag by themselves. */
export function circuitBlocks(plan: StationPlan) {
  const from = (stationSections(plan)?.sections.size ?? 0) + 1;
  return new Map(
    stationCircuits(plan)
      .circuits.slice(0, Math.max(0, STATION_TABLE_BLOCKS - from))
      .map((circuit, i) => [circuit.id, { circuit, block: from + i }]),
  );
}

/** Row of the paint table for the inside of a room, in the block of its power
 * section. */
export function stationRoomRow(
  plan: StationPlan,
  {
    id,
    district,
    factionId,
    mood,
  }: Pick<StationRoom, "district" | "factionId" | "mood"> & { id?: string },
) {
  const wire =
      id === undefined ? undefined : stationCircuits(plan).ofRoom.get(id),
    block =
      ROWS *
      ((wire && circuitBlocks(plan).get(wire)?.block) ||
        sectionBlock(
          plan,
          id === undefined ? id : stationSections(plan)?.ofRoom.get(id),
        ));
  const faction = stationKitFaction(factionId),
    own = faction
      ? roomPaints(plan).findIndex(
          (p) =>
            p.district === district &&
            p.faction === faction &&
            p.lamp === mood?.lamp,
        )
      : -1;
  return (
    block +
    (own < 0 ? stationPaletteRow(plan, district) : plan.districts.length + own)
  );
}
