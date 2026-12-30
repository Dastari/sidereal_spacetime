/**
 * The gates over the flight lanes and the lamps that float beside them, from pieces of the station
 * kit (issue #1683). The gates of a station are one draw, the lamps another. Their light is in the
 * one draw of all lane lights: see `gateLights`.
 */
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import {
  berthLamps,
  laneGates,
  laneLamps,
  type LaneSignal,
} from "@sidereal/sim/station-lanes";
import { opensForShip } from "../see-player";
import type { BerthDetail, BerthKit, BerthPart, Put } from "./berth-kit";
import { GlowShape, type GlowQuad } from "./glow";

/** Lamps, arrows and rings of a lane lie below the keel of a ship that flies or waits over them;
 * at the height of the deck they shone in its rooms. */
export const LANE_UP_M = -3;

/** As the pieces `dock.lane.*` have it. */
const HEAD_UP_M = 10.5,
  /** Half the head of a tower, where the girder meets it. */
  HEAD_HALF_M = 3.1,
  GIRDER_M = 2,
  /** From a tower's head to the board with the name of the gate, and half its size. */
  BOARD_ARM_M = 2.6,
  BOARD_HALF_M = [11.7, 3.3] as const;
/** Height of a row of print on the board; its longest name just fits. */
export const GATE_PRINT = { heightM: 5.4, upM: HEAD_UP_M + 0.12 } as const;
/** Height of the dark lens in a floating lamp, and the scale of each housing. */
const LAMP = { topM: 1, lane: 0.72, pier: 0.8 };

type Gate = ReturnType<typeof laneGates>[number];
const point = (
  { at }: Pick<Gate, "at">,
  dir: StationPoint,
  metres: number,
): StationPoint => [at[0] + dir[0] * metres, at[1] + dir[1] * metres];
const across = ({ dir }: Gate): StationPoint => [-dir[1], dir[0]];

/** The board stands north of a lane that runs east or west, and its print reads from the south. */
export function gateBoard(gate: Gate) {
  const side = across(gate),
    north: StationPoint = gate.dir[0] >= 0 ? side : [-side[0], -side[1]],
    half =
      Math.abs(north[0]) * BOARD_HALF_M[0] +
      Math.abs(north[1]) * BOARD_HALF_M[1],
    from = gate.halfM + HEAD_HALF_M;
  return { north, from, at: point(gate, north, from + BOARD_ARM_M + half) };
}

/** Leave the HOLD lettering clear of a nearby gate sign (notably Nelcynda F4).
 * Only the lettering moves, within the ring. */
export function holdLabel(at: StationPoint, gate?: Gate): StationPoint {
  if (!gate) return at;
  const [x, y] = gateBoard(gate).at;
  const dy = at[1] - y;
  if (
    Math.abs(at[0] - x) > BOARD_HALF_M[0] + 7 ||
    Math.abs(dy) > BOARD_HALF_M[1] + 6
  )
    return at;
  return [at[0], at[1] + (dy >= 0 ? 4 : -4)];
}

/** Every piece of the gates, in the frame of the station. */
export const gatePieces =
  (gates: readonly Gate[]): Parameters<BerthKit["part"]>[4] =>
  (put) => {
    const girder = (
      gate: Gate,
      dir: StationPoint,
      from: number,
      to: number,
    ) => {
      const n = Math.max(1, Math.round((to - from) / GIRDER_M)),
        step = (to - from) / n,
        turn = Math.atan2(dir[1], dir[0]);
      for (let i = 0; i < n; i++) {
        const [x, y] = point(gate, dir, from + i * step);
        put(
          "dock.lane.girder.2",
          x,
          y,
          0,
          [(step / GIRDER_M) * 1.001, 1, 1],
          turn,
        );
      }
    };
    for (const gate of gates) {
      const side = across(gate);
      for (const s of [-1, 1]) {
        const [x, y] = point(gate, side, gate.halfM * s);
        put(
          "dock.lane.tower",
          x,
          y,
          0,
          undefined,
          Math.atan2(-side[1] * s, -side[0] * s),
        );
      }
      const inner = gate.halfM - HEAD_HALF_M;
      girder(gate, side, -inner, inner);
      const { north, from, at } = gateBoard(gate);
      girder(gate, north, from, from + BOARD_ARM_M);
      put("dock.lane.board", ...at);
    }
  };

