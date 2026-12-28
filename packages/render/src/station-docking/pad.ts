/**
 * A landing pad: the opening in the floor of its bay, the two leaves that close it, and the plate that
 * goes down with a ship into its hangar. Where they are at a moment: `@sidereal/sim/station-pad`.
 *
 * Frame: the middle of the pad, X out of the mouth of the bay, Y to the left, heights from the dock deck.
 */
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationBerth, StationPlan } from "@sidereal/content/station-plan";
import { berthFrame } from "@sidereal/sim/station-docking";
import {
  PAD,
  padRect,
  padTravelM,
  type PadMotion,
} from "@sidereal/sim/station-pad";
import { wingToStation } from "@sidereal/sim/station-structure";
import { opensForShip } from "../see-player";
import type {
  BerthDetail,
  BerthKit,
  BerthPart,
  BerthRow,
  Put,
} from "./berth-kit";
import { floorArrows, floorName, floorRing } from "../station-kit/hangar-floor";
import { GlowShape, createGlowMesh, type GlowQuad } from "./glow";
import { hullFloor, HULL_FLOOR_SHAPES } from "./hull-floor";
import { solidBuilder, solidMaterial } from "./solids";

export interface PadNow {
  berthId: string;
  motion: PadMotion;
  /** Where the feet of the ship on it end, when they are out (m). */
  topM?: number;
  /** Seen from the hangar below: nothing of the bay, only the plate under the ship. */
  below: boolean;
}
/** How much of the bay a viewer aboard still sees while the hatch shuts over them: the leaves come a
 * part of the way, and then all of it goes, so that their own ship is never covered. */
export const bayLeft = (hatch: number) =>
  Math.max(0, Math.min(1, (hatch - 0.25) / 0.4));

/** The leaves come out from under the floor of the bay, below the foot of the rim. */
const LEAF_TOP_M = -2.05,
  LEAF_FRONT_M = 0.6,
  /** Room for the open leaves beside the opening (m). They push together in there: at their full
   * width they would stick out of the station. With more room they show below the wall of the bay,
   * because the camera looks under it at them. */
  LEAF_ROOM_M = 0.8,
  RIM_M = 2.02,
  /** Height of a wall piece of the kit (m). */
  WALL_M = 1.5,
  /** On the floor of the hangar the plate lies on it. */
  LIE_M = 0.02,
  STEEL = "#38445a",
  DARK = "#1c2433",
  AMBER = [1, 0.42, 0.04] as const,
  GREEN = [0.1, 1, 0.42] as const;

/** Paint on one leaf: its half of the ring, the name of the pad, and arrows from
 * the mouth to the middle. The other leaf is the same, turned half round. */
function paintLeaf(put: Put, name: string, long: number, wide: number) {
  const z = LEAF_TOP_M + 0.012,
    ring = Math.min(2, (wide - 2) / 4.4),
    lay = (
      ...[id, x, y, up, stretch, turn]: Parameters<
        Parameters<typeof floorName>[0]
      >
    ) => put(id, x, y, up, [...stretch], turn, "primary");
  floorRing(lay, [0, 0], ring * 3.6, 0.5, z, 0.5);
  floorName(lay, name, [0, ring * 1.75], ring * 1.9, z);
  for (const to of [-1, 1] as const)
    floorArrows(lay, [-to * (long - 4), wide / 2], to, 2.4, z);
}

