/**
 * The glass of the screens that hang and stand on stations, for the camera pictures
 * and pages that the game puts on them. The numbers come from the drawings
 * (scripts/art_library/station_furnish/piece_facts.py), so a screen that is drawn
 * somewhere else takes its picture along.
 */
import type { StationFurnish } from "./station-furnish";
import type { StationPlan } from "./station-plan";
import file from "./station-screen-glass.v1.json";

export interface ScreenGlass {
  /** Middle of the glass, metres. It lies just before what is painted there. */
  readonly at: readonly [x: number, y: number, z: number];
  readonly widthM: number;
  readonly heightM: number;
  /** Tipped back, degrees. */
  readonly leanDeg: number;
  /** From the glass to the wall or the back of the thing. */
  readonly wallM: number;
}
/** By piece of furniture, in its own frame: it looks to -y, and z is from the floor. */
export const SCREEN_GLASS: Readonly<Record<string, ScreenGlass>> =
  file as unknown as Record<string, ScreenGlass>;

export interface PlacedGlass extends ScreenGlass {
  readonly piece: string;
  readonly deck: number;
  readonly room: string;
  /** The way it looks, clockwise from north, degrees. */
  readonly facingDeg: number;
}

/** A glass where it is on the station: metres of the wing, z from the deck's floor. */
export function placeGlass(
  piece: string,
  [x, y]: readonly [number, number],
  turnDeg: number,
) {
  const glass = SCREEN_GLASS[piece];
  if (!glass) return;
  const turn = (turnDeg * Math.PI) / 180,
    [cos, sin] = [Math.cos(turn), Math.sin(turn)],
    [a, b, z] = glass.at,
    mm = (v: number) => Math.round(v * 1000) / 1000;
  return {
    ...glass,
    at: [mm(x + a * cos - b * sin), mm(y + a * sin + b * cos), z] as const,
    facingDeg: (((180 - turnDeg) % 360) + 360) % 360,
  };
}

/** Every screen on the walls of a station, in the order of its furniture. */
export const stationGlass = (
  plan: Pick<StationPlan, "rooms">,
  furnish: StationFurnish,
): PlacedGlass[] =>
  plan.rooms.flatMap(({ id: room, deck }) =>
    (furnish.rooms[room] ?? []).flatMap(([piece, x, y, , turnDeg]) => {
      const glass = placeGlass(piece, [x, y], turnDeg);
      return glass ? [{ ...glass, piece, deck, room }] : [];
    }),
  );
