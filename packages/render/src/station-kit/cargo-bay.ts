/**
 * Which pieces make a large cargo bay: the mouth that a freighter stops in
 * front of, its tractor beams, the zone where crates land and the lights that
 * lead there. Only these bays have approach lights.
 *
 * Frame: the mouth runs from 0 to `width` along X on the wall line, the station
 * lies at +Y, the floor at 0. Turns are radians about Z, metres otherwise.
 */
import type { StationKit } from "./kit-file";

export interface CargoBayPiece {
  id: string;
  at: [number, number, number];
  turn: number;
  /** Over the bay: hidden with the roofs for somebody inside. */
  overhead?: boolean;
}
export interface CargoBayEmitter {
  id: string;
  /** Where the head is mounted. The beam leaves 1.3 m in front of it. */
  at: [number, number, number];
  /** At rest: 0 looks to -Y, away from the station. */
  turn: number;
  /** Radians it leans up; below 0 it looks down. */
  tilt: number;
}
export interface CargoBay {
  pieces: CargoBayPiece[];
  /** Heads `dock.tractor.head` belong here; code may turn them to a load. */
  emitters: CargoBayEmitter[];
  /** Strobes, to run while any beam works. */
  strobes: [number, number, number][];
  /** Low corner of each 4 x 4 m landing pad. */
  pads: [number, number][];
  /** Middle of each approach bar, the farthest first: light them in turn. */
  approach: [number, number, number][];
}
/** The narrowest mouth that a freighter can unload in front of. */
export const CARGO_BAY_MIN_WIDTH_M = 12;
const JAMB_M = 3,
  /** The floor of the room goes on below the pads; in its plane they flicker. */
  PAD_OVER_M = 0.004,
  FIRST_BAR_M = 13,
  BAR_STEP_M = 5.5;

export interface CargoBayOptions {
  /** Approach bars in front of the mouth. */
  bars?: number;
  /** Heads at the sides, on the wall and on booms that reach out. */
  arms?: boolean;
  booth?: boolean;
  /** Metres along the mouth where a head hangs; each goes to the nearest free
   * place under the header. None given: one in every second place. */
  yokes?: readonly number[];
  /** Where crates land: x0, y0, x1, y1. None given: beside the booth. */
  landing?: readonly [number, number, number, number];
}

export function cargoBay(
  kit: StationKit,
  /** Metres of the mouth, whole fours. */
  width: number,
  /** Metres from the wall line to the back wall. */
  depth: number,
  { bars = 4, arms = true, booth = true, yokes, landing }: CargoBayOptions = {},
): CargoBay {
  if (width < CARGO_BAY_MIN_WIDTH_M || width % 4)
    throw new Error(`A cargo bay cannot be ${width} m wide`);
  const bay: CargoBay = {
    pieces: [],
    emitters: [],
    strobes: [],
    pads: [],
    approach: [],
  };
  const put = (id: string, x: number, y: number, z = 0, overhead?: boolean) => {
    bay.pieces.push({
      id,
      at: [x, y, z],
      turn: 0,
      ...(overhead && { overhead }),
    });
    /** The sockets of the piece, in the frame of the bay. */
    return (name: string) => {
      const socket = kit.piece(id)?.sockets?.find((s) => s.name === name);
      if (!socket) throw new Error(`Station kit has no ${name} on ${id}`);
      return {
        at: [x + socket.at[0], y + socket.at[1], z + socket.at[2]] as [
          number,
          number,
          number,
        ],
        turn: socket.turn ?? 0,
        tilt: socket.tilt ?? 0,
      };
    };
  };
  for (const [side, x] of [
    ["l", -JAMB_M],
    ["r", width + JAMB_M],
  ] as const) {
    const on = put(`dock.cargo.jamb.${side}`, x, 0);
    bay.strobes.push(on("strobe").at);
    if (!arms) continue;
    bay.emitters.push({ id: `side.${side}`, ...on("emitter") });
    const arm = put(`dock.tractor.arm.${side}`, ...on("arm").at, true);
    bay.emitters.push({ id: `arm.${side}`, ...arm("emitter") });
  }
  const places = Array.from({ length: width / 4 }, (_, i) => i),
    taken: number[] = [];
  for (const at of yokes ?? places.filter((i) => i % 2).map((i) => i * 4 + 2)) {
    const off = (i: number) => Math.abs(i * 4 + 2 - at),
      free = places.filter((i) => !taken.includes(i));
    if (!free.length) throw new Error("More beams than the mouth has places");
    taken.push(free.reduce((a, b) => (off(b) < off(a) ? b : a)));
  }
  for (const i of places) {
    const on = put("dock.cargo.beam.4", i * 4, 0, 0, true);
    put("dock.cargo.sill.4", i * 4, 0);
    put("dock.cargo.field.4", i * 4, 0);
    if (taken.includes(i)) {
      const yoke = put("dock.tractor.yoke", ...on("yoke").at, true);
      bay.emitters.push({ id: `top.${taken.indexOf(i)}`, ...yoke("emitter") });
    }
  }
  // The booth stands in the left corner, so the pads begin beside it.
  const [x0, y0, x1, y1] = landing ?? [4, 4, width, depth - 2],
    [nx, ny] = [Math.floor((x1 - x0) / 4), Math.floor((y1 - y0) / 4)] as const,
    // In the middle of the zone, on whole metres of the floor grid.
    left = landing ? Math.round((x0 + x1) / 2 - nx * 2) : x0,
    front = landing ? Math.round((y0 + y1) / 2 - ny * 2) : y0;
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const at: [number, number] = [left + i * 4, front + j * 4];
      bay.pads.push(at);
      put("dock.cargo.pad.4", ...at, PAD_OVER_M);
    }
  if (booth) bay.strobes.push(put("dock.cargo.booth", 0.4, 1)("strobe").at);
  for (const at of bay.strobes) put("dock.strobe", ...at);
  for (const { at, turn } of bay.emitters)
    bay.pieces.push({ id: "dock.tractor.head", at, turn, overhead: true });
  for (let i = bars; i-- > 0;) {
    const at: [number, number, number] = [
      width / 2,
      -FIRST_BAR_M - i * BAR_STEP_M,
      0,
    ];
    bay.approach.push(at);
    put("dock.approach.bar", ...at);
  }
  return bay;
}
