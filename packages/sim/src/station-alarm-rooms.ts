/**
 * Where the alarm of a station is seen and heard (#879). The server says only where something
 * happened; its light and its siren go on in the parts of the station that sound reaches from there.
 * Light follows the power sections: one circuit switches all lamps of a section.
 */
import { createSoundPaths, stationSoundPlan } from "./sound-path";
import { stationSections } from "./station-sections";
import type { CompiledStation } from "./station-structure";

/** A section this near to the place, along open ways, goes on with it (m). Sections are large, so
 * this is the one where it happened and those next door. */
export const ALARM_REACH_M = 12;

export interface StationAlarmPlace {
  deck: number;
  x: number;
  y: number;
}
export interface StationAlarmReach {
  sections: ReadonlySet<string>;
  rooms: ReadonlySet<string>;
}

/** Once for each alarm: its place does not move while it is on. */
export function stationAlarmReach(
  station: CompiledStation,
  { deck, x, y }: StationAlarmPlace,
): StationAlarmReach {
  const ofRoom =
      stationSections(station.plan)?.ofRoom ?? new Map<string, string>(),
    sections = new Set<string>(),
    sound = stationSoundPlan(station),
    paths = createSoundPaths(sound);
  const add = (room = "") => {
    const section = ofRoom.get(room);
    if (section) sections.add(section);
  };
  // Doors count as open: people run through them.
  paths.listen({ deck, x, y }, () => 0);
  add(station.roomAt(deck, x, y)?.id);
  for (const { id, rooms } of sound.gaps)
    if ((paths.door(id)?.metres ?? Infinity) <= ALARM_REACH_M)
      rooms.forEach(add);
  return {
    sections,
    rooms: new Set(
      [...ofRoom].flatMap(([room, section]) =>
        sections.has(section) ? [room] : [],
      ),
    ),
  };
}
