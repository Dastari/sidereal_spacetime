/** The part of the canvas that a thing covers, for what the HUD draws beside it. */
import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";

/** x, y as on the deck, heights from its floor: from, to. */
export type SceneBox = readonly [
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
];
/** A box in the frame of the ship, in scene axes. */
export interface ObjectBounds {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
  /** Where its own frame stands and how it is turned. */
  at?: readonly [number, number, number];
  turn?: number;
}
export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The closest visible area under the pointer, including a small margin
 * around the last hit so a moving edge does not drop the offer. */
export function pickProjected<T extends { id: string }>(
  things: readonly T[],
  x: number,
  y: number,
  previous: string | undefined,
  project: (thing: T) => ScreenRect | undefined,
): T | undefined {
  let best: T | undefined,
    least = Infinity;
  for (const thing of things) {
    const box = project(thing);
    if (!box) continue;
    const dx = x - box.x - box.w / 2,
      dy = y - box.y - box.h / 2,
      stay = thing.id === previous ? 5 : 0;
    if (
      Math.abs(dx) > Math.max(17, box.w / 2) + stay ||
      Math.abs(dy) > Math.max(17, box.h / 2) + stay
    )
      continue;
    const off = Math.hypot(dx, dy) - stay;
    if (off < least) [best, least] = [thing, off];
  }
  return best;
}

/** Reads into the same few vectors: it runs for every picture. */
export function createScreenBounds(scene: Scene, shipRoot: TransformNode) {
  const place = new Matrix(),
    world = new Matrix(),
    corner = new Vector3(),
    out = new Vector3();
  return ({ min, max, at, turn }: ObjectBounds): ScreenRect | undefined => {
    const camera = scene.activeCamera,
      canvas = scene.getEngine().getRenderingCanvas();
    if (!camera || !canvas) return undefined;
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (at) {
      Matrix.RotationYToRef(turn ?? 0, place);
      place.setTranslationFromFloats(at[0], at[1], at[2]);
      place.multiplyToRef(shipRoot.getWorldMatrix(), world);
    } else world.copyFrom(shipRoot.getWorldMatrix());
    world.multiplyToRef(scene.getTransformMatrix(), world);
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (let i = 0; i < 8; i++) {
      corner.set(
        i & 1 ? max[0] : min[0],
        i & 2 ? max[1] : min[1],
        i & 4 ? max[2] : min[2],
      );
      Vector3.TransformCoordinatesToRef(corner, world, out);
      // A corner behind the eye would come out on the wrong side.
      if (!(out.z >= 0 && out.z <= 1)) return undefined;
      const x = ((out.x + 1) / 2) * w,
        y = ((1 - out.y) / 2) * h;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    return x1 < 0 || y1 < 0 || x0 > w || y0 > h
      ? undefined
      : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
}

export interface ObjectScreenCacheInput {
  readonly viewProjection: ArrayLike<number>;
  readonly shipWorld: ArrayLike<number>;
  readonly width: number;
  readonly height: number;
  readonly objectBounds: ObjectBounds;
  readonly isAsteroid: boolean;
  readonly playerX: number;
  readonly playerY: number;
  readonly playerZ: number;
  readonly eva: boolean;
}

/**
 * Caches the projected screen rectangles of one object and the player so repeated
 * per-frame queries with identical camera, ship transform, canvas size, player pose,
 * and resolved 3D bounds skip re-projecting 16 box corners. Because the resolved
 * 3D bounds (`min`, `max`, `at`, `turn`) are compared directly, any moving object
 * (crates/goods on belts, stores on lifts/cranes, salvage, asteroids) invalidates
 * automatically even when camera and player are completely still.
 */
export function createObjectOnScreenCache(
  project: (bounds: ObjectBounds) => ScreenRect | undefined,
  adjustAsteroid: (rect: ScreenRect) => ScreenRect = (rect) => rect,
) {
  const lastViewProj = new Float64Array(16);
  const lastShipWorld = new Float64Array(16);
  const lastBox = new Float64Array(10);
  let lastWidth = -1,
    lastHeight = -1,
    lastPlayerX = NaN,
    lastPlayerY = NaN,
    lastPlayerZ = NaN,
    lastEva = false,
    lastAsteroid = false,
    valid = false;
  let lastResult: { object?: ScreenRect; player?: ScreenRect } = {};

  return {
    read(input: ObjectScreenCacheInput): {
      object?: ScreenRect;
      player?: ScreenRect;
    } {
      const {
        viewProjection,
        shipWorld,
        width,
        height,
        objectBounds,
        isAsteroid,
        playerX,
        playerY,
        playerZ,
        eva,
      } = input;
      const { min, max, at, turn } = objectBounds;
      const at0 = at ? at[0] : 0,
        at1 = at ? at[1] : 0,
        at2 = at ? at[2] : 0,
        t = at ? (turn ?? 0) : 0;
      let same =
        valid &&
        width === lastWidth &&
        height === lastHeight &&
        playerX === lastPlayerX &&
        playerY === lastPlayerY &&
        playerZ === lastPlayerZ &&
        eva === lastEva &&
        isAsteroid === lastAsteroid &&
        min[0] === lastBox[0] &&
        min[1] === lastBox[1] &&
        min[2] === lastBox[2] &&
        max[0] === lastBox[3] &&
        max[1] === lastBox[4] &&
        max[2] === lastBox[5] &&
        at0 === lastBox[6] &&
        at1 === lastBox[7] &&
        at2 === lastBox[8] &&
        t === lastBox[9];
      if (same) {
        for (let i = 0; i < 16; i++) {
          if (
            viewProjection[i] !== lastViewProj[i] ||
            shipWorld[i] !== lastShipWorld[i]
          ) {
            same = false;
            break;
          }
        }
      }
      if (same) return lastResult;
      for (let i = 0; i < 16; i++) {
        lastViewProj[i] = viewProjection[i]!;
        lastShipWorld[i] = shipWorld[i]!;
      }
      lastBox[0] = min[0];
      lastBox[1] = min[1];
      lastBox[2] = min[2];
      lastBox[3] = max[0];
      lastBox[4] = max[1];
      lastBox[5] = max[2];
      lastBox[6] = at0;
      lastBox[7] = at1;
      lastBox[8] = at2;
      lastBox[9] = t;
      lastWidth = width;
      lastHeight = height;
      lastPlayerX = playerX;
      lastPlayerY = playerY;
      lastPlayerZ = playerZ;
      lastEva = eva;
      lastAsteroid = isAsteroid;
      valid = true;
      const seen = project(objectBounds);
      lastResult = {
        object: seen && isAsteroid ? adjustAsteroid(seen) : seen,
        // In space the body lies flat, whichever way it is turned.
        player: project(
          eva
            ? {
                min: [playerX - 0.7, playerY, playerZ - 0.7],
                max: [playerX + 0.7, playerY + 1, playerZ + 0.7],
              }
            : {
                min: [playerX - 0.3, playerY, playerZ - 0.3],
                max: [playerX + 0.3, playerY + 1.8, playerZ + 0.3],
              },
        ),
      };
      return lastResult;
    },
    clear() {
      valid = false;
    },
  };
}
