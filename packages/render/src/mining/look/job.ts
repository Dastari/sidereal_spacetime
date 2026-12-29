import type { GiantPlan } from "@sidereal/sim/giant-asteroid";
import { formGrid } from "@sidereal/sim/rock-pieces";
import { rockModel, type SeenRock } from "./models";
import { buildCave, GIANT_PARTS } from "./cave";
import {
  buildWorks,
  buildWorksDrift,
  type WorksDrift,
  type WorksPlan,
} from "./works";
import {
  rockBuilder,
  rockLid,
  type RockMineral,
  type RockPart,
  type RockSkin,
  type RockVolume,
} from "./rock";

/** What a picture of a rock is made from. All of it is plain data, so that a worker can do it. */
export interface RockModel {
  /** Number of its form, which is its seed too (`rock-form.ts`). */
  form: number;
  /** Cells along one side, and metres. */
  n: number;
  radius: number;
  /** The first is the one that shows on its skin. "none" is bare rock. */
  ores: readonly RockMineral[];
  /** Squares of the skin where the first ore comes up (`rock-sight.ts`). */
  skin: Uint8Array;
  step: number;
}
export type RockJob =
  | { kind: "whole"; body: SeenRock; step: number }
  | {
      kind: "parts";
      rock: RockModel;
      left: Uint8Array;
      /** Per cell the number of its ore, less than 0 where nothing is to be seen. */
      told: Int8Array;
      heat?: Float32Array;
      /** The clock by which it cools. */
      now?: number;
      /** Of a rock that is carved the low part, in which ships fly, and the high one, which opens for them. */
      layer?: "low" | "high";
      pieceM?: number;
      cracks?: { parts: Uint8Array; far: number };
      parts: readonly RockPart[];
    }
  /** A giant asteroid (`cave.ts`): its parts in the order of `GIANT_PARTS`. */
  | { kind: "giant"; plan: GiantPlan; rough?: boolean }
  /** The rock that a station was built into: the body, then each group of loose stones about its middle. */
  | {
      kind: "works";
      works: WorksPlan;
      step: number;
      drift: readonly {
        middle: readonly [number, number, number];
        stones: WorksDrift;
      }[];
    }
  /** The last bit of a rock flies apart: per cell the number of its piece, from 1 on. */
  | { kind: "pieces"; rock: RockModel; told: Int8Array; of: Uint8Array };

/** Metres above the plane of the ships: the top of the low part, and where the high one begins. */
export const LOW_TOP_M = 5.5,
  HIGH_FROM_M = 2.5,
  FLOOR_M = -4.8;

/**
 * A skin in 40 bytes a corner instead of 100, and 8 more while something in it is hot. All of a corner lies
 * together, because WebGPU takes no more than eight buffers for one mesh.
 */
export interface PackedRock {
  /** Whole field rocks only. The lamp rim uses the same grid as the skin. */
  solid?: Uint8Array;
  /** As `CORNER` says. */
  corners: Uint8Array;
  /** Two for each corner: how hot, and the second when it was. */
  heat?: Float32Array;
  indices: Uint32Array | Uint16Array;
}
/** Bytes of a corner, and where in it each value starts: how many of which kind. */
export const CORNER_BYTES = 40;
export const CORNER = {
  position: [0, 3, "float"],
  normal: [12, 4, "byte"],
  /** Roots of the colour, so that dark stone keeps its shades, and of how much of it glows. */
  color: [16, 4, "unsigned short"],
  skin: [24, 4, "unsigned byte"],
  vein: [28, 4, "unsigned byte"],
  veinSkin: [32, 4, "unsigned byte"],
  lines: [36, 2, "short"],
} as const;
/** What the shader multiplies by, for values that go beyond 1. */
export const PACK = { colour: 4, wide: 4, glow: 2, lines: 16 } as const;

/** `now`: the clock by which `rock.heat` cools. */
export function packRock(rock: RockSkin, now = 0): PackedRock {
  const count = rock.positions.length / 3,
    corners = new Uint8Array(CORNER_BYTES * count),
    floats = new Float32Array(corners.buffer),
    bytes = new Int8Array(corners.buffer),
    words = new Uint16Array(corners.buffer),
    shorts = new Int16Array(corners.buffer),
    byte = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v))),
    root = (v: number) => Math.sqrt(Math.min(1, Math.max(0, v / PACK.colour)));
  for (let i = 0; i < count; i++) {
    const at = i * CORNER_BYTES,
      skin = at + CORNER.skin[0],
      vein = at + CORNER.vein[0],
      veinSkin = at + CORNER.veinSkin[0];
    for (let o = 0; o < 3; o++) {
      floats[at / 4 + o] = rock.positions[3 * i + o]!;
      bytes[at + CORNER.normal[0] + o] = Math.round(
        127 * rock.normals[3 * i + o]!,
      );
      corners[vein + o] = byte(root(rock.vein[4 * i + o]!));
    }
    for (let o = 0; o < 4; o++) {
      words[(at + CORNER.color[0]) / 2 + o] = Math.round(
        65535 * root(rock.colors[4 * i + o]!),
      );
      corners[skin + o] = byte(rock.skin[4 * i + o]!);
    }
    corners[vein + 3] = byte(rock.vein[4 * i + 3]! / PACK.wide);
    corners[veinSkin] = byte(rock.veinSkin[4 * i]!);
    corners[veinSkin + 1] = byte(rock.veinSkin[4 * i + 1]!);
    corners[veinSkin + 2] = byte(rock.veinSkin[4 * i + 2]! / PACK.glow);
    corners[veinSkin + 3] = byte((rock.veinSkin[4 * i + 3]! + 1) / 2);
    for (let o = 0; o < 2; o++)
      shorts[(at + CORNER.lines[0]) / 2 + o] = Math.round(
        32767 * Math.max(-1, Math.min(1, rock.lines[2 * i + o]! / PACK.lines)),
      );
  }
  return {
    corners,
    ...(rock.heat.some((heat) => heat > 0.01) && {
      heat: Float32Array.from({ length: 2 * count }, (_, i) =>
        i % 2 ? now : rock.heat[i >> 1]!,
      ),
    }),
    indices: count < 65536 ? Uint16Array.from(rock.indices) : rock.indices,
  };
}
export const cornersOf = (rock: PackedRock) =>
  rock.corners.length / CORNER_BYTES;
