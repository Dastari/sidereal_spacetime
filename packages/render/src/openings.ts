/**
 * What is open now, because somebody is at it: the lid of a crate, the doors of a high one. Whoever
 * draws the container offers it here; the hands ask for the one they are at. Presentation only.
 */
import type { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { Hollow } from "./crate-lid";

export interface Opening {
  /** From its own frame into render space: up is y, and what is taken out of a front comes to +z. */
  frame(): Matrix;
  /** The way in: from above, or from the front. */
  readonly way: "lid" | "front";
  readonly hollow: Hollow;
  /** Where the hands reach in, when that is not where the work is: in its own frame. */
  readonly hands?: readonly [x: number, y: number, z: number];
  /** 0 is shut, 1 is open. */
  part(): number;
  hold(): void;
  release(): void;
}
export interface OpenedHere {
  readonly opening: Opening;
  /** It shuts when nobody has it open any more. */
  release(): void;
}
/** `at`: the place of the work. `from`: the body. Both in render space. */
export type OpeningSource = (at: Vector3, from: Vector3) => Opening | undefined;

function createOpenings() {
  const sources = new Set<OpeningSource>();
  return {
    offer(source: OpeningSource) {
      sources.add(source);
      return () => void sources.delete(source);
    },
    open(at: Vector3, from: Vector3): OpenedHere | undefined {
      for (const source of sources) {
        const opening = source(at, from);
        if (!opening) continue;
        opening.hold();
        let held = true;
        return {
          opening,
          release() {
            if (held) opening.release();
            held = false;
          },
        };
      }
      return undefined;
    },
  };
}
export type Openings = ReturnType<typeof createOpenings>;
const byScene = new WeakMap<Scene, Openings>();
export function openings(scene: Scene): Openings {
  let one = byScene.get(scene);
  if (!one) byScene.set(scene, (one = createOpenings()));
  return one;
}
