/**
 * The airlock chamber behind a hatch of the station (issue #772): what it is made of and its outer
 * door. At a collar the chamber is the porch and the fixed part of the tube, which the collar draws;
 * here is only its door. A suit lock has no collar, so all of it is drawn here: a porch with the
 * door in its portal.
 */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { finishSteps } from "../steps";
import type { Scene } from "@babylonjs/core/scene";
import type { StationBerth } from "@sidereal/content/station-plan";
import { stationChamber } from "@sidereal/sim/station-airlock";
import type { BerthFrame } from "@sidereal/sim/station-docking";
import {
  berthNode,
  doorLeaf,
  porch,
  porchLid,
  TUBE_DOOR,
  type BerthDetail,
  type BerthKit,
  type BerthPart,
} from "./berth-kit";

/** The outer door of a suit lock fills the portal of its porch. */
const LOCK_DOOR = { halfM: 1.6, heightM: 2.66 } as const;
/** The outer door takes this long (s). */
export const OUTER_DOOR_S = 0.7;

export interface HatchNow {
  berthId: string;
  phase: string;
}

export function createHatch(
  scene: Scene,
  parent: TransformNode,
  kit: BerthKit,
  frame: BerthFrame,
  hatch: StationBerth,
) {
  const node = berthNode(`hatch-${hatch.id}`, scene, parent, frame);
  const { endM } = stationChamber(hatch.kind),
    lock = hatch.kind === "eva",
    { halfM, heightM } = lock ? LOCK_DOOR : TUBE_DOOR;
  interface Parts {
    /** While nobody uses the hatch, one piece with the door shut; otherwise its parts. */
    quiet?: BerthPart;
    body?: BerthPart;
    door: BerthPart;
  }
  let parts: Parts | undefined,
    built: BerthDetail | undefined,
    open = 0;
  const drop = () => {
    parts?.quiet?.dispose();
    parts?.body?.dispose();
    parts?.door.dispose();
    parts = undefined;
  };
  function* prepare(detail: BerthDetail) {
    drop();
    built = detail;
    const made = function* (
      name: string,
      key: string,
      draw: Parameters<BerthKit["part"]>[4],
    ) {
      yield* kit.ahead(key, detail, draw);
      yield;
      return kit.part(`hatch-${hatch.id}-${name}`, node, key, detail, draw);
    };
    parts = {
      ...(lock && {
        quiet: yield* made("quiet", "lock-quiet", (put) => {
          porch(0)(put);
          porchLid(0)(put);
          doorLeaf(halfM, heightM, 0, -endM)(put);
        }),
        body: yield* made("body", "lock", porch(0)),
      }),
      door: yield* made(
        "door",
        `door:${halfM}`,
        doorLeaf(halfM, heightM, -halfM, 0),
      ),
    };
    // Its origin is at the side where the leaf pushes together.
    parts.door.node.position.set(halfM, 0, endM - (lock ? 0 : 0.1));
  }
  return {
    prepare,
    /** `seen`: a hatch that nobody uses is in view too. `dt` Infinity: as it is now. True when
     * draws were added or removed. */
    set(
      phase: string | undefined,
      seen: boolean,
      dt: number,
      detail: BerthDetail,
    ) {
      let changed = false;
      if (detail !== built) {
        finishSteps(prepare(detail));
        changed = true;
      }
      const { quiet, body, door } = parts!;
      const to = phase === "space" ? 1 : 0,
        step = dt / OUTER_DOOR_S;
      open = to > open ? Math.min(to, open + step) : Math.max(to, open - step);
      door.node.scaling.x = 1 - 0.9 * open;
      for (const [part, on] of [
        [quiet, seen && !phase],
        [body, !!phase],
        [door, !!phase],
      ] as const)
        if (part && part.node.isEnabled(false) !== on) {
          part.node.setEnabled(on);
          changed = true;
        }
      return changed;
    },
    get open() {
      return open;
    },
    dispose() {
      drop();
      node.dispose();
    },
  };
}