/** Where the floating lamps are: the lens of each just below its light. */
export function lampMatrices(plan: StationPlan) {
  const places = [
    ...laneLamps(plan).map(({ at }) => ({
      at,
      up: LANE_UP_M + 0.8,
      size: LAMP.lane,
    })),
    // The piers of a cargo bay carry the same lamps.
    ...berthLamps(plan)
      .filter(
        ({ berthId }) =>
          plan.berths.find(({ id }) => id === berthId)!.kind === "cargo",
      )
      .map(({ at, up }) => ({ at, up: up + 0.1, size: LAMP.pier })),
  ];
  const out = new Float32Array(places.length * 16);
  places.forEach(({ at, up, size }, i) =>
    out.set(
      // prettier-ignore
      [size,0,0,0, 0,size,0,0, 0,0,size,0, at[0],up - LAMP.topM * size,-at[1],1],
      i * 16,
    ),
  );
  return out;
}

export const laneLamp = (put: Put) => put("dock.lane.lamp", 0, 0);

export function createLaneGates(
  kit: BerthKit,
  parent: TransformNode,
  plan: StationPlan,
) {
  const gates: Partial<Record<BerthDetail, BerthPart>> = {},
    lamps = kit.row(parent, "lane-lamps", "far", laneLamp);
  lamps.set(lampMatrices(plan));
  let shown: BerthDetail | undefined;
  return {
    /** True when draws were added or removed. */
    show(detail: BerthDetail) {
      if (detail === shown) return false;
      if (shown) gates[shown]!.node.setEnabled(false);
      shown = detail;
      gates[detail] ??= kit.part(
        "station-lane-gates",
        parent,
        "lane-gates",
        detail,
        gatePieces(laneGates(plan)),
      );
      const { node } = gates[detail];
      opensForShip(node);
      // What a copy looks like is asked of its source, which no other part shares.
      for (const mesh of node.getChildMeshes())
        if (mesh instanceof InstancedMesh) opensForShip(mesh.sourceMesh);
      node.setEnabled(true);
      return true;
    },
    dispose() {
      for (const part of Object.values(gates)) part.dispose();
      lamps.dispose();
    },
  };
}

/** What the heads of a gate show besides the colour, so that nobody needs the colour to read it. */
export const GATE_SHAPES: Record<LaneSignal, GlowShape> = {
  idle: GlowShape.Dots,
  inbound: GlowShape.Arrow,
  outbound: GlowShape.Arrow,
  hold: GlowShape.Pause,
  closed: GlowShape.Cross,
};

/** Keep the signal on the two heads. The girder itself spans the whole clearance. */
export function gateLights(
  gate: Gate,
): { quad: GlowQuad; gain: number; part: "face" | "halo" }[] {
  const side = across(gate),
    [x, y] = gate.dir;
  return [-1, 1].flatMap((s) => {
    const at = point(gate, side, gate.halfM * s);
    const lens = (shape: GlowShape, half: number, up: number): GlowQuad => ({
      shape,
      at: [...at, up],
      right: [y * half, -x * half, 0],
      up: [x * half, y * half, 0],
    });
    return [
      {
        quad: lens(GATE_SHAPES.idle, 2.25, HEAD_UP_M + 0.24),
        gain: 1.25,
        part: "face" as const,
      },
      {
        quad: lens(GlowShape.Halo, 6, HEAD_UP_M + 0.3),
        gain: 0.5,
        part: "halo" as const,
      },
    ];
  });
}
