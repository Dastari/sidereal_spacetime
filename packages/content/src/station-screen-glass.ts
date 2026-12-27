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

/** Screens painted into the furniture itself. Centres come from the local
 * transforms in counters.py, living.py and control.py. The desk pair face
 * the operator, opposite the front edge of the furniture. */
export const DEVICE_GLASS = {
  "top.monitor": [
    {
      at: [0, -0.005, 0.326],
      widthM: 0.65,
      heightM: 0.36,
      leanDeg: 6.875,
      turn: 0,
    },
  ],
  "top.terminal": [
    {
      at: [-0.055, -0.083, 0.15],
      widthM: 0.19,
      heightM: 0.17,
      leanDeg: 32.275,
      turn: 0,
    },
  ],
  "headwall.medical.2": [
    {
      at: [0.67, -0.047, 1.14],
      widthM: 0.34,
      heightM: 0.22,
      leanDeg: 0,
      turn: 0,
    },
  ],
  "rack.news": [
    {
      at: [0.52, 0.012, 1.27],
      widthM: 0.64,
      heightM: 0.5,
      leanDeg: (0.22 * 180) / Math.PI,
      turn: 0,
    },
  ],
  "crane.desk": [
    { at: [0, 0.156, 1.21], widthM: 0.76, heightM: 0.34, leanDeg: 0, turn: 0 },
  ],
  island: [-1, 1].map((side) => ({
    at: [side * 2.355, 0, 0.917] as const,
    widthM: 0.84,
    heightM: 0.29,
    leanDeg: (Math.atan2(0.14, 0.38) * 180) / Math.PI,
    turn: side * 90,
  })),
  "monitor.medical": [
    {
      at: [0, 0.001, 1.379],
      widthM: 0.5,
      heightM: 0.36,
      leanDeg: 6.875,
      turn: 0,
    },
  ],
  "top.tablet": [
    {
      at: [0.08, -0.01, 0.023],
      widthM: 0.17,
      heightM: 0.124,
      leanDeg: 90,
      turn: (-0.2 * 180) / Math.PI,
    },
  ],
  "console.desk.2": [-0.48, 0.48].map((x) => ({
    // Centre on the shipped control.glb pane. The newer drawing raises it 17 cm.
    at: [x, -0.21345, 0.9389] as const,
    widthM: 0.81,
    heightM: 0.29,
    leanDeg: (0.2 * 180) / Math.PI,
    turn: 180,
  })),
} as const;

export function deviceGlasses(
  piece: string,
  [x, y, z]: readonly [number, number, number],
  turn: number,
) {
  if (!Object.hasOwn(DEVICE_GLASS, piece)) return [];
  const angle = (turn * Math.PI) / 180,
    cos = Math.cos(angle),
    sin = Math.sin(angle);
  return DEVICE_GLASS[piece as keyof typeof DEVICE_GLASS].map((g) => {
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
