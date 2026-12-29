import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { answersPing } from "../../sensor-ping/answers";
import {
  joinRocks,
  type PackedRock,
  type RockJob,
  type RockModel,
} from "./job";
import { LARGE_M } from "./large";
import { rockLookOf, rockMesh } from "./material";
import type { RockPart } from "./rock";
import { rockBuilderOf } from "./rock-builder";

/** What a cut takes along: so many cells and metres round it, and the width of a triangle, the skin may be
 * another one. Measured (`carved.test.ts`). */
const REACH_CELLS = 1.5,
  REACH_M = 4.5;
/** Metres. A large rock is made in such parts, and so many of them, either way, are drawn as one. */
const PART_M = 12,
  JOINED = 3;
/** So many parts go to the worker at once before there is a picture, so that the cut of another rock does
 * not wait. */
const FIRST_PARTS = 12;
/** Heat that is older than this is none. */
const COLD_S = 8;

export type PartsJob = Extract<RockJob, { kind: "parts" }>;
/** What a rock is like now, for the worker. */
export type CarvedState = Pick<
  PartsJob,
  "left" | "told" | "heat" | "pieceM" | "cracks"
> &
  Pick<RockModel, "ores">;
interface Layer {
  layer: PartsJob["layer"];
  dirty: Set<number>;
  made: (PackedRock | undefined)[];
  meshes: (Mesh | undefined)[];
}

/** Rectangles in which a rock is made, seen from above; what lies at the rim belongs to the outer ones. */
export function partsOf(radius: number) {
  const across =
      radius >= LARGE_M ? Math.ceil((2 * radius) / PART_M) : radius > 6 ? 3 : 1,
    wide = (2 * radius) / across,
    edge = (i: number) =>
      i <= 0 ? -2 * radius : i >= across ? 2 * radius : i * wide - radius,
    parts: RockPart[] = [];
  for (let j = 0; j < across; j++)
    for (let i = 0; i < across; i++)
      parts.push([edge(i), edge(j), edge(i + 1), edge(j + 1)]);
  return { across, parts };
}
/** The parts whose skin can be another one after these cells have changed. */
export function partsNear(
  parts: readonly RockPart[],
  cells: Iterable<number>,
  { n, radius, step }: Pick<RockModel, "n" | "radius" | "step">,
) {
  const cell = (2 * radius) / n,
    reach = REACH_CELLS * cell + Math.min(REACH_M, 0.5 * radius) + step,
    near = new Set<number>();
  for (const k of cells) {
    const x = ((k % n) + 0.5) * cell - radius,
      // Rows of cells go along +y of the world, which is -z of the picture.
      z = radius - (Math.floor(k / n) + 0.5) * cell;
    parts.forEach(([x0, z0, x1, z1], i) => {
      if (
        Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1)) <
        reach
      )
        near.add(i);
    });
  }
  return near;
}

/**
 * The picture of a rock that is cut. After a cut only the parts round it are made anew, in the worker, and
 * all of them come into the picture at once, so that no gap opens between them. A rock that ships fly into
 * has a low layer, and above it a high one that opens for them.
 */
export function createCarvedPicture(
  scene: Scene,
  model: RockModel,
  layered: boolean,
  state: (now: number) => CarvedState,
  rank: () => number,
  changed: () => void,
) {
  const root = answersPing(new TransformNode("carved-rock", scene), "rock"),
    look = rockLookOf(scene),
    builder = rockBuilderOf(scene),
    { across, parts } = partsOf(model.radius),
    blocks = Math.ceil(across / JOINED),
    blockOf = (i: number) =>
      Math.floor(Math.floor(i / across) / JOINED) * blocks +
      Math.floor((i % across) / JOINED),
    layers = (layered ? (["low", "high"] as const) : [undefined]).map<Layer>(
      (layer) => ({
        layer,
        dirty: new Set(parts.keys()),
        ...{ made: [], meshes: [] },
      }),
    );
  let ready = false,
    stop: (() => void) | undefined,
    disposed = false;
  root.setEnabled(false);
  function put(layer: Layer, which: readonly number[]) {
    for (const block of new Set(which.map(blockOf))) {
      const all = layer.made.flatMap((rock, i) =>
        rock && blockOf(i) === block ? [rock] : [],
      );
      layer.meshes[block]?.dispose();
      layer.meshes[block] = undefined;
      if (!all.length) continue;
      const mesh = rockMesh(
        joinRocks(all),
        layer.layer === "high" ? look.lid : look.stone,
      );
      mesh.parent = root;
      layer.meshes[block] = mesh;
    }
  }
  function order() {
    if (disposed || stop) return;
    const layer = layers.find(({ dirty }) => dirty.size);
    if (!layer) return;
    const which = [...layer.dirty].slice(0, ready ? undefined : FIRST_PARTS),
      now = look.now;
    for (const i of which) layer.dirty.delete(i);
    let done = false;
    // Of more of its ores it is told what they are while it is cut.
    const { ores, ...is } = state(now),
      back = builder.build(
        {
          kind: "parts",
          rock: { ...model, ores },
          ...{ ...is, now, layer: layer.layer },
          parts: which.map((i) => parts[i]!),
        },
        rank,
        (rocks) => {
          done = true;
          stop = undefined;
          if (disposed || rocks.length < which.length) return;
          which.forEach((i, at) => {
            const rock = rocks[at];
            // What was cut long ago needs no heat any more.
            if (rock?.heat && look.now - now > COLD_S) delete rock.heat;
            layer.made[i] = rock;
          });
          if (ready) put(layer, which);
          else if (!layers.some(({ dirty }) => dirty.size)) {
            ready = true;
            for (const each of layers) put(each, [...parts.keys()]);
            root.setEnabled(true);
          }
          changed();
          order();
        },
      );
    // Without a worker it was done at once.
    if (!done) stop = back;
  }
  return {
    root,
    get ready() {
      return ready;
    },
    /** The skin near these cells is another one now. */
    touch(cells: Iterable<number>) {
      const near = partsNear(parts, cells, model);
      for (const { dirty } of layers) for (const i of near) dirty.add(i);
      order();
    },
    /** All of it is another one. */
    renew() {
      for (const { dirty } of layers)
        for (const i of parts.keys()) dirty.add(i);
      order();
    },
    order,
    dispose() {
      disposed = true;
      stop?.();
      root.dispose();
    },
  };
}
export type CarvedPicture = ReturnType<typeof createCarvedPicture>;
