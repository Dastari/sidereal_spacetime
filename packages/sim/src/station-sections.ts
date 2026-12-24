/**
 * Which switchboard feeds a room, door or lift, and what they get now. Server and
 * client ask the same function: it needs only the sections that are not normal.
 */
import type { StationPlan } from "@sidereal/content/station-plan";
import {
  stationServicesOf,
  type StationSection,
} from "@sidereal/content/station-services";
import { stationDockDeck } from "./station-structure";

/** mains: everything works. low: shops and machines are shed. emergency: no light
 * but the emergency lamps. off: this one machine is switched off or broken. */
export type StationPowerLevel = "mains" | "low" | "emergency" | "off";
/** A section that does not get everything. No row: mains. */
export interface StationSectionState {
  sectionId: string;
  level: StationPowerLevel;
  /** Doors and lifts have power. */
  motion: boolean;
  /** Server time of the last change, for lamps and door cells. */
  sinceMicros: bigint;
}
export interface StationPowerAnswer {
  level: StationPowerLevel;
  sinceMicros: bigint;
}
export interface StationSections {
  sections: ReadonlyMap<string, StationSection>;
  ofRoom: ReadonlyMap<string, string>;
  /** Both sides feed a door, so it stops only when both are dark. */
  ofDoor: ReadonlyMap<string, readonly string[]>;
  /** A lift hangs on the section of its dock deck stop, else its lowest one. */
  ofLink: ReadonlyMap<string, string>;
}
/** Reach of a hand from in front of a power console to its middle, metres. */
export const POWER_CONSOLE_REACH_M = 2.6;
export const STATION_DOOR_CELL_MICROS = 600_000_000n;

const known = new WeakMap<StationPlan, StationSections | null>();
/** Undefined for a station without installed services: everything has power. */
export function stationSections(
  plan: StationPlan,
): StationSections | undefined {
  let found = known.get(plan);
  if (found === undefined) {
    const services = stationServicesOf(plan.id, plan.revision);
    found = null;
    if (services) {
      const ofRoom = new Map(
        services.sections.flatMap(({ id, rooms }) =>
          rooms.map((room) => [room, id] as const),
        ),
      );
      // The open space over a hall belongs to the hall.
      for (const { id, kind, deck, rect } of plan.rooms)
        if (kind === "void" && !ofRoom.has(id)) {
          const x = (rect[0] + rect[2]) / 2,
            y = (rect[1] + rect[3]) / 2,
            hall = plan.rooms
              .filter(
                (r) =>
                  r.deck < deck &&
                  ofRoom.has(r.id) &&
                  x > r.rect[0] &&
                  x < r.rect[2] &&
                  y > r.rect[1] &&
                  y < r.rect[3],
              )
              .sort((a, b) => b.deck - a.deck)[0];
          if (hall) ofRoom.set(id, ofRoom.get(hall.id)!);
        }
      const dock = stationDockDeck(plan);
      found = {
        sections: new Map(services.sections.map((s) => [s.id, s])),
        ofRoom,
        ofDoor: new Map(
          plan.doors.map(({ id, a, b }) => [
            id,
            [...new Set([a, b].flatMap((room) => ofRoom.get(room) ?? []))],
          ]),
        ),
        ofLink: new Map(
          plan.links.flatMap(({ id, stops }) => {
            const stop =
                stops.find(({ deck }) => deck === dock) ??
                [...stops].sort((a, b) => a.deck - b.deck)[0],
              section = stop && ofRoom.get(stop.room);
            return section ? [[id, section] as const] : [];
          }),
        ),
      };
    }
    known.set(plan, found);
  }
  return found ?? undefined;
}

const MAINS: StationPowerAnswer = { level: "mains", sinceMicros: 0n };
/** THE question every lane asks. `state` finds the live row of a section. */
export function stationPowerAnswers(
  plan: StationPlan,
  state: (sectionId: string) => StationSectionState | undefined,
) {
  const sections = stationSections(plan);
  const motion = (ids: readonly string[]): StationPowerAnswer => {
    const rows = ids.map(state);
    if (!rows.length || rows.some((row) => !row || row.motion)) return MAINS;
    // Without power since the last of its feeds went.
    return {
      level: "emergency",
      sinceMicros: rows.reduce(
        (at, row) => (row!.sinceMicros > at ? row!.sinceMicros : at),
        0n,
      ),
    };
  };
  return {
    /** Lights, shops, consoles and signs of a room. Only "mains" serves shops
     * and machines; at "low" there is light. */
    room(roomId: string): StationPowerAnswer {
      const id = sections?.ofRoom.get(roomId),
        row = id === undefined ? undefined : state(id);
      return row ?? MAINS;
    },
    /** Moves by itself? After ten minutes without power its own cell is empty. */
    door: (doorId: string) =>
      motion(sections?.ofDoor.get(doorId.replace(/~b$/, "")) ?? []),
    link(linkId: string) {
      const id = sections?.ofLink.get(linkId);
      return motion(id === undefined ? [] : [id]);
    },
  };
}
export type StationPowerAnswers = ReturnType<typeof stationPowerAnswers>;
/** mains, or its own cell for ten minutes, or only the crank. */
export const stationDoorDrive = (
  answer: StationPowerAnswer,
  now: bigint,
): "mains" | "cell" | "crank" =>
  answer.level === "mains"
    ? "mains"
    : now - answer.sinceMicros < STATION_DOOR_CELL_MICROS
      ? "cell"
      : "crank";
