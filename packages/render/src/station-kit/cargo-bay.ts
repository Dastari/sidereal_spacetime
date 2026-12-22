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
  FIRST_BAR_M = 13,
  BAR_STEP_M = 5.5;

export function cargoBay(
  kit: StationKit,
  /** Metres of the mouth, whole fours. */
  width: number,
  /** Metres from the wall line to the back wall. */
  depth: number,
  bars = 4,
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
    bay.emitters.push({ id: `side.${side}`, ...on("emitter") });
    const arm = put(`dock.tractor.arm.${side}`, ...on("arm").at, true);
    bay.emitters.push({ id: `arm.${side}`, ...arm("emitter") });
    bay.strobes.push(on("strobe").at);
  }
  for (let i = 0; i < width / 4; i++) {
    const on = put("dock.cargo.beam.4", i * 4, 0, 0, true);
    put("dock.cargo.sill.4", i * 4, 0);
    put("dock.cargo.field.4", i * 4, 0);
    if (i % 2) {
      const yoke = put("dock.tractor.yoke", ...on("yoke").at, true);
      bay.emitters.push({ id: `top.${(i - 1) / 2}`, ...yoke("emitter") });
    }
  }
  // The booth stands in the left corner, so the pads begin beside it.
  for (let i = 0; i < width / 4 - 1; i++)
    for (let j = 0; j < Math.floor((depth - 6) / 4); j++) {
      const at: [number, number] = [4 + i * 4, 4 + j * 4];
      bay.pads.push(at);
      put("dock.cargo.pad.4", ...at);
    }
  bay.strobes.push(put("dock.cargo.booth", 0.4, 1)("strobe").at);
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
