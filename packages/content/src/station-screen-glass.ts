/**
 * The glass of the screens that hang and stand on stations, for the camera pictures
 * and pages that the game puts on them. The numbers come from the drawings
 * (scripts/art_library/station_furnish/piece_facts.py), so a screen that is drawn
 * somewhere else takes its picture along.
 */
import { MODEL_GLASS } from "./model-glass";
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

interface DeviceGlass extends Omit<ScreenGlass, "wallM"> {
  /** The way it looks: 0 to the front of the furniture, 180 to its operator. */
  readonly turn: number;
}
/** Where a screen of a model is (#3345), as the middle of its glass. */
function screensOf(piece: string): DeviceGlass[] {
  return MODEL_GLASS[piece]!.filter(({ use }) => use === "screen").map(
    ({ a, b, low, high, leanDeg = 0 }) => {
      const [x, y] = [b[0] - a[0], b[1] - a[1]],
        widthM = Math.hypot(x, y),
        lean = (leanDeg * Math.PI) / 180,
        back = ((high - low) * Math.tan(lean)) / 2 / widthM;
      return {
        at: [
          (a[0] + b[0]) / 2 - y * back,
          (a[1] + b[1]) / 2 + x * back,
          (low + high) / 2,
        ],
        ...{ widthM, heightM: (high - low) / Math.cos(lean), leanDeg },
        turn: (Math.atan2(y, x) * 180) / Math.PI,
      };
    },
  );
}
/** Screens painted into the furniture itself that the game puts a page on. */
export const DEVICE_GLASS = {
  "top.monitor": screensOf("top.monitor"),
  "top.terminal": screensOf("top.terminal"),
  "headwall.medical.2": screensOf("headwall.medical.2"),
  "rack.news": screensOf("rack.news"),
  "crane.desk": screensOf("crane.desk"),
  island: screensOf("island"),
  "monitor.medical": screensOf("monitor.medical"),
  "console.desk.2": screensOf("console.desk.2"),
  // It lies flat on a table and is turned, so nobody finds its corners by the way it looks.
  "top.tablet": [
    {
      at: [0.08, -0.01, 0.023],
      ...{ widthM: 0.17, heightM: 0.124, leanDeg: 90 },
      turn: (-0.2 * 180) / Math.PI,
    },
  ],
} satisfies Record<string, readonly DeviceGlass[]>;
export function deviceGlasses(
  piece: string,
  [x, y, z]: readonly [number, number, number],
  turn: number,
) {
  if (!Object.hasOwn(DEVICE_GLASS, piece)) return [];
  const angle = (turn * Math.PI) / 180,
    cos = Math.cos(angle),
    sin = Math.sin(angle);
  const glasses: readonly DeviceGlass[] =
    DEVICE_GLASS[piece as keyof typeof DEVICE_GLASS];
  return glasses.map((g) => {
    const [a, b, h] = g.at;
    return {
      widthM: g.widthM,
      heightM: g.heightM,
      leanDeg: g.leanDeg,
      at: [x + a * cos - b * sin, y + a * sin + b * cos, z + h] as const,
      facingDeg: (((180 - turn - g.turn) % 360) + 360) % 360,
    };
  });
}
