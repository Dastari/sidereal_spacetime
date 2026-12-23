/** Gets a station ready behind the hatch of a docked ship: the rooms at the berth
 * are built and their shaders made, a little in each frame and out of view. */
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { stationDeckId } from "@sidereal/sim/station-structure";
import { renderRootMeshes } from "../mesh-readiness";
import type { StationVessel } from "./vessel";

/** Where the player will come in, station frame. */
export interface StationDoorstep {
  deck: number;
  x: number;
  y: number;
  heading: number;
}
/** Of a frame, for rooms and shaders. */
const SLICE_MS = 4;
/** Frames between two looks once the first rooms stand. */
const REST_FRAMES = 6;
/** Frames after which one part that never gets ready holds up nothing more. */
const PATIENCE_FRAMES = 900;

/** Asks each mesh under a hidden root for its shader, some in each call. True when
 * all have been asked and are ready. */
export function createRootWarmUp(root: TransformNode) {
  let left = [...renderRootMeshes(root)];
  return (sliceMs: number) => {
    const until = performance.now() + sliceMs,
      late = [];
    while (left.length) {
      const mesh = left.pop()!;
      if (!mesh.isDisposed() && !mesh.isReady(true)) late.push(mesh);
      if (performance.now() > until) break;
    }
    left.unshift(...late);
    return !left.length;
  };
}

export function createStationAhead(vessel: StationVessel, root: TransformNode) {
  let warm: ReturnType<typeof createRootWarmUp> | undefined,
    built = false,
    ready = false,
    frames = 0,
    seconds = 0;
  function look(at: StationDoorstep, camera: ArcRotateCamera, dt: number) {
    const place = { localX: at.x, localY: at.y },
      state = {
        ...place,
        constructionDeckId: stationDeckId(vessel.station.input.id, at.deck),
      },
      displayed = { ...place, heading: at.heading };
    vessel.begin(state, displayed, 0);
    vessel.update(state, displayed, camera, dt, SLICE_MS);
  }
  return {
    vessel,
    /** Once a frame. True in the one in which all is ready to be drawn. */
    step(at: StationDoorstep, camera: ArcRotateCamera, dt: number) {
      seconds += dt;
      if (!built) {
        look(at, camera, Infinity);
        built = vessel.settled();
      } else if (!ready) {
        warm ??= createRootWarmUp(root);
        return (ready = warm(SLICE_MS) || ++frames > PATIENCE_FRAMES);
      } else if (++frames % REST_FRAMES === 0) {
        // The rooms behind these, and those of a station left just now.
        look(at, camera, seconds);
        seconds = 0;
      }
      return false;
    },
  };
}
