/**
 * The airlock chamber behind a hatch of the station (issue #772): what it is made of and its outer
 * door. At a collar the chamber is the porch and the fixed part of the tube, which the collar draws;
 * here is only its door. A suit lock has no collar, so all of it is drawn here.
 */
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationBerth } from "@sidereal/content/station-plan";
import { stationChamber } from "@sidereal/sim/station-airlock";
import type { BerthFrame } from "@sidereal/sim/station-docking";
import { solidBuilder, type solidMaterial } from "./solids";

const STEEL = "#8d99ad",
  DARK = "#2b3547",
  PALE = "#dfe6f0",
  YELLOW = "#ffcb2e";
const WALL_M = 2.3;
/** The outer door takes this long (s). */
export const OUTER_DOOR_S = 0.7;

export interface HatchNow {
  berthId: string;
  phase: string;
}

/** The shut outer door: one leaf of plates, `x` its middle. */
export function outerDoor(
  s: ReturnType<typeof solidBuilder>,
  x: number,
  y: number,
  half: number,
) {
  s.box([x, y, 0], [half * 2, 0.16, WALL_M - 0.05], DARK);
  for (const side of [-0.5, 0, 0.5])
    s.box([x + half * side, y, 0.05], [0.12, 0.24, WALL_M - 0.2], YELLOW);
}

export function createHatch(
  scene: Scene,
  root: TransformNode,
  material: ReturnType<typeof solidMaterial>,
  frame: BerthFrame,
  hatch: StationBerth,
) {
  // Local frame: x along the wall, y away from it, as for the collars.
  const node = new TransformNode(`hatch-${hatch.id}`, scene);
  node.parent = root;
  node.position.set(frame.at[0], 0, -frame.at[1]);
  node.rotation.y = Math.atan2(frame.along[1], frame.along[0]);
  const { tubeHalfM: half, endM } = stationChamber(hatch.kind),
    lock = hatch.kind === "eva",
    /** Half the clear width of the outer door. */
    way = lock ? 1.3 : half + 0.1;
  const made = (name: string, s: ReturnType<typeof solidBuilder>) => {
    const mesh = s.build(`hatch-${hatch.id}-${name}`, scene, material);
    mesh.parent = node;
    return mesh;
  };
  // While nobody uses the hatch, one mesh with the door shut; otherwise its parts.
  type Builder = ReturnType<typeof solidBuilder>;
  const bodyOf = (s: Builder) => {
    s.box([0, endM / 2, -0.4], [half * 2 + 0.5, endM + 0.3, 0.36], STEEL);
    s.box([0, endM - 0.6, -0.03], [way * 2, 0.3, 0.05], YELLOW);
    for (const side of [-1, 1]) {
      s.box([side * (half + 0.12), endM / 2, 0], [0.24, endM, WALL_M], STEEL);
      s.box(
        [side * ((half + way) / 2 + 0.1), endM, 0],
        [half - way + 0.2, 0.3, WALL_M],
        STEEL,
      );
      // The frame of the outer door, to be seen from far away.
      s.box(
        [side * (way + 0.1), endM + 0.1, 0],
        [0.2, 0.35, WALL_M + 0.15],
        YELLOW,
      );
      s.box(
        [side * (half - 0.05), endM / 2, 0.9],
        [0.1, endM - 0.6, 0.12],
        PALE,
      );
    }
  };
  const lidOf = (s: Builder) => {
    s.box([0, endM / 2, WALL_M], [half * 2 + 0.6, endM + 0.3, 0.3], PALE);
    s.box([0, endM - 0.25, WALL_M + 0.3], [way * 2, 0.4, 0.1], YELLOW);
  };
  const part = (name: string, ...of: ((s: Builder) => void)[]) => {
    const s = solidBuilder();
    for (const add of of) add(s);
    return made(name, s);
  };
  const quiet =
      lock &&
      part("quiet", bodyOf, lidOf, (s) => outerDoor(s, 0, endM - 0.02, way)),
    body = lock && part("body", bodyOf);
  // Its origin is at the side where the plates push together.
  const door = part("door", (s) => outerDoor(s, way, 0, way));
  door.position.set(-way, 0, -(endM - 0.02));
  const meshes = [quiet, body, door].filter((mesh) => !!mesh);
  let open = 0;
  return {
    /** `seen`: a hatch that nobody uses is in view too. `dt` Infinity: as it is now. True when
     * draws were added or removed. */
    set(phase: string | undefined, seen: boolean, dt: number) {
      const to = phase === "space" ? 1 : 0,
        step = dt / OUTER_DOOR_S;
      open = to > open ? Math.min(to, open + step) : Math.max(to, open - step);
      door.scaling.x = 1 - 0.9 * open;
      let changed = false;
      for (const mesh of meshes) {
        const on = mesh === quiet ? seen && !phase : !!phase;
        if (mesh.isEnabled(false) === on) continue;
        mesh.setEnabled(on);
        changed = true;
      }
      return changed;
    },
    get open() {
      return open;
    },
    dispose() {
      for (const mesh of meshes) mesh.dispose();
      node.dispose();
    },
  };
}