/** Parts that lie side by side as one, so that a rock takes one draw. */
export function joinRocks(rocks: readonly PackedRock[]): PackedRock {
  if (rocks.length === 1) return rocks[0]!;
  const count = rocks.reduce((sum, rock) => sum + cornersOf(rock), 0),
    size = rocks.reduce((sum, { indices }) => sum + indices.length, 0),
    corners = new Uint8Array(CORNER_BYTES * count),
    heat = rocks.some((rock) => rock.heat) && new Float32Array(2 * count),
    indices = count < 65536 ? new Uint16Array(size) : new Uint32Array(size);
  let first = 0,
    at = 0;
  for (const rock of rocks) {
    corners.set(rock.corners, CORNER_BYTES * first);
    if (heat && rock.heat) heat.set(rock.heat, 2 * first);
    for (let i = 0; i < rock.indices.length; i++)
      indices[at + i] = rock.indices[i]! + first;
    at += rock.indices.length;
    first += cornersOf(rock);
  }
  return { corners, ...(heat && { heat }), indices };
}

const maskOf = (cells: ArrayLike<number>, value: number) =>
  Uint8Array.from(cells, (cell) => (cell === value ? 1 : 0));
function volumeOf(rock: RockModel, told?: ArrayLike<number>) {
  const { form, n, radius, ores, skin, step } = rock,
    { solid } = formGrid(form, n),
    host = ores[0] ?? "none",
    bare = host === "none";
  return {
    // Plain rock is cut stone; rock with ore in it is a crust round a heart.
    ...{ look: bare ? "facets" : "geode", seed: form },
    ...{ n, radius, solid, step, host },
    skinOre: { n: Math.sqrt(skin.length), mask: skin },
    veins: ores.flatMap((mineral, i) =>
      mineral === "none"
        ? []
        : [
            {
              mineral,
              mask: told ? maskOf(told, i) : new Uint8Array(n * n),
            },
          ],
    ),
  } satisfies Omit<RockVolume, "left">;
}
/** An empty part is undefined. */
export function runRockJob(
  job: RockJob,
  onProgress?: () => void,
): (PackedRock | undefined)[] {
  const done = (skin: RockSkin, now = 0) =>
    skin.indices.length ? packRock(skin, now) : undefined;
  if (job.kind === "giant") {
    onProgress?.();
    const cave = buildCave(
      job.plan,
      job.rough ? { outside: 9, inside: 3.6, ceiling: 7 } : undefined,
    );
    return GIANT_PARTS.map((name) => {
      onProgress?.();
      return done(cave[name]);
    });
  }
  if (job.kind === "works")
    return [
      done(buildWorks(job.works, job.step, onProgress)),
      ...job.drift.map(({ middle, stones }) => {
        onProgress?.();
        return done(buildWorksDrift(job.works.rock, stones, middle));
      }),
    ];
  if (job.kind === "whole") {
    onProgress?.();
    const volume = volumeOf(rockModel(job.body, job.step)),
      made = done(rockBuilder(volume)());
    // The worker keeps the original for other rocks of the same form. Only
    // transfer a copy, otherwise postMessage detaches the cached grid.
    if (made) made.solid = volume.solid.slice();
    return [made];
  }
  const volume = volumeOf(job.rock, job.told);
  if (job.kind === "pieces")
    return Array.from({ length: Math.max(0, ...job.of) }, (_, i) => {
      onProgress?.();
      return done(rockBuilder({ ...volume, left: maskOf(job.of, i + 1) })());
    });
  const { left, heat, now, layer, pieceM, cracks } = job,
    build = rockBuilder({
      ...{ ...volume, left, heat, pieceM, cracks },
      ...(layer === "low" && { quarry: { top: LOW_TOP_M, floor: FLOOR_M } }),
      ...(layer === "high" && { above: HIGH_FROM_M }),
    });
  return job.parts.map((part) => {
    onProgress?.();
    const skin = build(part);
    return done(layer === "high" ? rockLid(skin, HIGH_FROM_M) : skin, now);
  });
}
/** What can go to the other side without a copy. */
export const buffersOf = (rocks: readonly (PackedRock | undefined)[]) =>
  rocks.flatMap((rock) =>
    rock
      ? Object.values(rock).flatMap((v) => (v ? [v.buffer as ArrayBuffer] : []))
      : [],
  );