export function createPad(
  scene: Scene,
  parent: TransformNode,
  kit: BerthKit,
  plan: StationPlan,
  berth: StationBerth,
) {
  const rect = padRect(plan, berth)!,
    wing = plan.wings.find(({ id }) => id === berth.wing)!,
    [x, y] = wingToStation(wing, [
      (rect[0] + rect[2]) / 2,
      (rect[1] + rect[3]) / 2,
    ]),
    { out } = berthFrame(plan, berth),
    east = Math.abs(berth.normal[0]) > 0.5,
    [w, d] = [rect[2] - rect[0], rect[3] - rect[1]],
    /** Half its length and half its width. */
    [long, wide] = (east ? [w / 2, d / 2] : [d / 2, w / 2]) as [number, number],
    travel = padTravelM(plan, berth.id);
  const child = (name: string, of: TransformNode) => {
    const node = new TransformNode(`pad-${name}:${berth.id}`, scene);
    node.parent = of;
    return node;
  };
  const root = child("root", parent);
  root.position.set(x, 0, -y);
  root.rotation.y = Math.atan2(out[1], out[0]);
  const above = child("above", root),
    leaves = [child("leaf-l", above), child("leaf-r", above)],
    plate = child("plate", root);
  opensForShip(above);
  leaves[1]!.rotation.y = Math.PI;
  const parts: BerthPart[] = [];
  /** The rim and the leaves, which the viewer looks through. */
  const lid = () => parts.slice(0, 3);
  // The rim: walls down to the leaves, and marks round the opening.
  parts.push(
    kit.part(
      `pad-rim-${berth.id}`,
      above,
      `pad-rim:${long}:${wide}`,
      "far",
      (put) => {
        for (const [px, py, turn, length] of [
          [long, -wide, Math.PI, 2 * long],
          [long, wide, -Math.PI / 2, 2 * wide],
          [-long, wide, 0, 2 * long],
          [-long, -wide, Math.PI / 2, 2 * wide],
        ] as const) {
          const n = Math.max(1, Math.round(length / 4)),
            step = length / n;
          for (let i = 0; i < n; i++) {
            const at = [
              px + Math.cos(turn) * step * i,
              py + Math.sin(turn) * step * i,
            ] as const;
            put(
              "dock.pad.wall.4",
              ...at,
              0,
              [step / 4, 1, RIM_M / WALL_M],
              turn,
            );
            put("dock.pad.rim.4", ...at, 0, [step / 4, 1, 1], turn);
          }
        }
      },
    ),
  );
  for (const [i, leaf] of leaves.entries())
    parts.push(
      kit.part(
        `pad-leaf-${berth.id}-${i}`,
        leaf,
        `pad-leaf:${long}:${wide}:${berth.id}`,
        "far",
        (put) => {
          const end = wide + LEAF_ROOM_M,
            rows = Math.max(1, Math.round((end - LEAF_FRONT_M) / 4)),
            deep = (end - LEAF_FRONT_M) / rows;
          for (let u = -long; u < long; u++) {
            put("dock.pad.leaf.edge", u, LEAF_FRONT_M, LEAF_TOP_M);
            for (let r = 1; r <= rows; r++)
              put("dock.pad.leaf.4", u, LEAF_FRONT_M + r * deep, LEAF_TOP_M, [
                1,
                deep / 4,
                1,
              ]);
          }
          paintLeaf(put, berth.id, long, wide);
        },
      ),
    );
  // The plate itself, a little smaller than the opening.
  const [pl, pw] = [long - 0.15, wide - 0.15],
    patched =
      plan.rooms.find(({ id }) => id === berth.room)?.floor === "patched";
  /** A patched one is made of old hull plates: from space without their welds and scratches. */
  let hull: BerthRow[] = [],
    hullDetail: BerthDetail | undefined;
  const hullNode = child("hull", plate);
  // Welds and rivets stay below the marks along the edge.
  hullNode.position.y = 0.02;
  function layHull(detail: BerthDetail) {
    if (!patched || detail === hullDetail) return false;
    for (const row of hull) row.dispose();
    hullDetail = detail;
    const rows = Math.round(2 * pw),
      bits = hullFloor(rows, 2 * pl, 3, detail === "far");
    hullNode.scaling.z = (2 * pw) / rows;
    hull = (["box", "rivet"] as const).flatMap((shape) => {
      const { paints, places } = bits[shape];
      if (!paints.length) return [];
      const row = kit.row(
        hullNode,
        `pad-hull:${berth.id}:${shape}`,
        detail,
        (_, sink) => sink && HULL_FLOOR_SHAPES[shape](sink),
      );
      row.set(places, paints);
      return [row];
    });
    return true;
  }
  parts.push(
    kit.part(
      `pad-plate-${berth.id}`,
      plate,
      `pad-plate:${long}:${wide}:${patched}`,
      "far",
      (put) => {
        const nx = Math.round((2 * pl) / 4),
          ny = Math.round((2 * pw) / 4),
          [sx, sy] = [(2 * pl) / nx, (2 * pw) / ny];
        for (let i = 0; i < nx; i++)
          for (let j = 0; j < ny && !patched; j++)
            put("floor.hangar.4", -pl + i * sx, -pw + j * sy, 0, [
              sx / 4,
              sy / 4,
              1,
            ]);
        for (const [half, across, turn] of [
          [pl, pw, 0],
          [pw, pl, Math.PI / 2],
        ] as const)
          for (const side of [-1, 1]) {
            const n = Math.round((2 * half) / 4),
              step = (2 * half) / n;
            for (let i = 0; i < n; i++) {
              const u = -half + i * step,
                v = side * (across - 0.4);
              put(
                "floor.mark.hazard.4",
                turn ? v : u,
                turn ? u : v,
                0.012,
                [step / 4, 1, 1],
                turn,
              );
            }
          }
      },
    ),
  );
  const material = solidMaterial(scene),
    solid = solidBuilder();
  // Its frame, and the ram that carries it. On the floor both are in the pit under it.
  solid.box([0, 0, -0.5], [2 * pl, 2 * pw, 0.46], STEEL);
  for (const [u, v] of [
    [-0.55, 0],
    [0.55, 0],
  ] as const) {
    solid.drum([u * pl, v, -travel - 0.4], 0.95, travel, DARK, 14);
    // It ends in the frame: at the top of the plate it would show through the floor.
    solid.drum(
      [u * pl, v, -travel * 0.55],
      0.7,
      travel * 0.55 - 0.3,
      "#aab6c8",
      14,
    );
  }
  const frame = solid.build(`pad-frame:${berth.id}`, scene, material);
  frame.parent = plate;
  // Bars of light in the edge of the plate and in the rim.
  const bars = (up: number, l: number, v: number): GlowQuad[] =>
    [-1, 1].flatMap((side): GlowQuad[] => [
      {
        shape: GlowShape.Bar,
        at: [0, side * v, up],
        right: [0, 0.34, 0],
        up: [l, 0, 0],
      },
      {
        shape: GlowShape.Bar,
        at: [side * l, 0, up],
        right: [0.34, 0, 0],
        up: [0, v, 0],
      },
    ]);
  const plateGlow = createGlowMesh(scene, plate, bars(0.06, pl, pw)),
    rimGlow = createGlowMesh(scene, above, bars(0.1, long + 0.7, wide + 0.7));
  let shown = "",
    hatch: number | undefined;
  return {
    travel,
    /** True when draws were added or removed. */
    set(
      now: PadNow,
      dt: number,
      seconds: number,
      seen: boolean,
      still: boolean,
      /** `bayLeft` for who is aboard the ship on it, else 1. */
      left = 1,
      detail: BerthDetail = "far",
    ) {
      const laid = layHull(detail);
      const { down, struts } = now.motion,
        topM = PAD.topM + ((now.topM ?? PAD.topM) - PAD.topM) * struts,
        floorM = PAD.topM - travel;
      // A ship that has asked for the pad sees the leaves open; one that has left sees them shut.
      const most = Number.isFinite(dt) ? dt / PAD.hatchSeconds : 1;
      hatch =
        hatch === undefined
          ? now.motion.hatch
          : hatch + Math.max(-most, Math.min(most, now.motion.hatch - hatch));
      // The outer edge stays where it is, the inner one opens.
      const end = wide + LEAF_ROOM_M,
        part = 1 - (hatch * (wide - 0.12)) / (end - LEAF_FRONT_M);
      for (const [i, side] of [-1, 1].entries()) {
        leaves[i]!.scaling.z = part;
        leaves[i]!.position.z = side * end * (1 - part);
      }
      plate.position.y = Math.max(
        topM + down * (floorM - topM),
        floorM + LIE_M,
      );
      const on = {
          above: seen && !now.below && left > 0,
          plate:
            (seen || now.below || left === 0) && (hatch > 0.001 || down > 0),
          leaves: hatch < 0.999,
        },
        key = Object.values(on).join();
      const moving = (down > 0 && down < 1) || (hatch > 0.001 && hatch < 0.999),
        level = moving && !still ? 0.55 + 0.45 * Math.sin(seconds * 6) : 0.9;
      for (let i = 0; i < 4; i++) {
        const color = moving || down > 0 ? AMBER : GREEN;
        plateGlow.set(i, now.below && !moving ? GREEN : color, level);
        rimGlow.set(i, color, level * left);
      }
      for (const part of lid()) part.fade(left);
      plateGlow.flush();
      rimGlow.flush();
      if (key === shown) return laid;
      shown = key;
      above.setEnabled(on.above);
      plate.setEnabled(on.plate);
      for (const leaf of leaves) leaf.setEnabled(on.leaves);
      return true;
    },
    dispose() {
      for (const part of parts) part.dispose();
      for (const row of hull) row.dispose();
      plateGlow.dispose();
      rimGlow.dispose();
      frame.dispose();
      material.dispose();
      root.dispose();
    },
  };
}
